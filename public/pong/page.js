// Shows the game of arcade/phone.blood in a browser, for fingers or for a mouse and keys.
import { picture } from './art.js?v=7c1172f4a9'

const el = id => document.getElementById(id)
const [canvas, over, what, go, keys, menu, pause] = ['screen', 'over', 'what', 'go', 'keys', 'menu', 'pause'].map(el)
// In the order of BUTTONS in arcade/phone.blood.
const pads = ['fire', 'roll', 'blast', 'burst', 'heal'].map(el)

const { instance } = await WebAssembly.instantiateStreaming(fetch('pongout.wasm?v=7c1172f4a9'))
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
const said = room(Uint8Array, 400)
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
const [TITLE, PLAYS, PAUSED, ENDED, CHOOSES] = [0, 1, 2, 3, 4]
const WALKS = 65536
const LISTS = 131072
const GOES_ON = 262144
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
  over.hidden = phase === PLAYS || phase === CHOOSES
  choose.hidden = phase !== CHOOSES
  if (phase === CHOOSES) deal()
  over.className = state & LISTS ? 'lists' : phase === TITLE ? 'title' : ''
  menu.hidden = phase === TITLE
  tell.hidden = phase !== ENDED
  best.hidden = true
  if (phase !== ENDED) el('parts').replaceChildren()
  if (phase === TITLE) leave()
  if (phase === TITLE && !(state & LISTS)) { sign.hidden = true; rank.textContent = ''; get_best() }
  if (phase !== TITLE && phase !== PLAYS) { keep_run(); keep_found() }
  show_held(phase)
  if (phase === ENDED) { ask_how(); enter_best() }
  // Now is a good time to send, as nothing moves.
  if (phase !== PLAYS) send()
  if (phase !== PLAYS && holds()) document.exitPointerLock()
  say(phase)
  if (phase === PLAYS) stay_awake()
}
const hand = el('hand')
let left = false
try { left = localStorage.left === '1' } catch {}
hand.addEventListener('click', e => {
  e.stopPropagation()
  left = !left
  try { localStorage.left = left ? '1' : '0' } catch {}
  say(shown & 255)
})
const news = el('news')
const list_deck = el('list_deck')
function say(phase) {
  news.hidden = phase !== TITLE
  list_deck.hidden = phase !== TITLE || !!(shown & GOES_ON)
  list_yours.hidden = phase !== TITLE && phase !== ENDED
  hand.hidden = phase !== TITLE && phase !== PAUSED
  hand.textContent = left ? 'Buttons: left' : 'Buttons: right'
  const words = new TextDecoder().decode(said.view(wasm.phone_words(phone, said.at, said.count)).slice())
  const tap = mouse ? 'Click' : 'Tap'
  what.textContent = phase === PAUSED ? 'Paused' : words
  go.textContent = tap + (phase === PAUSED || shown & GOES_ON ? ' to continue the run' : phase === ENDED ? ' to start a new run' : ' to start a run')
  // A phone shows its buttons, and a keyboard does not say what it does.
  keys.textContent = phase === PAUSED && mouse ? words : ''
  document.body.className = (mouse ? 'mouse' : left ? 'left' : '') + (phase === PLAYS ? ' plays' : '')
}
// The same buttons can do something else in the next part. Their names come for those that show, in their order.
let named = ''
function name_pads() {
  const words = new TextDecoder().decode(said.view(wasm.phone_words(phone, said.at, said.count)).slice())
  const now = shown + words
  if (now === named) return
  named = now
  const names = words.split('\n')
  for (const pad of pads) if (!pad.hidden) {
    pad.textContent = names.shift()
    // A power has the color of its card.
    const c = CARDS.find(c => c.name === pad.textContent)
    pad.style.color = c ? KINDS[c.kind].color : ''
  }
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
  if ((shown & 255) === PLAYS && !mouse) name_pads()
}

// The mouse. The browser holds it while it plays, as a click next to the page would pause the game. It then only
// tells how far the mouse went, so where it is gets counted here.

const steer = el('steer')
const spot = [innerWidth / 2, innerHeight / 2]
const holds = () => document.pointerLockElement === steer
function hold() {
  if (!mouse || holds()) return
  // Who let go with Escape gets it held again only after a second. Until then the next click asks again.
  try { steer.requestPointerLock?.()?.catch(() => {}) } catch {}
}
for (const kind of ['pointermove', 'pointerdown']) addEventListener(kind, e => {
  if (e.pointerType === 'mouse' && !holds()) [spot[0], spot[1]] = [e.clientX, e.clientY]
}, true)
addEventListener('mousemove', e => {
  if (!holds()) return
  spot[0] = Math.min(Math.max(spot[0] + e.movementX, 0), innerWidth)
  spot[1] = Math.min(Math.max(spot[1] + e.movementY, 0), innerHeight)
  wasm.phone_point(phone, ...spot)
})
document.addEventListener('pointerlockchange', () => {
  const plays = (wasm.phone_state(phone) & 255) === PLAYS
  // The browser keeps the Escape that lets go of the mouse for itself.
  if (!holds() && plays) ask(PAUSE)
  else if (holds() && !plays) document.exitPointerLock()
})

