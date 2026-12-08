// 用户 2026-12-01 09:38 定（甲）：在队的人默认在场，路途卡「同行」也显示在队的人。
// 例外：权威暂留（进鬼王峒时凝羽留在峒外）、场景账明确记了去向的人。六朝测试 2026-11-30 报告 P1：晋、宋、秦进线档读入后小紫算离场、同行还是凝羽。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const P = await loadTs('../src/modules/scenarioMods/presence.ts');
const S = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const PL = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const saveOf = name => json(`tests/fixtures/checkpoints/${name}.json`).saves[0].存档数据;
const rt = save => save.世界.状态.剧本模组;
const XIAO_ZI = 'liuchao.character.xiao_zi', NING_YU = 'liuchao.character.ning_yu';

test('晋、宋、秦进线档：在队的人在场、在同行里，不在离场名单里；已离队的凝羽不沿用上一张路途卡', () => {
  for (const [line, party] of [['jin', ['小紫']], ['song', ['小紫']], ['qin', ['小紫']]]) {
    const save = saveOf(`formal-${line}-entry`), state = rt(save);
    // 夹具 2026-12-01 重生后不再带这条旧记录；这里照旧档的样子塞回去（现象的来源），下面读的都是现算口径
    state.departedCast = [...new Set([...(state.departedCast || []), XIAO_ZI])];
    const departed = P.departedPresentNames(state);
    const present = S.computeScenarioPresence(save).presentNames;
    const companions = T.currentTravelCompanions(save, state);
    for (const name of party) {
      assert.ok(!departed.includes(name), `${line}：${name} 不该算离场`);
      assert.ok(present.has(name), `${line}：${name} 该在场`);
      assert.ok(companions.includes(name), `${line}：${name} 该在同行里`);
    }
    assert.ok(!PL.partyRoster(state).has(NING_YU) && !companions.includes('凝羽'), `${line}：凝羽已留村，不在同行里`);
    if (line === 'qin') assert.ok(!present.has('萧遥逸') && !companions.includes('萧遥逸'), '秦：萧遥逸收束后不跟来咸阳');
  }
});

test('例外：权威暂留的人不算在场；场景账明确记了离开的人不算在场', () => {
  const stay = saveOf('nanhuang-05b-inn-stay-before-rejoin'), state = rt(stay);
  assert.ok(PL.partyRoster(state).has(NING_YU), '凝羽在队');
  assert.ok(P.authoritativeAbsentCharacterIds(state).includes(NING_YU), '夹具：凝羽暂留峒外');
  assert.ok(!P.partyPresentCharacterIds(state).includes(NING_YU));
  assert.ok(P.departedPresentNames(state).includes('凝羽'));
  assert.ok(!S.computeScenarioPresence(stay).presentNames.has('凝羽'));
  assert.ok(!T.currentTravelCompanions(stay, state).includes('凝羽'));

  const song = saveOf('formal-song-entry'), s = rt(song);
  s.sceneLedger ||= { receipts: [], actors: {} };
  s.sceneLedger.actors[XIAO_ZI] = { name: '小紫', characterId: XIAO_ZI, status: 'departed', eventId: 'test.event', actionId: 'test' };
  assert.ok(P.departedPresentNames(s).includes('小紫'));
  assert.ok(!S.computeScenarioPresence(song).presentNames.has('小紫'));
});

test('不在队的人照旧：南荒进线档里小紫还没入队，不因这条规则在场', () => {
  const save = saveOf('formal-nanhuang-entry'), state = rt(save);
  assert.ok(!PL.partyRoster(state).has(XIAO_ZI));
  assert.ok(!S.computeScenarioPresence(save).presentNames.has('小紫'));
  for (const name of ['凝羽', '武二郎']) assert.ok(S.computeScenarioPresence(save).presentNames.has(name), name);
});

