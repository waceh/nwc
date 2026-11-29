import './constants.js'
import { getFontSize, setFontSize, getLayoutMode, setLayoutMode, setPageOrientation, getPageOrientation, getSpringDensity, setSpringDensity, getRodSpringBalance, setRodSpringBalance, getDurationProportionality, setDurationProportionality, getZoomLevel, setZoomLevel, getPageDimensions, setPageViewMode, getPageViewMode, setZoomFitMode, getZoomFitMode } from './constants.js'
import './loaders.js'
import { decodeNwcArrayBuffer, getUseNewParser, setUseNewParser } from './nwc.js'
import { decodeMidiArrayBuffer, isMidiFile } from './midi-import.js'
import { interpret } from './interpreter.js'
import { setup, resizeToFit } from './drawing.js'
import { exportLilypond } from './exporter.js'
import { score, setPlaybackHighlighter, setFocusedStaves } from './layout/typeset.js'
import { blank } from './editing.js'
import { MusicContext } from './context.js'
import { PlaybackController, buildNoteEvents, buildTempoMap, openingPitch, schedulePracticeTone, ticksToSeconds } from './audio.js'
import { PlaybackHighlighter } from './playback-highlight.js'
import { PianoKeyboard } from './piano-keyboard.js'
import { parseMusicXML, isMusicXMLFile } from './musicxml-import.js'
import { initSampleScores } from './sample-scores.js'
import { buildPlaybackSegments } from './playback-order.js'
import { collectMeasures, buildMeasureOccurrences, resolveLoop, swipePageDirection, leadInPlan, scheduleLeadIn } from './practice.js'
import { readViewerSettings, writeViewerSettings } from './viewer-settings.js'
import { buildLyricLines, currentLyric } from './lyric-follow.js'

let viewerSettings = readViewerSettings(localStorage)

function persistViewerSettings(changes) {
	viewerSettings = { ...viewerSettings, ...changes }
	writeViewerSettings(localStorage, viewerSettings)
}

/**********************
 *
 *   Entry
 *
 **********************/

window.addEventListener('resize', () => {
	resizeToFit()
	if (getLayoutMode() === 'wrap') {
		// In wrap mode, the layout depends on viewport width — must re-layout
		rerender()
	} else if (getZoomFitMode() !== 'none') {
		// If a fit mode is active, recalculate the zoom
		applyZoomFit()
	} else {
		var scoreElm = document.getElementById('score')
		quickDraw(null, -(scoreElm?.scrollLeft || 0), -(scoreElm?.scrollTop || 0))
	}
})

// everyStaveTokens().filter(t => t && t.tie)
// data.score.staves[1].tokens.filter(t => t && t.tie)
// findFirstToken(t => t && t.tie)

window.findFirstToken = (predicate) => {
	var s, t
	data.score.staves.some((stave, i) => {
		s = i
		return stave.tokens.some((token, j) => {
			if (predicate(token)) {
				t = j
				return true
			}
		})
	})

	return { s, t }
}

// A file handed off from an external page (e.g. the NWC converter) takes
// priority on load. Handed off via sessionStorage so it survives the
// navigation into this page's own browsing context.
// NOTE: invoked at the bottom of this module, once all DOM-dependent
// consts (soloSelect, etc.) that processData()'s render path touches
// have been initialized — calling it here would hit them before their
// `const` declarations run.
const PENDING_FILE_KEY = 'nwc_pending_file'
function loadPendingFile() {
	const raw = sessionStorage.getItem(PENDING_FILE_KEY)
	if (!raw) return false
	sessionStorage.removeItem(PENDING_FILE_KEY)
	try {
		const { name, dataBase64 } = JSON.parse(raw)
		const binary = atob(dataBase64)
		const bytes = new Uint8Array(binary.length)
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
		processData(bytes.buffer, name)
		return true
	} catch (error) {
		console.error('Failed to load handed-off file:', error)
		return false
	}
}

const test_data = {
	score: {
		staves: [
			{
				tokens: [
					{ type: 'Clef', clef: 'treble', octave: 0 },
					{ type: 'KeySignature', key: 'Bb' },
					{ type: 'TimeSignature', signature: 'AllaBreve' },
					{ type: 'Rest', position: 0, duration: 4, dots: 0 },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-1',
						position: -1,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-2',
						position: -2,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-1',
						position: -1,
						duration: 4,
						dots: 0,
					},
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-3',
						Opts: 'Slur=Downward',
						position: -3,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-2',
						Opts: 'Slur=Downward,Lyric=Never',
						position: -2,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: 'Half',
						Pos: '-1',
						position: -1,
						duration: 2,
						dots: 0,
					},
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-1',
						position: -1,
						duration: 4,
						dots: 0,
					},
				],
			},
			{
				tokens: [
					{ type: 'Clef', clef: 'bass', octave: 0 },
					{ type: 'KeySignature', key: 'Bb' },
					{ type: 'TimeSignature', signature: 'AllaBreve' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-3',
						position: -3,
						duration: 4,
						dots: 0,
					},
					{ type: 'Rest', position: 0, duration: 4, dots: 0 },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-6',
						position: -6,
						duration: 4,
						dots: 0,
					},
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: 'Half',
						Pos: '-3',
						position: -3,
						duration: 2,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-5',
						Opts: 'Slur=Downward',
						position: -5,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						Opts: 'Lyric=Never',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-3',
						position: -3,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-3',
						position: -3,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: 'Half',
						Pos: '-3',
						position: -3,
						duration: 2,
						dots: 0,
					},
				],
			},
		],
	},
}

const test_dot_quaver = {
	score: {
		staves: [
			{
				tokens: [
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{ type: 'Barline' },
				],
			},
			{
				tokens: [
					{ type: 'Barline' },
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 1,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 8,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{
						type: 'Note',
						Dur: '4th',
						Pos: '-4',
						position: -4,
						duration: 4,
						dots: 0,
					},
					{ type: 'Barline' },
				],
			},
		],
	},
}

/**
 * Playback — soundfont-engine
 */

const playback = new PlaybackController()
const highlighter = new PlaybackHighlighter(document.getElementById('score'))
setPlaybackHighlighter(highlighter)

// Piano keyboard — placed between the score and the footer
const pianoKeyboard = new PianoKeyboard(document.getElementById('container'))
// The constructor appends at the end; move it before #footer
const _pianoFooter = document.getElementById('footer')
if (_pianoFooter && pianoKeyboard._el) {
	pianoKeyboard._el.parentElement.insertBefore(pianoKeyboard._el, _pianoFooter)
}
pianoKeyboard.hide() // hidden by default — toggled on via the 피아노 button

function formatTime(sec) {
	if (!isFinite(sec) || sec < 0) sec = 0
	const m = Math.floor(sec / 60)
	const s = Math.floor(sec % 60)
	return m + ':' + String(s).padStart(2, '0')
}

const playBtn = document.getElementById('play')
const metronomeBtn = document.getElementById('metronome')
const pitchPipeBtn = document.getElementById('pitch_pipe')
const fullscreenPlayBtn = document.getElementById('fullscreen_play_toggle')
const progressBar = document.getElementById('progress_bar')
const timeLabel = document.getElementById('playback_time')
const lyricBanner = document.getElementById('lyric_line')
const lyricText = document.getElementById('lyric_line_text')
const lyricPartLabel = document.getElementById('lyric_part_label')
const lyricPartSelect = document.getElementById('lyric_part_select')
const lyricPartPicker = document.getElementById('lyric_part_picker')
let lyricNotes = []
let lyricLines = []
let shownLyricLine = -1
let shownLyricEntry = -1
let lyricSpans = []

