/**
 * audio.js — Bridge between NWC interpreter output and soundfont-engine.
 *
 * Converts interpreted score tokens (name, octave, accidentalValue, tickValue,
 * durValue, tie) into the NoteEvent[] format expected by MidiScheduler, then
 * provides a PlaybackController with play/pause/stop/seek/progress.
 */

import { SoundFontEngine, MidiScheduler } from '../vendor/soundfont-engine/src/index.js'
import { interpret } from './interpreter.js'
import { buildPlaybackSegments } from './playback-order.js'
import { mixPracticeNotes } from './practice.js'

// ── Pitch helpers ──────────────────────────────────────────────────────────

const SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const ACC_DELTA = { '#': 1, b: -1, n: 0, x: 2, v: -2 }

// ── Dynamic velocity mapping (NWC 2.75 spec defaults) ──────────────────────
// Values are MIDI velocities (0-127) normalized to 0.0-1.0 range.

export const DYNAMIC_VELOCITY = {
	ppp: 10 / 127,
	pp:  30 / 127,
	p:   45 / 127,
	mp:  60 / 127,
	mf:  75 / 127,
	f:   92 / 127,
	ff:  108 / 127,
	fff: 127 / 127,
}

const DEFAULT_VELOCITY = DYNAMIC_VELOCITY.mf

/**
 * Convert (name, octave, accidentalValue) → MIDI note number.
 * The interpreter's octave convention: C4 = middle C → MIDI 60.
 */
function toMidi(name, octave, accidentalValue) {
	const semi = SEMITONE[name] ?? 0
	const delta = ACC_DELTA[accidentalValue] ?? 0
	return 12 * (octave + 1) + semi + delta
}

// ── Score → NoteEvent[] conversion ─────────────────────────────────────────

/**
 * Assign a MIDI channel (0-15) for each staff.
 * Each staff gets its own channel to avoid noteOff collisions between staves.
 * Channel 9 is reserved for GM percussion — non-percussion staves skip it.
 * If a staff's NWC channel is 9, it gets channel 9 for correct drum sounds.
 *
 * @param {Array} staves - Score staves array
 * @returns {number[]} - MIDI channel per staff index
 */
function assignChannels(staves) {
	const channels = []
	let nextCh = 0
	for (let si = 0; si < staves.length; si++) {
		const nwcCh = staves[si].channel ?? 0
		if (nwcCh === 9) {
			// Percussion staff — always use GM drum channel 9
			channels.push(9)
		} else {
			// Skip channel 9 for melodic staves
			if (nextCh === 9) nextCh = 10
			channels.push(Math.min(nextCh, 15))
			if (nextCh < 15) nextCh++
		}
	}
	return channels
}

/**
 * Walk all staves and build a flat, time-sorted NoteEvent array suitable for
 * MidiScheduler.load().
 *
 * Uses buildPlaybackSegments() to follow repeat/volta/flow structure instead
 * of a simple linear scan. Each segment is a tick range of the score; repeated
 * sections produce multiple segments with overlapping tick ranges.
 *
 * @param {object} data - The interpreted score data (data.score.staves[].tokens)
 * @returns {{ notes: NoteEvent[], duration: number, channels: number[], segments: Array }}
 */
