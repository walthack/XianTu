/**
 * 8095 切片 · 按档与幕计算可见字段（只读投影）。
 *
 * 人物事实一律取主仓：当关 canon 人物（已由 builtins 物化、过了阶段门禁）；当关没有的在场对象，只对范围表授权的稳定 id
 * 用 resolveScenarioCharacters 还原最小对象（遵守时点门禁，被封口的不从总表或后关补回）。无依据的身份、称呼、关系留空。
 * 关系按 #286 的关系门过一次：relationStandingOf → applyRelationGate / gateRelationClauses。
 * 在场人物之间的关系用 #287 的 formatPresentNpcRelations，先传完整在场名单再限长；离场的人不进名单。
 *
 * 四套允许字段分开给：truth（程序真相）／judge（裁判）／writer（执笔）／player（玩家）。
 * 这里不读 npcCardLayer、storyContext、旅行与搜刮链，也不回写任何主仓对象或切片存档。
 */
import type { SaveData } from '@/types';
import type { ScenarioMod } from '@/modules/scenarioMods/schema';
import { getRegistryCanonicalId, getRegistryNamesById, resolveScenarioCharacters } from '@/modules/scenarioMods/characterResolver';
import { relationshipOf } from '@/modules/scenarioMods/ledger/affinityIdentity';
import { applyRelationGate, gateRelationClauses, relationStandingOf, type RelationStanding } from '@/modules/scenarioMods/relationStanding';
import { formatPresentNpcRelations, type NpcRelationEdge } from '@/modules/scenarioMods/npcPresentRelations';

export interface CastMember { key: string; characterId: string; role: 'hero' | 'main' | 'side' }

/** 切片存档里与关系有关的最小事实（调用方从 V7 存档里逐项取出，不整份传入）。 */
export interface SaveViewInput {
  modId: string;
  completedEventIds?: string[];
  flags?: Record<string, unknown>;
  acquaintances?: Record<string, unknown>;
  relations?: Array<{ characterId: string; name: string; label?: string; affinity?: number }>;
}

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
};

/**
 * 显式构造 SaveData 读视图：只映射 世界.状态.剧本模组 的 modId／完成证据／flags／acquaintances 与 社交.关系。
 * 每条关系都用 relationshipOf 回读校验（同一人物 id 只许一条）；结果深冻结，下游改不动。
 */
export function buildSaveView(input: SaveViewInput): SaveData {
  if (!input || typeof input.modId !== 'string' || !input.modId) throw new Error('存档读视图缺 modId');
  const relations: Record<string, { 角色ID: string; 名字: string; 好感度: number; 与玩家关系: string }> = {};
  for (const r of input.relations || []) {
    if (!r || typeof r.characterId !== 'string' || !r.characterId || typeof r.name !== 'string' || !r.name) throw new Error('存档读视图的关系条目缺人物 id 或名字');
    if (Object.hasOwn(relations, r.name)) throw new Error(`存档读视图的关系条目重名：${r.name}`);
    relations[r.name] = { 角色ID: r.characterId, 名字: r.name, 好感度: Number.isFinite(r.affinity) ? Number(r.affinity) : 0, 与玩家关系: typeof r.label === 'string' ? r.label : '' };
  }
  const view = {
    世界: { 状态: { 剧本模组: {
      modId: input.modId,
      completedEventIds: [...new Set((input.completedEventIds || []).filter(x => typeof x === 'string'))],
      flags: structuredClone(input.flags || {}),
      acquaintances: structuredClone(input.acquaintances || {}),
    } } },
    社交: { 关系: relations },
  };
  for (const r of input.relations || []) {
    if (relationshipOf(view, r.characterId)?.profile.角色ID !== r.characterId) throw new Error(`存档读视图校验失败：${r.name} 的关系条目读不回来`);
  }
  return deepFreeze(view) as unknown as SaveData;
}

type CanonCharacter = { id?: string; name?: string; gender?: string; role?: string; description?: string; profile?: { origin?: string; personality?: string[]; notes?: string[] } };

/** 给裁判与执笔的备注标签白名单：其余标签（体貌、装束、真身、目标、软肋、绝技等）不进提示词。 */
const DM_NOTE_TAGS = ['【称呼】', '【谈吐】', '【底线】', '【关系】', '【本阶段禁用】', '【关系身份门禁】'];
const WRITER_EXTRA_TAGS = ['【体貌】'];
const tagOf = (note: string): string => /^【[^】]+】/.exec(note)?.[0] || '';

export interface CharacterTruth {
  key: string; id: string; name: string; gender: string; pron: string; role: string; identity: string;
  personality: string[]; notes: string[]; standing: RelationStanding;
  /** 来源：stage＝当关 canon；registry＝按稳定 id 还原的最小对象；none＝总表里没有或被时点门禁封口。 */
  from: 'stage' | 'registry' | 'none';
  castRole: CastMember['role'];
}
export interface CharacterDmView { key: string; name: string; identity: string; personality: string[]; notes: string[]; speech: string; address: string }
export interface CharacterPlayerView { key: string; id: string; name: string; pron: string }