function updateLyricLine(time) {
	const active = currentLyric(lyricLines, time)
	if (!active || !lyricBanner || !lyricText) {
		if (lyricBanner) lyricBanner.hidden = true
		return
	}
	lyricBanner.hidden = false
	if (active.lineIndex !== shownLyricLine) {
		lyricSpans = lyricLines[active.lineIndex].entries.map(entry => {
			const span = document.createElement('span')
			span.textContent = entry.separator + entry.text
			return span
		})
		lyricText.replaceChildren(...lyricSpans)
		lyricText.scrollLeft = 0
		shownLyricLine = active.lineIndex
		shownLyricEntry = -1
	}
	if (active.entryIndex !== shownLyricEntry) {
		lyricSpans.forEach((span, index) => {
			span.classList.toggle('sung', index < active.entryIndex)
			span.classList.toggle('current', index === active.entryIndex)
		})
		const span = lyricSpans[active.entryIndex]
		if (span) lyricText.scrollTo({ left: Math.max(0, span.offsetLeft - lyricText.offsetLeft - lyricText.clientWidth * 0.18), behavior: 'smooth' })
		shownLyricEntry = active.entryIndex
	}
}

function refreshLyricLines() {
	const selected = Array.from(partCheckboxContainer?.querySelectorAll('input[type="checkbox"]') || [])
		.filter(cb => cb.checked).map(cb => Number(cb.dataset.staffIndex))
	const lyricParts = [...new Set(lyricNotes.filter(note => note.token?.text).map(note => note.staffIndex))].sort((a, b) => a - b)
	const part = lyricParts.includes(viewerSettings.lyricPart) ? viewerSettings.lyricPart
		: selected.find(index => lyricParts.includes(index)) ?? lyricParts[0]
	for (const picker of [lyricPartSelect, lyricPartPicker]) {
		if (!picker) continue
		picker.replaceChildren(...lyricParts.map(index => {
			const option = document.createElement('option')
			option.value = String(index)
			const staff = scoreManager.getData()?.score?.staves?.[index]
			option.textContent = `${index + 1}: ${staff?.staff_name || staff?.staff_label || `파트 ${index + 1}`}`
			return option
		}))
		if (part != null) picker.value = String(part)
	}
	if (lyricPartLabel) lyricPartLabel.hidden = lyricParts.length < 2
	lyricLines = part == null ? [] : buildLyricLines(lyricNotes, [part])
	shownLyricLine = -1
	shownLyricEntry = -1
	updateLyricLine(playback.currentTime)
}

for (const picker of [lyricPartSelect, lyricPartPicker]) {
	if (picker) picker.onchange = () => {
		persistViewerSettings({ lyricPart: Number(picker.value) })
		refreshLyricLines()
	}
}

function setPlaybackButtonState(playing) {
	const label = playing ? '일시정지' : '재생'
	for (const button of [playBtn, fullscreenPlayBtn]) {
		if (!button) continue
		button.classList.toggle('is-playing', playing)
		button.title = label
		button.ariaLabel = label
	}
}

let _seeking = false

playback.onTime((t, dur) => {
	if (practiceLoop && playback.playing && t >= practiceLoop.end - 0.03) {
		playback.seek(practiceLoop.start)
		t = practiceLoop.start
	}
	if (!_seeking) {
		progressBar.value = dur > 0 ? t / dur : 0
	}
	timeLabel.textContent = formatTime(t) + ' / ' + formatTime(dur)
	highlighter.updateTime(t)
	updateLyricLine(t)
})

// highlighter no longer listens to these — it derives active-note
// highlights from updateTime() + setNoteEvents() instead (see
// playback-highlight.js), since these events fire ahead of the
// tempo-correct time. Piano key visualization doesn't need that precision.
playback.onNoteOn((ev) => {
	pianoKeyboard.noteOn(ev)
})
playback.onNoteOff((ev) => {
	pianoKeyboard.noteOff(ev)
})

playback.onStateChange((playing) => {
	setPlaybackButtonState(playing)
	if (playing) highlighter.start()
	else highlighter.pause()  // keep highlights frozen on pause
})

playback.onEnd(() => {
	setPlaybackButtonState(false)
	progressBar.value = 0
	timeLabel.textContent = formatTime(0) + ' / ' + formatTime(playback.duration)
	highlighter.stop()
	pianoKeyboard.clear()
	updateLyricLine(0)
})

// Tracks which score data is currently loaded into the scheduler, so
// resuming from pause can skip re-loading — load() resets playback
// position to 0, which was clobbering the paused position on every
// space-bar resume. Reset to null in setDataAndRender() whenever the
// score itself changes, so the next play still (re)loads fresh data.
let _loadedPlaybackData = null
let _pendingSeekTime = null
let practiceMeasures = []
let practiceOccurrences = []
let practiceLoop = null
let playRequestId = 0
let leadInTimer = null
let leadInResolve = null
let cancelLeadInAudio = null
let preparingPlayback = false

function cancelLeadIn() {
	if (leadInTimer != null) clearTimeout(leadInTimer)
	leadInTimer = null
	cancelLeadInAudio?.()
	cancelLeadInAudio = null
	leadInResolve?.()
	leadInResolve = null
}

function updatePracticeTimeline(data) {
	const staves = data?.score?.staves || []
	const segments = buildPlaybackSegments(staves)
	const maxTick = segments.reduce((max, seg) => Math.max(max, seg.endTick), 0)
	practiceMeasures = collectMeasures(staves, maxTick)
	const tempoMap = buildTempoMap(staves)
	practiceOccurrences = buildMeasureOccurrences(practiceMeasures, segments, tick => ticksToSeconds(tick, tempoMap))
	const max = Math.max(1, practiceMeasures.length)
	for (const input of [document.getElementById('loop_start'), document.getElementById('loop_end')]) {
		if (input) input.max = max
	}
	const startInput = document.getElementById('loop_start')
	const endInput = document.getElementById('loop_end')
	if (startInput) startInput.value = Math.min(max, viewerSettings.loopStart ?? 1)
	if (endInput) endInput.value = Math.min(max, viewerSettings.loopEnd ?? max)
	updatePracticeLoop()
}

function updatePracticeLoop() {
	practiceLoop = null
	if (!document.getElementById('loop_enabled')?.checked) return
	const start = Number(document.getElementById('loop_start')?.value)
	const end = Number(document.getElementById('loop_end')?.value)
	if (start < 1 || end < start || end > practiceMeasures.length) return
	practiceLoop = resolveLoop(practiceOccurrences, start, end, playback.currentTime)
}

async function playLeadIn(data, startTime, requestId) {
	const countIn = !!document.getElementById('count_in')?.checked
	const startNoteEnabled = !!document.getElementById('start_note')?.checked
	if (!countIn && !startNoteEnabled) return
	const selected = new Set([...partCheckboxContainer.querySelectorAll('input[type="checkbox"]')]
		.filter(cb => cb.checked).map(cb => Number(cb.dataset.staffIndex)))
	const reference = startNoteEnabled
		? playback._allNotes.find(note => selected.has(note.staffIndex) && note.time >= startTime - 0.01)?.midi ?? null
		: null
	const staves = data?.score?.staves || []
	const bpm = buildTempoMap(staves)[0]?.bpm || 120
	const signature = staves[0]?.tokens?.find(token => token.type === 'TimeSignature')
	const beats = Number(signature?.group) || 4
	const plan = leadInPlan({ startNote: reference, countIn, bpm, beats })
	if (!plan.duration || requestId !== playRequestId) return
	cancelLeadInAudio = scheduleLeadIn(playback._engine.audioContext, plan, reference)
	await new Promise(resolve => {
		leadInResolve = resolve
		leadInTimer = setTimeout(resolve, plan.duration * 1000)
	})
	leadInTimer = null
	leadInResolve = null
	cancelLeadInAudio = null
}

