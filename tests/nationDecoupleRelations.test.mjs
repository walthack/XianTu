// 用户 2026-12-21 19:15 SGT 定：国家线只演事件本身、可加减好感，不写死人物关系；关系变化只看好感和人物线。
// 这里钉三件事：
// a. 已解耦的国家线拍：事件还在（id、动作 id、主线位置不变），文字里不再写死婚约／私奔／私定／侍奴这类关系结果。
// b. 云如瑶、白霓裳登场不再预填关系名和好感；杨玉环不再预填「暧昧接触」，尹馥兰不再预填「被控制」。
// c. 只点主线走到汉线开头：云如瑶的关系名不是婚约类，好感没有被预填顶到高档。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const DATA = 'src/modules/scenarioMods/builtins/data';
const STAGES = readdirSync(new URL(`../${DATA}`, import.meta.url)).filter(f => f.endsWith('.json')).map(f => json(`${DATA}/${f}`));
const PACKS = 'src/modules/contentPacks/packs';
const RAILS = readdirSync(new URL(`../${PACKS}`, import.meta.url))
  .flatMap(dir => { try { return json(`${PACKS}/${dir}/rails.generated.json`); } catch { return []; } });
const eventOf = id => STAGES.flatMap(s => s.scenario.events).find(e => e.id === id);
const railOf = id => RAILS.find(p => p.orderedEventIds.includes(id));
const textsOf = event => [
  event.name, event.description, event.axisBeat, event.objective,
  ...(event.playerCompletionContract?.actions || []).flatMap(a => [a.label, a.actionText, a.outcomeText?.success]),
  railOf(event.id)?.contracts.find(c => c.eventId === event.id)?.mustReach,
].filter(Boolean).join('\n');

// 事件 id → [动作 id 列表, 是否在主线 rail 上, 不该再出现的写法]
const DECOUPLED = {
  'lyl.event.taiquan_afterfall_06_beat': [['advance_declared_objective'], true, /私奔|提亲|带走云如瑶/],
  'lcq.event.yun_ruyao_private_vow': [['visit_yun_ruyao_before_jiangzhou'], false, /私定|定约|只嫁给他/],
  'lyl.event.debut_yunruyao': [['advance_curated_event'], false, /以身相许/],
  'lyg.event.s02_04': [['advance_declared_objective'], true, /婚事|婚期/],
  'lyg.event.s02_05': [['advance_declared_objective'], true, /婚事|婚礼/],
  'lcq.event.s07_04_zhuo_subdued': [['advance_declared_objective'], true, /玩物|受制变量/],
  'lcq.event.s07_09_hengtang_ambush': [['advance_declared_objective'], true, /性奴/],
  'lcq.event.s12_03_xiaozi_controls_zhuo': [['advance_declared_objective'], true, /彻底臣服|受制关系重新锁定/],
  'lyl.event.debut_zhuoyunjun': [['advance_curated_event'], false, /奴婢身份|托庇门下|依附程宗扬门下|被小紫收服/],
  'lyg.event.s03_04': [['advance_declared_objective'], true, /戏弄|羞恼/],
  'lyg.event.changgan_interlude_05_beat': [['advance_declared_objective'], true, /婚姻|接下恳求/],
  'lyg.event.han_succession_03_beat': [['advance_declared_objective'], true, /愿留程府|争宠/],
  'lyl.event.xiaozi_binds_yu_sisters': [['watch_xiaozi_subdue_baiying', 'confirm_yu_sisters_bound'], false, /侍奴|收服/],
};

test('a. 已解耦的拍：事件、动作、主线位置都还在，文字不再写死关系结果', () => {
  for (const [id, [actionIds, onRail, banned]] of Object.entries(DECOUPLED)) {
    const event = eventOf(id);
    assert.ok(event, `${id} 事件还在`);
    assert.deepEqual(event.playerCompletionContract.actions.map(a => a.id), actionIds, `${id} 动作没变`);
    assert.equal(Boolean(railOf(id)), onRail, `${id} 在不在主线 rail 上没变`);
    assert.doesNotMatch(textsOf(event), banned, id);
    for (const field of ['name', 'description', 'objective']) assert.ok(String(event[field] || '').trim(), `${id} 的 ${field} 不是空的`);
  }
});

test('a. 秦线两拍：见虞氏姐妹、保下虞氏姐妹不再替玩家答应收留', () => {
  const texts = json(`${PACKS}/qin/qin-texts.json`);
  const own = Object.entries(texts).filter(([key]) => /qin_yu_sisters_(refuge|act2)\./.test(key));
  assert.ok(own.length >= 16, '两拍的文字都还在');
  for (const [key, value] of own) assert.doesNotMatch(String(value), /答应给她们|留在你身边|从此在咸阳跟着他|在我这里躲着/, key);
  assert.match(texts['qin.liuchao.event.qin_yu_sisters_act2.axisBeat'], /程宗扬出手保下她们/, '保下这件事本身还在');
});

test('a. 缺席版和线卡摘要跟着改了', () => {
  const absence = JSON.stringify(json('mod-kit/absence-variants.json').entries.filter(e => ['lyl.event.taiquan_afterfall_06_beat', 'lyg.event.s02_05'].includes(e.eventId)));
  assert.doesNotMatch(absence, /私奔|提亲|婚事|婚礼/);
  assert.doesNotMatch(readFileSync(new URL(`../${PACKS}/taiquan/secondary-lines.json`, import.meta.url), 'utf8'), /成了她的侍奴/);
});

const YUN_RUYAO = 'liuchao.character.yun_ru_yao';
const NO_PREFILL = { [YUN_RUYAO]: null, 'liuchao.character.bai_nichang': null, 'liuchao.character.yang_yuhuan': /暧昧/, 'liuchao.character.yin_fulan': /被控制/ };

test('b. 四位角色登场不再预填写死的关系名', () => {
  let seenCharacters = 0;
  for (const stage of STAGES) {
    seenCharacters += stage.canon.characters.filter(c => c.id in NO_PREFILL).length;
    for (const entry of stage.canon.playerRelationships || []) {
      if (!(entry.characterId in NO_PREFILL)) continue;
      const banned = NO_PREFILL[entry.characterId];
      assert.ok(banned, `${stage.manifest.id}：${entry.characterId} 不该有预填（现为「${entry.relation}」${entry.favorability}）`);
      assert.doesNotMatch(entry.relation, banned, `${stage.manifest.id}：${entry.characterId}`);
    }
  }
  assert.ok(seenCharacters > 20, '这四个人还在各关名册里，不是把人删了');
});

test('c. 只点主线走到汉线开头：云如瑶不是「未婚夫」，好感没有被预填顶上去', async () => {
  const save = await withFixedHost(async () => {
    const mods = await loadMainlineMods();
    let current = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
    for (let n = 0; n < 1200 && rt(current).modId !== 'lyl.luoyang_cloud_secret'; n++) current = step(current, mods, n).save;
    return current;
  });
  assert.equal(rt(save).modId, 'lyl.luoyang_cloud_secret', '走到了汉线洛都关');
  const record = Object.values(save.社交.关系).find(npc => npc.名字 === '云如瑶');
  if (!record) return; // 没进关系档也算没有预填
  assert.doesNotMatch(String(record.与玩家关系), /未婚|夫妻|妻|侍姬|伴侣/, `关系名是「${record.与玩家关系}」`);
  assert.ok(record.好感度 < 50, `好感 ${record.好感度}：只点主线不该到感情深化那一档`);
});
