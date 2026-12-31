// Shows a game of arcade/phone.blood in a browser, for fingers or for a mouse and keys. ?pong, ?breakout and ?invaders are the other games, and ?race starts at the race.
const name = ['pong', 'breakout', 'invaders'].find(n => location.search === '?' + n) ?? 'pongout'
const el = id => document.getElementById(id)
const [canvas, over, what, go, keys, menu, pause] = ['screen', 'over', 'what', 'go', 'keys', 'menu', 'pause'].map(el)
// In the order of BUTTONS in arcade/phone.blood.
const pads = ['fire', 'roll', 'blast', 'burst', 'heal'].map(el)

const { instance } = await WebAssembly.instantiateStreaming(fetch(name + '.wasm?v=067d934fa2'))
const wasm = instance.exports
wasm.__wasm_call_ctors?.()

/** Room in the game's memory, which moves when that grows. */
function room(Kind, count) {
  const at = wasm.blood_alloc(count * Kind.BYTES_PER_ELEMENT, 16) >>> 0
  if (!at) throw Error('Out of memory')
  return { at, count, view: n => new Kind(wasm.memory.buffer, at, n), free: () => wasm.blood_free(at, count * Kind.BYTES_PER_ELEMENT) }
}

const phone = wasm.phone_open()
const heard = room(Float32Array, 5 * 256)
const said = room(Uint8Array, 256)
let tris = room(Float32Array, 16 * 4096)

// Drawing. Triangles come as ui.engine.TriInst: 64 bytes, with corners in points and linear colors, which are
// blended as on the Mac: in linear light, and turned into sRGB at the end.

const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' })
function program(vertex, fragment) {
  const p = gl.createProgram()
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const s = gl.createShader(kind)
    gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + text)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  return p
}
let shapes, finish, size, buffer, corners, target, smooth, flat, texture
function prepare() {
  shapes = program(`
    layout(location=0) in vec2 a; layout(location=1) in vec2 b; layout(location=2) in vec2 c; layout(location=3) in vec4 ink;
    uniform vec2 size; out vec4 color;
    void main() {
      vec2 at = gl_VertexID == 0 ? a : gl_VertexID == 1 ? b : c;
      color = ink;
      gl_Position = vec4(at.x / size.x * 2.0 - 1.0, 1.0 - at.y / size.y * 2.0, 0, 1);
    }`, 'in vec4 color; out vec4 o; void main() { o = color; }')
  finish = program('out vec2 at; void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; gl_Position = vec4(at * 2.0 - 1.0, 0, 1); }', `
    in vec2 at; uniform sampler2D image; out vec4 o;
    void main() {
      vec3 c = texture(image, at).rgb;
      o = vec4(mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)), 1);
    }`)
  size = gl.getUniformLocation(shapes, 'size')
  buffer = gl.createBuffer()
  corners = gl.createVertexArray()
  gl.bindVertexArray(corners)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  for (const [i, count, kind, from] of [[0, 2, gl.FLOAT, 0], [1, 2, gl.FLOAT, 8], [2, 2, gl.FLOAT, 16], [3, 4, gl.HALF_FLOAT, 24]]) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, count, kind, false, 64, from)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  smooth = gl.createFramebuffer()
  flat = gl.createFramebuffer()
  target = texture = null
  canvas.width = 0
}
function resize() {
  const scale = Math.min(devicePixelRatio, 2)
  const [w, h] = [Math.round(innerWidth * scale), Math.round(innerHeight * scale)]
  if (canvas.width === w && canvas.height === h) return
  canvas.width = w
  canvas.height = h
  gl.deleteRenderbuffer(target)
  gl.deleteTexture(texture)
  target = gl.createRenderbuffer()
  gl.bindRenderbuffer(gl.RENDERBUFFER, target)
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, gl.SRGB8_ALPHA8, w, h)
  gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, target)
  texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.SRGB8_ALPHA8, w, h)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.bindFramebuffer(gl.FRAMEBUFFER, flat)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
}
function draw(count) {
  if (gl.isContextLost()) return
  resize()
  const [w, h] = [canvas.width, canvas.height]
  gl.viewport(0, 0, w, h)
  gl.bindFramebuffer(gl.FRAMEBUFFER, smooth)
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(shapes)
  gl.uniform2f(size, innerWidth, innerHeight)
  gl.bindVertexArray(corners)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, tris.view(count * 16), gl.STREAM_DRAW)
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, count)
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, smooth)
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat)
  gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0])
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.useProgram(finish)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
}
canvas.addEventListener('webglcontextlost', e => e.preventDefault())
canvas.addEventListener('webglcontextrestored', prepare)
prepare()