let metronomeTimer
const metronomeClicks = new Set()
let pitchPipeTone

function scoreStaves() {
	return scoreManager.getData()?.score?.staves || []
}

function metronomeBpm() {
	const bpm = buildTempoMap(scoreStaves())[0].bpm * playback.speed
	return Number.isFinite(bpm) && bpm > 0 ? bpm : 120
}

function updatePracticeAudioLabels() {
	const bpm = Math.round(metronomeBpm() * 10) / 10
	metronomeBtn.title = `메트로놈 (${bpm} BPM)`
	pitchPipeBtn.title = `피치파이프 (${openingPitch(scoreStaves()).name})`
	for (const button of [metronomeBtn, pitchPipeBtn]) button.setAttribute('aria-label', button.title)
}

function stopMetronome() {
	clearInterval(metronomeTimer)
	metronomeTimer = undefined
	for (const click of metronomeClicks) click.stop()
	metronomeClicks.clear()
	metronomeBtn.setAttribute('aria-pressed', 'false')
}

function startMetronome(context) {
	const interval = Math.max(0.015, 60 / metronomeBpm())
	let nextBeat = context.currentTime + 0.015
	const schedule = () => {
		const now = context.currentTime
		// Skip missed beats after background timer throttling.
		if (nextBeat < now) nextBeat += Math.ceil((now - nextBeat) / interval) * interval
		while (nextBeat < now + 0.1) {
			const click = schedulePracticeTone(context, nextBeat, 880, Math.min(0.045, interval), 0.16)
			metronomeClicks.add(click)
			click.addEventListener('ended', () => metronomeClicks.delete(click), { once: true })
			nextBeat += interval
		}
	}
	schedule()
	metronomeTimer = setInterval(schedule, 25)
	metronomeBtn.setAttribute('aria-pressed', 'true')
}

metronomeBtn.onclick = () => {
	if (metronomeTimer !== undefined) stopMetronome()
	else startMetronome(playback.unlockAudio())
}

pitchPipeBtn.onclick = () => {
	const context = playback.unlockAudio()
	const { midi } = openingPitch(scoreStaves())
	pitchPipeTone?.stop()
	const tone = schedulePracticeTone(context, context.currentTime, 440 * 2 ** ((midi - 69) / 12), 1.3, 0.12, 'triangle')
	pitchPipeTone = tone
	pitchPipeBtn.classList.add('active')
	tone.addEventListener('ended', () => {
		if (pitchPipeTone !== tone) return
		pitchPipeTone = undefined
		pitchPipeBtn.classList.remove('active')
	}, { once: true })
}

async function togglePlayPause() {
	if (playback.playing) {
		playRequestId++
		playback.pause()
	} else {
		if (preparingPlayback) {
			playRequestId++
			cancelLeadIn()
			return
		}
		const requestId = ++playRequestId
		preparingPlayback = true
		try {
			const data = scoreManager.getData()
			if (data !== _loadedPlaybackData) {
				await playback.load(data)
				if (requestId !== playRequestId) return
				highlighter.setNoteEvents(playback.getFilteredNoteEvents())
				_loadedPlaybackData = data
				if (_pendingSeekTime != null) playback.seek(_pendingSeekTime)
				_pendingSeekTime = null
			}
			if (playback.duration > 0 && playback.currentTime >= playback.duration - 0.01) {
				playback.seek(0)
				highlighter.seek(0)
				updateLyricLine(0)
				progressBar.value = 0
				timeLabel.textContent = formatTime(0) + ' / ' + formatTime(playback.duration)
			}
			updatePracticeLoop()
			if (practiceLoop && (playback.currentTime < practiceLoop.start || playback.currentTime >= practiceLoop.end)) {
				playback.seek(practiceLoop.start)
				highlighter.seek(practiceLoop.start)
				updateLyricLine(practiceLoop.start)
			}
			if (playback.currentTime <= 0.01 || (practiceLoop && Math.abs(playback.currentTime - practiceLoop.start) < 0.01)) {
				await playLeadIn(data, playback.currentTime, requestId)
			}
			if (requestId !== playRequestId) return
			await playback.play(() => requestId === playRequestId)
		} finally {
			preparingPlayback = false
		}
	}
}

function handlePlayToggleGesture() {
	// Must run synchronously, before any await, so iOS Safari still
	// considers this part of the tap gesture (see unlockAudio() in audio.js).
	if (!playback.playing) playback.unlockAudio()
	togglePlayPause()
}

function stopPlayback() {
	playRequestId++
	cancelLeadIn()
	_pendingSeekTime = null
	_seeking = false
	playback.stop()
	progressBar.value = 0
	timeLabel.textContent = formatTime(0) + ' / ' + formatTime(playback.duration)
	highlighter.stop()
	pianoKeyboard.clear()
	updateLyricLine(0)
}

playBtn.onclick = () => {
	const starting = !playback.playing && !preparingPlayback
	handlePlayToggleGesture()
	if (starting) setFullscreenMode(true)
}

// Spacebar play/pause — ignored while typing into an input/textarea so it
// doesn't hijack normal text entry.
document.addEventListener('keydown', (e) => {
	if (e.code !== 'Space') return
	if (['stop', 'fullscreen_stop', 'metronome', 'pitch_pipe'].includes(document.activeElement?.id)) return
	const tag = document.activeElement?.tagName
	if (tag === 'INPUT' || tag === 'TEXTAREA') return
	e.preventDefault()
	if (document.activeElement && document.activeElement !== document.body) {
		document.activeElement.blur()
	}
	handlePlayToggleGesture()
})

progressBar.addEventListener('pointerdown', () => { _seeking = true })
document.getElementById('stop').onclick = stopPlayback
document.getElementById('fullscreen_stop').onclick = stopPlayback

// Highlight mode selector
const highlightSelect = document.getElementById('highlight_mode')
if (highlightSelect) {
	highlightSelect.onchange = () => {
		highlighter.setHighlightMode(highlightSelect.value)
	}
}

// Click-to-seek: clicking on the score positions the playback cursor.
// Distinguishes clicks from drag-scrolls using a 5px movement threshold.
{
	const scoreElm = document.getElementById('score')
	let _clickX = 0, _clickY = 0
	scoreElm.addEventListener('pointerdown', (e) => {
		_clickX = e.clientX
		_clickY = e.clientY
	})
	scoreElm.addEventListener('pointerup', (e) => {
		// Ignore if mouse moved (drag-scroll, not a click)
		const dx = e.clientX - _clickX
		const dy = e.clientY - _clickY
		if (dx * dx + dy * dy > 25) return

		// Convert click position to score-space coordinates
		const canvasEl = window.canvas
		if (!canvasEl) return
		const rect = canvasEl.getBoundingClientRect()
		const zoom = getZoomLevel()
		const scoreX = (e.clientX - rect.left + scoreElm.scrollLeft) / zoom
		const scoreY = (e.clientY - rect.top + scoreElm.scrollTop) / zoom

		// Find the playback time at this position
		const time = highlighter.getTimeAtPosition(scoreX, scoreY)
		if (time == null) return

		// Seek the playback engine and update the visual cursor
		playback.seek(time)
		if (scoreManager.getData() !== _loadedPlaybackData) _pendingSeekTime = time
		highlighter.seek(time)
		updateLyricLine(time)
		timeLabel.textContent = formatTime(time) + ' / ' + formatTime(playback.duration)

		// Update progress bar position
		if (playback.duration > 0) {
			progressBar.value = time / playback.duration
		}
	})
}