export function buildNoteEvents(data, octaveShift = 0) {
	const staves = data.score.staves
	const notes = []
	const octaveDelta = (octaveShift || 0) * 12

	// Resolve tempo: default 120 BPM quarter note. Walk stave 0 for the first
	// Tempo token; if there are mid-score tempo changes we'll track them.
	const tempoMap = buildTempoMap(staves)

	// Assign MIDI channels: each staff gets its own channel, skipping ch9
	// for non-percussion staves to avoid GM drum kit sounds.
	const channels = assignChannels(staves)

	// Build the playback order as tick-range segments
	const segments = buildPlaybackSegments(staves)

	// Accumulated playback time offset (seconds) from previous segments
	let playbackOffset = 0

	for (const seg of segments) {
		const segStartSec = ticksToSeconds(seg.startTick, tempoMap)
		const segEndSec = ticksToSeconds(seg.endTick, tempoMap)
		const segDuration = segEndSec - segStartSec

		for (let si = 0; si < staves.length; si++) {
			const tokens = staves[si].tokens
			const channel = channels[si]
			const transpose = (staves[si].transposition || 0) + (channel === 9 ? 0 : octaveDelta)

			// Find the running velocity at the start of this segment by scanning
			// all Dynamic tokens before the segment start tick
			let velocity = DEFAULT_VELOCITY
			for (let ti = 0; ti < tokens.length; ti++) {
				if (tokens[ti].tickValue >= seg.startTick) break
				if (tokens[ti].type === 'Dynamic' && tokens[ti].dynamic) {
					velocity = DYNAMIC_VELOCITY[tokens[ti].dynamic] ?? velocity
				}
			}

			// Treat each sounding pitch independently: split voices have their
			// own duration, and a partial tie must not consume its entire chord.
			const atoms = []
			for (let ti = 0; ti < tokens.length; ti++) {
				const tok = tokens[ti]
				if (tok.tickValue == null || tok.tickValue < seg.startTick || tok.tickValue >= seg.endTick) continue
				if (tok.type === 'Dynamic' && tok.dynamic) velocity = DYNAMIC_VELOCITY[tok.dynamic] ?? velocity
				if (tok.type !== 'Note' && tok.type !== 'Chord') continue
				for (const note of tok.type === 'Chord' ? (tok.notes || []) : [tok]) {
					if (note.name == null) continue
					const value = note.durValue ?? tok.durValue
					if (value == null) continue
					const duration = typeof value === 'number' ? value : value.value()
					const midi = Math.max(0, Math.min(127, toMidi(note.name, note.octave, note.accidentalValue) + transpose))
					atoms.push({ tok, note, ti, tick: tok.tickValue, duration, midi, velocity })
				}
			}
			const byPitch = new Map()
			for (const atom of atoms) {
				if (!byPitch.has(atom.midi)) byPitch.set(atom.midi, [])
				byPitch.get(atom.midi).push(atom)
			}
			const consumed = new Set()
			for (const atom of atoms) {
				if (consumed.has(atom)) continue
				let endTick = atom.tick + atom.duration
				let last = atom
				while (last.note.tie) {
					const candidates = byPitch.get(atom.midi)
					let lo = 0, hi = candidates.length
					while (lo < hi) {
						const mid = (lo + hi) >>> 1
						if (candidates[mid].tick < endTick - 1e-8) lo = mid + 1
						else hi = mid
					}
					let next
					for (let index = lo; index < candidates.length && Math.abs(candidates[index].tick - endTick) < 1e-8; index++) {
						const candidate = candidates[index]
						if (candidate !== last && !consumed.has(candidate) && candidate.tick > last.tick) { next = candidate; break }
					}
					if (!next) break
					consumed.add(next)
					endTick = next.tick + next.duration
					last = next
				}
				const startSec = playbackOffset + (ticksToSeconds(atom.tick, tempoMap) - segStartSec)
				const endSec = playbackOffset + (ticksToSeconds(Math.min(endTick, seg.endTick), tempoMap) - segStartSec)
				notes.push({ midi: atom.midi, time: startSec, duration: endSec - startSec,
					velocity: atom.velocity, channel, staffIndex: si, tokenIndex: atom.ti, token: atom.tok,
					...(atom.tok.type === 'Chord' ? { noteRef: atom.note } : {}) })
			}

		}

		playbackOffset += segDuration
	}

	// Sort by time (required by scheduler)
	notes.sort((a, b) => a.time - b.time || a.midi - b.midi)

	const duration = notes.reduce((mx, n) => Math.max(mx, n.time + n.duration), 0)
	return { notes, duration, channels, segments }
}

// ── Tempo map ──────────────────────────────────────────────────────────────

