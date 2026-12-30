// 2026-12-22 国家线人物关系解耦（用户 2026-12-21 19:15 定）之后，给「和并步前逐字比」的那批测试用的窄例外：
// 只放开下面这些拍的文字字段，和四位角色被摘掉的关系名预填；别的字段、别的拍照旧逐字比。
// 这些拍现在的文字由 tests/nationDecoupleRelations.test.mjs 钉。
export const DECOUPLED_EVENT_IDS = new Set([
  'lyl.event.taiquan_afterfall_06_beat', 'lyl.event.debut_yunruyao',
  'lyg.event.s02_05', 'lcq.event.s07_04_zhuo_subdued', 'lcq.event.s07_09_hengtang_ambush',
  'lcq.event.s12_03_xiaozi_controls_zhuo', 'lyl.event.debut_zhuoyunjun', 'lyg.event.s03_04',
  'lyg.event.changgan_interlude_05_beat', 'lyg.event.han_succession_03_beat', 'lyl.event.xiaozi_binds_yu_sisters',
]);
const DROPPED_PREFILL = { 'liuchao.character.yun_ru_yao': null, 'liuchao.character.bai_nichang': null, 'liuchao.character.yang_yuhuan': '暧昧接触', 'liuchao.character.yin_fulan': '被控制' };

// 2026-12-30 V4 定情信物（规则库 R-009、R-091，用户 2026-12-29 定）：宋线嫁祸两拍的说法条件只换读取载体（隐藏完成记录 → 背包信物、人物卡状态），
// 并按 variantGateRatchet 给读信物的说法补了检查用的 playerVisibleHint。新旧两边都把条件换回旧路径、摘掉 playerVisibleHint 再比；别的字段照旧逐字比。
// 现在的条件与三种档的新旧对照由 tests/keepsakeFrame.test.mjs 钉。
const V4_READ_CARRIER = { 'item.lcq.item.yunwen_handkerchief.held': 'done.lcq.event.yun_ruyao_private_vow', 'cardState.liuchao.cardstate.yun_ru_yao_wudu_reunion': 'done.lyl.event.han_wudu_bingsi' };
const V4_EVENT_IDS = new Set(['lyl.event.xiaoyingzhou_blacksea_trap_09_beat', 'lyl.event.song_ruyao_frame']);
function sansV4ReadCarrier(event) {
  if (!event || !V4_EVENT_IDS.has(event.id) || !Array.isArray(event.narrativeVariants)) return event;
  return { ...event, narrativeVariants: event.narrativeVariants.map(({ playerVisibleHint: _h, ...variant }) => ({ ...variant, when: (variant.when || []).map(c => ({ ...c, path: V4_READ_CARRIER[c.path] || c.path })) })) };
}

/** 解耦过的拍去掉文字字段再比；别的拍原样返回。 */
export function sansDecoupledText(event) {
  event = sansV4ReadCarrier(event);
  if (!event || !DECOUPLED_EVENT_IDS.has(event.id)) return event;
  const { name: _n, description: _d, axisBeat: _b, objective: _o, ...rest } = event;
  const contract = rest.playerCompletionContract;
  if (!contract?.actions) return rest;
  return { ...rest, playerCompletionContract: { ...contract, actions: contract.actions.map(({ label: _l, actionText: _t, outcomeText: _s, ...action }) => action) } };
}

/** 整关去掉事件后的那一半（带 canon）：四位角色被摘掉的预填在新旧两边都去掉。 */
export function sansPrefill(doc) {
  const dropped = entry => entry.characterId in DROPPED_PREFILL && (DROPPED_PREFILL[entry.characterId] === null || DROPPED_PREFILL[entry.characterId] === entry.relation);
  if (!doc.canon?.playerRelationships) return sansStaticCards(doc);
  return sansStaticCards({ ...doc, canon: { ...doc.canon, playerRelationships: doc.canon.playerRelationships.filter(entry => !dropped(entry)) } });
}

// 2026-12-24 静态人物卡名分清理（规则库 R-087，用户 2026-12-24 20:47 定）：下面这些人的人物卡身份字段、预填关系名，
// 以及势力／人物关系标签，新旧两边都摘掉再比；别的字段、别的人照旧逐字比。现在的文字由 tests/staticCardsNoIntimateTitles.test.mjs 钉。
const CLEANED_CARD_IDS = new Set(['cheng_zongyang', 'zhuo_yunjun', 'xiao_zi', 'pan_jinlian', 'meng_niang', 'bai_nichang', 'yang_yuhuan', 'ruan_xiang_lin', 'lv_zhi', 'zhao_he_de', 'sun_nuan', 'quan_yu_ji', 'ying_su_nv', 'yun_ru_yao', 'jing_li', 'zhao_feiyan', 'sun_shou', 'cheng_guang', 'yun_dan_liu', 'ruan_xiang_ning', 'yin_fulan', 'he_yilian']
  .map(id => `liuchao.character.${id}`).concat('lyg.character.li_jinxiang', 'lyg.character.she_fu_ren', 'lyl.character.np060'));
const CLEANED_PREFILL_IDS = new Set(['ning_yu', 'zhou_fei', 'xiao_zi', 'ruan_xiang_lin', 'lv_zhi', 'zhao_he_de', 'yi_xin', 'quan_yu_ji', 'zhuo_yunjun', 'cheng_guang', 'yun_cang_feng', 'yun_dan_liu', 'huo_zi_meng', 'sun_shou']
  .map(id => `liuchao.character.${id}`).concat('lyg.character.li_jinxiang', 'lyg.character.she_fu_ren'));

/** 整关去掉事件后的那一半（带 canon）：清过名分的人物卡字段、预填关系和关系标签两边都摘掉。 */
export function sansStaticCards(doc) {
  if (!doc.canon) return doc;
  const card = c => {
    if (!CLEANED_CARD_IDS.has(c.id)) return c;
    const { role: _r, description: _d, affiliations: _a, ...rest } = c;
    if (!rest.profile) return rest;
    const { origin: _o, personality: _p, memories: _m, ...profile } = rest.profile;
    return { ...rest, profile };
  };
  const prefill = e => {
    if (!CLEANED_PREFILL_IDS.has(e.characterId)) return e;
    const { relation: _r, memories: _m, favorability: _f, ...rest } = e;
    return rest;
  };
  const untagged = ({ tags: _t, relation: _r, ...rest }) => rest;
  const canon = { ...doc.canon };
  if (canon.characters) canon.characters = canon.characters.map(card);
  if (canon.playerRelationships) canon.playerRelationships = canon.playerRelationships.map(prefill);
  if (canon.factionRelationships) canon.factionRelationships = canon.factionRelationships.map(untagged);
  if (canon.relationships) canon.relationships = canon.relationships.map(untagged);
  return { ...doc, canon };
}

/** 整关：解耦过的拍去文字字段，预填同上。 */
export function sansDecoupling(doc) {
  return {
    ...sansPrefill(doc),
    scenario: { ...doc.scenario, events: doc.scenario.events.map(sansDecoupledText) },
  };
}

/** 补丁表：同一批清理写进去的 op（上面那些人的身份字段、整段预填关系和关系标签）两边都摘掉再比。 */
export function sansStaticCardOps(overlay) {
  const cleaned = path => /^canon\.(playerRelationships|factionRelationships|relationships)$/.test(path)
    || CLEANED_CARD_IDS.has(/^canon\.characters\[id=([^\]]+)\]\.(?:role|description|affiliations|profile\.(?:origin|personality|memories))$/.exec(path)?.[1]);
  return { ...overlay, ops: overlay.ops.filter(op => !cleaned(op.path)) };
}