// Auto-scroll toggle
const autoScrollBtn = document.getElementById('autoscroll_toggle')
if (autoScrollBtn) {
	autoScrollBtn.onclick = () => {
		const enabled = highlighter.toggleAutoScroll()
		autoScrollBtn.classList.toggle('active', enabled)
		persistViewerSettings({ autoScroll: enabled })
	}
}

// Part selector (checkboxes: 1, 2, 3, 4, 5...)
const partSelectorGroup = document.getElementById('part_selector_group')
const partsAllBtn = document.getElementById('parts_all_btn')
const partCheckboxContainer = document.getElementById('part_checkbox_container')

async function applyPartSelection() {
	if (!partCheckboxContainer) return
	const checkboxes = partCheckboxContainer.querySelectorAll('input[type="checkbox"]')
	const selected = []
	let anyUnchecked = false
	checkboxes.forEach((cb) => {
		const staffIndex = parseInt(cb.dataset.staffIndex, 10)
		const label = cb.closest('label')
		if (cb.checked) {
			selected.push(staffIndex)
			if (label) label.style.opacity = '1'
		} else {
			if (label) label.style.opacity = '0.45'
			anyUnchecked = true
		}
	})
	const mode = document.querySelector('input[name="practice_mix"]:checked')?.value || 'all'
	refreshLyricLines()
	playback.setPracticeSelection(selected, mode)
	setFocusedStaves(document.getElementById('focus_part')?.checked ? selected : null)
	const hint = document.getElementById('practice_hint')
	if (hint) hint.textContent = mode === 'minus-one' && !anyUnchecked
		? '선택 파트 제외를 쓰려면 본인 파트만 체크하세요.' : ''

	const allChecked = !anyUnchecked
	if (partsAllBtn) {
		partsAllBtn.style.color = allChecked ? 'var(--text)' : 'var(--text-dim)'
		partsAllBtn.title = allChecked ? '전체 파트 선택 해제' : '전체 파트 선택'
	}

	await playback._reloadFiltered()
	highlighter.setNoteEvents(playback.getFilteredNoteEvents())
	const scoreElm = document.getElementById('score')
	window.quickDraw?.(null, -(scoreElm?.scrollLeft || 0), -(scoreElm?.scrollTop || 0))
}

function updatePartCheckboxes(data) {
	if (!partCheckboxContainer) return
	partCheckboxContainer.innerHTML = ''
	const staves = data?.score?.staves
	if (!staves || staves.length === 0) {
		if (partSelectorGroup) partSelectorGroup.style.display = 'none'
		return
	}
	if (partSelectorGroup) partSelectorGroup.style.display = 'inline-flex'

	playback.clearSoloMute()

	for (let i = 0; i < staves.length; i++) {
		const staffNum = i + 1
		const staffName = staves[i].staff_name || staves[i].staff_label || `Staff ${staffNum}`

		const label = document.createElement('label')
		label.className = 'part-checkbox-label'
		label.title = `${staffNum}: ${staffName}`

		const cb = document.createElement('input')
		cb.type = 'checkbox'
		cb.checked = viewerSettings.selectedParts == null || viewerSettings.selectedParts.includes(i)
		cb.dataset.staffIndex = String(i)
		cb.onchange = async () => {
			await applyPartSelection()
			persistSelectedParts()
		}

		const textSpan = document.createElement('span')
		textSpan.textContent = String(staffNum)

		label.appendChild(cb)
		label.appendChild(textSpan)
		partCheckboxContainer.appendChild(label)
	}

	if (partsAllBtn) {
		partsAllBtn.style.color = 'var(--text)'
		partsAllBtn.title = '전체 파트 선택 해제'
	}
	applyPartSelection()
}

document.querySelectorAll('input[name="practice_mix"]').forEach(radio => {
	radio.addEventListener('change', () => {
		persistViewerSettings({ practiceMix: radio.value })
		applyPartSelection()
	})
})
document.getElementById('focus_part')?.addEventListener('change', event => {
	persistViewerSettings({ focusPart: event.target.checked })
	applyPartSelection()
})
for (const id of ['loop_enabled', 'loop_start', 'loop_end']) {
	document.getElementById(id)?.addEventListener('change', () => {
		persistViewerSettings({
			loopEnabled: document.getElementById('loop_enabled')?.checked ?? false,
			loopStart: Number(document.getElementById('loop_start')?.value) || 1,
			loopEnd: Number(document.getElementById('loop_end')?.value) || 1,
		})
		updatePracticeLoop()
	})
}
document.getElementById('auto_page_turn')?.addEventListener('change', event => {
	highlighter.setAutoPageTurn(event.target.checked)
	persistViewerSettings({ autoPageTurn: event.target.checked })
})
for (const [id, key] of [['count_in', 'countIn'], ['start_note', 'startNote']]) {
	document.getElementById(id)?.addEventListener('change', event => persistViewerSettings({ [key]: event.target.checked }))
}

if (partsAllBtn) {
	partsAllBtn.onclick = async () => {
		const checkboxes = partCheckboxContainer?.querySelectorAll('input[type="checkbox"]') || []
		if (checkboxes.length === 0) return
		const allChecked = Array.from(checkboxes).every(cb => cb.checked)
		const targetState = !allChecked
		checkboxes.forEach(cb => {
			cb.checked = targetState
			const label = cb.closest('label')
			if (label) label.style.opacity = targetState ? '1' : '0.45'
		})
		await applyPartSelection()
		persistSelectedParts()
	}
}

function persistSelectedParts() {
	const selectedParts = Array.from(partCheckboxContainer?.querySelectorAll('input[type="checkbox"]') || [])
		.filter(cb => cb.checked).map(cb => Number(cb.dataset.staffIndex))
	persistViewerSettings({ selectedParts })
}

// Octave shift buttons (-2 to +2 range)
let currentOctaveShift = 0
const octaveDownBtn = document.getElementById('octave_down')
const octaveUpBtn = document.getElementById('octave_up')
const octaveDisplay = document.getElementById('octave_display')

function updateOctaveUI() {
	if (octaveDisplay) {
		octaveDisplay.textContent = currentOctaveShift > 0 ? `+${currentOctaveShift}` : `${currentOctaveShift}`
	}
	playback.octaveShift = currentOctaveShift
	const notes = playback.getFilteredNoteEvents()
	if (notes && notes.length > 0) {
		highlighter.setNoteEvents(notes)
	}
}

if (octaveDownBtn) {
	octaveDownBtn.onclick = (e) => {
		if (currentOctaveShift > -2) {
			currentOctaveShift--
			updateOctaveUI()
			persistViewerSettings({ octave: currentOctaveShift })
		}
		e.currentTarget.blur()
	}
}

if (octaveUpBtn) {
	octaveUpBtn.onclick = (e) => {
		if (currentOctaveShift < 2) {
			currentOctaveShift++
			updateOctaveUI()
			persistViewerSettings({ octave: currentOctaveShift })
		}
		e.currentTarget.blur()
	}
}