test('读档修补：旧档离场名单里的在队者摘掉，上一张路途卡的同行去掉已离队的、补上在队的；卡上文字里的「同行」一段跟着改，别的不动；再跑一次不变', async () => {
  const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  for (const line of ['jin', 'song', 'qin']) {
    const save = saveOf(`formal-${line}-entry`), state = rt(save);
    // 照 REPORT-8092-7092e0cc 里旧正式档的样子：小紫在离场名单里，同行是南荒那段路的三个人
    state.departedCast = [...new Set([...(state.departedCast || []), XIAO_ZI])];
    const card = state.travelLedger?.lastCard;
    if (card) card.companions = ['凝羽', '祁远', '朱老头'];
    const text = card?.text, others = state.departedCast.filter(id => id !== XIAO_ZI);
    assert.equal(LR.repairPartyPresence(save), true, line);
    assert.ok(!state.departedCast.includes(XIAO_ZI), `${line}：小紫不在离场名单`);
    assert.deepEqual(state.departedCast, others, `${line}：其余离场的人不动`);
    if (card) {
      assert.deepEqual(card.companions, ['祁远', '朱老头', '小紫'], line);
      // 文字里「同行：…」一段跟着名单改（总策划 2026-12-01 12:30），其余各段原样
      const segs = t => t.split('｜');
      assert.equal(segs(card.text).find(part => part.startsWith('同行：')), '同行：祁远、朱老头、小紫', line);
      assert.doesNotMatch(card.text, /凝羽/, line);
      assert.deepEqual(segs(card.text).filter(part => !part.startsWith('同行：')), segs(text).filter(part => !part.startsWith('同行：')), `${line}：别的段不动`);
    }
    assert.equal(LR.repairPartyPresence(save), false, `${line}：幂等`);
    // 名单已经对过、只剩文字没跟上的档（REPORT-8092-c6dce361 的晋进线档）：只改文字那一段
    if (card) {
      card.text = text;
      assert.equal(LR.repairPartyPresence(save), true, `${line}：只剩文字没跟上`);
      assert.deepEqual(card.companions, ['祁远', '朱老头', '小紫'], line);
      assert.doesNotMatch(card.text, /凝羽/, line);
      assert.equal(LR.repairPartyPresence(save), false, `${line}：幂等`);
    }
  }
  // 不该动的：南荒进线档（凝羽、武二郎在队）、权威暂留档
  for (const name of ['formal-nanhuang-entry', 'nanhuang-05b-inn-stay-before-rejoin', 'nanhuang-04b-before-letter-id']) {
    const save = saveOf(name), before = JSON.stringify([rt(save).departedCast, rt(save).travelLedger?.lastCard]);
    // 2026-12-01 13:18 起读档还会把在队且在场的人位置对到主角所在，返回值可能为 true；这里只看离场名单和路途卡不动，第二次不再有改动。
    LR.repairPartyPresence(save);
    assert.equal(JSON.stringify([rt(save).departedCast, rt(save).travelLedger?.lastCard]), before, name);
    assert.equal(LR.repairPartyPresence(save), false, `${name}：幂等`);
  }
});

test('重生后的晋、宋、秦进线档：档里的离场名单不含在队的人', () => {
  for (const line of ['jin', 'song', 'qin']) {
    const state = rt(saveOf(`formal-${line}-entry`));
    for (const id of PL.partyRoster(state)) assert.ok(!(state.departedCast || []).includes(id), `${line} ${id}`);
  }
});

// 六朝测试 2026-12-08 真机（8092 edcb68bb）P1：晋、秦进线小紫在队、位置也对，连续两回合正文没点她的名，秦只写「随从」。
test('提示词里写明同行的人：晋、秦进线档有小紫；没人在队时不加这一行；暂留的人不列', () => {
  for (const line of ['jin', 'qin']) {
    const prompt = S.buildScenarioStoryPrompt(saveOf(`formal-${line}-entry`));
    const row = prompt.split('\n').find(text => text.startsWith('【同行的人】'));
    assert.ok(row, `${line}：该有同行这一行`);
    assert.match(row, /小紫[^。]*此刻与你同行/);
    assert.ok(!row.includes('凝羽') && !row.includes('程宗扬'), `${line}：已离队的和主角自己不列`);
  }
  const alone = saveOf('formal-jin-entry');
  PL.partyRoster(rt(alone)).forEach(id => { rt(alone).sceneLedger ||= { receipts: [], actors: {} }; rt(alone).sceneLedger.actors[id] = { name: id, characterId: id, status: 'departed', eventId: 'test.event', actionId: 'test' }; });
  assert.ok(!S.buildScenarioStoryPrompt(alone).includes('【同行的人】'));
  const stay = S.buildScenarioStoryPrompt(saveOf('nanhuang-05b-inn-stay-before-rejoin'));
  assert.ok(!(stay.split('\n').find(text => text.startsWith('【同行的人】')) || '').includes('凝羽'), '暂留峒外的凝羽不列');
});
