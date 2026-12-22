// 2026-12-22 国家线人物关系解耦（用户 2026-12-21 19:15 定）之后，给「和并步前逐字比」的那批测试用的窄例外：
// 只放开下面这些拍的文字字段，和四位角色被摘掉的关系名预填；别的字段、别的拍照旧逐字比。
// 这些拍现在的文字由 tests/nationDecoupleRelations.test.mjs 钉。
export const DECOUPLED_EVENT_IDS = new Set([
  'lyl.event.taiquan_afterfall_06_beat', 'lcq.event.yun_ruyao_private_vow', 'lyl.event.debut_yunruyao',
  'lyg.event.s02_04', 'lyg.event.s02_05', 'lcq.event.s07_04_zhuo_subdued', 'lcq.event.s07_09_hengtang_ambush',
  'lcq.event.s12_03_xiaozi_controls_zhuo', 'lyl.event.debut_zhuoyunjun', 'lyg.event.s03_04',
  'lyg.event.changgan_interlude_05_beat', 'lyg.event.han_succession_03_beat', 'lyl.event.xiaozi_binds_yu_sisters',
]);
const DROPPED_PREFILL = { 'liuchao.character.yun_ru_yao': null, 'liuchao.character.bai_nichang': null, 'liuchao.character.yang_yuhuan': '暧昧接触', 'liuchao.character.yin_fulan': '被控制' };

/** 解耦过的拍去掉文字字段再比；别的拍原样返回。 */
export function sansDecoupledText(event) {
  if (!event || !DECOUPLED_EVENT_IDS.has(event.id)) return event;
  const { name: _n, description: _d, axisBeat: _b, objective: _o, ...rest } = event;
  const contract = rest.playerCompletionContract;
  if (!contract?.actions) return rest;
  return { ...rest, playerCompletionContract: { ...contract, actions: contract.actions.map(({ label: _l, actionText: _t, outcomeText: _s, ...action }) => action) } };
}

/** 整关去掉事件后的那一半（带 canon）：四位角色被摘掉的预填在新旧两边都去掉。 */
export function sansPrefill(doc) {
  const dropped = entry => entry.characterId in DROPPED_PREFILL && (DROPPED_PREFILL[entry.characterId] === null || DROPPED_PREFILL[entry.characterId] === entry.relation);
  if (!doc.canon?.playerRelationships) return doc;
  return { ...doc, canon: { ...doc.canon, playerRelationships: doc.canon.playerRelationships.filter(entry => !dropped(entry)) } };
}

/** 整关：解耦过的拍去文字字段，预填同上。 */
export function sansDecoupling(doc) {
  return {
    ...sansPrefill(doc),
    scenario: { ...doc.scenario, events: doc.scenario.events.map(sansDecoupledText) },
  };
}