// Piano keyboard toggle
const pianoToggleBtn = document.getElementById('piano_toggle')
if (pianoToggleBtn) {
	pianoToggleBtn.onclick = () => {
		const visible = pianoKeyboard.toggle()
		pianoToggleBtn.classList.toggle('active', visible)
		// Resize canvas to reclaim/release space from the keyboard area
		if (getLayoutMode() === 'wrap') {
			rerender()
		} else {
			resizeToFit()
			var scoreElm = document.getElementById('score')
			quickDraw(null, -(scoreElm?.scrollLeft || 0), -(scoreElm?.scrollTop || 0))
		}
	}
}

progressBar.addEventListener('pointerup', () => {
	_seeking = false
	const t = parseFloat(progressBar.value) * playback.duration
	playback.seek(t)
	highlighter.seek(t)
	updateLyricLine(t)
})
progressBar.addEventListener('input', () => {
	const t = parseFloat(progressBar.value) * playback.duration
	timeLabel.textContent = formatTime(t) + ' / ' + formatTime(playback.duration)
	updateLyricLine(t)
})

// Speed control
const speedSlider = document.getElementById('speed_slider')
const speedInput = document.getElementById('speed_input')

function applySpeed(val, save = true) {
	const n = parseFloat(val)
	if (!isFinite(n) || n <= 0) return
	const clamped = Math.max(0.1, Math.min(4, n))
	playback.setSpeed(clamped)
	if (metronomeTimer !== undefined) {
		stopMetronome()
		startMetronome(playback.unlockAudio())
	}
	// Keep slider and input in sync (slider max is 3, input max is 4)
	speedSlider.value = Math.min(clamped, parseFloat(speedSlider.max))
	speedInput.value = clamped
	if (save) persistViewerSettings({ speed: clamped })
	updatePracticeAudioLabels()
}

if (speedSlider) {
	speedSlider.addEventListener('input', () => applySpeed(speedSlider.value))
}

if (speedInput) {
	speedInput.addEventListener('change', () => applySpeed(speedInput.value))
}

// Volume control
const volumeSlider = document.getElementById('volume_slider')
const volumeLabel = document.getElementById('volume_label')

function applyVolume(val, save = true) {
	const n = parseFloat(val)
	if (!isFinite(n) || n < 0) return
	const clamped = Math.min(1.5, n)
	playback.setVolume(clamped)
	volumeSlider.value = clamped
	if (volumeLabel) volumeLabel.textContent = Math.round(clamped * 100) + '%'
	if (save) persistViewerSettings({ volume: clamped })
}

if (volumeSlider) {
	volumeSlider.addEventListener('input', () => applyVolume(volumeSlider.value))
}

const rerender = () => {
	try {
		setup(
			() => {
				console.log('rerender')
				let data = scoreManager.getData()
				const musicContext = new MusicContext(data, window.canvas)
				// MuseScore/MusicXML-parsed data has timing/pitch already resolved — skip interpret
				if (data._source !== 'musescore' && data._source !== 'musicxml') {
					interpret(musicContext)
				}
				score(musicContext)
				window.__renderComplete = { ts: Date.now(), file: window.__currentFile }

				// Update highlighter with new layout positions
				highlighter.setScore(data)
				lyricNotes = buildNoteEvents(data).notes
				refreshLyricLines()
				updatePracticeTimeline(data)
				updatePracticeAudioLabels()
			},
			null,
			(canvas) => {
				console.log('ok')
				var score_div = document.getElementById('score')
				var invisible_canvas = document.getElementById('invisible_canvas')

				score_div.insertBefore(canvas, invisible_canvas)
				resizeToFit()
			}
		)
	} catch (error) {
		console.error('Rendering failed:', error)
		showFileError(error, window.__currentFile, !isMusicXMLFile(window._lastPayload, window.__currentFile) && !isMidiFile(window._lastPayload))
	}
}

function updateScoreInfoBanner(info, filename) {
	const iconEl = document.getElementById('score_info_icon')
	const titleEl = document.getElementById('score_info_title')
	const authorEl = document.getElementById('score_info_author')
	const dividerEl = document.getElementById('score_info_divider')
	const title = info?.title?.trim() || filename?.trim() || ''
	const author = info?.author?.trim() || ''
	titleEl.textContent = title || (author ? '(제목 없음)' : '')
	authorEl.textContent = author
	iconEl.hidden = titleEl.hidden = !titleEl.textContent
	dividerEl.hidden = authorEl.hidden = !author
}

function setDataAndRender(_data, filename) {
	playRequestId++
	cancelLeadIn()
	stopMetronome()
	pitchPipeTone?.stop()
	pitchPipeTone = undefined
	pitchPipeBtn.classList.remove('active')
	// Stop existing playback & clear keyboard when loading a new score
	if (playback) {
		playback.stop()
		highlighter.stop()
		pianoKeyboard.clear()
		if (progressBar) progressBar.value = 0
		if (timeLabel) timeLabel.textContent = formatTime(0) + ' / ' + formatTime(0)
	}

	// Adapt default font size for multi-staff scores or explicit StaffSize in PgSetup
	const pgStaffSize = parseInt(_data?.score?.PgSetup?.StaffSize, 10)
	if (pgStaffSize && pgStaffSize <= 16) {
		setFontSize(18)
	} else if (_data?.score?.staves?.length >= 5) {
		setFontSize(18)
	}

	scoreManager.setData(_data)
	updatePracticeAudioLabels()
	lyricNotes = []
	refreshLyricLines()
	updatePartCheckboxes(_data)
	updateScoreInfoBanner(_data?.info, filename)
	rerender()
	// New score — force the next play to (re)load it instead of resuming
	// stale scheduler state from whatever was loaded before.
	_loadedPlaybackData = null
	_pendingSeekTime = null
	highlighter.stop()
}

let loadGeneration = 0
function showFileError(error, filename, canRetry = false) {
	const panel = document.getElementById('file_error')
	const message = document.getElementById('file_error_text')
	const retry = document.getElementById('retry_parser')
	if (!panel || !message) return
	message.textContent = `${filename || '파일'}을 열 수 없습니다: ${error?.message || error}`
	if (retry) retry.hidden = !canRetry
	panel.style.display = 'flex'
	if (document.body.classList.contains('fullscreen-mode')) setFullscreenMode(false)
}

function clearFileError() {
	const panel = document.getElementById('file_error')
	if (panel) panel.style.display = 'none'
}

function processData(payload, filename) {
	const currentLoad = ++loadGeneration
	try {
		clearFileError()
		window._lastPayload = payload
		window.__currentFile = filename || '(unknown)'
		window.__renderComplete = null

		// Detect MusicXML files (.musicxml / .mxl / .xml)
		if (isMusicXMLFile(payload, filename)) {
			console.log('Detected MusicXML file:', filename)
			parseMusicXML(payload, filename).then(data => {
				if (currentLoad !== loadGeneration) return
				console.log('MusicXML parsed:', data)
				setDataAndRender(data, filename)
			}).catch(error => {
				if (currentLoad !== loadGeneration) return
				console.error('Failed to parse MusicXML file:', error)
				showFileError(error, filename)
			})
			return
		}

		var data
		if (isMidiFile(payload)) {
			data = decodeMidiArrayBuffer(payload, filename)
		} else {
			data = decodeNwcArrayBuffer(payload)
		}
		setDataAndRender(data, filename)
	} catch (error) {
		console.error('Failed to process file:', error)
		// Log the full stack so the root cause is visible in DevTools, then
		// surface a user-readable message.  We deliberately do NOT catch errors
		// from rerender() here — those are caught inside rerender() itself.
		showFileError(error, filename, !isMidiFile(payload) && !isMusicXMLFile(payload, filename))
	}
}