/** 还原一个在场对象的程序真相。modCharacters 是当关 canon 人物（只读，不改）。 */
export function resolveCastMember(mod: ScenarioMod, member: CastMember, save: SaveData): CharacterTruth {
  const stable = getRegistryCanonicalId(member.characterId) || member.characterId;
  const fromStage = ((mod.canon?.characters || []) as unknown as CanonCharacter[]).find(c => c.id === stable || c.id === member.characterId);
  let c: CanonCharacter | undefined = fromStage ? structuredClone(fromStage) : undefined;
  let from: CharacterTruth['from'] = fromStage ? 'stage' : 'none';
  if (!c) {
    const name = getRegistryNamesById(stable)[0];
    if (name) {
      const minimal: CanonCharacter = { id: stable, name };
      if (resolveScenarioCharacters([minimal], mod.manifest.id) > 0) from = 'registry';
      c = minimal;
    }
  }
  const gender = c?.gender || '';
  return {
    key: member.key, id: stable, name: c?.name || '', gender, pron: gender === '男' ? '他' : '她',
    role: c?.role || '', identity: c?.profile?.origin || '', personality: [...(c?.profile?.personality || [])], notes: [...(c?.profile?.notes || [])],
    standing: member.role === 'hero' ? 'unattached' : relationStandingOf(save, stable), from, castRole: member.role,
  };
}

const noteBody = (notes: string[], tag: string): string => (notes.find(n => n.startsWith(tag)) || '').slice(tag.length);

/** 裁判／执笔字段：备注先过关系门，再按标签白名单取。 */
export function dmViewOf(t: CharacterTruth, audience: 'judge' | 'writer'): CharacterDmView {
  const tags = audience === 'writer' ? [...DM_NOTE_TAGS, ...WRITER_EXTRA_TAGS] : DM_NOTE_TAGS;
  const gated = applyRelationGate(t.notes, t.standing, t.id).filter(n => tags.includes(tagOf(n)));
  return {
    key: t.key, name: t.name,
    identity: gateRelationClauses(t.identity, t.standing, t.id),
    personality: t.personality.map(p => gateRelationClauses(p, t.standing, t.id)).filter(Boolean),
    notes: gated,
    speech: gateRelationClauses(noteBody(gated, '【谈吐】'), t.standing, t.id, true),
    address: gateRelationClauses(noteBody(gated, '【称呼】'), t.standing, t.id, true),
  };
}

export const playerViewOf = (t: CharacterTruth): CharacterPlayerView => ({ key: t.key, id: t.id, name: t.name, pron: t.pron });

export interface ActProjection {
  truth: CharacterTruth[];
  judge: CharacterDmView[];
  writer: CharacterDmView[];
  player: CharacterPlayerView[];
  /** 在场人物之间的关系（主仓当关记录；没有可写的边时为空串）。 */
  relations: string;
}

/** 一幕的在场投影：cast＝本场授权名单，presentKeys＝这一幕实际在场的 key（主角总在）。 */
export function projectAct(mod: ScenarioMod, cast: readonly CastMember[], presentKeys: readonly string[], save: SaveData): ActProjection {
  const present = cast.filter(m => m.role === 'hero' || presentKeys.includes(m.key));
  const truth = present.map(m => resolveCastMember(mod, m, save));
  const npcs = truth.filter(t => t.castRole !== 'hero' && t.name);
  const edges = (mod.canon?.relationships || []) as unknown as NpcRelationEdge[];
  return {
    truth,
    judge: npcs.map(t => dmViewOf(t, 'judge')),
    writer: npcs.map(t => dmViewOf(t, 'writer')),
    player: truth.filter(t => t.name).map(playerViewOf),
    relations: formatPresentNpcRelations(edges, npcs.map(t => ({ id: t.id, name: t.name, gender: t.gender }))),
  };
}

/** 人物底卡一栏（给提示词）：只有主仓有依据的字段；一项都没有的人不出现。 */
export function cardLine(views: readonly CharacterDmView[], mainKey: string): string {
  const cards = views.map(v => {
    const seg = [
      v.identity && `身份＝${v.identity}`,
      v.personality.length && `性格＝${v.personality.join('、')}`,
      ...v.notes.map(n => n),
    ].filter(Boolean);
    return seg.length ? `${v.key === mainKey ? '' : '同场·'}${v.name}：${seg.join('；')}。` : '';
  }).filter(Boolean);
  if (!cards.length) return '';
  return `【主仓人物底卡（只读取自主仓当关人物，已过阶段门禁与关系门；后台设定，玩家不知情：只用来把握人物，不要复述，也不要替人物点破）】${cards.join('')}` +
    '底卡只写当前阶段的客观身份与常态：在场之人与主角之间的亲疏、名分一律以运行时状态为准，底卡没写的不得预设；底卡与本幕其余各栏有出入时，以本幕各栏为准。';
}

/** 服务端角色提示（部署区只读输入，不入库）。judge＝常驻裁判行为依据；writer＝执笔可表现的语气与边界。 */
export interface PersonaInput { version?: string; judge: string; writer: string }

/** 人物底色一栏：裁判拿行为依据，执笔只拿可表现的语气与边界（拿不到秘密原因原文）。 */
export function personaLine(persona: PersonaInput | undefined, name: string, who: 'judge' | 'writer'): string {
  const text = persona ? (who === 'judge' ? persona.judge : persona.writer) : '';
  return text ? `【人物底色（后台设定，每一回合都作数；玩家不知情）】${name}：${text}` : '';
}
