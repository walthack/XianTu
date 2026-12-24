// 用户 2026-12-24 20:47 SGT 定（规则库 R-087）：各关静态人物卡、预填 playerRelationships、势力／人物关系标签
// 只写客观江湖／朝堂身份，不写死要靠独立人物线推进才有的亲密名分（未婚妻、妻室、侍妾、侍奴、后宫、情人……）。
// 这里只查这三类静态数据，不查事件／拍子正文（主线亲密拍、人物线可选拍不归这条管），也不查 profile.notes。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const DATA = 'src/modules/scenarioMods/builtins/data';
const STAGES = [
  ...readdirSync(new URL(`../${DATA}`, import.meta.url)).filter(f => f.endsWith('.json')).map(f => json(`${DATA}/${f}`)),
  json('src/modules/contentPacks/packs/qin/stage-qin-xianyang.json'),
];

// 人物卡：role、description、profile.origin、profile.personality、profile.memories、affiliations[].role
// 「后宫」前面排除「太／皇」，免得误伤「韦太后宫女」这类断句
const CARD_BANNED = /未婚妻|妻室|正室|正妻|侍妾|妾室|夫妾|(?<![太皇])后宫|侍姬|侍奴|侍婢|性奴|女奴|主奴|情人|情侣|情妇|伴侣|私奔|玩物|内眷/;
// 主角一方的势力：归属里连「奴婢／女主人／妻／妾」也不写
const PLAYER_FACTIONS = new Set(['x2d33e1eaf9', 'xe6bd0066c9', 'wuyang_hou', 'wuyang_houfu', 'cheng_shi_shang_hui', 'pengyi', 'pan_jiang_cheng']);
const PLAYER_AFF_BANNED = /奴婢|女主人|妻|妾/;
// 预填 playerRelationships：relation 和 memories
const PREFILL_BANNED = /妻|妾|(?<![太皇])后宫|侍姬|侍奴|侍婢|奴婢|女奴|性奴|主奴|情人|情侣|情妇|伴侣|性关系|私奔|玩物|肌肤之亲|暧昧|交合|品箫/;
// 势力关系 tags、人物关系 relation／tags
const TAG_BANNED = /情人|情侣|恋人|伴侣|肌肤之亲|暧昧|侍妾|侍姬|侍奴|主奴|正妻|未婚妻|妻室|(?<![太皇])后宫/;

// 例外只有两类：和主角无关的 NPC 之间的关系；「同行伴侣」这种只是同行的说法。新增例外要写明是谁和谁。
const CARD_EXEMPT = [
  ['liuchao.character.sun_shou', '襄邑侯正妻（襄城君）'], // 吕冀之妻
  ['liuchao.character.xiang_cheng_jun', '襄邑侯吕冀的正室夫人'], // 同一人在太泉核心关的另一张卡
  ['liuchao.character.dan_chen', '如一件精美的玩物'], // 被鬼巫王驱使
  ['liuchao.character.dan_chen', '女奴'], // 鬼王峒的女奴
  ['liuchao.character.su_daji', '视馆下男宠如掌中玩物毫不怜惜'], // 苏妲己对馆中男宠
];
const PREFILL_EXEMPT = new Set(['同行伴侣']); // lcq.stage_06 凝羽、乐明珠：同路而行
const TAG_EXEMPT_PAIRS = [
  /bai_hu_shang_guan\|.*hua_miao|hua_miao\|.*bai_hu_shang_guan/, // 武二郎与苏荔
  /tai_wei_fu/, // 高衙内逼婚李师师
  /wu_er_lang\|.*su_li/, // 武二郎与苏荔
  /yuan_tiangang\|.*yang_yuhuan/, // 袁天罡的「梦中情人（已破灭）」
];

const tail = id => String(id).split('.').pop();

/** 返回这一关里写死亲密名分的条目，一条一句。 */
function violations(stage) {
  const found = [];
  const at = stage.manifest.id;
  const canon = stage.canon || {};
  for (const character of canon.characters || []) {
    const exempt = text => CARD_EXEMPT.some(([id, piece]) => id === character.id && text.includes(piece));
    const check = (field, text) => {
      if (typeof text === 'string' && CARD_BANNED.test(text) && !exempt(text)) found.push(`${at}：${character.name} 的 ${field}「${text}」`);
    };
    check('role', character.role);
    check('description', character.description);
    check('profile.origin', character.profile?.origin);
    for (const text of character.profile?.personality || []) check('profile.personality', text);
    for (const text of character.profile?.memories || []) check('profile.memories', text);
    for (const affiliation of character.affiliations || []) {
      check('affiliations', affiliation.role);
      if (PLAYER_FACTIONS.has(tail(affiliation.factionId)) && PLAYER_AFF_BANNED.test(affiliation.role || '')) {
        found.push(`${at}：${character.name} 在主角势力 ${affiliation.factionId} 的归属「${affiliation.role}」`);
      }
    }
  }
  for (const entry of canon.playerRelationships || []) {
    for (const text of [entry.relation, ...(entry.memories || [])]) {
      if (typeof text === 'string' && PREFILL_BANNED.test(text) && !PREFILL_EXEMPT.has(text)) found.push(`${at}：预填关系 ${entry.characterId}「${text}」`);
    }
  }
  for (const relation of canon.factionRelationships || []) {
    const pair = `${relation.fromFactionId}|${relation.toFactionId}`;
    if (TAG_EXEMPT_PAIRS.some(re => re.test(pair))) continue;
    for (const tag of relation.tags || []) if (TAG_BANNED.test(tag)) found.push(`${at}：势力关系 ${pair} 的 tag「${tag}」`);
  }
  for (const relation of canon.relationships || []) {
    const pair = `${relation.fromCharacterId}|${relation.toCharacterId}`;
    if (TAG_EXEMPT_PAIRS.some(re => re.test(pair))) continue;
    for (const text of [relation.relation, ...(relation.tags || [])]) {
      if (typeof text === 'string' && TAG_BANNED.test(text)) found.push(`${at}：人物关系 ${pair}「${text}」`);
    }
  }
  return found;
}