// Cards. The game knows what they do. The page keeps which ones the player has found, what deck they start with and how
// far they have come, on this device.

const choose = el('choose')
const list = room(Uint8Array, 40000)
const read = n => new TextDecoder().decode(list.view(n).slice()).split('\n').filter(Boolean).map(line => line.split('\t'))
const KINDS = read(wasm.phone_kinds(list.at, list.count)).map(([name, color, says, works]) => ({ name, says, works, color: '#' + Number(color).toString(16).padStart(6, '0') }))
const cards_of = n => read(n).map(([name, text, price, kind, also, rank, power]) => ({ name, text, price, kind: +kind, also: +also, rank: +rank, power: power === '1' }))
const CARDS = cards_of(wasm.phone_all(list.at, list.count))
const cards_now = held => cards_of(wasm.phone_cards(phone, held ? 1 : 0, list.at, list.count))
const NOTHING = { found: [], deck: [], level: 1, far: 0, won: 0, top: 1 }
let mine = { ...NOTHING }
try { mine = { ...mine, ...JSON.parse(localStorage.cards ?? '{}') } } catch {}
// The cards of before were other ones. Who had some gets as many of these: the small ones first, and one of each color
// after the other.
{
  const nth = c => CARDS.filter(o => o.kind === c.kind && o.rank === c.rank).indexOf(c)
  const [there, gone] = [name => CARDS.some(c => c.name === name), mine.found.filter(name => !CARDS.some(c => c.name === name)).length]
  mine.found = mine.found.filter(there)
  mine.deck = mine.deck.filter(there)
  if (gone) mine.found.push(...CARDS.filter(c => !mine.found.includes(c.name)).sort((a, b) => a.rank - b.rank || nth(a) - nth(b)).slice(0, gone).map(c => c.name))
}
const keep_mine = () => { try { localStorage.cards = JSON.stringify(mine) } catch {} }
// What the run that is played now began with.
let brought = { level: 1 }
const colors_of = c => c.also === c.kind ? [c.kind] : [c.kind, c.also]
const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text })
/** One block for each place that a card takes in a deck. */
function blocks(c) {
  const all = make('span', 'blocks')
  all.append(...Array.from({ length: c.rank }, () => make('i', '')))
  all.setAttribute('aria-label', c.rank === 1 ? 'takes 1 place' : `takes ${c.rank} places`)
  return all
}
const inked = (node, c) => {
  node.style.setProperty('--ink', KINDS[c.kind].color)
  node.style.setProperty('--other', KINDS[c.also].color)
  return node
}
const is_power = c => c.power ? 'Power, ' : ''
/** The power of a deck. There is one button, so there is one of them. */
const power_in = names => names.find(name => CARDS.find(c => c.name === name)?.power)
function card(c, label = is_power(c) + colors_of(c).map(k => KINDS[k].name).join(' and ')) {
  const b = inked(make('button', 'card'), c)
  const art = make('div', 'art')
  art.append(picture(c.name), blocks(c))
  const says = make('div', 'says')
  says.append(make('b', '', c.name), make('p', '', c.text))
  if (c.price) says.append(make('p', 'price', c.price))
  says.append(make('small', '', label))
  b.append(art, says)
  return b
}
function deal() {
  const held = cards_now(true)
  choose.querySelector('h1').textContent = 'Keep one card'
  choose.querySelector('div').replaceChildren(...cards_now(false).map((c, i) => {
    const same = k => held.filter(h => colors_of(h).includes(k)).length
    const b = card(c, is_power(c) + colors_of(c).map(k => KINDS[k].name + (same(k) ? ` ${same(k)}` : '')).join(', '))
    b.style.animationDelay = i * 70 + 'ms'
    b.addEventListener('click', () => take(i))
    return b
  }))
  const there = [...new Set(cards_now(false).flatMap(colors_of))].sort()
  el('grows').replaceChildren(...there.map(k => {
    const line = Object.assign(document.createElement('p'), { textContent: `${KINDS[k].name}: ${KINDS[k].says}. ${KINDS[k].works}` })
    line.style.color = KINDS[k].color
    return line
  }))
  el('none').textContent = 'No card'
}
el('none').addEventListener('click', () => take(9))
function take(n) {
  // Who still taps to fire has not chosen yet.
  if (performance.now() - since < 450 || (shown & 255) !== CHOOSES) return
  hold()
  ask(10 + n)
  keep_found()
}
/** The card that a run brought stays, and goes into the deck when there is room. */
function keep_found() {
  const held = cards_now(true)
  if (!held.length && !wasm.phone_score(phone, tally.at, 16)) return
  const n = wasm.phone_score(phone, tally.at, 16)
  const [parts, , counts] = tally.view(n)
  if (counts) {
    mine.far = Math.max(mine.far, parts)
    if (parts === PARTS.length && mine.last !== run) { mine.last = run; mine.won++; mine.top = Math.max(mine.top, Math.min(brought.level + 1, 10)) }
  }
  for (const c of held) {
    if (mine.found.includes(c.name)) continue
    mine.found.push(c.name)
    if (weighs(mine.deck) + c.rank <= space() && !(c.power && power_in(mine.deck))) mine.deck.push(c.name)
  }
  keep_mine()
}
const space = () => wasm.phone_space(mine.far, mine.won, mine.found.length)
const weighs = names => names.reduce((a, name) => a + (CARDS.find(c => c.name === name)?.rank ?? 0), 0)
/** Puts the deck and the level into the next run. */
function bring() {
  // What does not fit any more stays at home.
  const names = []
  for (const name of mine.deck) if (mine.found.includes(name) && weighs([...names, name]) <= space() && !(power_in(names) && power_in([name]))) names.push(name)
  mine.deck = names
  const others = mine.found.filter(name => !names.includes(name))
  const numbers = all => all.map(name => CARDS.findIndex(c => c.name === name)).filter(i => i >= 0)
  brought = { level: Math.min(mine.level, mine.top) }
  const bytes = [brought.level, numbers(names).length, ...numbers(names), ...numbers(others)]
  list.view(bytes.length).set(bytes)
  wasm.phone_brings(phone, list.at, bytes.length)
}
const places = n => n === 1 ? '1 place' : n + ' places'
let shows = -1
function show_deck(tells = '') {
  const cards = mine.deck.map(name => CARDS.find(c => c.name === name)).filter(Boolean)
  const used = weighs(mine.deck)
  const free = Math.max(space() - used, 0)
  const put = (c, inside) => {
    // A power takes the place of the one that is there.
    const out = inside ? c.name : c.power ? power_in(mine.deck) : ''
    const rest = mine.deck.filter(n => n !== out)
    if (!inside && c.rank > space() - weighs(rest)) return show_deck(`${c.name} needs ${places(c.rank)}. Take a card out.`)
    mine.deck = inside ? rest : [...rest, c.name]
    keep_mine()
    show_deck()
  }
  // Each place of the deck is a block, in the color of the card that is there.
  el('meter').replaceChildren(...cards.flatMap(c => Array.from({ length: c.rank }, (_, i) => inked(make('i', i ? 'full' : 'full first'), c))), ...Array.from({ length: free }, () => make('i', '')))
  el('room').textContent = tells || (space() ? `${used} of ${places(space())} taken` : '')
  el('room').classList.toggle('tells', !!tells)
  el('inside').replaceChildren(...cards.map(c => {
    const b = inked(make('button', ''), c)
    b.append(picture(c.name), make('span', '', c.name), blocks(c), make('u', ''))
    b.setAttribute('aria-label', `Take ${c.name} out`)
    b.addEventListener('click', () => put(c, true))
    return b
  }))
  el('about_deck').textContent = !mine.found.length ? 'You start with no cards yet.' : cards.length ? 'You start every run with these. One of them can be a power, for the button. Strong cards take up to 3 places.' : 'Nothing in it yet. Tap a card to start your runs with it.'

  el('level').textContent = `Difficulty ${mine.level}`
  for (const id of ['easier', 'harder']) el(id).hidden = mine.top < 2
  el('easier').disabled = mine.level <= 1
  el('harder').disabled = mine.level >= mine.top
  const wins = mine.level >= mine.top && mine.top < 10 ? ` Win on ${mine.top} to open ${mine.top + 1}.` : ''
  el('about_level').textContent = (mine.level > 1 ? 'Tougher enemies and faster shots, for more points.' : 'The normal game. Above it, enemies are tougher and shots faster, for more points.') + wins

  const have = CARDS.filter(c => mine.found.includes(c.name))
  el('again').hidden = !have.length && mine.top < 2
  if (shows >= 0 && !have.some(c => colors_of(c).includes(shows))) shows = -1
  const tab = (kind, name, n) => {
    const b = make('button', '', `${name} ${n}`)
    if (kind >= 0) b.style.setProperty('--ink', KINDS[kind].color)
    b.setAttribute('aria-pressed', shows === kind)
    b.addEventListener('click', () => { shows = kind; show_deck(); el('found').scrollTop = 0 })
    return b
  }
  const count = kind => have.filter(c => colors_of(c).includes(kind)).length
  el('colors').hidden = !have.length
  el('colors').replaceChildren(tab(-1, 'All', have.length), ...KINDS.flatMap((k, kind) => count(kind) ? [tab(kind, k.name, count(kind))] : []))
  const k = KINDS[shows]
  el('about_color').textContent = !have.length ? 'Your cards will be here. Every run brings you one, and the further you get the stronger it can be.' : k ? `${k.says}. ${k.works}` : ''
  el('cards').replaceChildren(...have.filter(c => shows < 0 || colors_of(c).includes(shows)).sort((a, b) => a.kind - b.kind).map(c => {
    const inside = mine.deck.includes(c.name)
    const was = !inside && c.power ? power_in(mine.deck) : undefined
    const fits = c.rank <= space() - used + weighs(was ? [was] : [])
    const b = card(c, is_power(c) + (inside ? 'in your deck' : !fits ? 'no room: takes ' + places(c.rank) : was ? `put in for ${was}` : 'put in deck'))
    b.classList.toggle('in', inside)
    b.classList.toggle('no', !inside && !fits)
    b.setAttribute('aria-pressed', inside)
    b.addEventListener('click', () => put(c, inside))
    return b
  }))
}
list_deck.addEventListener('click', e => { e.stopPropagation(); unsure(); show_deck(); open_sheet(deck) })
/** Gives all cards, wins and levels back. The first tap only asks, as nothing can bring them back. */
function unsure(asks = false) {
  const b = el('again')
  b.dataset.asks = asks ? '1' : ''
  b.textContent = asks ? 'Tap again to lose all cards' : 'Start over'
}
el('again').addEventListener('click', () => {
  if (!el('again').dataset.asks) return unsure(true)
  mine = { ...NOTHING, found: [], deck: [] }
  keep_mine()
  unsure()
  show_deck()
})
for (const [id, by] of [['easier', -1], ['harder', 1]]) el(id).addEventListener('click', () => { mine.level = Math.min(Math.max(mine.level + by, 1), mine.top); keep_mine(); show_deck() })
/** The cards of the run, next to the pause and the end. */
function show_held(phase) {
  const held = phase === PAUSED || phase === ENDED ? cards_now(true) : []
  el('held').hidden = !held.length
  el('held').replaceChildren(...held.map(c => { const s = Object.assign(document.createElement('span'), { textContent: c.name, title: c.text + ' ' + c.price }); s.style.setProperty('--ink', KINDS[c.kind].color); return s }))
}