// Sound, mixed as arcade/mac/sound.c does it.

const audio = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 })
const sounds = []
{
  const samples = room(Float32Array, 48000 * 6)
  for (let id = 0, n; (n = wasm.phone_sound(id, samples.at, samples.count)); id++) {
    const sound = audio.createBuffer(1, n, 48000)
    sound.copyToChannel(samples.view(n), 0)
    sounds.push({ sound, last: -1, playing: new Set() })
  }
  samples.free()
}
// Many at once get denser and not louder. A shaper takes from -1 to 1, so what goes in is made smaller.
const loud = new GainNode(audio, { gain: 1 / 8 })
const curve = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh((i / 2048 - 1) * 8))
loud.connect(new WaveShaperNode(audio, { curve })).connect(audio.destination)
function play(id, gain, pitch, pan, stops) {
  const s = sounds[id]
  const now = audio.currentTime
  if (!s || audio.state !== 'running') return
  if (stops) {
    for (const v of s.playing) { v.volume.gain.setTargetAtTime(0, now, 0.004); v.source.stop(now + 0.03) }
    return
  }
  // The same sound twice at almost the same time is one.
  if (now - s.last < 0.023) return
  s.last = now
  const source = new AudioBufferSourceNode(audio, { buffer: s.sound, playbackRate: pitch })
  const volume = new GainNode(audio, { gain })
  const v = { source, volume }
  source.connect(volume).connect(new StereoPannerNode(audio, { pan })).connect(loud)
  s.playing.add(v)
  source.onended = () => s.playing.delete(v)
  source.start()
}

// The game.

const [START, RESUME, PAUSE, MENU] = [0, 1, 2, 3]
const [TITLE, PLAYS, PAUSED, ENDED] = [0, 1, 2, 3]
const ask = which => wasm.phone_ask(phone, which, performance.now())
let shown = -1
// Whether the player has a mouse, until a finger or the mouse says otherwise.
let mouse = matchMedia('(hover: hover) and (pointer: fine)').matches
let since = 0
function show(state) {
  if (state === shown) return
  const phase = state & 255
  if (phase !== (shown & 255) || shown < 0) since = performance.now()
  shown = state
  pads.forEach((pad, i) => {
    pad.hidden = phase !== PLAYS || !(state & (256 << i))
    if (pad.hidden) let_go(pad, i)
  })
  pause.hidden = phase !== PLAYS
  over.hidden = phase === PLAYS
  over.className = phase === TITLE ? 'title' : ''
  menu.hidden = phase === TITLE
  say(phase)
  if (phase === PLAYS) stay_awake()
}
function say(phase) {
  const words = new TextDecoder().decode(said.view(wasm.phone_words(phone, said.at, said.count)).slice())
  const tap = mouse ? 'Click' : 'Tap'
  what.textContent = phase === PAUSED ? 'Paused' : words
  go.textContent = [tap + ' to play', '', tap + ' to go on', tap + ' to play again'][phase]
  // A phone shows its buttons, and a keyboard does not say what it does.
  keys.textContent = phase === PAUSED && mouse ? words : ''
  // The names come for the buttons that show, in their order.
  if (phase === PLAYS) { const names = words.split('\n'); for (const pad of pads) if (!pad.hidden) pad.textContent = names.shift() }
  document.body.className = (mouse ? 'mouse' : '') + (phase === PLAYS ? ' plays' : '')
}
function frame() {
  requestAnimationFrame(frame)
  const count = wasm.phone_frame(phone, performance.now(), innerWidth, innerHeight)
  if (count * 16 > tris.count) { tris.free(); tris = room(Float32Array, count * 32) }
  draw(wasm.phone_tris(phone, tris.at, tris.count / 16))
  const cues = wasm.phone_cues(phone, heard.at, heard.count)
  const all = heard.view(cues * 5)
  for (let i = 0; i < cues; i++) play(...all.subarray(i * 5, i * 5 + 5))
  show(wasm.phone_state(phone))
}