test('检查本身管用：写回侍妾／未婚妻／后宫／情人会被抓到', () => {
  const stage = {
    manifest: { id: 'test.stage' },
    canon: {
      characters: [
        { id: 'liuchao.character.a', name: '甲', role: '程宗扬的侍妾', description: '如今成了后宫一员', affiliations: [{ factionId: 'liuchao.faction.x2d33e1eaf9', role: '奴婢' }], profile: { origin: '未婚妻', personality: ['温顺内眷'], memories: ['最终私奔'] } },
        { id: 'liuchao.character.sun_shou', name: '孙寿', affiliations: [{ factionId: 'lyl.faction.lyu_clan', role: '襄邑侯正妻（襄城君）' }] },
      ],
      playerRelationships: [{ characterId: 'liuchao.character.a', relation: '情人', memories: ['两人已有肌肤之亲'] }, { characterId: 'liuchao.character.b', relation: '同行伴侣' }],
      factionRelationships: [{ fromFactionId: 'f.a', toFactionId: 'f.b', tags: ['盟友', '情人/合作者'] }],
      relationships: [{ fromCharacterId: 'c.a', toCharacterId: 'c.b', relation: '主从（正妻与侍姬）' }],
    },
  };
  const found = violations(stage);
  assert.equal(found.length, 10, found.join('\n'));
  assert.ok(!found.some(line => /孙寿|同行伴侣/.test(line)), 'NPC 之间的夫妻、单纯同行不算');
});

test('各关静态人物卡、预填关系、势力／人物关系标签不写死亲密名分', () => {
  assert.equal(STAGES.length, 38, '37 个内置关加秦线关');
  const found = STAGES.flatMap(violations);
  assert.deepEqual(found, [], `写死了亲密名分：\n${found.join('\n')}`);
});

test('只清名分，人和客观身份都还在', () => {
  const card = (stageId, id) => STAGES.find(s => s.manifest.id === stageId).canon.characters.find(c => c.id === id);
  const roles = c => c.affiliations.map(a => `${tail(a.factionId)}:${a.role}`);
  assert.ok(roles(card('lyg.mijing_rumen', 'liuchao.character.yun_ru_yao')).includes('yun_shi_shang_hui:小姐'), '云如瑶仍是云家小姐');
  assert.match(card('lyg.han_succession', 'liuchao.character.bai_nichang').description, /瑶池宗大师姐/);
  assert.match(card('lyg.changgan_begins', 'liuchao.character.zhao_feiyan').role, /皇后/);
  assert.match(card('lyg.buddhist_conspiracy', 'liuchao.character.lv_zhi').role, /太后/);
  assert.ok(roles(card('lyl.taiquan_afterfall', 'liuchao.character.zhuo_yunjun')).includes('tai_yi_zhen_zong:教御'), '卓云君仍是太乙真宗教御');
  const xiaozi = STAGES.find(s => s.manifest.id === 'lyg.liangzhou_league').canon.playerRelationships.find(e => e.characterId === 'liuchao.character.xiao_zi');
  assert.equal(xiaozi.favorability, 90, '预填好感没动');
  assert.doesNotMatch(xiaozi.relation, PREFILL_BANNED);
});

// 2026-12-25：总表也不写死（裁定簿 #255）。关卡文件干净还不够——开档时总表会按本关相位覆盖 role／description／origin。
test('经角色总表还原后的人物卡同样不带亲密名分', async () => {
  const { loadTs } = await import('./loadTs.mjs');
  const { resolveScenarioCharacters } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
  const found = [];
  for (const stage of STAGES) {
    const characters = structuredClone(stage.canon?.characters || []);
    resolveScenarioCharacters(characters, stage.manifest.id);
    for (const character of characters) {
      for (const [field, text] of [['role', character.role], ['description', character.description], ['profile.origin', character.profile?.origin]]) {
        if (typeof text !== 'string' || !CARD_BANNED.test(text)) continue;
        if (CARD_EXEMPT.some(([id, piece]) => id === character.id && text.includes(piece))) continue;
        found.push(`${stage.manifest.id}：${character.name} 的 ${field}「${text}」`);
      }
      // 【关系】只认本关相位自己写的「尚未…」一类开场关系，不回落全书终态。
      for (const note of character.profile?.notes || []) {
        if (String(note).startsWith('【关系】') && CARD_BANNED.test(note) && !/尚未|尚无/.test(note)) found.push(`${stage.manifest.id}：${character.name} 的备注「${note}」`);
      }
    }
  }
  assert.deepEqual(found, [], `总表还原后仍带亲密名分：\n${found.join('\n')}`);
});

test('角色总表的身份概括不写主角一方的亲密名分', () => {
  const registry = json('src/modules/scenarioMods/builtins/character-registry.json');
  const found = registry.characters
    .filter(entry => CARD_BANNED.test(entry.staticProfile?.identitySummary || ''))
    .map(entry => `${entry.canonicalName}：${entry.staticProfile.identitySummary}`);
  assert.deepEqual(found, []);
});
