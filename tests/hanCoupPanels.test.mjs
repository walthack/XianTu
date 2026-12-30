import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from '@vue/compiler-sfc'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { loadTs } from './loadTs.mjs'

const { attitudeLabelOf } = await loadTs('../src/modules/scenarioMods/characterPhases.ts')
const { tierOf } = await loadTs('../src/modules/scenarioMods/affinityLadder.ts')

// 只挂载关系标签所在的模板片段，避免初始化地图、存档与聊天服务。
function fragment(panel, className) {
  const file = new URL('../src/components/dashboard/' + panel + '.vue', import.meta.url)
  const { descriptor } = parse(readFileSync(file, 'utf8'))
  function find(node) {
    if (node.props?.some(p => p.name === 'class' && p.value?.content === className)) return node.loc.source
    for (const child of node.children || []) {
      const found = find(child)
      if (found) return found
    }
  }
  const template = find(descriptor.template.ast)
  assert.ok(template, className)
  return template
}

test('关系详情、结缘录和宗门成员只展示一套态度，其他角色保留原关系', async () => {
  const template = [
    fragment('RelationshipNetworkPanel', 'detail-badges'),
    fragment('CharacterDetailsPanel', 'relationship-row'),
    fragment('components/SectMembersContent', 'detail-item relation'),
  ].join('')
  for (const [actorId, value] of [['liuchao.character.lv_zhi', -1], ['liuchao.character.lv_zhi', 19],
    ['liuchao.character.lv_zhi', 20], ['liuchao.character.lv_zhi', 50], ['liuchao.character.yun_cang_feng', 20]]) {
    const npc = { 角色ID: actorId, 好感度: value, 与玩家关系: '原关系', 名字: '角色' }
    const attitude = attitudeLabelOf(actorId, value), tier = tierOf(value)
    const app = createSSRApp({
      template,
      components: { Heart: { render: () => null } },
      setup: () => ({
        selectedPerson: npc, attitude, topRelationships: [{ actorId, npc, attitude, tier }],
        member: { attitude, relation: '同门原档' },
        getIntimacyTierName: () => tier.name, getIntimacyTierDesc: () => tier.desc,
        getIntimacyClass: () => '', getFavorabilityClass: () => '', getRelationClass: () => '',
        isSpecialNpc: () => false, formatRealmDisplay: () => '',
      }),
    })
    const html = await renderToString(app)
    if (attitude) {
      assert.doesNotMatch(html, /原关系|同门原档/)
      assert.equal(html.replace(/<[^>]+>/g, '').split(attitude).length - 1, 3)
    } else {
      assert.equal(html.split('原关系').length - 1, 2)
      assert.ok(html.includes('同门原档') && html.includes(tier.name))
    }
  }
})