window.rerender = rerender
window.processData = processData
window.showFileError = showFileError
window.setDataAndRender = setDataAndRender
window.playback = playback
window.highlighter = highlighter

const PARSER_STORAGE_KEY = 'nwc_use_new_parser'

function updateParserButton() {
	const btn = document.getElementById('parser_toggle')
	if (btn) btn.textContent = getUseNewParser() ? '새 파서' : '기존 파서'
}

function toggleParser() {
	const next = !getUseNewParser()
	setUseNewParser(next)
	localStorage.setItem(PARSER_STORAGE_KEY, next)
	updateParserButton()
	if (window._lastPayload) {
		processData(window._lastPayload, window.__currentFile)
	}
}

const parserBtn = document.getElementById('parser_toggle')
if (parserBtn) parserBtn.onclick = toggleParser
document.getElementById('retry_parser')?.addEventListener('click', toggleParser)
document.getElementById('dismiss_file_error')?.addEventListener('click', clearFileError)

// Restore persisted parser preference — defaults to 새 파서 (the robust
// lib/nwc2xml parser) unless the user has explicitly switched before.
const storedParser = localStorage.getItem(PARSER_STORAGE_KEY)
if (storedParser !== null) {
	setUseNewParser(storedParser === 'true')
} else {
	setUseNewParser(true)
}
updateParserButton()

// ---- Layout mode (segmented button group) ----

const LAYOUT_STORAGE_KEY = 'nwc_layout_mode'
const ORIENTATION_STORAGE_KEY = 'nwc_page_orientation'

function updateLayoutUI() {
	const mode = getLayoutMode()

	// Update segmented button group active state
	const group = document.getElementById('layout_group')
	if (group) {
		for (const btn of group.querySelectorAll('button')) {
			btn.classList.toggle('active', btn.dataset.mode === mode)
		}
	}

	// Show/hide page-only controls
	const orientGroup = document.getElementById('orientation_group')
	const pageViewModeEl = document.getElementById('page_view_mode')
	const isPage = mode === 'page'
	if (orientGroup) orientGroup.style.display = isPage ? 'inline-flex' : 'none'
	if (pageViewModeEl) pageViewModeEl.style.display = isPage ? 'inline' : 'none'
	const exportPdfBtn = document.getElementById('export_pdf')
	if (exportPdfBtn) exportPdfBtn.style.display = isPage ? 'inline' : 'none'

	// Toggle background for page mode (gray canvas background)
	const scoreDiv = document.getElementById('score')
	const canvasEl = window.canvas
	if (mode === 'page') {
		if (scoreDiv) scoreDiv.style.background = '#888'
		if (canvasEl) canvasEl.style.background = 'transparent'
	} else {
		if (scoreDiv) scoreDiv.style.background = ''
		if (canvasEl) canvasEl.style.background = '#fff'
	}
}

// Layout button group click handler
const layoutGroup = document.getElementById('layout_group')
if (layoutGroup) {
	layoutGroup.addEventListener('click', (e) => {
		const btn = e.target.closest('button')
		if (!btn || !btn.dataset.mode) return
		setLayoutMode(btn.dataset.mode)
		localStorage.setItem(LAYOUT_STORAGE_KEY, btn.dataset.mode)
		updateLayoutUI()
		rerender()
	})
}

// Orientation button group click handler
const orientGroup = document.getElementById('orientation_group')
if (orientGroup) {
	orientGroup.addEventListener('click', (e) => {
		const btn = e.target.closest('button')
		if (!btn || !btn.dataset.orient) return
		setPageOrientation(btn.dataset.orient)
		localStorage.setItem(ORIENTATION_STORAGE_KEY, btn.dataset.orient)
		for (const b of orientGroup.querySelectorAll('button')) {
			b.classList.toggle('active', b === btn)
		}
		if (getLayoutMode() === 'page') rerender()
	})
}

// ---------------------------------------------------------------------------
// Page View Mode (vertical, single-page, two-up, horizontal)
// ---------------------------------------------------------------------------

const PAGE_VIEW_STORAGE_KEY = 'nwc_page_view_mode'

// Current page index for single-page mode
let currentPageIdx = 0

// Page view mode selector
const pageViewModeSelect = document.getElementById('page_view_mode')
if (pageViewModeSelect) {
	pageViewModeSelect.onchange = function () {
		setPageViewMode(pageViewModeSelect.value)
		localStorage.setItem(PAGE_VIEW_STORAGE_KEY, pageViewModeSelect.value)
		currentPageIdx = 0
		if (getLayoutMode() === 'page') rerender()
	}
}

function scrollToPage(pageIdx) {
	const pg = window._pageGeometry
	if (!pg || !pg.pagePositions || pageIdx < 0 || pageIdx >= pg.pageCount) return
	currentPageIdx = pageIdx
	const pos = pg.pagePositions[pageIdx]
	const zoom = getZoomLevel()
	const scoreElm = document.getElementById('score')
	if (scoreElm) {
		// Center the page in the viewport
		const pageVirtualHeight = pg.pageHeight + pg.interPageGap
		scoreElm.scrollTop = (pos.y - pg.interPageGap / 2) * zoom
		scoreElm.scrollLeft = 0
		quickDraw(null, -scoreElm.scrollLeft, -scoreElm.scrollTop)
	}
}

// In full view, a deliberate horizontal touch swipe flips a page.
// Preserve ordinary scrolling when the zoomed page overflows horizontally.
{
	const scoreElm = document.getElementById('score')
	let touchStart = null
	scoreElm?.addEventListener('touchstart', event => {
		const touch = event.changedTouches[0]
		touchStart = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
	})
	scoreElm?.addEventListener('touchend', event => {
		if (!touchStart || !event.changedTouches[0]) return
		const { x, y } = touchStart
		touchStart = null
		if (!document.body.classList.contains('fullscreen-mode') || getLayoutMode() !== 'page' || getPageViewMode() !== 'single-page') return
		const touch = event.changedTouches[0]
		const direction = swipePageDirection(touch.clientX - x, touch.clientY - y, scoreElm.scrollWidth > scoreElm.clientWidth + 8)
		if (direction) scrollToPage(currentPageIdx + direction)
	})
	scoreElm?.addEventListener('touchcancel', () => { touchStart = null })
}


// ---------------------------------------------------------------------------
// PDF export (page layout mode only)
// ---------------------------------------------------------------------------