// Fingers.

let finger = null
let from = [0, 0]
// A thumb that lands just beside a button means that button. Otherwise it would steer, and the other thumb could not.
const BESIDE = 34
const missed = new Map()
function pad_near(x, y) {
  let [best, least] = [-1, BESIDE]
  pads.forEach((pad, i) => {
    if (pad.hidden) return
    const box = pad.getBoundingClientRect()
    const away = Math.hypot(Math.max(box.left - x, x - box.right, 0), Math.max(box.top - y, y - box.bottom, 0))
    if (away < least) [best, least] = [i, away]
  })
  return best
}
steer.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') { hold(); if (e.button === 0) { wasm.phone_point(phone, ...spot); wasm.phone_press(phone, 0, 1) } return }
  steer.setPointerCapture(e.pointerId)
  const pad = pad_near(e.clientX, e.clientY)
  if (pad >= 0) { missed.set(e.pointerId, pad); push_pad(pads[pad], pad); return }
  // The last finger steers, also while one before it still lies there.
  finger = e.pointerId
  from = [e.clientX, e.clientY]
  if (shown & WALKS) wasm.phone_stick(phone, 0, 0)
})
steer.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse') { if (!holds()) wasm.phone_point(phone, ...spot); return }
  if (e.pointerId !== finger) return
  if (shown & WALKS) {
    // The middle of the stick comes along close to the finger, so that turning around needs only a small move.
    const [x, y] = [e.clientX - from[0], e.clientY - from[1]]
    if (Math.abs(x) > 22) from[0] = e.clientX - Math.sign(x) * 22
    if (Math.abs(y) > 34) from[1] = e.clientY - Math.sign(y) * 34
    wasm.phone_stick(phone, x / 40, y / 40)
    return
  }
  wasm.phone_drag(phone, e.clientX - from[0], e.clientY - from[1])
  from = [e.clientX, e.clientY]
})
for (const end of ['pointerup', 'pointercancel']) steer.addEventListener(end, e => {
  if (missed.has(e.pointerId)) { const pad = missed.get(e.pointerId); missed.delete(e.pointerId); let_go(pads[pad], pad); return }
  if (e.pointerId !== finger) return
  finger = null
  if (shown & WALKS) wasm.phone_stick(phone, 0, 0)
})

