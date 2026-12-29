import test from 'node:test'
import assert from 'node:assert/strict'
import { portraitEdges } from '../src/slice/portrait.js'

const w = 100,
  h = 150
const portraitFeather = (w, h, a) => portraitEdges(w, h, a).feather
const pixels = () => new Uint8Array(w * h)
function side(a, x, start, end) {
  for (let y = start; y < end; y++) a[y * w + x] = 255
}

test('完整轮廓、贴底下摆、孤立触点及低透明度噪声不生成遮罩', () => {
  const a = pixels()
  for (let y = 10; y < h; y++) {
    const pad = Math.max(59 - y, 1 + Math.floor(Math.abs(85 - y) / 4))
    a.fill(255, y * w + pad, (y + 1) * w - pad)
  }
  a.fill(255, (h - 1) * w)
  side(a, 0, 14, 16)
  for (let y = 20; y < 50; y++) a[y * w + w - 1] = 10
  assert.equal(portraitFeather(w, h, a), null)
})

test('单侧截断只处理触边段，保留同侧未触边的手指和另一侧轮廓', () => {
  for (const edge of [0, w - 1]) {
    const a = pixels()
    side(a, edge, 50, 80)
    const fade = portraitFeather(w, h, a)
    const at = (d, y) => fade(edge ? edge - d : d, y)
    assert.equal(at(0, 50), 0)
    assert.equal(at(6, 60), 0.5)
    assert.equal(at(12, 60), 1)
    assert.equal(at(1, 20), 1)
    assert.equal(at(w - 1, 60), 1)
    assert.ok(at(0, 80) > 0 && at(0, 80) < at(0, 81))
  }
})

test('两侧多段及顶部同时截断，底部中央仍不透明', () => {
  const a = pixels()
  side(a, 0, 30, 50)
  side(a, 0, 90, h)
  side(a, w - 1, 110, h)
  a.fill(255, 30, 65)
  a.fill(255, (h - 1) * w)
  const fade = portraitFeather(w, h, a)
  assert.equal(fade(0, 42), 0)
  assert.equal(fade(0, 70), 1)
  assert.equal(fade(0, 110), 0)
  assert.equal(fade(w - 1, 110), 0)
  assert.equal(fade(40, 0), 0)
  assert.equal(fade(40, h - 1), 1)
})

test('站立表情层的透明留白内也会截翼，平直底边贴框且不淡化', () => {
  const a = pixels()
  for (let y = 20; y < 140; y++) a.fill(255, y * w + 5, y * w + 93)
  const { foot, feather } = portraitEdges(w, h, a)
  assert.equal(foot, 10 / h)
  assert.equal(feather(5, 90), 0)
  assert.equal(feather(92, 90), 0)
  assert.equal(feather(50, 139), 1)
})