// Renders each page directly from the recorded draw commands (window.drawing)
// onto its own offscreen canvas, bypassing quickDraw's viewport culling (which
// reads #score's live scroll position and would otherwise skip every page not
// currently on screen). See Drawing.draw()'s `window.__pdfExportViewport` check.
async function exportPdf() {
	const pg = window._pageGeometry
	if (getLayoutMode() !== 'page' || !pg || !pg.pagePositions?.length || !window.drawing) {
		alert('PDF로 저장하려면 레이아웃을 "페이지" 모드로 전환한 뒤 다시 시도해주세요.')
		return
	}

	const btn = document.getElementById('export_pdf')
	const label = btn?.querySelector('.button-label')
	const originalLabel = label?.textContent
	if (btn) {
		btn.disabled = true
		if (label) label.textContent = '내보내는 중…'
	}

	try {
		const { jsPDF } = window.jspdf
		const pxToMm = 25.4 / 96
		const widthMm = pg.pageWidth * pxToMm
		const heightMm = pg.pageHeight * pxToMm
		const orientation = getPageOrientation() === 'landscape' ? 'landscape' : 'portrait'
		const pdf = new jsPDF({ orientation, unit: 'mm', format: [widthMm, heightMm], compress: true })

		const scale = 2  // render at 2x page resolution for crisp text/lines
		for (let i = 0; i < pg.pageCount; i++) {
			const pos = pg.pagePositions[i]
			const off = document.createElement('canvas')
			off.width = Math.round(pg.pageWidth * scale)
			off.height = Math.round(pg.pageHeight * scale)
			const octx = off.getContext('2d')
			octx.scale(scale, scale)
			octx.fillStyle = '#ffffff'
			octx.fillRect(0, 0, pg.pageWidth, pg.pageHeight)
			octx.save()
			octx.translate(-pos.x, -pos.y)
			window.__pdfExportViewport = { left: pos.x, top: pos.y, width: pg.pageWidth, height: pg.pageHeight }
			window.drawing.draw(octx)
			window.__pdfExportViewport = null
			octx.restore()

			if (i > 0) pdf.addPage([widthMm, heightMm], orientation)
			pdf.addImage(off.toDataURL('image/png'), 'PNG', 0, 0, widthMm, heightMm)
		}

		const base = (window.__currentFile || 'score').replace(/\.[^./]+$/, '')
		pdf.save(`${base}.pdf`)
	} catch (error) {
		console.error('PDF export failed:', error)
		alert(`PDF로 내보내는 중 오류가 발생했습니다: ${error.message}`)
	} finally {
		window.__pdfExportViewport = null
		if (btn) {
			btn.disabled = false
			if (label) label.textContent = originalLabel
		}
	}
}
window.exportPdf = exportPdf

const exportPdfBtn = document.getElementById('export_pdf')
if (exportPdfBtn) exportPdfBtn.onclick = exportPdf

// Track current page from scroll position in all page view modes
;(function initPageScrollTracking() {
	const scoreElm = document.getElementById('score')
	if (!scoreElm) return

	let trackPending = false
	scoreElm.addEventListener('scroll', () => {
		if (getLayoutMode() !== 'page') return
		if (trackPending) return
		trackPending = true
		requestAnimationFrame(() => {
			trackPending = false
			updateCurrentPageFromScroll()
		})
	})
})()

/**
 * Determine which page is currently most visible and update the nav UI.
 */
function updateCurrentPageFromScroll() {
	const pg = window._pageGeometry
	if (!pg || !pg.pagePositions) return
	const scoreElm = document.getElementById('score')
	if (!scoreElm) return

	const zoom = getZoomLevel()
	const viewMode = getPageViewMode()

	// Compute viewport center in score-space
	let viewCenterX, viewCenterY
	if (viewMode === 'horizontal') {
		viewCenterX = (scoreElm.scrollLeft + scoreElm.clientWidth / 2) / zoom
		viewCenterY = pg.pagePositions[0]?.y + pg.pageHeight / 2 || 0
	} else {
		viewCenterX = pg.pagePositions[0]?.x + pg.pageWidth / 2 || 0
		viewCenterY = (scoreElm.scrollTop + scoreElm.clientHeight / 2) / zoom
	}

	// Find the page whose center is closest to viewport center
	let closestPage = 0
	let closestDist = Infinity
	for (let i = 0; i < pg.pageCount; i++) {
		const pos = pg.pagePositions[i]
		const pageCenterX = pos.x + pg.pageWidth / 2
		const pageCenterY = pos.y + pg.pageHeight / 2
		const dx = pageCenterX - viewCenterX
		const dy = pageCenterY - viewCenterY
		const dist = dx * dx + dy * dy
		if (dist < closestDist) {
			closestDist = dist
			closestPage = i
		}
	}

	if (closestPage !== currentPageIdx) {
		currentPageIdx = closestPage
	}
}

// ---------------------------------------------------------------------------
// Zoom Fit Mode (width / height / lyrics)
// ---------------------------------------------------------------------------

const ZOOM_FIT_STORAGE_KEY = 'nwc_zoom_fit'

/** Calculate and apply zoom to fit width or height. */
function applyZoomFit() {
	const scoreElm = document.getElementById('score')
	if (!scoreElm || typeof maxCanvasWidth === 'undefined') return

	resizeToFit()

	const mode = getZoomFitMode()
	if (mode === 'none') return

	const viewportW = scoreElm.clientWidth - 20
	const viewportH = scoreElm.clientHeight - 20
	let newZoom

	if (mode === 'width') {
		newZoom = viewportW / maxCanvasWidth
	} else if (mode === 'height') {
		newZoom = viewportH / maxCanvasHeight
	} else if (mode === 'lyrics') {
		newZoom = viewportW / maxCanvasWidth
	}

	if (newZoom) {
		if (window.applyZoom) window.applyZoom(newZoom)
		else setZoomLevel(newZoom)
	}
}

function updateFitButtonsUI() {
	const mode = getZoomFitMode()
	const fitW = document.getElementById('fit_width_btn')
	const fitH = document.getElementById('fit_height_btn')
	const fitLyrics = document.getElementById('fit_lyrics_btn')
	if (fitW) fitW.classList.toggle('active', mode === 'width')
	if (fitH) fitH.classList.toggle('active', mode === 'height')
	if (fitLyrics) fitLyrics.classList.toggle('active', mode === 'lyrics')
	document.body.classList.toggle('lyrics-mode', mode === 'lyrics')
	updateLyricLine(playback.currentTime)
}

for (const [id, mode] of [['fit_width_btn', 'width'], ['fit_height_btn', 'height'], ['fit_lyrics_btn', 'lyrics']]) {
	const button = document.getElementById(id)
	if (button) button.onclick = () => {
		setZoomFitMode(mode)
		localStorage.setItem(ZOOM_FIT_STORAGE_KEY, mode)
		updateFitButtonsUI()
		applyZoomFit()
	}
}

// Apply fit mode after each render
;(function hookZoomFit() {
	let lastRenderTs = 0
	const checkRender = () => {
		if (window.__renderComplete && window.__renderComplete.ts !== lastRenderTs) {
			lastRenderTs = window.__renderComplete.ts
			if (getZoomFitMode() !== 'none') {
				requestAnimationFrame(() => applyZoomFit())
			}
		}
		requestAnimationFrame(checkRender)
	}
	requestAnimationFrame(checkRender)
})()

// Restore persisted preferences
const storedLayout = localStorage.getItem(LAYOUT_STORAGE_KEY)
if (storedLayout === 'wrap' || storedLayout === 'scroll' || storedLayout === 'page') {
	setLayoutMode(storedLayout)
}
const storedOrientation = localStorage.getItem(ORIENTATION_STORAGE_KEY)
if (storedOrientation === 'portrait' || storedOrientation === 'landscape') {
	setPageOrientation(storedOrientation)
}
if (orientGroup) {
	for (const btn of orientGroup.querySelectorAll('button')) {
		btn.classList.toggle('active', btn.dataset.orient === getPageOrientation())
	}
}
const storedPageView = localStorage.getItem(PAGE_VIEW_STORAGE_KEY)
if (storedPageView) {
	setPageViewMode(storedPageView)
	if (pageViewModeSelect) pageViewModeSelect.value = storedPageView
}
const storedZoomFit = localStorage.getItem(ZOOM_FIT_STORAGE_KEY)
if (storedZoomFit === 'width' || storedZoomFit === 'height' || storedZoomFit === 'lyrics') {
	setZoomFitMode(storedZoomFit)
} else {
	setZoomFitMode('width')
}
updateFitButtonsUI()
updateLayoutUI()