addEventListener('pointerup', e => { if (e.pointerType === 'mouse' && e.button === 0) wasm.phone_press(phone, 0, 0) })
addEventListener('pointerdown', e => { if (mouse !== (e.pointerType === 'mouse')) { mouse = !mouse; say(shown & 255) } }, true)

// Keys, in the order of KEYS in arcade/phone.blood, by where they are on the keyboard for those that move.

const typing = e => e.target instanceof HTMLInputElement
const KEYS = ['', 'Space', 'KeyE', 'KeyF', 'KeyQ', 'KeyX', 'KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
// The same ones by the arrows, for who has the mouse in the left hand.
const OTHERS = { Enter: 'KeyE', ShiftRight: 'KeyE', Period: 'KeyF', Comma: 'KeyQ' }
const key_of = e => KEYS.indexOf(OTHERS[e.code] ?? e.code)
const held = new Set()
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return
  const sheet = sheets.find(s => !s.hidden)
  if (sheet) { if (e.code === 'Escape') sheet.hidden = true; return }
  const phase = shown & 255
  const key = key_of(e)
  if (key > 0) e.preventDefault()
  if (e.repeat) return
  if (e.code === 'KeyP' && (phase === PLAYS || phase === PAUSED)) { if (phase === PAUSED) hold(); ask(phase === PLAYS ? PAUSE : RESUME) }
  // Some browsers also pass on the Escape that let go of the mouse, which has paused the game already.
  else if (e.code === 'Escape' && phase === PAUSED && performance.now() - since < 300) return
  else if (e.code === 'Escape' && phase !== TITLE) ask(phase === PLAYS ? PAUSE : MENU)
  else if (phase === CHOOSES) { if (/^Digit\d$/.test(e.code)) take(e.code === 'Digit0' ? 9 : Number(e.code.slice(5)) - 1) }
  else if (e.code === 'Space' && phase !== PLAYS) go_on()
  else if (key > 0) { held.add(key); wasm.phone_press(phone, key, 1) }
})
addEventListener('keyup', e => {
  const key = key_of(e)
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
function push_pad(pad, i) {
  if (pad.classList.contains('down')) return
  pad.classList.add('down')
  wasm.phone_press(phone, i, 1)
}
pads.forEach((pad, i) => {
  pad.addEventListener('pointerdown', e => { pad.setPointerCapture(e.pointerId); push_pad(pad, i) })
  // A thumb that holds one button and rolls onto another presses that too, as on a gamepad.
  pad.addEventListener('pointermove', e => {
    if (!pad.hasPointerCapture(e.pointerId)) return
    pads.forEach((other, k) => {
      if (other === pad || other.hidden) return
      const box = other.getBoundingClientRect()
      const on = e.clientX > box.left - 6 && e.clientX < box.right + 6 && e.clientY > box.top - 6 && e.clientY < box.bottom + 6
      if (on && !other.classList.contains('down')) { other.classList.add('down'); wasm.phone_press(phone, k, 1); other.rolled = e.pointerId }
      else if (!on && other.rolled === e.pointerId) { other.rolled = null; let_go(other, k) }
    })
  })
  for (const end of ['pointerup', 'pointercancel']) pad.addEventListener(end, e => pads.forEach((other, k) => { if (other.rolled === e.pointerId) { other.rolled = null; let_go(other, k) } }))
  for (const end of ['pointerup', 'pointercancel']) pad.addEventListener(end, () => let_go(pad, i))
})

pause.addEventListener('click', () => ask(PAUSE))
menu.addEventListener('click', e => { e.stopPropagation(); ask(MENU) })
// A tap next to a field closes the keyboard. It must not also start a new run.
let wrote = false
over.addEventListener('pointerdown', () => { wrote = document.activeElement?.matches('input') }, true)
over.addEventListener('click', e => {
  if (wrote && !e.target.closest('button, input')) { document.activeElement?.blur(); return }
  if ((shown & 255) === ENDED && (tell.contains(e.target) || best.contains(e.target))) return
  if (!(shown & GOES_ON)) next_tape()
  if ((shown & 255) === TITLE && wasm.phone_touch(phone, e.clientX, e.clientY, performance.now())) { audio.resume(); return }
  go_on()
})
// #gnop-10 starts at a part, by its place in the list that the letters of the title open. That is once, and the
// run after it starts at the start.
let linked = /^#gnop-(\d+)$/.exec(location.hash)?.[1]
function go_on() {
  // Who still taps to fire when the game ends has not asked for the next one.
  if ((shown & 255) === ENDED && performance.now() - since < 700) return
  audio.resume()
  fill()
  hold()
  const part = linked
  linked = null
  const phase = shown & 255
  if (phase !== PAUSED && !(shown & GOES_ON)) { next_tape(); bring() }
  ask(phase === PAUSED ? RESUME : phase === TITLE && part ? 100 + Number(part) : START)
}
addEventListener('contextmenu', e => e.preventDefault())
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ask(PAUSE); keep_run(); audio.suspend(); send() } else audio.resume()
})

