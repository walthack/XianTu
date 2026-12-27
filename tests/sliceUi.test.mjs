import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bindInput } from '../src/slice/input.js'
import { createData } from '../src/slice/data.js'
import { createSource } from './loadSliceHarness.mjs'

test('单行粘贴保留完整草稿，选词、长按和 Shift+Enter 均不发送', async () => {
  let draft = '',
    sent = 0
  const input = new EventTarget(),
    button = {}
  input.setRangeText = (text) => {
    input.value = text
  }
  bindInput(
    input,
    button,
    () => {
      draft = input.value
    },
    () => sent++,
  )
  input.onpaste({ clipboardData: { getData: () => '甲\r\n乙\n' + '字'.repeat(197) }, preventDefault() {} })
  assert.equal(draft.length, 201)
  assert.ok(draft.startsWith('甲 乙 '))
  const enter = (props) => input.onkeydown({ key: 'Enter', preventDefault() {}, ...props })
  input.dispatchEvent(new Event('compositionstart'))
  enter()
  button.onclick()
  input.dispatchEvent(new Event('compositionend'))
  enter()
  await new Promise((done) => setTimeout(done, 5))
  enter({ isComposing: true })
  enter({ keyCode: 229 })
  enter({ shiftKey: true })
  enter({ repeat: true })
  assert.equal(sent, 0)
  enter()
  assert.equal(sent, 1)
})

test('六场十三幕仅四处挂事件图，长立绘和头像路径均已锁定', () => {
  const source = createSource()
  const catalog = source.publicCatalog()
  const { EVENT_CG, ART, PEOPLE, standChain } = createData(catalog)
  const images = catalog.sceneKeys.flatMap(({ id, stages }) =>
    Array.from({ length: stages }, (_, index) => [id, index, EVENT_CG[id]?.[index]?.image]),
  )
  assert.equal(images.length, 13)
  assert.deepEqual(
    images.filter((row) => row[2]),
    [
      ['v7:yunruyao', 0, 'art/events/v7_cold_night_vow.jpg'],
      ['v7:sudaji', 0, 'art/events/v7_courtyard_breakthrough.jpg'],
      ['v7:sudaji', 1, 'art/events/v7_mochou_rescue.jpg'],
      ['v7:lvji_tent', 0, 'art/events/v7_lvji_tent_visit.jpg'],
    ],
  )
  assert.equal(ART['v7:yuncangfeng'].lead, 'yun_cangfeng')
  assert.equal(ART['v7:lvji_tent'].lead, 'lv_zhi')
  assert.deepEqual(standChain('lv_zhi', 'happy'), [])
  assert.equal(PEOPLE.lv_ji.crop, '43% 40% / 155%')
  const { files } = JSON.parse(readFileSync(new URL('../scripts/slice/assets.lock.json', import.meta.url)))
  for (const path of [
    ...images.map((row) => row[2]).filter(Boolean),
    'art/lead/yun_cangfeng.webp',
    'art/lead/lv_ji.webp',
    PEOPLE.lv_ji.art.slice(2),
  ])
    assert.match(files[path], /^[a-f0-9]{64}$/)
  assert.deepEqual(
    Object.keys(files).filter((f) => f.startsWith('art/endings/')),
    ['art/endings/lv_zhi_backlash_be.png'],
  )
})

test('切片启动未配置素材根时明确告警，仍允许无外置图片运行', async () => {
  const { releaseAssets } = await import('../scripts/slice/server.mjs')
  const warnings = []
  assert.deepEqual(releaseAssets({}, {}, (message) => warnings.push(message)), {})
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /SLICE_ASSET_ROOT.*图片.*皮肤/)
})

test('构建的素材锁可以独立使用，过期的部署锁不能遮掉首批素材', async () => {
  const { releaseAssets } = await import('../scripts/slice/server.mjs')
  const { tempDirs } = await import('./loadSliceHarness.mjs')
  const dir = tempDirs('release-assets')
  const assets = { version: 1, files: { 'art/lead/lv_ji.webp': 'abc' } }
  const env = { SLICE_ASSET_ROOT: dir.pub }
  const warnings = []
  const warn = (message) => warnings.push(message)
  assert.equal(releaseAssets({ assets }, env, warn).assetLock, assets)
  assert.match(warnings[0], /assets\.lock\.json.*构建内置素材锁/)
  assert.throws(() => releaseAssets({}, env), /构建清单缺少素材锁/)
  assert.throws(() => releaseAssets({ assets }, { SLICE_ASSET_ROOT: dir.pub + '/missing' }), /SLICE_ASSET_ROOT/)
  assert.throws(() => releaseAssets({ assets }, { ...env, SLICE_ASSET_LOCK: dir.pub + '/missing.json' }), /missing.json/)
  const shared = { version: 1, files: { ...assets.files, 'art/lead/draft.webp': 'def' } }
  dir.write('public/assets.lock.json', JSON.stringify(shared))
  assert.deepEqual(releaseAssets({ assets }, env, warn).assetLock.files, assets.files)
  assert.equal(warnings.length, 1, '部署锁正常时不新增告警')
  dir.write('public/assets.lock.json', JSON.stringify({ version: 1, files: {} }))
  assert.throws(() => releaseAssets({ assets }, env), /清单与构建不一致/)
})
