import test from 'node:test'
import assert from 'node:assert/strict'
import { createInspect } from '../src/slice/inspect.js'
import { createSource } from './loadSliceHarness.mjs'

const scene = 'v7:yuncangfeng'
const source = createSource()
const { people, inspect, cast } = source.publicCatalog()
const current = source.dynamicFor(scene, 0)
const inspector = createInspect(
  { PEOPLE: people, CAST: { ...cast, [scene]: current.cast }, INTRO: {} },
  {
    inspect: {
      ...inspect,
      chars: current.inspect.chars,
      scenes: {
        [scene]: {
          stages: [{}],
          hotspots: [{ id: 'box', name: '木箱', rects: [[0, 0, 0.6, 0.6]], text: ['一', '二', '三'] }],
        },
      },
    },
  },
)

test('画布居中缩放，contain 留边不能命中，cover 扣掉裁切', () => {
  assert.deepEqual(inspector.fitScale(1920, 1080), { k: 1.5, left: 0, top: 0 })
  assert.deepEqual(inspector.fitScale(2560, 1080), { k: 1.5, left: 320, top: 0 })
  const box = { width: 200, height: 100, left: 12, top: 10 }
  const nat = { w: 100, h: 100 }
  assert.equal(inspector.imgPoint(box, nat, 'contain', [0.5, 0.5], 12, 60), null)
  assert.deepEqual(inspector.imgPoint(box, nat, 'cover', [0.5, 0.5], 112, 10), [0.5, 0.25])
})

test('云苍峰按人物编号命中，透明像素穿到热区，热区外返回背景，层数封顶', () => {
  const pic = { box: { left: 0, top: 0, width: 100, height: 100 }, nat: { w: 100, h: 100 } }
  const options = { scene, stage: 0, x: 50, y: 50, pic }
  const hit = (alpha) =>
    inspector.hitTest({
      ...options,
      figs: [
        { ...pic, id: current.cast.who.find((w) => w.main).id, fit: 'contain', pos: [0.5, 0.5], alpha: () => alpha },
      ],
    })
  assert.equal(hit(255).id, 'yun_cang_feng')
  assert.equal(inspector.look({}, hit(255), options).title, '查看 · 云苍峰')
  const hot = hit(inspector.ALPHA_MIN)
  assert.equal(hot.key, 'scene:box')
  assert.equal(inspector.hitTest({ ...options, x: 80 }).kind, 'bg')
  const seen = {}
  const layers = Array.from({ length: 5 }, () => inspector.look(seen, hot, options))
  assert.deepEqual(
    layers.map((x) => x.n),
    [1, 2, 3, 4, 4],
  )
  assert.equal(layers[4].capped, true)
  assert.equal(inspector.advance(seen, { ...layers[4], t: hot }, options), null)
})