/**
 * Build a tempo map: array of { tick, bpm } sorted by tick.
 * Tick values are in whole-note units (matching tickValue from interpreter).
 * BPM is normalized to quarter-note BPM regardless of the displayed beat unit.
 */
export function buildTempoMap(staves) {
	const entries = []

	// Scan all staves for Tempo tokens (they usually appear on stave 0)
	for (const stave of staves) {
		for (const tok of stave.tokens) {
			if (tok.type === 'Tempo') {
				// tok.duration = BPM value (beats per minute of the displayed beat unit)
				// tok.beatDuration = beat unit in whole-note fractions (0.25 = quarter, 0.5 = half, etc.)
				// Convert to quarter-note BPM: if displayed as half=60, that's quarter=120.
				const rawBpm = tok.duration || 120
				const beatDur = tok.beatDuration || 0.25  // default to quarter
				const quarterBpm = rawBpm * (beatDur / 0.25)
				const tick = tok.tickValue ?? 0
				entries.push({ tick, bpm: quarterBpm })
			}
		}
	}

	// Deduplicate by tick, keep last-seen BPM at each tick
	const map = new Map()
	for (const e of entries) {
		map.set(e.tick, e.bpm)
	}

	const result = Array.from(map.entries())
		.map(([tick, bpm]) => ({ tick, bpm }))
		.sort((a, b) => a.tick - b.tick)

	// Ensure there's always a default at tick 0
	if (result.length === 0 || result[0].tick > 0) {
		result.unshift({ tick: 0, bpm: 120 })
	}

	return result
}

