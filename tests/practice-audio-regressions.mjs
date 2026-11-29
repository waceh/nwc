import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import os from 'node:os'
import path from 'node:path'

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'nwc-practice-audio-'))
fs.cpSync(new URL('../viewer/src/practice.js', import.meta.url), path.join(temp, 'practice.js'))
fs.writeFileSync(path.join(temp, 'package.json'), '{"type":"module"}')
const { mixPracticeNotes } = await import(pathToFileURL(path.join(temp, 'practice.js')))
const audio = fs.readFileSync(new URL('../viewer/src/audio.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/export /g, '').replace(/import\.meta\.url/g, '"file:///test/audio.js"')
const context = { mixPracticeNotes, console, URL, SoundFontEngine: class {
  constructor(options) { this.backend = options.backend }
} }
vm.createContext(context)
vm.runInContext(audio + '\nthis.Controller = PlaybackController', context)

test('pitch pipe uses the opening tonic, including explicitly marked minor keys', () => {
  const resolve = (...tokens) => context.openingPitch([{ tokens }])
  const key = (key, extras = {}) => ({ type: 'KeySignature', key, ...extras })
  assert.equal(resolve(key('G', { tickValue: 1 })).midi, 60)
  assert.equal(resolve(key('Bb')).name, 'B♭')
  assert.equal(resolve(key('C', { tonic: 'A' })).midi, 69)
  assert.equal(resolve(key('A', { mode: 'minor' })).name, 'F♯')
  assert.equal(resolve(key('Eb', { mode: 'minor' })).midi, 60)
})

test('toolbar metronome schedules quarter beats at the selected playback speed', () => {
  const main = fs.readFileSync(new URL('../viewer/src/main.js', import.meta.url), 'utf8')
  const clock = { currentTime: 0 }
  const scheduled = []
  let tick
  let running
  const metronomeBtn = { setAttribute(_name, value) { running = value === 'true' } }
  const ui = {
    metronomeBtn, pitchPipeBtn: {},
    playback: { speed: 0.5, unlockAudio: () => clock },
    scoreManager: { getData: () => ({ score: { staves: [{ tokens: [
      { type: 'Tempo', duration: 90, beatDuration: 0.5 },
    ] }] } }) },
    buildTempoMap: context.buildTempoMap,
    schedulePracticeTone(_context, start) {
      const click = { start, stopped: false, stop() { this.stopped = true }, addEventListener() {} }
      scheduled.push(click)
      return click
    },
    setInterval(callback) { tick = callback; return 1 },
    clearInterval() { tick = undefined },
  }
  vm.runInNewContext(main.slice(main.indexOf('let metronomeTimer'), main.indexOf('async function togglePlayPause')), ui)
  metronomeBtn.onclick()
  clock.currentTime = 0.65
  tick()
  assert.equal(running, true)
  assert.equal(scheduled.length, 2)
  assert.ok(Math.abs(scheduled[1].start - scheduled[0].start - 60 / 90) < 1e-9)
  metronomeBtn.onclick()
  assert.equal(running, false)
  assert.equal(tick, undefined)
  assert.ok(scheduled.every(click => click.stopped))
})

test('the deployed viewer uses the bundled piano without requesting a missing SF2', async () => {
  const controller = new context.Controller()
  let requests = 0
  controller._engine = { loadSoundFont: async () => { requests++ }, setBackend() {} }
  await controller._loadSoundfont()
  assert.equal(requests, 0)
  assert.equal(controller._soundfontAttempted, true)
  assert.equal(controller._createEngine().backend, 'wavetable')
})

test('a stop during audio resume prevents the pending playback from starting', async () => {
  const controller = new context.Controller()
  let resume
  let started = false
  let stopped = false
  let resumeStarted
  const resuming = new Promise(resolve => { resumeStarted = resolve })
  controller._ensureInit = async () => {}
  controller._engine = {
    resume: () => new Promise(resolve => {
      resume = resolve
      resumeStarted()
    }),
  }
  controller._scheduler = {
    play() { started = true },
    stop() { stopped = true },
  }
  const pending = controller.play(() => !stopped)
  await resuming
  controller.stop()
  resume()
  await pending
  assert.equal(started, false)
})

test('changing the rehearsal mix keeps the playback clock while replacing notes', async () => {
  const controller = new context.Controller()
  const notes = [{ staffIndex: 0, velocity: 0.8 }, { staffIndex: 1, velocity: 0.8 }]
  controller._allNotes = notes
  const calls = []
  controller._scheduler = {
    playing: true, currentTime: 12,
    load({ notes }) { calls.push(['load', notes]) },
    seek(time) { calls.push(['seek', time]) },
    play() { calls.push(['play']) },
  }
  controller.setPracticeSelection([1], 'guide')
  await controller._reloadFiltered()
  assert.deepEqual(calls.map(call => call[0]), ['load', 'seek', 'play'])
  assert.equal(calls[0][1][0].velocity, 0.2)
  assert.equal(calls[0][1][1].velocity, 0.8)
  assert.equal(calls[1][1], 12)
})