// Fingers.

let finger = null
let from = [0, 0]
const steer = el('steer')
steer.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') { if (e.button === 0) { wasm.phone_point(phone, e.clientX, e.clientY); wasm.phone_press(phone, 0, 1) } return }
  if (finger !== null) return
  finger = e.pointerId
  steer.setPointerCapture(finger)
  from = [e.clientX, e.clientY]
})
steer.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { wasm.phone_point(phone, e.clientX, e.clientY); return }
  if (e.pointerId !== finger) return
  wasm.phone_drag(phone, e.clientX - from[0], e.clientY - from[1])
  from = [e.clientX, e.clientY]
})
for (const end of ['pointerup', 'pointercancel']) steer.addEventListener(end, e => { if (e.pointerId === finger) finger = null })

addEventListener('pointerup', e => { if (e.pointerType === 'mouse' && e.button === 0) wasm.phone_press(phone, 0, 0) })
addEventListener('pointerdown', e => { if (mouse !== (e.pointerType === 'mouse')) { mouse = !mouse; say(shown & 255) } }, true)

// Keys, in the order of KEYS in arcade/phone.blood, by where they are on the keyboard for those that move.

const KEYS = ['', 'Space', 'KeyE', 'KeyF', 'KeyQ', 'KeyX', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
const held = new Set()
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const phase = shown & 255
  const key = KEYS.indexOf(e.code)
  if (key > 0) e.preventDefault()
  if (e.repeat) return
  if (e.code === 'KeyP' && (phase === PLAYS || phase === PAUSED)) ask(phase === PLAYS ? PAUSE : RESUME)
  else if (e.code === 'Escape' && phase !== TITLE) ask(phase === PLAYS ? PAUSE : MENU)
  else if (e.code === 'Space' && phase !== PLAYS) go_on()
  else if (key > 0) { held.add(key); wasm.phone_press(phone, key, 1) }
})
addEventListener('keyup', e => {
  const key = KEYS.indexOf(e.code)
  if (held.delete(key)) wasm.phone_press(phone, key, 0)
})
addEventListener('blur', () => {
  for (const key of held) wasm.phone_press(phone, key, 0)
  held.clear()
  // A phone can do this while it goes to the whole screen.
  if (!mouse) return
  wasm.phone_press(phone, 0, 0)
  ask(PAUSE)
})

function let_go(pad, i) {
  if (!pad.classList.contains('down')) return
  pad.classList.remove('down')
  wasm.phone_press(phone, i, 0)
}
pads.forEach((pad, i) => {
  pad.addEventListener('pointerdown', e => {
    pad.setPointerCapture(e.pointerId)
    pad.classList.add('down')
    wasm.phone_press(phone, i, 1)
  })
  for (const end of ['pointerup', 'pointercancel']) pad.addEventListener(end, () => let_go(pad, i))
})

pause.addEventListener('click', () => ask(PAUSE))
menu.addEventListener('click', e => { e.stopPropagation(); ask(MENU) })
over.addEventListener('click', go_on)
function go_on() {
  // Who still taps to fire when the game ends has not asked for the next one.
  if ((shown & 255) === ENDED && performance.now() - since < 700) return
  audio.resume()
  fill()
  const phase = shown & 255
  if (phase === TITLE && location.search === '?race') wasm.phone_race(phone, performance.now())
  else ask(phase === PAUSED ? RESUME : START)
}
addEventListener('contextmenu', e => e.preventDefault())
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ask(PAUSE); audio.suspend() } else audio.resume()
})

/** The whole screen, held sideways, where the browser lets a page do that. */
async function fill() {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen || !matchMedia('(pointer: coarse)').matches) return
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    await screen.orientation.lock('landscape')
  } catch {}
}
let awake = null
async function stay_awake() {
  if (awake && !awake.released) return
  try { awake = await navigator.wakeLock.request('screen') } catch {}
}

navigator.serviceWorker?.register('offline.js').catch(() => {})
requestAnimationFrame(frame)