export function openingPitch(staves) {
	const signature = staves.map(stave => stave.tokens.find(token =>
		token.type === 'KeySignature' && (token.tickValue ?? 0) === 0
	)).find(Boolean)
	const key = /^([A-G])([#b]?)$/i.exec(signature?.tonic || signature?.key || 'C')
	const letter = key?.[1].toUpperCase() || 'C'
	const accidental = key?.[2] || ''
	const relativeMinor = signature?.mode === 'minor' && !signature.tonic
	const pitch = SEMITONE[letter] + (ACC_DELTA[accidental] || 0) - (relativeMinor ? 3 : 0)
	const midi = 60 + (pitch + 12) % 12
	const letters = 'CDEFGAB'
	const tonic = relativeMinor ? letters[(letters.indexOf(letter) + 5) % 7] : letter
	const alteration = (midi - 60 - SEMITONE[tonic] + 12) % 12
	return { midi, name: tonic + (alteration === 1 ? '♯' : alteration === 11 ? '♭' : '') }
}

export function schedulePracticeTone(context, start, frequency, duration, volume, type = 'sine') {
	const oscillator = context.createOscillator()
	const gain = context.createGain()
	oscillator.type = type
	oscillator.frequency.value = frequency
	gain.gain.setValueAtTime(0.0001, start)
	gain.gain.exponentialRampToValueAtTime(volume, start + (type === 'sine' ? 0.003 : 0.06))
	gain.gain.setValueAtTime(volume, start + duration * 0.6)
	gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
	oscillator.connect(gain)
	gain.connect(context.destination)
	oscillator.addEventListener('ended', () => {
		oscillator.disconnect()
		gain.disconnect()
	}, { once: true })
	oscillator.start(start)
	oscillator.stop(start + duration)
	return oscillator
}

/**
 * Convert a tick value (whole-note units) to seconds using the tempo map.
 * A quarter note = 0.25 in whole-note units, so:
 *   seconds_per_whole_note = (4 / bpm) * 60 = 240 / bpm
 */
export function ticksToSeconds(tick, tempoMap) {
	let seconds = 0
	let prevTick = 0
	let bpm = tempoMap[0].bpm

	for (let i = 1; i < tempoMap.length; i++) {
		if (tempoMap[i].tick >= tick) break
		// Accumulate time in the previous tempo region
		const dt = tempoMap[i].tick - prevTick
		seconds += dt * (240 / bpm)
		prevTick = tempoMap[i].tick
		bpm = tempoMap[i].bpm
	}

	// Remaining ticks at current tempo
	seconds += (tick - prevTick) * (240 / bpm)
	return seconds
}

// ── PlaybackController ─────────────────────────────────────────────────────

// No SF2 is included in this deployment. Use the bundled wavetable piano.
// Set a path here only when the corresponding asset is shipped with the site.
const SOUNDFONT_PATH = null

/**
 * Manages a SoundFontEngine + MidiScheduler lifecycle and exposes a simple
 * transport API for the UI.
 *
 * Uses the bundled wavetable piano when no SF2 is distributed. If a soundfont
 * is configured later, OxiSynth is used with a wavetable fallback on failure.
 */
export class PlaybackController {
	constructor() {
		this._engine = null
		this._scheduler = null
		this._initialized = false
		this._soundfontLoaded = false
		this._onTime = null
		this._onEnd = null
		this._onStateChange = null
		this._onNoteOn = null
		this._onNoteOff = null
		this._speed = 1
		this._volume = 0.08 // conservative level for multi-part scores

		// Solo/mute state per staff
		// _soloStaves: Set of staff indices with solo enabled (empty = no solo = all play)
		// _muteStaves: Set of staff indices that are muted
		this._soloStaves = new Set()
		this._muteStaves = new Set()
		this._practiceSelection = null
		this._practiceMode = 'all'
		this._allNotes = []   // unfiltered notes from last load
		this._scoreData = null // last loaded score data
	}

	/** Register a callback for time updates: fn(currentTime, duration) */
	onTime(fn) { this._onTime = fn }

	/** Register a callback for playback end */
	onEnd(fn) { this._onEnd = fn }

	/** Register a callback for play/pause state changes: fn(playing) */
	onStateChange(fn) { this._onStateChange = fn }

	/** Register a callback for note-on events: fn(noteEvent) */
	onNoteOn(fn) { this._onNoteOn = fn }

	/** Register a callback for note-off events: fn(noteEvent) */
	onNoteOff(fn) { this._onNoteOff = fn }

	// ── Solo / Mute ───────────────────────────────────────────────────────

	/** Solo a staff index — only soloed staves will play. */
	setSolo(staffIndex, enabled) {
		if (enabled) this._soloStaves.add(staffIndex)
		else this._soloStaves.delete(staffIndex)
	}

	/** Mute a staff index — muted staves won't play. */
	setMute(staffIndex, enabled) {
		if (enabled) this._muteStaves.add(staffIndex)
		else this._muteStaves.delete(staffIndex)
	}

	/** Check if a staff is soloed. */
	isSoloed(staffIndex) { return this._soloStaves.has(staffIndex) }

	/** Check if a staff is muted. */
	isMuted(staffIndex) { return this._muteStaves.has(staffIndex) }

	/** Get all soloed staff indices. */
	get soloStaves() { return this._soloStaves }

	/** Get all muted staff indices. */
	get muteStaves() { return this._muteStaves }

	/** Clear all solo/mute state. */
	clearSoloMute() {
		this._soloStaves.clear()
		this._muteStaves.clear()
	}

	setPracticeSelection(indices, mode = 'all') {
		this._practiceSelection = new Set(indices)
		this._practiceMode = mode
	}

	/**
	 * Filter notes based on current solo/mute state.
	 * - If any staves are soloed, only those staves play (mute is ignored for soloed).
	 * - Otherwise, muted staves are excluded.
	 */
	_filterNotes(notes) {
		const hasSolo = this._soloStaves.size > 0
		const octaveDelta = (this._octaveShift || 0) * 12
		const filtered = this._practiceSelection
			? mixPracticeNotes(notes, this._practiceSelection, this._practiceMode)
			: notes.filter(n => {
				if (hasSolo) return this._soloStaves.has(n.staffIndex)
				return !this._muteStaves.has(n.staffIndex)
			})
		if (!octaveDelta) return filtered
		return filtered.map(n => {
			if (n.channel === 9) return n
			const midi = Math.max(0, Math.min(127, n.midi + octaveDelta))
			return { ...n, midi }
		})
	}

	/**
	 * The note events currently scheduled for playback (post solo/mute
	 * filtering) — { time, duration, token, staffIndex, ... }[], sorted by
	 * time. Used by PlaybackHighlighter to derive exactly which notes are
	 * sounding at a given moment from the same precise audio clock used for
	 * the cursor, instead of the scheduler's noteOn/noteOff events (which
	 * fire up to 50ms ahead of the tempo-correct time — see
	 * scheduler-worklet.js's lookahead window — and would otherwise make
	 * highlighted notes/lyrics appear early).
	 */
	getFilteredNoteEvents() {
		return this._filterNotes(this._allNotes)
	}

	/**
	 * Re-load the scheduler with filtered notes based on current solo/mute.
	 * Preserves playback position if currently playing.
	 */
	async _reloadFiltered() {
		if (!this._scheduler || !this._allNotes || this._allNotes.length === 0) return
		const wasPlaying = this.playing
		const pos = this.currentTime
		const filtered = this._filterNotes(this._allNotes)
		this._scheduler.load({ notes: filtered })
		this._scheduler.seek(pos)
		if (wasPlaying) {
			this._scheduler.play()
		}
	}

	get playing() { return this._scheduler?.playing ?? false }
	get currentTime() { return this._scheduler?.currentTime ?? 0 }
	get duration() { return this._scheduler?.duration ?? 0 }

	get octaveShift() { return this._octaveShift ?? 0 }
	set octaveShift(value) { this.setOctaveShift(value) }

	setOctaveShift(shift) {
		this._octaveShift = Math.max(-3, Math.min(3, Math.round(shift || 0)))
		this._reloadFiltered()
	}

	/** Current playback speed multiplier (1 = normal). */
	get speed() { return this._speed }
	set speed(value) { this.setSpeed(value) }

	/** Set playback speed multiplier. Clamped to [0.1, 4]. */
	setSpeed(speed) {
		this._speed = Math.max(0.1, Math.min(4, speed))
		this._scheduler?.setSpeed(this._speed)
	}

	/** Current master volume (1.0 = unity gain). */
	get volume() { return this._volume }
	set volume(value) { this.setVolume(value) }

	/** Set master volume. Clamped to [0, 1.5] (see SoundFontEngine.setMasterVolume). */
	setVolume(volume) {
		this._volume = Math.max(0, Math.min(1.5, volume))
		this._engine?.setMasterVolume(this._volume)
	}

	/**
	 * Build the engine around a single, explicitly-owned AudioContext. Passing
	 * `audioContext` in means every backend the engine ever switches to
	 * (including a future soundfont failure fallback)
	 * reuses this same context instead of each lazily creating its own — see
	 * BaseBackend.audioContext in vendor/soundfont-engine. That matters
	 * because only the context resumed inside unlockAudio()'s gesture window
	 * will actually produce sound on iOS Safari; a fresh one created later
	 * would start suspended with no gesture left to resume it.
	 */
	_createEngine(audioContext = null) {
		const vendorPath = new URL(
			'../vendor/soundfont-engine/vendor',
			import.meta.url
		).href
		return new SoundFontEngine({ backend: SOUNDFONT_PATH ? 'oxisynth' : 'wavetable', vendorPath, audioContext })
	}

	/** Create the engine if needed (reused by unlockAudio() and _ensureInit()). */
	_ensureEngine(audioContext) {
		if (!this._engine) this._engine = this._createEngine(audioContext)
		return this._engine
	}

	/**
	 * Fire off AudioContext.resume() synchronously. Must be called directly
	 * from a user-gesture handler, before any `await` — iOS Safari only
	 * honors resume() when it's issued in the same task as the triggering
	 * tap. _ensureInit()/play() also call resume(), but by then
	 * AudioWorklet/soundfont fetches have already crossed a task boundary
	 * and iOS has revoked the gesture, so playback would silently stay
	 * muted without this.
	 */
	unlockAudio() {
		if (!this._engine) {
			const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext
			this._ensureEngine(new AudioContextClass())
		}
		this._engine.resume().catch(() => {})
		return this._engine.audioContext
	}

	async _ensureInit() {
		if (this._initialized) return

		// Normally already created by unlockAudio() at the top of the click
		// handler; fall back here just in case load()/play() get called
		// without going through that path first.
		this._ensureEngine()

		this._scheduler = new MidiScheduler(this._engine, {
			workletPath: new URL(
				'../vendor/soundfont-engine/src/scheduler-worklet.js',
				import.meta.url
			).href,
		})

		await this._scheduler.init()

		this._scheduler.on('time', (t) => {
			this._onTime?.(t, this._scheduler.duration)
		})

		this._scheduler.on('noteOn', (note) => {
			this._onNoteOn?.(note)
		})

		this._scheduler.on('noteOff', (note) => {
			this._onNoteOff?.(note)
		})

		this._scheduler.on('end', () => {
			this._onStateChange?.(false)
			this._onEnd?.()
		})

		this._initialized = true

		// Apply any speed set before init
		if (this._speed !== 1) {
			this._scheduler.setSpeed(this._speed)
		}

		// Load the soundfont in the background — don't block init
		this._loadSoundfont()
	}

	async _loadSoundfont() {
		if (!SOUNDFONT_PATH) {
			this._soundfontAttempted = true
			return
		}
		if (this._soundfontLoaded || this._soundfontAttempted) return
		if (this._soundfontPromise) return this._soundfontPromise

		this._soundfontPromise = (async () => {
			try {
				console.log('[audio] Loading soundfont:', SOUNDFONT_PATH)
				await this._engine.loadSoundFont(SOUNDFONT_PATH)
				this._soundfontLoaded = true
				console.log('[audio] Soundfont loaded successfully')
			} catch (err) {
				console.warn('[audio] Failed to load soundfont, falling back to wavetable:', err)
				this._engine.setBackend('wavetable')
			} finally {
				this._soundfontAttempted = true
				this._soundfontPromise = null
			}
		})()

		return this._soundfontPromise
	}

	/**
	 * Load score data and prepare for playback.
	 * @param {object} data - Score data (will be interpreted if not already)
	 */
	async load(data) {
		await this._ensureInit()
		// Wait for soundfont if it hasn't been attempted yet
		if (!this._soundfontLoaded && !this._soundfontAttempted) {
			await this._loadSoundfont()
		}
		// Ensure tokens have been interpreted (name, octave, tickValue, etc.)
		interpret(data)
		const { notes, channels } = buildNoteEvents(data, this._octaveShift || 0)
		this._allNotes = notes
		this._scoreData = data

		// Send GM program change for each staff's instrument before playback.
		// This sets the correct instrument sound per channel.
		const staves = data.score.staves
		for (let si = 0; si < staves.length; si++) {
			const ch = channels[si]
			const program = staves[si].patchName ?? 0
			this._engine.programChange(ch, program)
		}
		// Re-apply in case a soundfont-load failure just swapped the active
		// backend (each backend instance starts back at its own default gain).
		this._engine.setMasterVolume(this._volume)

		const filtered = this._filterNotes(notes)
		this._scheduler.load({ notes: filtered })
	}

	async play(shouldStart = () => true) {
		await this._ensureInit()
		if (!shouldStart()) return
		await this._engine.resume()
		if (!shouldStart()) return
		this._scheduler.play()
		this._onStateChange?.(true)
	}

	pause() {
		this._scheduler?.pause()
		this._onStateChange?.(false)
	}

	stop() {
		this._scheduler?.stop()
		this._onStateChange?.(false)
	}

	seek(time) {
		this._scheduler?.seek(time)
	}

	dispose() {
		this._scheduler?.dispose()
		this._engine?.dispose()
		this._scheduler = null
		this._engine = null
		this._initialized = false
		this._soundfontLoaded = false
	}
}
