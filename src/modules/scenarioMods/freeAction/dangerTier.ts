/**
 * 地点危险档：地点总表（mod-kit/entity-catalog/locations.json）的 definition.dangerTier 可选，缺省 = 配置 defaultDangerTier（safe）。
 * 判定难度 = 变体难度 + 该类 dangerTierShift[档] + difficultyModifiers（明细求和）；没有标档的地点、没有 dangerTierShift 的类，行为与原来完全一致。
 */
import type { SaveData } from '@/types/game';
import { packText } from '@/modules/contentPacks';
import type { JudgementDifficultyPart } from '@/utils/judgementEngine';
import { affinityBandLabel, affinityBandOf, bandCheckModifier } from '../characterPhases';
import { relationshipOf } from '../ledger/affinityIdentity';
import { namedEntity } from '../namedEntities';
import { currentLocation } from '../travel/travelLedger';
import { freeActionConfig, type VariantSpec } from './config';
import type { FreeActionTicket } from './ticket';

/** 玩家当前所在地点的危险档 id；位置查不到、总表没标、标的档不在词表里，一律取默认档。 */
export function dangerTierOf(save: SaveData, cfg = freeActionConfig()): string {
  const id = currentLocation(save).canonicalLocationId;
  const tier = id ? namedEntity('location', id)?.dangerTier : undefined;
  return typeof tier === 'string' && cfg.dangerTiers.includes(tier) ? tier : cfg.defaultDangerTier;
}

export interface DifficultyContext { save: SaveData; spec: VariantSpec; ticket: FreeActionTicket; tier: string }

/**
 * 难度修正的明细：以后按在场敌人、时间（夜 / 昼）、天气等再加修正，就在这里追加一条；各项数值照例放配置，别写字面量。值为 0 的不出。
 * 现在只有一条「与对象的情分」：票有对象、对象有关系记录、行动类 relationCheck 为真时，按对象好感所在的五档取 affinity.bands.checkModifier。
 * 一张票只有一个对象，所以每次检定至多一份关系修正。
 */
export function difficultyModifiers(ctx: DifficultyContext, cfg = freeActionConfig()): JudgementDifficultyPart[] {
  const profile = ctx.ticket.targetId && cfg.classes[ctx.spec.actionClass]?.relationCheck === true
    ? relationshipOf(ctx.save as any, ctx.ticket.targetId)?.profile as { 好感度?: unknown; 名字?: unknown } | undefined : undefined;
  if (!profile) return [];
  const favor = Number(profile.好感度) || 0, value = bandCheckModifier(favor);
  if (!value) return [];
  const name = typeof profile.名字 === 'string' && profile.名字 ? profile.名字 : ctx.ticket.targetId!;
  return [{
    label: packText('free.judgement.difficulty.relation').split('{target}').join(name).split('{band}').join(affinityBandLabel(affinityBandOf(favor))),
    value, source: 'relation',
  }];
}

/** 判定卡难度的分解：基础（变体难度）、地点危险档加值（为 0 不出）、上面的修正明细；各条之和就是签发难度。 */
export function difficultyPartsOf(save: SaveData, ticket: FreeActionTicket, spec: VariantSpec, cfg = freeActionConfig()): JudgementDifficultyPart[] {
  const tier = dangerTierOf(save, cfg), shift = cfg.classes[spec.actionClass]?.dangerTierShift?.[tier] ?? 0;
  return [
    { label: packText('free.judgement.difficulty.base'), value: spec.difficulty as number, source: 'base' },
    ...(shift ? [{ label: packText('free.judgement.difficulty.dangerTier'), value: shift, source: 'dangerTier' as const }] : []),
    ...difficultyModifiers({ save, spec, ticket, tier }, cfg),
  ];
}

/** 签发判定卡的最终难度：分解各条求和。 */
export function adjustedDifficulty(save: SaveData, ticket: FreeActionTicket, spec: VariantSpec, cfg = freeActionConfig()): number {
  return difficultyPartsOf(save, ticket, spec, cfg).reduce((sum, part) => sum + part.value, 0);
}