// ---- Size buttons ----

const sizeDownBtn = document.getElementById('size_down')
const sizeUpBtn = document.getElementById('size_up')
if (sizeDownBtn) sizeDownBtn.onclick = () => { setFontSize(getFontSize() - 4); rerender() }
if (sizeUpBtn) sizeUpBtn.onclick = () => { setFontSize(getFontSize() + 4); rerender() }

// ---- Full view (score only, everything else hidden) ----

const fullscreenToggleBtn = document.getElementById('fullscreen_toggle')
const fullscreenExitBtn = document.getElementById('fullscreen_exit')

function setFullscreenMode(on) {
	document.body.classList.toggle('fullscreen-mode', on)
	requestAnimationFrame(() => {
		resizeToFit()
		if (getLayoutMode() === 'wrap') {
			rerender()
		} else if (getZoomFitMode() !== 'none') {
			applyZoomFit()
		} else {
			var scoreElm = document.getElementById('score')
			quickDraw(null, -(scoreElm?.scrollLeft || 0), -(scoreElm?.scrollTop || 0))
		}
	})
}

if (fullscreenToggleBtn) fullscreenToggleBtn.onclick = () => setFullscreenMode(true)
if (fullscreenExitBtn) fullscreenExitBtn.onclick = () => setFullscreenMode(false)
if (fullscreenPlayBtn) fullscreenPlayBtn.onclick = handlePlayToggleGesture

// ---- Menu simplify (the primary actions stay in place) ----

const menuToggleBtn = document.getElementById('menu_toggle')

function updateMenuToggle() {
	if (!menuToggleBtn) return
	const simple = document.body.classList.contains('menu-simple')
	menuToggleBtn.ariaExpanded = String(!simple)
	menuToggleBtn.ariaLabel = simple ? '연습 설정 보기' : '연습 설정 닫기'
	menuToggleBtn.title = menuToggleBtn.ariaLabel
}

function setMenuSimple(on) {
	document.body.classList.toggle('menu-simple', on)
	persistViewerSettings({ menuSimple: on })
	updateMenuToggle()
	requestAnimationFrame(() => {
		resizeToFit()
		if (getLayoutMode() === 'wrap') {
			rerender()
		} else if (getZoomFitMode() !== 'none') {
			applyZoomFit()
		} else {
			var scoreElm = document.getElementById('score')
			quickDraw(null, -(scoreElm?.scrollLeft || 0), -(scoreElm?.scrollTop || 0))
		}
	})
}

if (menuToggleBtn) menuToggleBtn.onclick = () => setMenuSimple(!document.body.classList.contains('menu-simple'))
updateMenuToggle()

document.addEventListener('keydown', (e) => {
	if (e.key !== 'Escape') return
	if (document.body.classList.contains('fullscreen-mode')) setFullscreenMode(false)
})

// ---- Spacing density slider ----

const DENSITY_STORAGE_KEY = 'nwc_spring_density'
const densitySlider = document.getElementById('density_slider')
const densityLabel = document.getElementById('density_label')

function updateDensityUI() {
	var val = getSpringDensity()
	if (densitySlider) densitySlider.value = val
	if (densityLabel) densityLabel.textContent = val.toFixed(2)
}

if (densitySlider) {
	densitySlider.oninput = function () {
		var val = parseFloat(densitySlider.value)
		setSpringDensity(val)
		localStorage.setItem(DENSITY_STORAGE_KEY, val)
		updateDensityUI()
		rerender()
	}
}

var storedDensity = localStorage.getItem(DENSITY_STORAGE_KEY)
if (storedDensity !== null) setSpringDensity(parseFloat(storedDensity))
updateDensityUI()

// ---- Rod-spring balance slider ----

const ROD_SPRING_STORAGE_KEY = 'nwc_rod_spring_balance'
const rodSpringSlider = document.getElementById('rod_spring_slider')
const rodSpringLabel = document.getElementById('rod_spring_label')

function updateRodSpringUI() {
	var val = getRodSpringBalance()
	if (rodSpringSlider) rodSpringSlider.value = val
	if (rodSpringLabel) rodSpringLabel.textContent = val.toFixed(2)
}

if (rodSpringSlider) {
	rodSpringSlider.oninput = function () {
		var val = parseFloat(rodSpringSlider.value)
		setRodSpringBalance(val)
		localStorage.setItem(ROD_SPRING_STORAGE_KEY, val)
		updateRodSpringUI()
		rerender()
	}
}

var storedRodSpring = localStorage.getItem(ROD_SPRING_STORAGE_KEY)
if (storedRodSpring !== null) setRodSpringBalance(parseFloat(storedRodSpring))
updateRodSpringUI()

// ---- Duration proportionality slider (visual ↔ timing) ----

const PROP_STORAGE_KEY = 'nwc_duration_proportionality'
const propSlider = document.getElementById('proportionality_slider')
const propLabel = document.getElementById('proportionality_label')

function updateProportionalityUI() {
	var val = getDurationProportionality()
	if (propSlider) propSlider.value = val
	if (propLabel) propLabel.textContent = val.toFixed(2)
}

if (propSlider) {
	propSlider.oninput = function () {
		var val = parseFloat(propSlider.value)
		setDurationProportionality(val)
		localStorage.setItem(PROP_STORAGE_KEY, val)
		updateProportionalityUI()
		rerender()
	}
}

var storedProp = localStorage.getItem(PROP_STORAGE_KEY)
if (storedProp !== null) setDurationProportionality(parseFloat(storedProp))
updateProportionalityUI()

function restoreViewerSettings() {
	if (viewerSettings.speed != null) applySpeed(viewerSettings.speed, false)
	if (viewerSettings.volume != null) applyVolume(viewerSettings.volume, false)
	if (viewerSettings.octave != null) {
		currentOctaveShift = viewerSettings.octave
		updateOctaveUI()
	}
	if (viewerSettings.autoScroll === false && highlighter.autoScrollEnabled) {
		highlighter.toggleAutoScroll()
		autoScrollBtn?.classList.toggle('active', false)
	}
	for (const [id, key] of [
		['loop_enabled', 'loopEnabled'], ['count_in', 'countIn'], ['start_note', 'startNote'],
		['focus_part', 'focusPart'], ['auto_page_turn', 'autoPageTurn'],
	]) {
		const input = document.getElementById(id)
		if (input && viewerSettings[key] != null) input.checked = viewerSettings[key]
	}
	for (const [id, key] of [['loop_start', 'loopStart'], ['loop_end', 'loopEnd']]) {
		const input = document.getElementById(id)
		if (input && viewerSettings[key] != null) input.value = viewerSettings[key]
	}
	if (viewerSettings.practiceMix) {
		const radio = document.querySelector(`input[name="practice_mix"][value="${viewerSettings.practiceMix}"]`)
		if (radio) radio.checked = true
	}
	if (viewerSettings.autoPageTurn != null) highlighter.setAutoPageTurn(viewerSettings.autoPageTurn)
	if (viewerSettings.menuSimple != null) {
		document.body.classList.toggle('menu-simple', viewerSettings.menuSimple)
		updateMenuToggle()
	}
}

// ---- Initial score: a file handed off from the converter page, or blank ----

restoreViewerSettings()
initSampleScores((payload, filename) => {
	playback.stop()
	pianoKeyboard.clear()
	processData(payload, filename)
})

if (!loadPendingFile()) {
	setDataAndRender(blank)
}