/** The whole screen, held sideways, where the browser lets a page do that. */
async function fill() {
  if (document.fullscreenElement || !document.documentElement.requestFullscreen || !matchMedia('(pointer: coarse)').matches) return
  try {
    await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
    await screen.orientation.lock('landscape')
  } catch {}
}
/** The phone can be held as its owner likes again. */
function leave() {
  try { screen.orientation.unlock() } catch {}
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
}
// Who leaves the whole screen in the phone's own way wants to get out, so the game waits.
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && (shown & 255) === PLAYS) ask(PAUSE) })
let awake = null
async function stay_awake() {
  if (awake && !awake.released) return
  try { awake = await navigator.wakeLock.request('screen') } catch {}
}

// What is played is recorded, and sent in pieces. runs/runs.ts plays it again.

const RUNS = location.hostname === 'localhost' ? 'http://localhost:8787/pong-runs/' : 'https://juanm.dev/pong-runs/'
let run = crypto.randomUUID()
let player
try { player = localStorage.player ??= crypto.randomUUID() } catch { player = crypto.randomUUID() }
const tape = room(Uint8Array, 65536)
const pieces = []
let piece = 0
let sending = null
function send() {
  for (let n; (n = wasm.phone_tape(phone, tape.at, tape.count)); ) pieces.push([run, piece++, tape.view(n).slice()])
  return sending ??= send_pieces().finally(() => { sending = null })
}
/** Each run is recorded by itself. What there is of the one before goes out first. */
function next_tape() {
  send()
  if (piece) [run, piece] = [crypto.randomUUID(), 0]
}
async function send_pieces() {
  try {
    while (pieces.length) {
      const [of, n, bytes] = pieces[0]
      const about = new URLSearchParams({ n, player, game: 'pongout', version: '7c1172f4a9', touch: mouse ? 0 : 1 })
      const answer = await fetch(`${RUNS}${of}/tape?${about}`, { method: 'POST', body: bytes, keepalive: bytes.length < 60000 })
      // What it does not want now it will not want later either, but for a flood.
      if (answer.status === 429 || answer.status >= 500) break
      pieces.shift()
    }
  } catch {}
}

const tell = el('tell')
const words = el('words')
const feels = [...el('feels').children]
// What the player wrote and did not send yet, with the moment that it is about. It stays until it is sent.
let draft = null
try { draft = JSON.parse(localStorage.draft ?? 'null') } catch {}
function keep_draft(next) {
  draft = next
  try { if (draft) localStorage.draft = JSON.stringify(draft); else localStorage.removeItem('draft') } catch {}
}
function write_draft() {
  const felt = feels.filter(f => f.getAttribute('aria-pressed') === 'true').map(f => f.textContent).join(', ')
  if (!felt && !words.value.trim()) return keep_draft(null)
  const about = draft ?? { run, n: piece, note: new TextDecoder().decode(said.view(wasm.phone_note(phone, said.at, said.count)).slice()) }
  keep_draft({ ...about, feels: felt, words: words.value })
}
function ask_how() {
  words.value = draft?.words ?? ''
  const felt = draft?.feels.split(', ') ?? []
  feels.forEach(f => f.setAttribute('aria-pressed', felt.includes(f.textContent)))
  tell.classList.remove('sent')
  el('fine').textContent = draft ? 'You did not send this yet.' : 'Runs are recorded, to make the game better.'
}
feels.forEach(f => f.addEventListener('click', () => { f.setAttribute('aria-pressed', f.getAttribute('aria-pressed') !== 'true'); write_draft() }))
words.addEventListener('input', write_draft)
tell.addEventListener('submit', async e => {
  e.preventDefault()
  if (!draft) return
  const { run: about, n, ...sends } = draft
  words.blur()
  try {
    await send()
    const answer = await fetch(`${RUNS}${about}/said?n=${n}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...sends, words: sends.words.trim() }) })
    if (!answer.ok) throw Error()
    keep_draft(null)
    ask_how()
    el('fine').textContent = 'Thank you!'
  } catch { el('fine').textContent = 'That did not get through. Try once more?' }
})

// The best runs, each with a name: how many points, and how far it got.

const best = el('best')
const sign = el('sign')
const who = el('name')
const COLORS = ['#ff4d5e', '#ff8a3d', '#ffd23f', '#4fd675', '#3fa7ff', '#a46bff', '#ff2e88', '#23e7ff', '#c8c8d0', '#f2f2f2']
const PARTS = ['The Court', 'The Wall', 'The Hatchery', 'Open Sky', 'The Deep', 'Neon Road', 'Dust Town', 'The Night Works', 'The First Court']
const tally = room(Uint32Array, 16)
// Where a run ended. Nothing says how many places there are.
const how_far = parts => PARTS[parts] ?? 'beat Gnop'
// Runs from before there were cards had one place less.
const how_far_then = k => how_far(k.cards ? k.parts : k.parts === 8 ? 9 : k.parts)
const number = n => n.toLocaleString('en')
let mine_now = null
const cell = (tr, text) => { const td = tr.insertCell(); td.textContent = text; return td }
function list_best({ top, mine }) {
  const row = (place, s) => {
    const tr = document.createElement('tr')
    if (s.mine) tr.className = 'mine'
    cell(tr, place)
    cell(tr, s.name + (s.level > 1 ? ` · level ${s.level}` : ''))
    // Who was there before there were points has none.
    cell(tr, s.points ? number(s.points) : '–')
    cell(tr, how_far(s.parts)).style.color = COLORS[s.parts]
    return tr
  }
  // The title, and a phone held sideways, have room for five.
  const seen = top.slice(0, (shown & 255) === TITLE || innerHeight < 460 ? 5 : 10)
  const rows = seen.map((s, i) => row(i + 1, s))
  if (mine && !seen.some(s => s.mine)) rows.push(row(mine.place, { ...mine, mine: true }))
  el('list').replaceChildren(...rows)
  if (!rows.length && !rank.textContent) rank.textContent = 'Nobody is on the list yet. Be the first!'
  best.hidden = (shown & 255) === PLAYS || (shown & 255) === PAUSED
}
/** The points of each part of this run, next to the most that there ever were on this device. */
function list_parts(points) {
  let most = []
  try { most = JSON.parse(localStorage.most_with_cards ?? '[]') } catch {}
  const rows = []
  points.forEach((p, i) => {
    if (!p) return
    const tr = document.createElement('tr')
    cell(tr, PARTS[i]).style.color = COLORS[i]
    cell(tr, number(p))
    const record = p > (most[i] ?? 0)
    cell(tr, record ? (most[i] ? 'new best' : '') : 'best ' + number(most[i])).className = record ? 'new' : 'old'
    if (record) most[i] = p
    rows.push(tr)
  })
  el('parts').replaceChildren(...rows)
  try { localStorage.most_with_cards = JSON.stringify(Array.from({ length: PARTS.length }, (_, i) => most[i] ?? 0)) } catch {}
}

// The player's own runs. They are kept on this device, also those that were never brought to an end.

const MOST_KEPT = 300
const yours = el('yours')
const list_yours = el('list_yours')
let kept = []
function kept_runs() {
  try { kept = JSON.parse(localStorage.runs ?? '[]') } catch {}
  return kept
}
/** Writes down how far this run is. It does so now and then, as a page can be closed at any moment. */
function keep_run() {
  const n = wasm.phone_score(phone, tally.at, 16)
  if (!n) return
  const [parts, tenths, counts, ...acts] = tally.view(n)
  if (!tenths) return
  const all = kept_runs()
  const was = all.find(k => k.run === run)
  const now = { run, level: brought.level, cards: cards_now(true).map(c => c.name), at: was?.at ?? Date.now(), points: acts.reduce((a, b) => a + b, 0), parts, tenths, counts: !!counts, ended: (wasm.phone_state(phone) & 255) === ENDED }
  kept = [now, ...all.filter(k => k !== was)].slice(0, MOST_KEPT)
  try { localStorage.runs = JSON.stringify(kept) } catch {}
}
function show_yours() {
  const all = kept_runs()
  const top = Math.max(1, ...all.filter(k => k.counts).map(k => k.points))
  const waits = (shown & 255) === TITLE && shown & GOES_ON
  yours.querySelector('p').textContent = all.some(k => k.counts && k.points) ? 'Your best is yellow.' : all.length ? '' : 'You have no runs yet. They show up here once you play.'
  yours.querySelector('table').replaceChildren(...all.map(k => {
    const tr = document.createElement('tr')
    if (k.counts && k.points === top) tr.className = 'top'
    cell(tr, new Date(k.at).toLocaleString('en', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }))
    cell(tr, number(k.points))
    cell(tr, how_far_then(k)).style.color = COLORS[k.parts]
    const seconds = Math.floor(k.tenths / 10)
    cell(tr, `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`)
    cell(tr, waits && k.run === run ? 'waiting' : !k.counts ? 'practice' : k.ended ? '' : 'left').style.color = '#8c8c8c'
    return tr
  }))
  open_sheet(yours)
}
list_yours.addEventListener('click', e => { e.stopPropagation(); show_yours() })

// What lies over the title screen, so that a run that waits there is still there after it.
const changes = el('changes')
const deck = el('deck')
const sheets = [yours, changes, deck]
function open_sheet(sheet) { sheet.hidden = false; for (const part of sheet.querySelectorAll('*')) part.scrollTop = 0 }
for (const sheet of sheets) sheet.querySelector('button').addEventListener('click', () => { sheet.hidden = true })
/** Shows CHANGELOG.md, which ./phone.sh puts here as changelog.txt. */
async function show_changes() {
  open_sheet(changes)
  const add = (to, tag, text) => to.appendChild(Object.assign(document.createElement(tag), { textContent: text }))
  const all = document.createDocumentFragment()
  add(all, 'p', 'Careful: this gives away what comes later in the game.')
  const text = await fetch('changelog.txt', { cache: 'no-cache' }).then(a => a.ok ? a.text() : null).catch(() => null)
  if (text === null) add(all, 'p', 'The list could not be loaded. Try again later.')
  let list
  for (const line of (text ?? '').split('\n')) {
    if (line.startsWith('## ')) {
      const day = new Date(line.slice(3) + 'T12:00')
      add(all, 'h2', isNaN(day) ? line.slice(3) : day.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' }))
    } else if (line.startsWith('### ')) { add(all, 'h3', line.slice(4)).className = line.slice(4); list = add(all, 'ul', '') }
    else if (line.startsWith('- ')) add(list, 'li', line.slice(2))
  }
  changes.querySelector('main').replaceChildren(all)
}
news.addEventListener('click', e => { e.stopPropagation(); show_changes() })

const rank = el('rank')
const this_run = ({ points, parts }) => `${number(points)} points, ${PARTS[parts] ? 'as far as ' + PARTS[parts] : 'and Gnop is beaten'}.`
async function get_best(result) {
  try {
    const answer = await fetch(`${RUNS}best?player=${player}${result ? '&points=' + result.points : ''}`)
    if (!answer.ok) return
    const list = await answer.json()
    if (result) rank.textContent = `${this_run(result)} That is number ${list.would}!`
    list_best(list)
  } catch {}
}
async function enter_best() {
  const n = wasm.phone_score(phone, tally.at, 16)
  const [parts, tenths, counts, ...acts] = tally.view(n)
  const points = acts.reduce((a, b) => a + b, 0)
  mine_now = n && counts ? { parts, tenths, points, level: brought.level, cards: cards_now(true).map(c => c.name).join(', ') } : null
  sign.hidden = !mine_now
  rank.textContent = mine_now ? '' : `${this_run({ points, parts })} Only runs from the very start get on the list.`
  list_parts(acts)
  if (!mine_now) return get_best()
  try { who.value = localStorage.who ?? '' } catch {}
  best.hidden = false
  // Who is on the list already gets better there without asking.
  if (who.value) await put_best()
  else await get_best(mine_now)
}
async function put_best() {
  const [of, result] = [run, mine_now]
  try {
    // The run has to be there before its result.
    await send()
    const answer = await fetch(`${RUNS}${of}/best?n=0`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ player, name: who.value.trim(), ...result }) })
    if (!answer.ok) throw Error()
    try { localStorage.who = who.value.trim() } catch {}
    sign.hidden = true
    const list = await answer.json()
    rank.textContent = this_run(result) + (list.mine ? ` Your best run is number ${list.mine.place}.` : '')
    list_best(list)
  } catch { sign.hidden = false; best.hidden = false; await get_best(result) }
}
sign.addEventListener('submit', e => { e.preventDefault(); if (who.value.trim() && mine_now) { who.blur(); put_best() } })

if (location.hash === '#replay') {
  // For runs/runs.ts, which has a recorded game to show.
  pause.style.display = over.style.display = 'none'
  document.body.className = 'mouse'
  const show_now = () => {
    const count = wasm.phone_frame(phone, performance.now(), innerWidth, innerHeight)
    if (count * 16 > tris.count) { tris.free(); tris = room(Float32Array, count * 32) }
    draw(wasm.phone_tris(phone, tris.at, tris.count / 16))
  }
  window.replay = {
    load(bytes) { const b = room(Uint8Array, bytes.length); b.view(bytes.length).set(bytes); wasm.phone_load(phone, b.at, bytes.length); b.free() },
    go(steps) { wasm.phone_replay(phone, steps); return new Promise(done => requestAnimationFrame(() => { show_now(); done() })) },
  }
} else {
  navigator.serviceWorker?.register('offline.js').catch(() => {})
  setInterval(() => { send(); keep_run() }, 12000)
  requestAnimationFrame(frame)
}
