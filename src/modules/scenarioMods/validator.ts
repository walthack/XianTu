import { checkResultBindings, reservedStageWrites, resultBindings, sameBinding, type PublicResultDefinition } from '../contentPacks/publicResults';
import type { ScenarioModEvent } from './schema';
import { CONTENT_PACKS } from '../contentPacks';
import { resolveScenarioContent } from './entityCatalog';
import {
  SCENARIO_MOD_SCHEMA,
  SCENARIO_MOD_VERSION,
  type ScenarioCondition,
  type ScenarioMod,
} from './schema';
import { getRegistryNamesById } from './characterResolver';
import { statsRules } from './characterStatsRules';
import { validateCharacterStats } from './characterStatsMerge';
import { resolveReconcileBranchId } from './divergenceLedger';
import { NPC_ACTION_LIBRARY } from './npcDecisionCore';
import { effectProblems } from './effectTags';
import { affinityTierIds, ledgerOperatorsOf, parseLedgerPath, type ParsedLedgerPath } from './ledgerConditions';
import { catalogStatus } from '../sceneModule/statuses';
import { PLAYER_IDENTITY_STATUSES } from './identityLedger';
import { DEADLINE_STATES } from './progressDeadlines';
import { lineOutcomeTiers } from './lineOutcomes';
import { lineUnlockConfig } from './lineUnlock';
import { isAcquaintanceKind } from './acquaintanceLedger';
import { checkBeatConsequence } from './beatConsequences';
import { indexIds, knownEventIds, playerIdentityDefs, playerLedgerRules } from './playerLedgerRules';
import { absenceBeats } from './partyAbsenceRules';
import { SECONDARY_LINES } from './secondaryLines';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { NATION_LINE_IDS } from '../sceneModule/numbersRegistry';

export interface ScenarioModValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface ScenarioModValidationResult {
  valid: boolean;
  issues: ScenarioModValidationIssue[];
  value?: ScenarioMod;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const CONDITION_OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'includes', 'exists']);
const ITEM_TYPES = new Set(['weapon', 'armor', 'consumable', 'material', 'other']);
const WORLD_ACTOR_SCOPES = new Set(['world', 'state', 'region', 'faction', 'local', 'character']);
const WORLD_ACTOR_POLICIES = new Set(['process_only', 'local_state', 'divergence_allowed', 'if_only']);
const EVENT_TIMELINE_KINDS = new Set(['canon_anchor', 'window', 'emergent']);
const EVENT_KNOWLEDGE_POLICIES = new Set(['immediate', 'public_report', 'permission']);
const WORLD_OMEN_TRANSMITTER_KINDS = new Set(['related_npc', 'companion', 'messenger', 'environment']);
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateScenarioPath(path: unknown): boolean {
  if (!isNonEmptyString(path)) return false;
  const parts = path.split('.');
  return parts.every(part => part.length > 0 && !FORBIDDEN_PATH_SEGMENTS.has(part));
}

/** knownEventIds：done.* 引用别关事件时的已知事件表，缺省为运行时 knownEventIds()；编译器传本次编译出的事件表（G1，M2）。 */
export function validateScenarioMod(input: unknown, options: { knownEventIds?: ReadonlySet<string>; publicResults?: PublicResultDefinition[] } = {}): ScenarioModValidationResult {
  const issues: ScenarioModValidationIssue[] = [];
  const add = (path: string, code: string, message: string) => issues.push({ path, code, message });

  if (!isRecord(input)) {
    add('$', 'invalid_type', 'Scenario Mod must be a JSON object.');
    return { valid: false, issues };
  }

  if (input.schema !== SCENARIO_MOD_SCHEMA) {
    add('schema', 'invalid_schema', `schema must be "${SCENARIO_MOD_SCHEMA}".`);
  }
  if (input.version !== SCENARIO_MOD_VERSION) {
    add('version', 'unsupported_version', `version must be ${SCENARIO_MOD_VERSION}.`);
  }

  try { input = resolveScenarioContent(input); } catch (error) {
    add('content', 'invalid_reference', String((error as Error).message));
    return { valid: false, issues };
  }
  if (!isRecord(input)) return { valid: false, issues };
  const manifest = input.manifest;
  if (!isRecord(manifest)) {
    add('manifest', 'required_object', 'manifest is required.');
  } else {
    validateId(manifest.id, 'manifest.id', add);
    requireString(manifest.name, 'manifest.name', add);
    requireString(manifest.version, 'manifest.version', add);
    optionalString(manifest.author, 'manifest.author', add);
    optionalString(manifest.description, 'manifest.description', add);
    optionalString(manifest.axisVersion, 'manifest.axisVersion', add);
    optionalNumber(manifest.axisOrder, 'manifest.axisOrder', add);
    optionalNumberOrNull(manifest.axisSeqLo, 'manifest.axisSeqLo', add);
    optionalNumberOrNull(manifest.axisSeqHi, 'manifest.axisSeqHi', add);
    optionalString(manifest.eventIdContract, 'manifest.eventIdContract', add);
    optionalStringOrNull(manifest.prevStageId, 'manifest.prevStageId', add);
    optionalStringOrNull(manifest.prevStageName, 'manifest.prevStageName', add);
    optionalStringOrNull(manifest.nextStageId, 'manifest.nextStageId', add);
    optionalStringOrNull(manifest.nextStageName, 'manifest.nextStageName', add);
  }

  const world = input.world;
  const continentIds = new Set<string>();
  if (!isRecord(world)) {
    add('world', 'required_object', 'world is required.');
  } else {
    requireString(world.name, 'world.name', add);
    requireString(world.era, 'world.era', add);
    requireString(world.background, 'world.background', add);
    validateStringArray(world.specialRules, 'world.specialRules', add);
    validateWorldMap(world.map, 'world.map', add);
    validateEntityArray(world.continents, 'world.continents', continentIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      validatePointArray(entity.bounds, `${entity.__path}.bounds`, add, 3);
    });
  }

  const globalIds = new Map<string, string>();
  for (const id of continentIds) globalIds.set(id, 'world.continents');

  const factionIds = new Set<string>();
  const locationIds = new Set<string>();
  const characterIds = new Set<string>();
  const skillIds = new Set<string>();
  const techniqueIds = new Set<string>();
  const itemIds = new Set<string>();
  const eventIds = new Set<string>();
  const chapterIds = new Set<string>();
  const pathReceiptIds = new Set<string>();
  const inventoryTransferIds = new Map<string, {
    sourceEventId: string;
    itemId: string;
    quantity: number;
    opportunityAlias: boolean;
  }>();
  const omenIds = new Set<string>();
  /** 条件里的账本路径引用，事件/人物收齐后再查 */
  const ledgerRefs: LedgerConditionRef[] = [];
  const runtimeLedger: LedgerScope = { refs: ledgerRefs };
  /** 事件 conditions、章节 activation：另许 unlock.*（整线解锁门，太泉解锁设计稿 2026-10-27 §4.1） */
  const runtimeGate: LedgerScope = { refs: ledgerRefs, unlockSite: true };

  const validateInventoryTransfers = (
    value: unknown,
    path: string,
    sourceEventId: string,
    opportunityAlias: boolean,
  ) => {
    forEachRecord(value, path, (transfer, transferPath) => {
      const validTransferId = validateId(transfer.transferId, `${transferPath}.transferId`, add);
      const validItemId = validateId(transfer.itemId, `${transferPath}.itemId`, add);
      const validQuantity = typeof transfer.quantity === 'number'
        && Number.isInteger(transfer.quantity)
        && transfer.quantity >= 1
        && transfer.quantity <= 999;
      if (validTransferId) {
        const transferId = String(transfer.transferId);
        if (!transferId.startsWith(`${sourceEventId}.inventory.`)) {
          add(`${transferPath}.transferId`, 'invalid_owner', 'Inventory transfer IDs must be namespaced by the source event.');
        }
        const next = {
          sourceEventId,
          itemId: String(transfer.itemId),
          quantity: Number(transfer.quantity),
          opportunityAlias,
        };
        const previous = inventoryTransferIds.get(transferId);
        const samePhysicalTransfer = previous
          && previous.opportunityAlias
          && opportunityAlias
          && previous.sourceEventId === next.sourceEventId
          && previous.itemId === next.itemId
          && previous.quantity === next.quantity;
        if (previous && !samePhysicalTransfer) {
          add(`${transferPath}.transferId`, 'duplicate_id', `Duplicate or conflicting inventory transfer "${transferId}".`);
        } else if (!previous) {
          inventoryTransferIds.set(transferId, next);
        }
      }
      if (validItemId && !itemIds.has(String(transfer.itemId))) {
        add(`${transferPath}.itemId`, 'unknown_reference', `Unknown item "${transfer.itemId}".`);
      }
      if (!validQuantity) {
        add(`${transferPath}.quantity`, 'invalid_range', 'Inventory transfer quantity must be an integer within 1..999.');
      }
    });
  };

  const canon = input.canon;
  if (canon !== undefined && !isRecord(canon)) {
    add('canon', 'invalid_type', 'canon must be an object.');
  } else if (isRecord(canon)) {
    validateEntityArray(canon.factions, 'canon.factions', factionIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.type, `${entity.__path}.type`, add);
      optionalId(entity.headquartersLocationId, `${entity.__path}.headquartersLocationId`, add);
      optionalString(entity.level, `${entity.__path}.level`, add);
      validatePointArray(entity.territory, `${entity.__path}.territory`, add, 3);
      validateStringArray(entity.features, `${entity.__path}.features`, add);
    });
    validateEntityArray(canon.locations, 'canon.locations', locationIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.type, `${entity.__path}.type`, add);
      optionalString(entity.region, `${entity.__path}.region`, add);
      optionalId(entity.continentId, `${entity.__path}.continentId`, add);
      optionalId(entity.factionId, `${entity.__path}.factionId`, add);
      validatePoint(entity.coordinates, `${entity.__path}.coordinates`, add);
      validateStringArray(entity.features, `${entity.__path}.features`, add);
      optionalString(entity.safety, `${entity.__path}.safety`, add);
      optionalString(entity.status, `${entity.__path}.status`, add);
    });
    validateEntityArray(canon.characters, 'canon.characters', characterIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.role, `${entity.__path}.role`, add);
      optionalString(entity.gender, `${entity.__path}.gender`, add);
      if (entity.entityType !== undefined && entity.entityType !== 'character' && entity.entityType !== 'creature') add(`${entity.__path}.entityType`, 'invalid_enum', 'must be character or creature');
      optionalString(entity.realm, `${entity.__path}.realm`, add);
      for (const field of validateCharacterStats(entity.stats, statsRules(), `${entity.__path}.stats`)) add(field, 'invalid_stats', 'unknown or out-of-range stats field (see characterStatsMerge.ts).');
      optionalId(entity.factionId, `${entity.__path}.factionId`, add);
      validateCharacterAffiliations(entity.affiliations, `${entity.__path}.affiliations`, add);
      optionalId(entity.locationId, `${entity.__path}.locationId`, add);
      validateIdArray(entity.skillIds, `${entity.__path}.skillIds`, add);
      validateIdArray(entity.techniqueIds, `${entity.__path}.techniqueIds`, add);
      validateIdArray(entity.itemIds, `${entity.__path}.itemIds`, add);
      validateCharacterProfile(entity.profile, `${entity.__path}.profile`, add);
    });
    validatePlayerRelationships(canon.playerRelationships, 'canon.playerRelationships', add);
    validateCharacterRelationships(canon.relationships, 'canon.relationships', add);
    validateFactionRelationships(canon.factionRelationships, 'canon.factionRelationships', add);
  }

  const content = input.content;
  if (content !== undefined && !isRecord(content)) {
    add('content', 'invalid_type', 'content must be an object.');
  } else if (isRecord(content)) {
    validateEntityArray(content.skills, 'content.skills', skillIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.type, `${entity.__path}.type`, add);
      validateStringArray(entity.effects, `${entity.__path}.effects`, add);
    });
    validateEntityArray(content.techniques, 'content.techniques', techniqueIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.grade, `${entity.__path}.grade`, add);
      validateIdArray(entity.skillIds, `${entity.__path}.skillIds`, add);
      for (const message of effectProblems('technique', entity)) add(`${entity.__path}.effects`, 'invalid_effects', message);
    });
    validateEntityArray(content.items, 'content.items', itemIds, add, entity => {
      optionalString(entity.description, `${entity.__path}.description`, add);
      optionalString(entity.grade, `${entity.__path}.grade`, add);
      if (!ITEM_TYPES.has(String(entity.type))) {
        add(`${entity.__path}.type`, 'invalid_enum', 'item type is not supported.');
      }
      validateIdArray(entity.skillIds, `${entity.__path}.skillIds`, add);
      optionalId(entity.techniqueId, `${entity.__path}.techniqueId`, add);
      for (const message of effectProblems('item', entity)) add(`${entity.__path}.effects`, 'invalid_effects', message);
    });
  }

  const scenario = input.scenario;
  if (!isRecord(scenario)) {
    add('scenario', 'required_object', 'scenario is required.');
  } else {
    for (const flag of reservedStageWrites(scenario)) add('scenario', 'invalid_path', `publicResult: reserved flag ${flag}`);
    const opening = scenario.opening;
    if (!isRecord(opening)) {
      add('scenario.opening', 'required_object', 'scenario.opening is required.');
    } else {
      requireString(opening.text, 'scenario.opening.text', add);
      optionalString(opening.playerRole, 'scenario.opening.playerRole', add);
      optionalId(opening.playerCharacterId, 'scenario.opening.playerCharacterId', add);
      validateCreationPreset(opening.creationPreset, 'scenario.opening.creationPreset', add);
      optionalId(opening.locationId, 'scenario.opening.locationId', add);
      validateIdArray(opening.featuredCharacterIds, 'scenario.opening.featuredCharacterIds', add);
    }
    validateFlags(scenario.initialFlags, 'scenario.initialFlags', add);
    if (scenario.initialPlayerKnowledge !== undefined) {
      if (!Array.isArray(scenario.initialPlayerKnowledge)) {
        add('scenario.initialPlayerKnowledge', 'invalid_type', 'initialPlayerKnowledge must be an array.');
      } else {
        const factIds = new Set<string>();
        scenario.initialPlayerKnowledge.forEach((rawFact, index) => {
          const path = `scenario.initialPlayerKnowledge[${index}]`;
          if (!isRecord(rawFact)) {
            add(path, 'invalid_type', `${path} must be an object.`);
            return;
          }
          if (validateId(rawFact.factId, `${path}.factId`, add)) {
            if (factIds.has(rawFact.factId)) add(`${path}.factId`, 'duplicate_id', `Duplicate player knowledge fact "${rawFact.factId}".`);
            factIds.add(rawFact.factId);
          }
          optionalId(rawFact.propositionId, `${path}.propositionId`, add);
          validateId(rawFact.subjectId, `${path}.subjectId`, add);
          requireString(rawFact.predicate, `${path}.predicate`, add);
          optionalId(rawFact.objectId, `${path}.objectId`, add);
          optionalString(rawFact.claim, `${path}.claim`, add);
          optionalId(rawFact.sourceEventId, `${path}.sourceEventId`, add);
          validateIdArray(rawFact.evidenceFactIds, `${path}.evidenceFactIds`, add);
          validateIdArray(rawFact.supersedesFactIds, `${path}.supersedesFactIds`, add);
          if (rawFact.source !== undefined) {
            if (!isRecord(rawFact.source)) {
              add(`${path}.source`, 'invalid_type', 'Knowledge source must be an object.');
            } else {
              if (!['observed', 'npc_statement', 'document', 'public_rumor'].includes(String(rawFact.source.kind))) {
                add(`${path}.source.kind`, 'invalid_enum', 'Unknown player knowledge source kind.');
              }
              optionalId(rawFact.source.actorId, `${path}.source.actorId`, add);
              requireString(rawFact.source.label, `${path}.source.label`, add);
            }
          }
          if (rawFact.status !== 'confirmed' && rawFact.status !== 'rumor') {
            add(`${path}.status`, 'invalid_enum', 'status must be confirmed or rumor.');
          }
          if (rawFact.disclosureScope !== 'player' && rawFact.disclosureScope !== 'public') {
            add(`${path}.disclosureScope`, 'invalid_enum', 'disclosureScope must be player or public.');
          }
        });
      }
    }
    if (scenario.initialNpcPrivateKnowledge !== undefined) {
      if (!Array.isArray(scenario.initialNpcPrivateKnowledge)) {
        add('scenario.initialNpcPrivateKnowledge', 'invalid_type', 'initialNpcPrivateKnowledge must be an array.');
      } else {
        const factIds = new Set<string>();
        scenario.initialNpcPrivateKnowledge.forEach((rawFact, index) => {
          const path = `scenario.initialNpcPrivateKnowledge[${index}]`;
          if (!isRecord(rawFact)) {
            add(path, 'invalid_type', `${path} must be an object.`);
            return;
          }
          if (validateId(rawFact.factId, `${path}.factId`, add)) {
            if (factIds.has(rawFact.factId)) add(`${path}.factId`, 'duplicate_id', `Duplicate NPC private knowledge fact "${rawFact.factId}".`);
            factIds.add(rawFact.factId);
          }
          validateIdArray(rawFact.holderCharacterIds, `${path}.holderCharacterIds`, add);
          if (!Array.isArray(rawFact.holderCharacterIds) || rawFact.holderCharacterIds.length === 0) {
            add(`${path}.holderCharacterIds`, 'required_array', 'NPC private knowledge requires at least one holder.');
          } else if (new Set(rawFact.holderCharacterIds).size !== rawFact.holderCharacterIds.length) {
            add(`${path}.holderCharacterIds`, 'duplicate_id', 'holderCharacterIds must be unique.');
          }
          validateId(rawFact.subjectId, `${path}.subjectId`, add);
          requireString(rawFact.predicate, `${path}.predicate`, add);
          optionalId(rawFact.objectId, `${path}.objectId`, add);
          requireString(rawFact.claim, `${path}.claim`, add);
          requireString(rawFact.behaviorCue, `${path}.behaviorCue`, add);
          requireString(rawFact.evidence, `${path}.evidence`, add);
          optionalId(rawFact.sourceEventId, `${path}.sourceEventId`, add);
          optionalId(rawFact.unlockAfterEventId, `${path}.unlockAfterEventId`, add);
          if (rawFact.status !== 'confirmed' && rawFact.status !== 'rumor') {
            add(`${path}.status`, 'invalid_enum', 'status must be confirmed or rumor.');
          }
          if (rawFact.forbiddenAssociations !== undefined) {
            if (!Array.isArray(rawFact.forbiddenAssociations)) {
              add(`${path}.forbiddenAssociations`, 'invalid_type', 'forbiddenAssociations must be an array.');
            } else {
              rawFact.forbiddenAssociations.forEach((rawRule, ruleIndex) => {
                const rulePath = `${path}.forbiddenAssociations[${ruleIndex}]`;
                if (!isRecord(rawRule)) {
                  add(rulePath, 'invalid_type', 'Forbidden association must be an object.');
                  return;
                }
                validateStringArray(rawRule.subjects, `${rulePath}.subjects`, add);
                validateStringArray(rawRule.predicates, `${rulePath}.predicates`, add);
                optionalBoolean(rawRule.allowHypothetical, `${rulePath}.allowHypothetical`, add);
                if (!Array.isArray(rawRule.subjects) || rawRule.subjects.length === 0) {
                  add(`${rulePath}.subjects`, 'required_array', 'Forbidden association requires at least one subject.');
                }
                if (!Array.isArray(rawRule.predicates) || rawRule.predicates.length === 0) {
                  add(`${rulePath}.predicates`, 'required_array', 'Forbidden association requires at least one predicate.');
                }
                if (rawRule.maxDistance !== undefined && (
                  typeof rawRule.maxDistance !== 'number'
                  || !Number.isInteger(rawRule.maxDistance)
                  || rawRule.maxDistance < 1
                  || rawRule.maxDistance > 256
                )) {
                  add(`${rulePath}.maxDistance`, 'invalid_range', 'maxDistance must be an integer from 1 to 256.');
                }
              });
            }
          }
        });
      }
    }
    validateRelationSlots(scenario.events, add);
    validateEntityArray(scenario.events, 'scenario.events', eventIds, add, entity => {
      requireString(entity.description, `${entity.__path}.description`, add);
      optionalStringOrNull(entity.axisId, `${entity.__path}.axisId`, add);
      optionalString(entity.axisMethod, `${entity.__path}.axisMethod`, add);
      optionalString(entity.axisBeat, `${entity.__path}.axisBeat`, add);
      optionalString(entity.axisAnchor, `${entity.__path}.axisAnchor`, add);
      optionalNumber(entity.axisSeq, `${entity.__path}.axisSeq`, add);
      optionalBoolean(entity.critical, `${entity.__path}.critical`, add);
      validateConditions(entity.conditions, `${entity.__path}.conditions`, add, runtimeGate);
      validateConditions(entity.completion, `${entity.__path}.completion`, add, runtimeLedger);
      if (entity.skipWhen !== undefined) {
        validateConditions(entity.skipWhen, `${entity.__path}.skipWhen`, add, runtimeLedger);
        const done = Array.isArray(entity.completion) && entity.completion.length === 1 ? entity.completion[0] : undefined;
        if (!(typeof done?.path === 'string' && /^flags\..+\.done$/.test(done.path) && done.operator === 'eq' && done.value === true)) {
          add(`${entity.__path}.skipWhen`, 'unsupported_completion', 'skipWhen requires exactly one flags.*.done = true event completion condition.');
        }
      }
      validateStringArray(entity.completionEvidence, `${entity.__path}.completionEvidence`, add);
      validateIdArray(entity.relatedCharacterIds, `${entity.__path}.relatedCharacterIds`, add);
      validateIdArray(entity.relatedFactionIds, `${entity.__path}.relatedFactionIds`, add);
      optionalId(entity.locationId, `${entity.__path}.locationId`, add);
      optionalString(entity.objective, `${entity.__path}.objective`, add);
      if (entity.presentation !== undefined) {
        if (!isRecord(entity.presentation)) {
          add(`${entity.__path}.presentation`, 'invalid_type', 'presentation must be an object.');
        } else {
          optionalString(entity.presentation.targetLabel, `${entity.__path}.presentation.targetLabel`, add);
          optionalString(entity.presentation.image, `${entity.__path}.presentation.image`, add);
          optionalString(entity.presentation.playerLine, `${entity.__path}.presentation.playerLine`, add);
          optionalString(entity.presentation.uiChapterId, `${entity.__path}.presentation.uiChapterId`, add);
          if (entity.presentation.stepGuardTerms !== undefined) {
            const guardPath = `${entity.__path}.presentation.stepGuardTerms`;
            if (!isRecord(entity.presentation.stepGuardTerms)) {
              add(guardPath, 'invalid_type', 'stepGuardTerms must be an object keyed by action id.');
            } else {
              const actionIds = new Set(
                isRecord(entity.playerCompletionContract) && Array.isArray(entity.playerCompletionContract.actions)
                  ? entity.playerCompletionContract.actions
                    .filter(isRecord)
                    .map(action => action.id)
                    .filter((id): id is string => typeof id === 'string')
                  : [],
              );
              for (const [actionId, terms] of Object.entries(entity.presentation.stepGuardTerms)) {
                validateStringArray(terms, `${guardPath}.${actionId}`, add);
                if (!actionIds.has(actionId)) {
                  add(`${guardPath}.${actionId}`, 'invalid_reference', 'stepGuardTerms key must reference an action in playerCompletionContract.');
                }
              }
            }
          }
        }
      }
      if (entity.scene !== undefined) {
        if (!isRecord(entity.scene)) {
          add(`${entity.__path}.scene`, 'invalid_type', 'scene must be an object.');
        } else {
          optionalBoolean(entity.scene.intimate, `${entity.__path}.scene.intimate`, add);
          validateIdArray(entity.scene.characters, `${entity.__path}.scene.characters`, add);
        }
      }
      if (entity.exploration !== undefined) {
        const explorationPath = `${entity.__path}.exploration`;
        if (!isRecord(entity.exploration)) {
          add(explorationPath, 'invalid_type', 'exploration must be an object.');
        } else {
          const roles = ['seed', 'investigate', 'position', 'payoff'];
          if (!roles.includes(String(entity.exploration.role))) {
            add(`${explorationPath}.role`, 'invalid_enum', 'Unknown exploration role.');
          }
          if (entity.exploration.secondaryRole !== undefined && !roles.includes(String(entity.exploration.secondaryRole))) {
            add(`${explorationPath}.secondaryRole`, 'invalid_enum', 'Unknown secondary exploration role.');
          }
          if (entity.critical !== false) {
            add(explorationPath, 'invalid_value', 'Exploration events must explicitly declare critical=false.');
          }
          if (!isRecord(entity.playerCompletionContract)) {
            add(explorationPath, 'missing_contract', 'Exploration events require playerCompletionContract.');
          }
        }
      }
      const registration = (options.publicResults ?? CONTENT_PACKS.publicResults)?.find(d => d.eventId === entity.id);
      if (entity.playerCompletionContract !== undefined) {
        const contractPath = `${entity.__path}.playerCompletionContract`;
        if (!isRecord(entity.playerCompletionContract)) {
          add(contractPath, 'invalid_type', 'playerCompletionContract must be an object.');
        } else {
          const contract = entity.playerCompletionContract;
          if (!['local_condition', 'objective_action'].includes(String(contract.kind))) {
            add(`${contractPath}.kind`, 'invalid_enum', 'playerCompletionContract.kind must be local_condition or objective_action.');
          }
          if (
            !Array.isArray(contract.settleOn)
            || contract.settleOn.length < 1
            || contract.settleOn.some(outcome => !['success', 'partial', 'failure'].includes(String(outcome)))
          ) {
            add(`${contractPath}.settleOn`, 'invalid_enum', 'settleOn must contain success, partial, and/or failure.');
          }
          if (contract.settleBy !== undefined && (contract.settleBy !== 'outcome' || !Array.isArray(contract.actions) || contract.actions.length !== 1)) {
            add(`${contractPath}.settleBy`, 'invalid_value', 'settleBy must be "outcome" and requires exactly one action.');
          }
          const limits = GAME_NUMBERS.story.completionActionLimits;
          const maxActions = registration ? limits.publicResult : limits.standard;
          if (!Array.isArray(contract.actions) || contract.actions.length < 1 || contract.actions.length > maxActions) {
            add(`${contractPath}.actions`, 'invalid_range', `playerCompletionContract.actions must contain 1 to ${maxActions} actions.`);
          } else {
            const actionIds = new Set<string>();
            const grantedPreparationIds = new Set<string>();
            const requiredPreparationRefs: Array<{ key: string; path: string }> = [];
            forEachRecord(contract.actions, `${contractPath}.actions`, (action, actionPath) => {
              if (validateId(action.id, `${actionPath}.id`, add)) {
                if (actionIds.has(action.id)) add(`${actionPath}.id`, 'duplicate_id', `Duplicate event action "${action.id}".`);
                actionIds.add(action.id);
              }
              for (const field of ['sceneLocation', 'sceneObjective', 'fallbackText', 'previousBeat', 'locationId']) optionalString(action[field], `${actionPath}.${field}`, add);
              for (const field of ['fixedFacts', 'forbidden']) if (action[field] !== undefined && (!Array.isArray(action[field]) || !(action[field] as unknown[]).every(isNonEmptyString))) add(`${actionPath}.${field}`, 'invalid_type', 'Scene facts must be non-empty strings.');
              if (action.dayPart !== undefined && !['清晨', '上午', '白天', '黄昏', '傍晚', '夜', '深夜', '正午'].includes(String(action.dayPart))) add(`${actionPath}.dayPart`, 'invalid_enum', 'Unknown scene day part.');
              if (action.cast !== undefined) {
                if (!isRecord(action.cast)) add(`${actionPath}.cast`, 'invalid_type', 'Scene cast must be an object.');
                else {
                  for (const field of ['present', 'enter']) if (action.cast[field] !== undefined && (!Array.isArray(action.cast[field]) || !(action.cast[field] as unknown[]).every(isNonEmptyString))) add(`${actionPath}.cast.${field}`, 'invalid_type', 'Scene cast must be names.');
                  if (action.cast.exit !== undefined && (!Array.isArray(action.cast.exit) || !action.cast.exit.every(p => isRecord(p) && isNonEmptyString(p.name) && ['dead', 'missing', 'departed'].includes(String(p.status))))) add(`${actionPath}.cast.exit`, 'invalid_type', 'Each exit must have a name and a status.');
                }
              }
              if (action.ledgerEffects !== undefined) {
                if (!isRecord(action.ledgerEffects)) add(`${actionPath}.ledgerEffects`, 'invalid_type', 'Ledger effects must be an object.');
                else {
                  if (action.ledgerEffects.level !== undefined && (!isRecord(action.ledgerEffects.level) || !Number.isInteger(action.ledgerEffects.level.to) || Number(action.ledgerEffects.level.to) < 0 || Number(action.ledgerEffects.level.to) > 9 || typeof action.ledgerEffects.level.source !== 'string')) add(`${actionPath}.ledgerEffects.level`, 'invalid_value', 'Level receipt requires 0–9 and a canon source.');
                  if (action.ledgerEffects.jiuyang !== undefined && action.ledgerEffects.jiuyang !== '一阳') add(`${actionPath}.ledgerEffects.jiuyang`, 'invalid_enum', 'This pilot only supports one-yang.');
                  validateInventoryTransfers(action.ledgerEffects.inventoryTransfers, `${actionPath}.ledgerEffects.inventoryTransfers`, String(entity.id), false);
                }
              }
              if (action.fixedFacts !== undefined && (!isNonEmptyString(action.fallbackText) || !Array.isArray(action.factChecks) || !action.factChecks.every(g => Array.isArray(g) && g.length && g.every(isNonEmptyString)))) add(`${actionPath}.fixedFacts`, 'required_fallback', 'Fixed facts require a fallback and semantic checks.');
              requireString(action.label, `${actionPath}.label`, add);
              requireString(action.actionText, `${actionPath}.actionText`, add);
              if (action.timeCost !== 1) add(`${actionPath}.timeCost`, 'invalid_value', 'Structured event actions currently require timeCost=1.');
              if (action.kind !== undefined && !['attempt', 'prepare'].includes(String(action.kind))) {
                add(`${actionPath}.kind`, 'invalid_enum', 'Event action kind must be attempt or prepare.');
              }
              if (action.requiresPreparation !== undefined) {
                validateIdArray(action.requiresPreparation, `${actionPath}.requiresPreparation`, add);
                for (const key of Array.isArray(action.requiresPreparation) ? action.requiresPreparation : []) {
                  if (typeof key === 'string') requiredPreparationRefs.push({ key, path: `${actionPath}.requiresPreparation` });
                }
              }
              if (action.grantsPreparation !== undefined) {
                if (validateId(action.grantsPreparation, `${actionPath}.grantsPreparation`, add)) {
                  const key = String(action.grantsPreparation);
                  if (grantedPreparationIds.has(key)) {
                    add(`${actionPath}.grantsPreparation`, 'duplicate_id', `Duplicate preparation key "${key}".`);
                  }
                  grantedPreparationIds.add(key);
                }
              }
              if (action.kind === 'prepare' && typeof action.grantsPreparation !== 'string') {
                add(`${actionPath}.grantsPreparation`, 'required', 'A prepare action must grant a preparation key.');
              }
              if (action.kind !== 'prepare' && action.grantsPreparation !== undefined) {
                add(`${actionPath}.grantsPreparation`, 'invalid_value', 'Only prepare actions may grant preparation.');
              }
              if (contract.kind === 'local_condition' && action.judgement === undefined) {
                if (!Array.isArray(action.successWhen) || action.successWhen.length < 1) {
                  add(`${actionPath}.successWhen`, 'required_array', 'A local condition action needs at least one success condition.');
                } else {
                  validateConditions(action.successWhen, `${actionPath}.successWhen`, add, runtimeLedger);
                }
                if (!['partial', 'failure'].includes(String(action.unmetOutcome))) {
                  add(`${actionPath}.unmetOutcome`, 'invalid_enum', 'unmetOutcome must be partial or failure.');
                }
              } else if (contract.kind !== 'local_condition') {
                if (action.successWhen !== undefined) {
                  add(`${actionPath}.successWhen`, 'forbidden', 'objective_action must not declare successWhen.');
                }
                if (action.unmetOutcome !== undefined) {
                  add(`${actionPath}.unmetOutcome`, 'forbidden', 'objective_action must not declare unmetOutcome.');
                }
              }
              if (action.intentMatch !== undefined) {
                validateIntentMatch(action.intentMatch, `${actionPath}.intentMatch`, add);
              }
              if (action.requiresPresentCharacterIds !== undefined) {
                validateIdArray(action.requiresPresentCharacterIds, `${actionPath}.requiresPresentCharacterIds`, add);
                for (const characterId of Array.isArray(action.requiresPresentCharacterIds) ? action.requiresPresentCharacterIds : []) {
                  if (typeof characterId === 'string' && !characterIds.has(characterId)) {
                    add(`${actionPath}.requiresPresentCharacterIds`, 'unknown_reference', `Unknown character "${characterId}".`);
                  }
                }
              }
              if (action.visibleWhen !== undefined) {
                validateConditions(action.visibleWhen, `${actionPath}.visibleWhen`, add, runtimeLedger);
              }
              if (action.judgement !== undefined) {
                validateEventActionJudgement(action.judgement, `${actionPath}.judgement`, characterIds, add);
              }
              if (!isRecord(action.outcomeText)) {
                add(`${actionPath}.outcomeText`, 'required_object', 'outcomeText must declare all three outcomes.');
              } else {
                for (const outcome of ['success', 'partial', 'failure']) {
                  requireString(action.outcomeText[outcome], `${actionPath}.outcomeText.${outcome}`, add);
                }
              }
              if (action.outcomeEffects !== undefined) {
                if (!isRecord(action.outcomeEffects)) {
                  add(`${actionPath}.outcomeEffects`, 'invalid_type', 'outcomeEffects must be an object.');
                } else {
                  for (const [outcome, rawEffects] of Object.entries(action.outcomeEffects)) {
                    const effectsPath = `${actionPath}.outcomeEffects.${outcome}`;
                    if (!['success', 'partial', 'failure'].includes(outcome)) {
                      add(effectsPath, 'invalid_enum', `Unknown outcome effect "${outcome}".`);
                      continue;
                    }
                    if (!isRecord(rawEffects)) {
                      add(effectsPath, 'invalid_type', 'Outcome effects must be an object.');
                      continue;
                    }
                    validateInventoryTransfers(
                      rawEffects.inventoryTransfers,
                      `${effectsPath}.inventoryTransfers`,
                      String(entity.id),
                      false,
                    );
                    forEachRecord(rawEffects.relationships, `${effectsPath}.relationships`, (relationship, relationshipPath) => {
                      for (const field of ['actorId', 'targetCharacterId']) {
                        if (validateId(relationship[field], `${relationshipPath}.${field}`, add)
                          && !characterIds.has(String(relationship[field]))) {
                          add(`${relationshipPath}.${field}`, 'unknown_reference', `Unknown character "${relationship[field]}".`);
                        }
                      }
                      requireString(relationship.dimension, `${relationshipPath}.dimension`, add);
                      if (typeof relationship.delta !== 'number' || !Number.isFinite(relationship.delta)
                        || relationship.delta < -100 || relationship.delta > 100) {
                        add(`${relationshipPath}.delta`, 'invalid_range', 'Relationship delta must be within -100..100.');
                      }
                    });
                    forEachRecord(rawEffects.npcKnowledge, `${effectsPath}.npcKnowledge`, (knowledge, knowledgePath) => {
                      validateIdArray(knowledge.actorIds, `${knowledgePath}.actorIds`, add);
                      for (const actorId of Array.isArray(knowledge.actorIds) ? knowledge.actorIds : []) {
                        if (typeof actorId === 'string' && !characterIds.has(actorId)) {
                          add(`${knowledgePath}.actorIds`, 'unknown_reference', `Unknown character "${actorId}".`);
                        }
                      }
                      validateId(knowledge.factId, `${knowledgePath}.factId`, add);
                    });
                    forEachRecord(rawEffects.playerKnowledge, `${effectsPath}.playerKnowledge`, (knowledge, knowledgePath) => {
                      const factValid = validateId(knowledge.factId, `${knowledgePath}.factId`, add);
                      const propositionValid = optionalId(knowledge.propositionId, `${knowledgePath}.propositionId`, add);
                      if (entity.exploration !== undefined && factValid
                        && !String(knowledge.factId).startsWith(`${entity.id}.knowledge.`)) {
                        add(`${knowledgePath}.factId`, 'invalid_owner', 'Exploration knowledge IDs must be namespaced by the source event.');
                      }
                      if (entity.exploration !== undefined && propositionValid && knowledge.propositionId !== undefined
                        && !String(knowledge.propositionId).startsWith(`${entity.id}.proposition.`)) {
                        add(`${knowledgePath}.propositionId`, 'invalid_owner', 'Exploration proposition IDs must be namespaced by the source event.');
                      }
                      validateId(knowledge.subjectId, `${knowledgePath}.subjectId`, add);
                      requireString(knowledge.predicate, `${knowledgePath}.predicate`, add);
                      optionalId(knowledge.objectId, `${knowledgePath}.objectId`, add);
                      optionalString(knowledge.claim, `${knowledgePath}.claim`, add);
                      validateIdArray(knowledge.evidenceFactIds, `${knowledgePath}.evidenceFactIds`, add);
                      validateIdArray(knowledge.supersedesFactIds, `${knowledgePath}.supersedesFactIds`, add);
                      if (knowledge.source !== undefined) {
                        if (!isRecord(knowledge.source)) {
                          add(`${knowledgePath}.source`, 'invalid_type', 'Knowledge source must be an object.');
                        } else {
                          if (!['observed', 'npc_statement', 'document', 'public_rumor'].includes(String(knowledge.source.kind))) {
                            add(`${knowledgePath}.source.kind`, 'invalid_enum', 'Unknown player knowledge source kind.');
                          }
                          optionalId(knowledge.source.actorId, `${knowledgePath}.source.actorId`, add);
                          requireString(knowledge.source.label, `${knowledgePath}.source.label`, add);
                        }
                      }
                      if (!['confirmed', 'rumor'].includes(String(knowledge.status))) {
                        add(`${knowledgePath}.status`, 'invalid_enum', 'Player knowledge status must be confirmed or rumor.');
                      }
                      if (!['player', 'public'].includes(String(knowledge.disclosureScope))) {
                        add(`${knowledgePath}.disclosureScope`, 'invalid_enum', 'disclosureScope must be player or public.');
                      }
                    });
                    forEachRecord(rawEffects.pathReceipts, `${effectsPath}.pathReceipts`, (receipt, receiptPath) => {
                      for (const field of ['receiptId', 'sourceEventId', 'choiceId', 'mutexGroupId']) {
                        const valid = validateId(receipt[field], `${receiptPath}.${field}`, add);
                        if (field === 'receiptId' && valid) {
                          const receiptId = String(receipt[field]);
                          if (pathReceiptIds.has(receiptId)) add(`${receiptPath}.${field}`, 'duplicate_id', `Duplicate path receipt "${receiptId}".`);
                          pathReceiptIds.add(receiptId);
                        }
                      }
                      if (entity.exploration !== undefined) {
                        if (receipt.sourceEventId !== entity.id) {
                          add(`${receiptPath}.sourceEventId`, 'invalid_owner', 'Exploration path receipts must reference their owning event.');
                        }
                        if (receipt.choiceId !== action.id) {
                          add(`${receiptPath}.choiceId`, 'invalid_owner', 'Exploration path receipts must reference their owning action.');
                        }
                        if (typeof receipt.receiptId === 'string'
                          && !receipt.receiptId.startsWith(`${entity.id}.path.`)) {
                          add(`${receiptPath}.receiptId`, 'invalid_owner', 'Exploration receipt IDs must be namespaced by the source event.');
                        }
                        if (typeof receipt.mutexGroupId === 'string'
                          && !receipt.mutexGroupId.startsWith(`${entity.id}.mutex.`)) {
                          add(`${receiptPath}.mutexGroupId`, 'invalid_owner', 'Exploration mutex IDs must be namespaced by the source event.');
                        }
                      }
                      if (receipt.windowId !== undefined && !CONTENT_PACKS.characterPhases?.windows.some(w => w.id === receipt.windowId)) {
                        add(`${receiptPath}.windowId`, 'unknown_reference', 'Unknown phase window.');
                      }
                      if (!['position', 'allegiance', 'method', 'participation', 'route'].includes(String(receipt.dimension))) {
                        add(`${receiptPath}.dimension`, 'invalid_enum', 'Path receipt dimension must be position, allegiance, method, participation, or route.');
                      }
                      requireString(receipt.label, `${receiptPath}.label`, add);
                      validateIdArray(receipt.consumeAtEventIds, `${receiptPath}.consumeAtEventIds`, add);
                      if (!Array.isArray(receipt.consumeAtEventIds) || receipt.consumeAtEventIds.length < 1) {
                        add(`${receiptPath}.consumeAtEventIds`, 'required_array', 'Path receipt must declare at least one downstream consumer.');
                      }
                      optionalId(receipt.expiresAfterEventId, `${receiptPath}.expiresAfterEventId`, add);
                    });
                    forEachRecord(rawEffects.memories, `${effectsPath}.memories`, (memory, memoryPath) => {
                      validateIdArray(memory.actorIds, `${memoryPath}.actorIds`, add);
                      for (const actorId of Array.isArray(memory.actorIds) ? memory.actorIds : []) {
                        if (typeof actorId === 'string' && !characterIds.has(actorId)) {
                          add(`${memoryPath}.actorIds`, 'unknown_reference', `Unknown character "${actorId}".`);
                        }
                      }
                      requireString(memory.summary, `${memoryPath}.summary`, add);
                      validateStringArray(memory.tags, `${memoryPath}.tags`, add);
                      if (typeof memory.salience !== 'number' || !Number.isFinite(memory.salience)
                        || memory.salience < 1 || memory.salience > 100) {
                        add(`${memoryPath}.salience`, 'invalid_range', 'Memory salience must be within 1..100.');
                      }
                    });
                  }
                }
              }
            });
            for (const reference of requiredPreparationRefs) {
              if (!grantedPreparationIds.has(reference.key)) {
                add(reference.path, 'unknown_reference', `Unknown preparation key "${reference.key}".`);
              }
            }
          }
          const completion = Array.isArray(entity.completion) ? entity.completion : [];
          const standardEngineFlag = completion.length === 1
            && isRecord(completion[0])
            && typeof completion[0].path === 'string'
            && completion[0].path.startsWith('flags.')
            && completion[0].operator === 'eq'
            && completion[0].value === true;
          if (!standardEngineFlag) {
            add(contractPath, 'unsupported_completion', 'A local event contract requires exactly one flags.* = true event completion condition.');
          }
        }
      }
      if (entity.narrativeFactReceipts !== undefined) {
        const receiptsPath = `${entity.__path}.narrativeFactReceipts`;
        if (!Array.isArray(entity.narrativeFactReceipts)) {
          add(receiptsPath, 'invalid_type', 'narrativeFactReceipts must be an array.');
        } else {
          const contract = isRecord(entity.playerCompletionContract)
            ? entity.playerCompletionContract
            : undefined;
          const contractActions = contract && Array.isArray(contract.actions)
            ? contract.actions.filter(isRecord)
            : [];
          const actionIds = new Set(
            contractActions.map(action => action.id).filter((id): id is string => typeof id === 'string'),
          );
          const receiptIds = new Set<string>();
          forEachRecord(entity.narrativeFactReceipts, receiptsPath, (receipt, receiptPath) => {
            if (validateId(receipt.id, `${receiptPath}.id`, add)) {
              const id = String(receipt.id);
              if (receiptIds.has(id)) add(`${receiptPath}.id`, 'duplicate_id', `Duplicate narrative fact receipt "${id}".`);
              receiptIds.add(id);
            }
            if (validateId(receipt.actionId, `${receiptPath}.actionId`, add)
              && !actionIds.has(String(receipt.actionId))) {
              add(`${receiptPath}.actionId`, 'unknown_reference', `Unknown event action "${receipt.actionId}".`);
            }
            if (!['success', 'partial', 'failure'].includes(String(receipt.outcome))) {
              add(`${receiptPath}.outcome`, 'invalid_enum', 'Narrative fact outcome must be success, partial, or failure.');
            }
            if (receipt.category !== 'loss') {
              add(`${receiptPath}.category`, 'invalid_enum', 'Narrative fact category currently supports only loss.');
            }
            const boundAction = contractActions.find(action => action.id === receipt.actionId);
            const settleOn = contract && Array.isArray(contract.settleOn) ? contract.settleOn : [];
            if (
              boundAction
              && (boundAction.kind === 'prepare' || !settleOn.includes(receipt.outcome))
            ) {
              add(receiptPath, 'non_settling_binding', 'Narrative fact receipts must bind to an event-settling action and outcome.');
            }
            requireString(receipt.claim, `${receiptPath}.claim`, add);
            if (
              typeof receipt.claim === 'string'
              && (receipt.claim.length > 120 || /[；。！？\n\r]|renderGuard\./u.test(receipt.claim))
            ) {
              add(`${receiptPath}.claim`, 'invalid_value', 'Narrative fact claim must be a short single clause without control markers or sentence punctuation.');
            }
          });
        }
      }
      if (entity.timeline !== undefined) {
        const timelinePath = `${entity.__path}.timeline`;
        if (!isRecord(entity.timeline)) {
          add(timelinePath, 'invalid_type', 'timeline must be an object.');
        } else {
          if (!EVENT_TIMELINE_KINDS.has(String(entity.timeline.kind))) {
            add(`${timelinePath}.kind`, 'invalid_enum', 'timeline kind must be canon_anchor, window, or emergent.');
          }
          const notBefore = entity.timeline.notBeforeTurns;
          if (typeof notBefore !== 'number' || !Number.isInteger(notBefore) || notBefore < 0) {
            add(`${timelinePath}.notBeforeTurns`, 'invalid_range', 'notBeforeTurns must be a non-negative integer.');
          }
          const deadline = entity.timeline.deadlineTurns;
          if (
            deadline !== undefined
            && (typeof deadline !== 'number' || !Number.isInteger(deadline) || deadline < 0)
          ) {
            add(`${timelinePath}.deadlineTurns`, 'invalid_range', 'deadlineTurns must be a non-negative integer.');
          }
          if (typeof notBefore === 'number' && typeof deadline === 'number' && deadline < notBefore) {
            add(`${timelinePath}.deadlineTurns`, 'invalid_range', 'deadlineTurns must not precede notBeforeTurns.');
          }
          if (['canon_anchor', 'window'].includes(String(entity.timeline.kind)) && typeof deadline !== 'number') {
            add(`${timelinePath}.deadlineTurns`, 'required_number', 'canon_anchor and window timelines require a deadlineTurns value.');
          }
          if (entity.timeline.kind === 'emergent' && deadline !== undefined) {
            add(`${timelinePath}.deadlineTurns`, 'unexpected_value', 'emergent timelines must not declare a hard deadline.');
          }
          if (typeof deadline === 'number' && !isRecord(entity.offscreenResolution)) {
            add(`${timelinePath}.deadlineTurns`, 'missing_resolution', 'A timeline deadline requires offscreenResolution.');
          }
          if (!isRecord(entity.timeline.reveal)) {
            add(`${timelinePath}.reveal`, 'required_object', 'timeline.reveal is required.');
          } else {
            const publicAfter = entity.timeline.reveal.publicAfterTurns;
            if (
              publicAfter !== undefined
              && (typeof publicAfter !== 'number' || !Number.isInteger(publicAfter) || publicAfter < 0)
            ) {
              add(`${timelinePath}.reveal.publicAfterTurns`, 'invalid_range', 'publicAfterTurns must be a non-negative integer.');
            }
            if (!EVENT_KNOWLEDGE_POLICIES.has(String(entity.timeline.reveal.playerKnowledge))) {
              add(`${timelinePath}.reveal.playerKnowledge`, 'invalid_enum', 'playerKnowledge must be immediate, public_report, or permission.');
            }
            if (entity.timeline.reveal.playerKnowledge === 'public_report' && typeof publicAfter !== 'number') {
              add(`${timelinePath}.reveal.publicAfterTurns`, 'required_number', 'public_report requires publicAfterTurns.');
            }
            if (entity.timeline.reveal.playerKnowledge === 'permission') {
              validateId(entity.timeline.reveal.permissionKey, `${timelinePath}.reveal.permissionKey`, add);
            } else if (entity.timeline.reveal.permissionKey !== undefined) {
              add(`${timelinePath}.reveal.permissionKey`, 'unexpected_value', 'permissionKey is only valid for permission knowledge.');
            }
            const presentation = entity.timeline.reveal.presentation;
            if (presentation !== undefined) {
              if (!isRecord(presentation)) {
                add(`${timelinePath}.reveal.presentation`, 'invalid_type', 'reveal presentation must be an object.');
              } else {
                if (typeof presentation.title !== 'string' || !presentation.title.trim()) {
                  add(`${timelinePath}.reveal.presentation.title`, 'required_string', 'reveal presentation title is required.');
                }
                if (typeof presentation.text !== 'string' || !presentation.text.trim()) {
                  add(`${timelinePath}.reveal.presentation.text`, 'required_string', 'reveal presentation text is required.');
                }
              }
            }
            if (entity.timeline.omen !== undefined) {
              validateWorldOmen(entity.timeline.omen, `${timelinePath}.omen`, add, characterIds, omenIds);
              if (
                isRecord(entity.timeline.omen)
                && typeof deadline === 'number'
                && typeof entity.timeline.omen.afterTurns === 'number'
                && entity.timeline.omen.afterTurns >= deadline
              ) {
                add(`${timelinePath}.omen.afterTurns`, 'invalid_range', 'omen.afterTurns must precede deadlineTurns.');
              }
            }
          }
        }
      }
      const resultEvent = entity as unknown as ScenarioModEvent;
      const resultRows = resultBindings(resultEvent);
      if (resultRows.length || registration) {
        if (!registration || !isRecord(input.manifest) || registration.stageId !== input.manifest.id
          || registration.bindings.length !== resultRows.length
          || checkResultBindings(resultEvent, registration.bindings[0]?.key)
          || !registration.bindings.every(b => resultRows.some(row => sameBinding(row, b)))) {
          add(`${entity.__path}.consequences`, 'invalid_consequence', 'publicResult does not match the registered event and bindings.');
        }
      }
      forEachRecord(entity.consequences, `${entity.__path}.consequences`, (consequence, consequencePath) => {
        validateConditions(consequence.when, `${consequencePath}.when`, add, runtimeLedger);
        const problem = checkBeatConsequence(consequence, { characterIds });
        if (problem) add(consequencePath, 'invalid_consequence', problem);
        // 拍后果只在玩家走结构化动作完成这一拍时结算；没有完成合同的拍永远结算不到，好感清单挂上去等于没挂。
        if (consequence.kind === 'affinityGrant' && !isRecord(entity.playerCompletionContract)) {
          add(consequencePath, 'invalid_consequence', 'affinityGrant only settles when the beat is completed through playerCompletionContract; this event has none.');
        }
      });
      forEachRecord(entity.narrativeVariants, `${entity.__path}.narrativeVariants`, (variant, variantPath) => {
        // 变体不许 unlock.*（2026-10-27 定；2026-11-28 变体求值已传存档，item.*.held / attr.* / favor.* 可用，unlock.* 按用户意见仍不放开）
        validateConditions(variant.when, `${variantPath}.when`, add, { refs: ledgerRefs, variant: true });
        optionalBoolean(variant.replacesCanonRail, `${variantPath}.replacesCanonRail`, add);
        optionalString(variant.name, `${variantPath}.name`, add);
        optionalString(variant.description, `${variantPath}.description`, add);
        optionalString(variant.axisBeat, `${variantPath}.axisBeat`, add);
        optionalString(variant.objective, `${variantPath}.objective`, add);
        optionalString(variant.actionLabel, `${variantPath}.actionLabel`, add);
        optionalString(variant.actionText, `${variantPath}.actionText`, add);
        optionalString(variant.mustReach, `${variantPath}.mustReach`, add);
        optionalString(variant.playerVisibleHint, `${variantPath}.playerVisibleHint`, add);
      });
      if (entity.offscreenResolution !== undefined) {
        const resolutionPath = `${entity.__path}.offscreenResolution`;
        if (!isRecord(entity.offscreenResolution)) {
          add(resolutionPath, 'invalid_type', 'offscreenResolution must be an object.');
        } else {
          validateId(entity.offscreenResolution.id, `${resolutionPath}.id`, add);
          optionalNumber(entity.offscreenResolution.afterStallTurns, `${resolutionPath}.afterStallTurns`, add);
          if (typeof entity.offscreenResolution.afterStallTurns !== 'number' || entity.offscreenResolution.afterStallTurns < 1) {
            add(`${resolutionPath}.afterStallTurns`, 'invalid_range', 'afterStallTurns must be at least 1.');
          }
          if (!validateScenarioPath(entity.offscreenResolution.flagKey)) {
            add(`${resolutionPath}.flagKey`, 'invalid_path', 'flagKey must be a safe dotted runtime flag path.');
          }
          validateIdArray(entity.offscreenResolution.resolvedEventIds, `${resolutionPath}.resolvedEventIds`, add);
          requireString(entity.offscreenResolution.worldDelta, `${resolutionPath}.worldDelta`, add);
          requireString(entity.offscreenResolution.evidence, `${resolutionPath}.evidence`, add);
        }
      }
      if (entity.worldActor !== undefined) {
        const actorPath = `${entity.__path}.worldActor`;
        if (!isRecord(entity.worldActor)) {
          add(actorPath, 'invalid_type', 'worldActor must be an object.');
        } else {
          const pressure = entity.worldActor.pressure;
          if (!isRecord(pressure)) {
            add(`${actorPath}.pressure`, 'required_object', 'worldActor.pressure is required.');
          } else {
            validateId(pressure.id, `${actorPath}.pressure.id`, add);
            requireString(pressure.summary, `${actorPath}.pressure.summary`, add);
            if (!WORLD_ACTOR_SCOPES.has(String(pressure.scope))) add(`${actorPath}.pressure.scope`, 'invalid_enum', 'worldActor pressure scope is not supported.');
            if (!WORLD_ACTOR_POLICIES.has(String(pressure.canonPolicy))) add(`${actorPath}.pressure.canonPolicy`, 'invalid_enum', 'worldActor canonPolicy is not supported.');
            if (![1, 2, 3].includes(Number(pressure.intensity))) add(`${actorPath}.pressure.intensity`, 'invalid_enum', 'worldActor intensity must be 1, 2, or 3.');
            validateStringArray(pressure.domains, `${actorPath}.pressure.domains`, add);
            validateStringArray(pressure.geography, `${actorPath}.pressure.geography`, add);
            validateIdArray(pressure.factionIds, `${actorPath}.pressure.factionIds`, add);
          }
          if (!Array.isArray(entity.worldActor.agendas) && !isRecord(entity.worldActor.decisionCore)) {
            add(`${actorPath}.agendas`, 'required_array', 'worldActor requires legacy agendas or a decisionCore.');
          }
          forEachRecord(entity.worldActor.agendas, `${actorPath}.agendas`, (agenda, agendaPath) => {
            validateId(agenda.id, `${agendaPath}.id`, add);
            validateId(agenda.characterId, `${agendaPath}.characterId`, add);
            requireString(agenda.goal, `${agendaPath}.goal`, add);
            requireString(agenda.nextAction, `${agendaPath}.nextAction`, add);
            requireString(agenda.visibleSignal, `${agendaPath}.visibleSignal`, add);
            requireString(agenda.offscreenAction, `${agendaPath}.offscreenAction`, add);
            validateStringArray(agenda.forbiddenOutcomes, `${agendaPath}.forbiddenOutcomes`, add);
          });
          if (entity.worldActor.decisionCore !== undefined) {
            validateNpcDecisionCore(
              entity.worldActor.decisionCore,
              `${actorPath}.decisionCore`,
              characterIds,
              factionIds,
              locationIds,
              add,
            );
          }
          if (!Array.isArray(entity.worldActor.opportunities) || entity.worldActor.opportunities.length === 0) {
            add(`${actorPath}.opportunities`, 'required_array', 'worldActor.opportunities must contain at least one opportunity.');
          }
          forEachRecord(entity.worldActor.opportunities, `${actorPath}.opportunities`, (opportunity, opportunityPath) => {
            validateId(opportunity.id, `${opportunityPath}.id`, add);
            requireString(opportunity.title, `${opportunityPath}.title`, add);
            validateIdArray(opportunity.characterIds, `${opportunityPath}.characterIds`, add);
            for (const key of ['whyNow', 'nextStep', 'stakes', 'rewardPreview', 'futureHint', 'actionText', 'rewardLabel']) {
              requireString(opportunity[key], `${opportunityPath}.${key}`, add);
            }
            validateId(opportunity.rewardKey, `${opportunityPath}.rewardKey`, add);
            if (
              opportunity.expiresAfterTurns !== undefined
              && (
                typeof opportunity.expiresAfterTurns !== 'number'
                || !Number.isInteger(opportunity.expiresAfterTurns)
                || opportunity.expiresAfterTurns < 1
                || opportunity.expiresAfterTurns > 20
              )
            ) {
              add(`${opportunityPath}.expiresAfterTurns`, 'invalid_range', 'expiresAfterTurns must be an integer from 1 to 20.');
            }
            if (opportunity.completionContract !== undefined) {
              const contractPath = `${opportunityPath}.completionContract`;
              if (!isRecord(opportunity.completionContract)) {
                add(contractPath, 'invalid_type', 'completionContract must be an object.');
              } else {
                const contract = opportunity.completionContract;
                if (contract.kind !== 'player_action_sequence') {
                  add(`${contractPath}.kind`, 'invalid_enum', 'completionContract.kind must be player_action_sequence.');
                }
                if (contract.settlement !== undefined && !['immediate', 'timeline_deadline'].includes(String(contract.settlement))) {
                  add(`${contractPath}.settlement`, 'invalid_enum', 'completionContract.settlement must be immediate or timeline_deadline.');
                }
                if (contract.expiry !== undefined && !['standard', 'persistent'].includes(String(contract.expiry))) {
                  add(`${contractPath}.expiry`, 'invalid_enum', 'completionContract.expiry must be standard or persistent.');
                }
                if (contract.expiry === 'persistent' && opportunity.expiresAfterTurns !== undefined) {
                  add(`${contractPath}.expiry`, 'conflicting_expiry', 'persistent completion contracts cannot declare expiresAfterTurns.');
                }
                if (
                  contract.settlement === 'timeline_deadline'
                  && (!isRecord(entity.timeline) || typeof entity.timeline.deadlineTurns !== 'number')
                ) {
                  add(`${contractPath}.settlement`, 'missing_deadline', 'timeline_deadline settlement requires event.timeline.deadlineTurns.');
                }
                if (!Array.isArray(contract.steps) || contract.steps.length < 1 || contract.steps.length > 8) {
                  add(`${contractPath}.steps`, 'invalid_range', 'completionContract.steps must contain 1 to 8 steps.');
                } else {
                  const stepIds = new Set<string>();
                  forEachRecord(contract.steps, `${contractPath}.steps`, (step, stepPath) => {
                    if (validateId(step.id, `${stepPath}.id`, add)) {
                      if (stepIds.has(step.id)) add(`${stepPath}.id`, 'duplicate_id', `Duplicate completion step "${step.id}".`);
                      stepIds.add(step.id);
                    }
                    requireString(step.label, `${stepPath}.label`, add);
                    if (step.actions !== undefined && !Array.isArray(step.actions)) {
                      add(`${stepPath}.actions`, 'invalid_type', 'completion step actions must be an array.');
                    } else if (Array.isArray(step.actions)) {
                      const actionIds = new Set<string>();
                      forEachRecord(step.actions, `${stepPath}.actions`, (action, actionPath) => {
                        if (validateId(action.id, `${actionPath}.id`, add)) {
                          if (actionIds.has(action.id)) add(`${actionPath}.id`, 'duplicate_id', `Duplicate step action "${action.id}".`);
                          actionIds.add(action.id);
                        }
                        for (const field of ['sceneLocation', 'sceneObjective', 'fallbackText', 'previousBeat', 'locationId']) optionalString(action[field], `${actionPath}.${field}`, add);
              for (const field of ['fixedFacts', 'forbidden']) if (action[field] !== undefined && (!Array.isArray(action[field]) || !(action[field] as unknown[]).every(isNonEmptyString))) add(`${actionPath}.${field}`, 'invalid_type', 'Scene facts must be non-empty strings.');
              if (action.dayPart !== undefined && !['清晨', '上午', '白天', '黄昏', '傍晚', '夜', '深夜', '正午'].includes(String(action.dayPart))) add(`${actionPath}.dayPart`, 'invalid_enum', 'Unknown scene day part.');
              if (action.cast !== undefined) {
                if (!isRecord(action.cast)) add(`${actionPath}.cast`, 'invalid_type', 'Scene cast must be an object.');
                else {
                  for (const field of ['present', 'enter']) if (action.cast[field] !== undefined && (!Array.isArray(action.cast[field]) || !(action.cast[field] as unknown[]).every(isNonEmptyString))) add(`${actionPath}.cast.${field}`, 'invalid_type', 'Scene cast must be names.');
                  if (action.cast.exit !== undefined && (!Array.isArray(action.cast.exit) || !action.cast.exit.every(p => isRecord(p) && isNonEmptyString(p.name) && ['dead', 'missing', 'departed'].includes(String(p.status))))) add(`${actionPath}.cast.exit`, 'invalid_type', 'Each exit must have a name and a status.');
                }
              }
              if (action.fixedFacts !== undefined && (!isNonEmptyString(action.fallbackText) || !Array.isArray(action.factChecks) || !action.factChecks.every(g => Array.isArray(g) && g.length && g.every(isNonEmptyString)))) add(`${actionPath}.fixedFacts`, 'required_fallback', 'Fixed facts require a fallback and semantic checks.');
              requireString(action.label, `${actionPath}.label`, add);
                        requireString(action.actionText, `${actionPath}.actionText`, add);
                        if (action.timeCost !== 1) add(`${actionPath}.timeCost`, 'invalid_value', 'R2-11 structured actions currently require timeCost=1.');
                      });
                    }
                    validateStringArray(step.matchAny, `${stepPath}.matchAny`, add);
                    validateStringArray(step.matchAll, `${stepPath}.matchAll`, add);
                    validateStringArray(step.rejectIf, `${stepPath}.rejectIf`, add);
                    const hasAny = Array.isArray(step.matchAny) && step.matchAny.length > 0;
                    const hasAll = Array.isArray(step.matchAll) && step.matchAll.length > 0;
                    if (!hasAny && !hasAll) {
                      add(stepPath, 'empty_matcher', 'A completion step needs matchAny or matchAll evidence.');
                    }
                    if (step.outcomeEffects !== undefined) {
                      if (!isRecord(step.outcomeEffects)) {
                        add(`${stepPath}.outcomeEffects`, 'invalid_type', 'Opportunity step outcomeEffects must be an object.');
                      } else {
                        validateInventoryTransfers(
                          step.outcomeEffects.inventoryTransfers,
                          `${stepPath}.outcomeEffects.inventoryTransfers`,
                          String(entity.id),
                          true,
                        );
                      }
                    }
                  });
                }
                const completion = Array.isArray(entity.completion) ? entity.completion : [];
                const standardEngineFlag = completion.length === 1
                  && isRecord(completion[0])
                  && typeof completion[0].path === 'string'
                  && completion[0].path.startsWith('flags.')
                  && completion[0].operator === 'eq'
                  && completion[0].value === true;
                if (!standardEngineFlag) {
                  add(
                    contractPath,
                    'unsupported_completion',
                    'A deterministic opportunity requires exactly one flags.* = true event completion condition.',
                  );
                }
              }
            }
            if (opportunity.trigger !== undefined && !isRecord(opportunity.trigger)) {
              add(`${opportunityPath}.trigger`, 'invalid_type', 'opportunity.trigger must be an object.');
            } else if (isRecord(opportunity.trigger)) {
              const trigger = opportunity.trigger;
              validateIdArray(trigger.actorIds, `${opportunityPath}.trigger.actorIds`, add);
              for (const actorId of Array.isArray(trigger.actorIds) ? trigger.actorIds : []) {
                if (typeof actorId === 'string' && !characterIds.has(actorId)) {
                  add(`${opportunityPath}.trigger.actorIds`, 'unknown_reference', `Unknown opportunity actor "${actorId}".`);
                }
              }
              validateIdArray(trigger.actionIds, `${opportunityPath}.trigger.actionIds`, add);
              const knownActions = new Set(NPC_ACTION_LIBRARY.map(item => item.id));
              for (const actionId of Array.isArray(trigger.actionIds) ? trigger.actionIds : []) {
                if (typeof actionId === 'string' && !knownActions.has(actionId)) {
                  add(`${opportunityPath}.trigger.actionIds`, 'unknown_action', `Unknown opportunity action "${actionId}".`);
                }
              }
              validateIdArray(trigger.knowledgeFactIds, `${opportunityPath}.trigger.knowledgeFactIds`, add);
              const worldActor = entity.worldActor as Record<string, unknown>;
              const decisionCore = worldActor.decisionCore;
              const facts = isRecord(decisionCore)
                && isRecord(decisionCore.knowledgeFacts)
                ? new Set(Object.keys(decisionCore.knowledgeFacts))
                : new Set<string>();
              for (const factId of Array.isArray(trigger.knowledgeFactIds) ? trigger.knowledgeFactIds : []) {
                if (typeof factId === 'string' && !facts.has(factId)) {
                  add(`${opportunityPath}.trigger.knowledgeFactIds`, 'unknown_knowledge', `Unknown opportunity knowledge "${factId}".`);
                }
              }
              if (!['actorIds', 'actionIds', 'knowledgeFactIds'].some(key =>
                Array.isArray(trigger[key]) && (trigger[key] as unknown[]).length > 0
              )) {
                add(`${opportunityPath}.trigger`, 'empty_trigger', 'Opportunity trigger needs at least one actor, action, or knowledge fact.');
              }
            }
          });
        }
      }
    });
    validateEntityArray(scenario.chapters, 'scenario.chapters', chapterIds, add, entity => {
      requireString(entity.title, `${entity.__path}.title`, add);
      requireString(entity.summary, `${entity.__path}.summary`, add);
      validateConditions(entity.activation, `${entity.__path}.activation`, add, runtimeGate);
      validateConditions(entity.completion, `${entity.__path}.completion`, add, runtimeLedger);
      validateIdArray(entity.eventIds, `${entity.__path}.eventIds`, add);
    }, false);
  }

  const rules = input.rules;
  if (!isRecord(rules)) {
    add('rules', 'required_object', 'rules is required.');
  } else {
    if (rules.mode !== 'strict' && rules.mode !== 'expand') {
      add('rules.mode', 'invalid_enum', 'rules.mode must be strict or expand.');
    }
    if (rules.lockedFields !== undefined) {
      if (!Array.isArray(rules.lockedFields)) {
        add('rules.lockedFields', 'invalid_type', 'lockedFields must be an array.');
      } else {
        rules.lockedFields.forEach((path, index) => {
          if (!validateScenarioPath(path)) {
            add(`rules.lockedFields[${index}]`, 'invalid_path', 'locked field path is invalid or unsafe.');
          }
        });
      }
    }
    if (rules.contentAccess !== undefined) {
      if (!Array.isArray(rules.contentAccess)) {
        add('rules.contentAccess', 'invalid_type', 'contentAccess must be an array.');
      } else {
        const configuredContentIds = new Set<string>();
        rules.contentAccess.forEach((entry, index) => {
          const path = `rules.contentAccess[${index}]`;
          if (!isRecord(entry)) {
            add(path, 'invalid_type', `${path} must be an object.`);
            return;
          }
          if (validateId(entry.contentId, `${path}.contentId`, add)) {
            if (configuredContentIds.has(entry.contentId)) {
              add(`${path}.contentId`, 'duplicate_content_access', `Duplicate content access rule for "${entry.contentId}".`);
            }
            configuredContentIds.add(entry.contentId);
          }
          if (entry.policy !== 'restricted' && entry.policy !== 'exclusive') {
            add(`${path}.policy`, 'invalid_enum', 'policy must be restricted or exclusive.');
          }
          validateIdArray(entry.allowedCharacterIds, `${path}.allowedCharacterIds`, add);
          if (entry.playerAllowed !== undefined && typeof entry.playerAllowed !== 'boolean') {
            add(`${path}.playerAllowed`, 'invalid_type', 'playerAllowed must be a boolean.');
          }

          const allowedIds = Array.isArray(entry.allowedCharacterIds)
            ? entry.allowedCharacterIds.filter((id): id is string => typeof id === 'string')
            : [];
          const playerCharacterId = isRecord(scenario) && isRecord(scenario.opening)
            ? scenario.opening.playerCharacterId
            : undefined;
          const identities = new Set(allowedIds);
          if (entry.playerAllowed === true && !(typeof playerCharacterId === 'string' && identities.has(playerCharacterId))) {
            identities.add('$independent_player');
          }
          if (identities.size === 0) {
            add(path, 'missing_content_holder', 'A content access rule must allow at least one character or the player.');
          }
          if (entry.policy === 'exclusive' && identities.size > 1) {
            add(path, 'invalid_exclusive_holders', 'An exclusive content rule must resolve to exactly one allowed identity.');
          }
        });
      }
    }
  }

  registerGlobalIds(globalIds, factionIds, 'canon.factions', add);
  registerGlobalIds(globalIds, locationIds, 'canon.locations', add);
  registerGlobalIds(globalIds, characterIds, 'canon.characters', add);
  registerGlobalIds(globalIds, skillIds, 'content.skills', add);
  registerGlobalIds(globalIds, techniqueIds, 'content.techniques', add);
  registerGlobalIds(globalIds, itemIds, 'content.items', add);
  registerGlobalIds(globalIds, eventIds, 'scenario.events', add);
  registerGlobalIds(globalIds, chapterIds, 'scenario.chapters', add);

  if (isRecord(canon)) {
    forEachRecord(canon.factions, 'canon.factions', (entity, path) => {
      checkRef(entity.headquartersLocationId, locationIds, `${path}.headquartersLocationId`, 'location', add);
    });
    forEachRecord(canon.locations, 'canon.locations', (entity, path) => {
      checkRef(entity.continentId, continentIds, `${path}.continentId`, 'continent', add);
      checkRef(entity.factionId, factionIds, `${path}.factionId`, 'faction', add);
    });
    forEachRecord(canon.characters, 'canon.characters', (entity, path) => {
      checkRef(entity.factionId, factionIds, `${path}.factionId`, 'faction', add);
      forEachRecord(entity.affiliations, `${path}.affiliations`, (affiliation, affiliationPath) => {
        checkRef(affiliation.factionId, factionIds, `${affiliationPath}.factionId`, 'faction', add);
      });
      checkRef(entity.locationId, locationIds, `${path}.locationId`, 'location', add);
      checkRefs(entity.skillIds, skillIds, `${path}.skillIds`, 'skill', add);
      checkRefs(entity.techniqueIds, techniqueIds, `${path}.techniqueIds`, 'technique', add);
      checkRefs(entity.itemIds, itemIds, `${path}.itemIds`, 'item', add);
    });
    forEachRecord(canon.playerRelationships, 'canon.playerRelationships', (entry, path) => {
      checkRef(entry.characterId, characterIds, `${path}.characterId`, 'character', add);
    });
    forEachRecord(canon.relationships, 'canon.relationships', (entry, path) => {
      checkRef(entry.fromCharacterId, characterIds, `${path}.fromCharacterId`, 'character', add);
      checkRef(entry.toCharacterId, characterIds, `${path}.toCharacterId`, 'character', add);
    });
    forEachRecord(canon.factionRelationships, 'canon.factionRelationships', (entry, path) => {
      checkRef(entry.fromFactionId, factionIds, `${path}.fromFactionId`, 'faction', add);
      checkRef(entry.toFactionId, factionIds, `${path}.toFactionId`, 'faction', add);
    });
  }
  if (isRecord(content)) {
    forEachRecord(content.techniques, 'content.techniques', (entity, path) => {
      checkRefs(entity.skillIds, skillIds, `${path}.skillIds`, 'skill', add);
    });
    forEachRecord(content.items, 'content.items', (entity, path) => {
      checkRefs(entity.skillIds, skillIds, `${path}.skillIds`, 'skill', add);
      checkRef(entity.techniqueId, techniqueIds, `${path}.techniqueId`, 'technique', add);
    });
  }
  if (isRecord(scenario)) {
    if (isRecord(scenario.opening)) {
      checkRef(scenario.opening.locationId, locationIds, 'scenario.opening.locationId', 'location', add);
      checkRef(scenario.opening.playerCharacterId, characterIds, 'scenario.opening.playerCharacterId', 'character', add);
      checkRefs(scenario.opening.featuredCharacterIds, characterIds, 'scenario.opening.featuredCharacterIds', 'character', add);
    }
    forEachRecord(scenario.initialPlayerKnowledge, 'scenario.initialPlayerKnowledge', (fact, path) => {
      const subjectIds = new Set([...characterIds, ...factionIds, ...eventIds]);
      checkRef(fact.subjectId, subjectIds, `${path}.subjectId`, 'knowledge subject', add);
      checkRef(fact.objectId, new Set([...characterIds, ...factionIds]), `${path}.objectId`, 'knowledge object', add);
      checkRef(fact.sourceEventId, eventIds, `${path}.sourceEventId`, 'event', add);
      if (isRecord(fact.source)) checkRef(fact.source.actorId, characterIds, `${path}.source.actorId`, 'character', add);
    });
    forEachRecord(scenario.initialNpcPrivateKnowledge, 'scenario.initialNpcPrivateKnowledge', (fact, path) => {
      checkRefs(fact.holderCharacterIds, characterIds, `${path}.holderCharacterIds`, 'character', add);
      checkRef(fact.subjectId, new Set([...characterIds, ...factionIds]), `${path}.subjectId`, 'knowledge subject', add);
      const localKnowledgeObjectIds = new Set([...characterIds, ...factionIds]);
      if (
        typeof fact.objectId === 'string'
        && !localKnowledgeObjectIds.has(fact.objectId)
        && getRegistryNamesById(fact.objectId).length === 0
      ) {
        add(`${path}.objectId`, 'missing_reference', `Unknown knowledge object id "${fact.objectId}".`);
      }
      checkRef(fact.sourceEventId, eventIds, `${path}.sourceEventId`, 'event', add);
      checkRef(fact.unlockAfterEventId, eventIds, `${path}.unlockAfterEventId`, 'event', add);
      if (isRecord(scenario.opening) && typeof scenario.opening.playerCharacterId === 'string') {
        for (const holderId of Array.isArray(fact.holderCharacterIds) ? fact.holderCharacterIds : []) {
          if (holderId === scenario.opening.playerCharacterId) {
            add(`${path}.holderCharacterIds`, 'invalid_holder', 'The player character belongs in playerKnowledge, not NPC private knowledge.');
          }
        }
      }
    });
    forEachRecord(scenario.events, 'scenario.events', (entity, path) => {
      checkRefs(entity.relatedCharacterIds, characterIds, `${path}.relatedCharacterIds`, 'character', add);
      checkRefs(entity.relatedFactionIds, factionIds, `${path}.relatedFactionIds`, 'faction', add);
      checkRef(entity.locationId, locationIds, `${path}.locationId`, 'location', add);
      if (isRecord(entity.playerCompletionContract)) {
        const actionIds = new Set(Array.isArray(entity.playerCompletionContract.actions)
          ? entity.playerCompletionContract.actions.filter(isRecord).map(action => action.id).filter((id): id is string => typeof id === 'string')
          : []);
        forEachRecord(entity.playerCompletionContract.actions, `${path}.playerCompletionContract.actions`, (action, actionPath) => {
          if (!isRecord(action.outcomeEffects)) return;
          for (const [outcome, effects] of Object.entries(action.outcomeEffects)) {
            if (!isRecord(effects)) continue;
            forEachRecord(effects.playerKnowledge, `${actionPath}.outcomeEffects.${outcome}.playerKnowledge`, (fact, factPath) => {
              checkRef(fact.subjectId, new Set([...characterIds, ...factionIds, ...eventIds]), `${factPath}.subjectId`, 'knowledge subject', add);
              checkRef(fact.objectId, new Set([...characterIds, ...factionIds]), `${factPath}.objectId`, 'knowledge object', add);
              if (isRecord(fact.source)) checkRef(fact.source.actorId, characterIds, `${factPath}.source.actorId`, 'character', add);
            });
            forEachRecord(effects.pathReceipts, `${actionPath}.outcomeEffects.${outcome}.pathReceipts`, (receipt, receiptPath) => {
              if (receipt.sourceEventId !== entity.id) {
                add(`${receiptPath}.sourceEventId`, 'invalid_reference', 'Path receipt sourceEventId must match its owning event.');
              }
              checkRef(receipt.choiceId, actionIds, `${receiptPath}.choiceId`, 'event action', add);
              checkRefs(receipt.consumeAtEventIds, eventIds, `${receiptPath}.consumeAtEventIds`, 'event', add);
              checkRef(receipt.expiresAfterEventId, eventIds, `${receiptPath}.expiresAfterEventId`, 'event', add);
            });
          }
        });
      }
      if (isRecord(entity.offscreenResolution)) {
        checkRefs(entity.offscreenResolution.resolvedEventIds, eventIds, `${path}.offscreenResolution.resolvedEventIds`, 'event', add);
      }
      if (isRecord(entity.worldActor)) {
        if (isRecord(entity.worldActor.pressure)) {
          checkRefs(entity.worldActor.pressure.factionIds, factionIds, `${path}.worldActor.pressure.factionIds`, 'faction', add);
        }
        forEachRecord(entity.worldActor.agendas, `${path}.worldActor.agendas`, (agenda, agendaPath) => {
          checkRef(agenda.characterId, characterIds, `${agendaPath}.characterId`, 'character', add);
        });
        if (isRecord(entity.worldActor.decisionCore)) {
          forEachRecord(entity.worldActor.decisionCore.actors, `${path}.worldActor.decisionCore.actors`, (actor, actorPath) => {
            checkRef(actor.characterId, characterIds, `${actorPath}.characterId`, 'character', add);
            if (isRecord(actor.identity)) checkRef(actor.identity.factionId, factionIds, `${actorPath}.identity.factionId`, 'faction', add);
          });
        }
        forEachRecord(entity.worldActor.opportunities, `${path}.worldActor.opportunities`, (opportunity, opportunityPath) => {
          checkRefs(opportunity.characterIds, characterIds, `${opportunityPath}.characterIds`, 'character', add);
        });
      }
    });
    forEachRecord(scenario.chapters, 'scenario.chapters', (entity, path) => {
      checkRefs(entity.eventIds, eventIds, `${path}.eventIds`, 'event', add);
    });
  }
  checkLedgerRefs(ledgerRefs, eventIds, characterIds, itemIds, add, options.knownEventIds);

  if (isRecord(rules) && Array.isArray(rules.contentAccess)) {
    const contentIds = new Set([...skillIds, ...techniqueIds, ...itemIds]);
    rules.contentAccess.forEach((entry, index) => {
      if (!isRecord(entry)) return;
      checkRef(entry.contentId, contentIds, `rules.contentAccess[${index}].contentId`, 'content', add);
      checkRefs(entry.allowedCharacterIds, characterIds, `rules.contentAccess[${index}].allowedCharacterIds`, 'character', add);
    });
  }

  return issues.length === 0
    ? { valid: true, issues, value: input as unknown as ScenarioMod }
    : { valid: false, issues };
}

export function parseScenarioMod(input: unknown): ScenarioMod {
  const result = validateScenarioMod(input);
  if (result.valid && result.value) return result.value;
  const detail = result.issues.map(issue => `${issue.path}: ${issue.message}`).join('\n');
  throw new Error(`Invalid Scenario Mod:\n${detail}`);
}

/**
 * CH-01：先沿回执和准备传播关系依赖，再从空准备集计算普通动作的可达闭包。
 * 内置关源数据未来写 affinity.tiers.trusted.0 一类数值引用，首次随 PR-H 在同步脚本解析。
 * 本层只接受生成后的数字，冻结的动作求值器不能按档位字符串比较大小。
 */
function validateRelationSlots(events: unknown, add: AddIssue): void {
  if (!Array.isArray(events)) return;
  const records = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [];
  const conditions = (a: Record<string, unknown>) => records(a.visibleWhen);
  const effects = (a: Record<string, unknown>) => isRecord(a.outcomeEffects) ? Object.values(a.outcomeEffects).filter(isRecord) : [];
  const groups = events.flatMap((event, index) => {
    if (!isRecord(event) || !isRecord(event.playerCompletionContract)) return [];
    const actions = records(event.playerCompletionContract.actions);
    const written = actions.flatMap(a => effects(a).flatMap(e => records(e.pathReceipts)));
    return [{ event, actions, written, path: `scenario.events[${index}].playerCompletionContract.actions` }];
  });
  const relation = new Set<Record<string, unknown>>();
  const receipts = new Set<string>();
  const ordinary = new Set<string>();
  for (const { event, written, actions, path } of groups) {
    for (const r of written) {
      if (r.redeemedFactId === undefined) continue;
      const gatedBy = (a: Record<string, unknown>, key: string) =>
        conditions(a).some(c => c.path === key && c.operator === 'eq' && c.value === true);
      const issuer = actions.find(a => a.id === r.choiceId);
      const consumer = groups.some(g => Array.isArray(r.consumeAtEventIds) && r.consumeAtEventIds.includes(g.event.id)
        && g.actions.some(a => gatedBy(a, 'pathReceipts.' + r.receiptId)
          && gatedBy(a, 'windowOpen.' + r.windowId)
          && effects(a).some(e => records(e.playerKnowledge).some(f => f.factId === r.redeemedFactId))));
      if (!r.windowId || !issuer || !gatedBy(issuer, 'windowOpen.' + r.windowId) || !consumer) {
        add(path, 'relation_redemption', 'Optional receipt needs a window-gated issuer and a matching redemption fact.');
      }
    }
    const gatedEvent = records(event.conditions).some(c => String(c.path).startsWith('favor.'));
    for (const r of written) {
      if (typeof r.receiptId === 'string') (r.windowId || gatedEvent || event.questLineBeatId ? receipts : ordinary).add(r.receiptId);
    }
  }
  // 跨关或人物线回执没有本关的普通来源证明，不能用作必经拍唯一的保底路径。
  const gated = (c: Record<string, unknown>) => {
    const path = String(c.path);
    if (path.startsWith('favor.') || path.startsWith('windowOpen.')) return true;
    if (!path.startsWith('pathReceipts.')) return false;
    const id = path.slice('pathReceipts.'.length);
    return receipts.has(id) || !ordinary.has(id);
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const { actions, written } of groups) {
      const required = (key: unknown) => {
        const sources = actions.filter(a => a.grantsPreparation === key);
        return sources.length > 0 && sources.every(a => relation.has(a));
      };
      for (const a of actions) {
        if (relation.has(a)) continue;
        if (conditions(a).some(gated) || (Array.isArray(a.requiresPreparation) && a.requiresPreparation.some(required))) {
          relation.add(a);
          changed = true;
        }
      }
      if (actions.some(a => relation.has(a))) {
        for (const r of written) if (typeof r.receiptId === 'string') receipts.add(r.receiptId);
      }
    }
  }
  const allowed = new Set(['grantsPreparation', 'pathReceipts', 'memories', 'playerKnowledge', 'inventoryTransfers']);
  for (const { event, actions, path } of groups) {
    if (!actions.some(a => relation.has(a) || records(a.successWhen).some(gated))) continue;
    actions.forEach((a, i) => {
      if (!relation.has(a)) return;
      for (const c of conditions(a)) {
        const parsed = parseLedgerPath(String(c.path));
        if (parsed?.kind === 'windowOpen' && !parsed.invalid && c.operator === 'eq' && c.value === true) continue;
        if (parsed?.kind === 'identity' || parsed?.kind === 'party' || (parsed?.kind === 'item' && parsed.field === 'held')
          || (parsed?.kind === 'favor' && parsed.field !== 'tier' && typeof c.value === 'number')
          || (String(c.path).startsWith('pathReceipts.') && typeof c.value === 'boolean' && ['eq', 'neq'].includes(String(c.operator)))) continue;
        add(`${path}[${i}].visibleWhen`, 'relation_visibility', `Unsupported relation condition ${c.path}`);
      }
      const forbidden = effects(a).flatMap(e => Object.keys(e).filter(k => !allowed.has(k)));
      if (isRecord(a.ledgerEffects)) forbidden.push(...Object.keys(a.ledgerEffects).filter(k => k !== 'inventoryTransfers'));
      if (a.timeAdvance || (isRecord(a.cast) && a.cast.exit)) forbidden.push('timeAdvance/cast.exit');
      if (records(event.consequences).some(c => c.actionId === a.id)) forbidden.push('consequences');
      if (forbidden.length) add(`${path}[${i}]`, 'relation_effect', `Forbidden relation effects: ${forbidden.join(', ')}`);
    });
    if (event.critical === false) continue;
    const have = new Set<string>();
    let before: number, complete = false;
    do {
      before = have.size;
      for (const a of actions) {
        if (relation.has(a) || records(a.successWhen).some(gated)) continue;
        if (Array.isArray(a.requiresPreparation) && !a.requiresPreparation.every(key => have.has(key))) continue;
        if (a.kind !== 'prepare') { complete = true; break; }
        if (typeof a.grantsPreparation === 'string') have.add(a.grantsPreparation);
      }
    } while (!complete && have.size > before);
    if (!complete) add(path, 'relation_path', 'No complete path without relationship actions or their preparations.');
  }
}

type AddIssue = (path: string, code: string, message: string) => void;
type EntityRecord = Record<string, unknown> & { __path: string };

function validateNpcDecisionCore(
  value: unknown,
  path: string,
  characterIds: Set<string>,
  factionIds: Set<string>,
  locationIds: Set<string>,
  add: AddIssue,
): void {
  if (!isRecord(value)) {
    add(path, 'invalid_type', 'decisionCore must be an object.');
    return;
  }
  const knowledgeFactIds = new Set<string>();
  const knowledgeAccess = new Map<string, string>();
  if (value.knowledgeFacts !== undefined && !isRecord(value.knowledgeFacts)) {
    add(`${path}.knowledgeFacts`, 'invalid_type', 'decisionCore.knowledgeFacts must be an object.');
  } else if (isRecord(value.knowledgeFacts)) {
    for (const [factId, rawFact] of Object.entries(value.knowledgeFacts)) {
      const factPath = `${path}.knowledgeFacts.${factId}`;
      if (validateId(factId, factPath, add)) knowledgeFactIds.add(factId);
      if (!isRecord(rawFact)) {
        add(factPath, 'invalid_type', 'Knowledge fact must be an object.');
        continue;
      }
      requireString(rawFact.text, `${factPath}.text`, add);
      requireString(rawFact.evidence, `${factPath}.evidence`, add);
      if (!['public', 'restricted', 'secret'].includes(String(rawFact.access))) {
        add(`${factPath}.access`, 'invalid_enum', 'Knowledge access must be public, restricted, or secret.');
      } else {
        knowledgeAccess.set(factId, String(rawFact.access));
      }
    }
  }
  const coreActorIds = new Set(
    Array.isArray(value.actors)
      ? value.actors
        .filter(isRecord)
        .map(actor => actor.characterId)
        .filter((id): id is string => typeof id === 'string')
      : [],
  );
  const situation = value.situation;
  const whitelist = new Set<string>();
  if (!isRecord(situation)) {
    add(`${path}.situation`, 'required_object', 'decisionCore.situation is required.');
  } else {
    validateStringArray(situation.whitelist, `${path}.situation.whitelist`, add);
    for (const key of Array.isArray(situation.whitelist) ? situation.whitelist : []) {
      if (typeof key === 'string') whitelist.add(key);
    }
    if (!isRecord(situation.initialValues)) {
      add(`${path}.situation.initialValues`, 'required_object', 'situation.initialValues is required.');
    } else {
      for (const [key, initial] of Object.entries(situation.initialValues)) {
        if (!whitelist.has(key)) add(`${path}.situation.initialValues.${key}`, 'effect_not_whitelisted', 'Initial situation key must be declared in whitelist.');
        optionalNumber(initial, `${path}.situation.initialValues.${key}`, add);
      }
      for (const key of whitelist) {
        if (!(key in situation.initialValues)) add(`${path}.situation.initialValues.${key}`, 'missing_initial_value', 'Every whitelisted situation key needs an initial value.');
      }
    }
    if (situation.limits !== undefined && !isRecord(situation.limits)) {
      add(`${path}.situation.limits`, 'invalid_type', 'situation.limits must be an object.');
    } else if (isRecord(situation.limits)) {
      for (const [key, rawLimit] of Object.entries(situation.limits)) {
        if (!whitelist.has(key)) add(`${path}.situation.limits.${key}`, 'effect_not_whitelisted', 'Situation limit key must be declared in whitelist.');
        if (!isRecord(rawLimit)) {
          add(`${path}.situation.limits.${key}`, 'invalid_type', 'Situation limit must contain numeric min and max.');
          continue;
        }
        optionalNumber(rawLimit.min, `${path}.situation.limits.${key}.min`, add);
        optionalNumber(rawLimit.max, `${path}.situation.limits.${key}.max`, add);
        if (typeof rawLimit.min === 'number' && typeof rawLimit.max === 'number' && rawLimit.min >= rawLimit.max) {
          add(`${path}.situation.limits.${key}`, 'invalid_range', 'Situation limit min must be lower than max.');
        }
      }
    }
  }
  if (!isRecord(value.canonPolicy)) {
    add(`${path}.canonPolicy`, 'required_object', 'decisionCore.canonPolicy is required.');
  } else {
    validateStringArray(value.canonPolicy.invariant, `${path}.canonPolicy.invariant`, add);
    validateStringArray(value.canonPolicy.forbiddenBefore, `${path}.canonPolicy.forbiddenBefore`, add);
    validateStringArray(value.canonPolicy.processFreedom, `${path}.canonPolicy.processFreedom`, add);
  }
  if (typeof value.maxVisibleActions !== 'number' || ![1, 2, 3].includes(value.maxVisibleActions)) {
    add(`${path}.maxVisibleActions`, 'invalid_enum', 'maxVisibleActions must be 1, 2, or 3.');
  }
  if (value.narrativeGuard !== undefined) {
    if (!isRecord(value.narrativeGuard)) {
      add(`${path}.narrativeGuard`, 'invalid_type', 'narrativeGuard must be an object.');
    } else {
      validateStringArray(value.narrativeGuard.forbiddenTerms, `${path}.narrativeGuard.forbiddenTerms`, add);
      if (value.narrativeGuard.forbiddenAssociations !== undefined) {
        if (!Array.isArray(value.narrativeGuard.forbiddenAssociations)) {
          add(`${path}.narrativeGuard.forbiddenAssociations`, 'invalid_type', 'forbiddenAssociations must be an array.');
        } else {
          value.narrativeGuard.forbiddenAssociations.forEach((rawRule, index) => {
            const rulePath = `${path}.narrativeGuard.forbiddenAssociations[${index}]`;
            if (!isRecord(rawRule)) {
              add(rulePath, 'invalid_type', 'Forbidden association must be an object.');
              return;
            }
            validateStringArray(rawRule.subjects, `${rulePath}.subjects`, add);
            validateStringArray(rawRule.predicates, `${rulePath}.predicates`, add);
            optionalBoolean(rawRule.allowHypothetical, `${rulePath}.allowHypothetical`, add);
            if (!Array.isArray(rawRule.subjects) || rawRule.subjects.length === 0) {
              add(`${rulePath}.subjects`, 'required_array', 'Forbidden association requires at least one subject.');
            }
            if (!Array.isArray(rawRule.predicates) || rawRule.predicates.length === 0) {
              add(`${rulePath}.predicates`, 'required_array', 'Forbidden association requires at least one predicate.');
            }
            if (
              rawRule.maxDistance !== undefined
              && (
                typeof rawRule.maxDistance !== 'number'
                || !Number.isInteger(rawRule.maxDistance)
                || rawRule.maxDistance < 1
                || rawRule.maxDistance > 200
              )
            ) {
              add(`${rulePath}.maxDistance`, 'invalid_range', 'maxDistance must be an integer from 1 to 200.');
            }
          });
        }
      }
      if (
        value.narrativeGuard.rejectConcreteQuantities !== undefined
        && typeof value.narrativeGuard.rejectConcreteQuantities !== 'boolean'
      ) {
        add(`${path}.narrativeGuard.rejectConcreteQuantities`, 'invalid_type', 'rejectConcreteQuantities must be boolean.');
      }
      if (
        value.narrativeGuard.allowUnverifiedQuantities !== undefined
        && typeof value.narrativeGuard.allowUnverifiedQuantities !== 'boolean'
      ) {
        add(`${path}.narrativeGuard.allowUnverifiedQuantities`, 'invalid_type', 'allowUnverifiedQuantities must be boolean.');
      }
    }
  }

  const knownActions = new Set(NPC_ACTION_LIBRARY.map(item => item.id));
  const boundActions = new Set<string>();
  const bindingScopes: Array<{ actionId: string; actorIds?: string[] }> = [];
  if (!Array.isArray(value.actionBindings) || value.actionBindings.length === 0) {
    add(`${path}.actionBindings`, 'required_array', 'decisionCore.actionBindings must not be empty.');
  }
  forEachRecord(value.actionBindings, `${path}.actionBindings`, (binding, bindingPath) => {
    if (!validateId(binding.actionId, `${bindingPath}.actionId`, add)) return;
    if (!knownActions.has(binding.actionId as string)) add(`${bindingPath}.actionId`, 'unknown_action', 'actionId is not in the shared NPC action library.');
    boundActions.add(binding.actionId as string);
    validateIdArray(binding.actorIds, `${bindingPath}.actorIds`, add);
    const actorIds = Array.isArray(binding.actorIds)
      ? binding.actorIds.filter((item): item is string => typeof item === 'string')
      : undefined;
    for (const actorId of actorIds || []) {
      if (!characterIds.has(actorId)) add(`${bindingPath}.actorIds`, 'unknown_reference', `Unknown actor characterId "${actorId}".`);
    }
    if (typeof binding.actionId === 'string') {
      const overlaps = bindingScopes.some(previous =>
        previous.actionId === binding.actionId
        && (!previous.actorIds?.length || !actorIds?.length || previous.actorIds.some(id => actorIds.includes(id))));
      if (overlaps) add(bindingPath, 'duplicate_binding', 'An actor/action pair may have only one binding contract.');
      bindingScopes.push({ actionId: binding.actionId, actorIds });
    }
    for (const key of ['label', 'reason', 'visibleSignal', 'offscreenAction']) requireString(binding[key], `${bindingPath}.${key}`, add);
    validateStringArray(binding.knownFacts, `${bindingPath}.knownFacts`, add);
    validateIdArray(binding.knownFactIds, `${bindingPath}.knownFactIds`, add);
    validateIdArray(binding.requiresKnowledge, `${bindingPath}.requiresKnowledge`, add);
    for (const group of ['knownFactIds', 'requiresKnowledge']) {
      for (const factId of Array.isArray(binding[group]) ? binding[group] : []) {
        if (typeof factId === 'string' && !knowledgeFactIds.has(factId)) {
          add(`${bindingPath}.${group}`, 'unknown_knowledge', `Unknown knowledge fact "${factId}".`);
        }
      }
    }
    forEachRecord(binding.relationshipRequirements, `${bindingPath}.relationshipRequirements`, (requirement, requirementPath) => {
      validateId(requirement.targetCharacterId, `${requirementPath}.targetCharacterId`, add);
      if (typeof requirement.targetCharacterId === 'string' && !characterIds.has(requirement.targetCharacterId)) {
        add(`${requirementPath}.targetCharacterId`, 'unknown_reference', `Unknown relationship target "${requirement.targetCharacterId}".`);
      }
      requireString(requirement.dimension, `${requirementPath}.dimension`, add);
      optionalNumber(requirement.min, `${requirementPath}.min`, add);
      optionalNumber(requirement.max, `${requirementPath}.max`, add);
      validateAttitudeRange(requirement.min, `${requirementPath}.min`, add);
      validateAttitudeRange(requirement.max, `${requirementPath}.max`, add);
      if (requirement.min === undefined && requirement.max === undefined) {
        add(requirementPath, 'missing_threshold', 'Relationship requirement needs min or max.');
      }
      if (typeof requirement.min === 'number' && typeof requirement.max === 'number' && requirement.min > requirement.max) {
        add(requirementPath, 'invalid_range', 'Relationship requirement min must not exceed max.');
      }
    });
    validateStringArray(binding.mustNotInvent, `${bindingPath}.mustNotInvent`, add);
    if (!['public', 'rumor', 'hidden'].includes(String(binding.visibility))) add(`${bindingPath}.visibility`, 'invalid_enum', 'visibility must be public, rumor, or hidden.');
    if (binding.visibility !== 'hidden') {
      for (const factId of Array.isArray(binding.knownFactIds) ? binding.knownFactIds : []) {
        if (typeof factId === 'string' && knowledgeAccess.get(factId) === 'secret') {
          add(
            `${bindingPath}.knownFactIds`,
            'secret_knowledge_exposure',
            'Visible decisions must not project secret knowledge to the narrative renderer.',
          );
        }
      }
    }
    if (typeof binding.durationTurns !== 'number') {
      add(`${bindingPath}.durationTurns`, 'invalid_type', 'durationTurns must be a number.');
    } else if (binding.durationTurns < 1) {
      add(`${bindingPath}.durationTurns`, 'invalid_range', 'durationTurns must be at least 1.');
    }
    if (binding.interaction !== undefined && !isRecord(binding.interaction)) {
      add(`${bindingPath}.interaction`, 'invalid_type', 'interaction must be an object.');
    } else if (isRecord(binding.interaction)) {
      validateId(binding.interaction.domain, `${bindingPath}.interaction.domain`, add);
      if (!['advance', 'defend'].includes(String(binding.interaction.stance))) {
        add(`${bindingPath}.interaction.stance`, 'invalid_enum', 'interaction stance must be advance or defend.');
      }
      optionalNumber(binding.interaction.power, `${bindingPath}.interaction.power`, add);
      validateIdArray(binding.interaction.counters, `${bindingPath}.interaction.counters`, add);
      for (const actionId of Array.isArray(binding.interaction.counters) ? binding.interaction.counters : []) {
        if (typeof actionId === 'string' && !knownActions.has(actionId)) {
          add(`${bindingPath}.interaction.counters`, 'unknown_action', `Unknown counter action "${actionId}".`);
        }
      }
    }
    for (const numericGroup of ['requirements', 'costs']) {
      if (binding[numericGroup] !== undefined && !isRecord(binding[numericGroup])) {
        add(`${bindingPath}.${numericGroup}`, 'invalid_type', `${numericGroup} must be an object.`);
      } else if (isRecord(binding[numericGroup])) {
        for (const [key, amount] of Object.entries(binding[numericGroup])) optionalNumber(amount, `${bindingPath}.${numericGroup}.${key}`, add);
      }
    }
    if (binding.utility !== undefined && !isRecord(binding.utility)) {
      add(`${bindingPath}.utility`, 'invalid_type', 'utility must be an object.');
    } else if (isRecord(binding.utility)) {
      for (const key of ['urgency', 'factionGoal', 'expectedBenefit', 'failureRisk', 'escalation']) {
        optionalNumber(binding.utility[key], `${bindingPath}.utility.${key}`, add);
      }
      if (binding.utility.situation !== undefined && !isRecord(binding.utility.situation)) {
        add(`${bindingPath}.utility.situation`, 'invalid_type', 'utility.situation must be an object.');
      } else if (isRecord(binding.utility.situation)) {
        for (const [key, weight] of Object.entries(binding.utility.situation)) {
          optionalNumber(weight, `${bindingPath}.utility.situation.${key}`, add);
          if (!whitelist.has(key)) add(`${bindingPath}.utility.situation.${key}`, 'effect_not_whitelisted', 'Situation utility may only use this stage whitelist.');
        }
      }
      forEachRecord(binding.utility.relationships, `${bindingPath}.utility.relationships`, (relation, relationPath) => {
        validateId(relation.targetCharacterId, `${relationPath}.targetCharacterId`, add);
        if (typeof relation.targetCharacterId === 'string' && !characterIds.has(relation.targetCharacterId)) {
          add(`${relationPath}.targetCharacterId`, 'unknown_reference', `Unknown relationship target "${relation.targetCharacterId}".`);
        }
        requireString(relation.dimension, `${relationPath}.dimension`, add);
        optionalNumber(relation.weight, `${relationPath}.weight`, add);
      });
      forEachRecord(binding.utility.memories, `${bindingPath}.utility.memories`, (memory, memoryPath) => {
        requireString(memory.tag, `${memoryPath}.tag`, add);
        optionalNumber(memory.weight, `${memoryPath}.weight`, add);
      });
    }
    if (binding.effects !== undefined && !isRecord(binding.effects)) {
      add(`${bindingPath}.effects`, 'invalid_type', 'effects must be an object.');
    } else if (isRecord(binding.effects)) {
      for (const [key, delta] of Object.entries(binding.effects)) {
        optionalNumber(delta, `${bindingPath}.effects.${key}`, add);
        if (!whitelist.has(key)) add(`${bindingPath}.effects.${key}`, 'effect_not_whitelisted', 'NPC effects may only target this stage situation whitelist.');
      }
    }
    if (binding.stateEffects !== undefined && !isRecord(binding.stateEffects)) {
      add(`${bindingPath}.stateEffects`, 'invalid_type', 'stateEffects must be an object.');
    } else if (isRecord(binding.stateEffects)) {
      if (binding.stateEffects.resources !== undefined && !isRecord(binding.stateEffects.resources)) {
        add(`${bindingPath}.stateEffects.resources`, 'invalid_type', 'stateEffects.resources must be an object.');
      } else if (isRecord(binding.stateEffects.resources)) {
        for (const [resource, delta] of Object.entries(binding.stateEffects.resources)) {
          if (!['influence', 'wealth', 'troops', 'intelligence'].includes(resource)) {
            add(`${bindingPath}.stateEffects.resources.${resource}`, 'unknown_resource', `Unknown NPC resource "${resource}".`);
          }
          optionalNumber(delta, `${bindingPath}.stateEffects.resources.${resource}`, add);
        }
      }
      forEachRecord(binding.stateEffects.relationships, `${bindingPath}.stateEffects.relationships`, (relation, relationPath) => {
        if (relation.actorId !== undefined) {
          validateId(relation.actorId, `${relationPath}.actorId`, add);
          if (typeof relation.actorId === 'string' && !coreActorIds.has(relation.actorId)) {
            add(`${relationPath}.actorId`, 'unknown_reference', `Relationship effect actor "${relation.actorId}" is not active in this core.`);
          }
        }
        validateId(relation.targetCharacterId, `${relationPath}.targetCharacterId`, add);
        if (typeof relation.targetCharacterId === 'string' && !characterIds.has(relation.targetCharacterId)) {
          add(`${relationPath}.targetCharacterId`, 'unknown_reference', `Unknown relationship target "${relation.targetCharacterId}".`);
        }
        if (!isRecord(relation.deltas)) {
          add(`${relationPath}.deltas`, 'required_object', 'Relationship effect deltas are required.');
        } else {
          for (const [dimension, delta] of Object.entries(relation.deltas)) {
            optionalNumber(delta, `${relationPath}.deltas.${dimension}`, add);
            validateAttitudeRange(delta, `${relationPath}.deltas.${dimension}`, add);
          }
        }
      });
      forEachRecord(binding.stateEffects.knowledge, `${bindingPath}.stateEffects.knowledge`, (knowledge, knowledgePath) => {
        validateIdArray(knowledge.actorIds, `${knowledgePath}.actorIds`, add);
        for (const actorId of Array.isArray(knowledge.actorIds) ? knowledge.actorIds : []) {
          if (typeof actorId === 'string' && !coreActorIds.has(actorId)) {
            add(`${knowledgePath}.actorIds`, 'unknown_reference', `Knowledge effect actor "${actorId}" is not active in this core.`);
          }
        }
        validateIdArray(knowledge.add, `${knowledgePath}.add`, add);
        validateIdArray(knowledge.remove, `${knowledgePath}.remove`, add);
        if (!Array.isArray(knowledge.add) && !Array.isArray(knowledge.remove)) {
          add(knowledgePath, 'missing_effect', 'Knowledge effect needs add or remove.');
        }
        for (const factId of [
          ...(Array.isArray(knowledge.add) ? knowledge.add : []),
          ...(Array.isArray(knowledge.remove) ? knowledge.remove : []),
        ]) {
          if (typeof factId === 'string' && !knowledgeFactIds.has(factId)) {
            add(knowledgePath, 'unknown_knowledge', `Unknown knowledge fact "${factId}".`);
          }
        }
      });
    }
    validateStringArray(binding.canonTags, `${bindingPath}.canonTags`, add);
  });

  if (!Array.isArray(value.actors) || value.actors.length === 0) {
    add(`${path}.actors`, 'required_array', 'decisionCore.actors must not be empty.');
  }
  forEachRecord(value.actors, `${path}.actors`, (actor, actorPath) => {
    validateId(actor.characterId, `${actorPath}.characterId`, add);
    if (typeof actor.characterId === 'string' && !characterIds.has(actor.characterId)) {
      add(`${actorPath}.characterId`, 'unknown_reference', `Unknown actor characterId "${actor.characterId}".`);
    }
    if (!isRecord(actor.identity)) {
      add(`${actorPath}.identity`, 'required_object', 'actor.identity is required.');
    } else {
      validateId(actor.identity.factionId, `${actorPath}.identity.factionId`, add);
      optionalString(actor.identity.office, `${actorPath}.identity.office`, add);
      optionalNumber(actor.identity.rank, `${actorPath}.identity.rank`, add);
    }
    const evidence = isRecord(actor.evidence) ? actor.evidence : {};
    if (!isRecord(actor.evidence)) add(`${actorPath}.evidence`, 'required_object', 'actor.evidence is required.');
    const requireEvidence = (key: string) => {
      if (!isNonEmptyString(evidence[key])) add(`${actorPath}.evidence.${key}`, 'missing_canon_evidence', `Numeric field "${key}" requires canon evidence.`);
    };
    requireEvidence('identity.rank');
    for (const group of ['personality', 'motives', 'resources']) {
      if (!isRecord(actor[group])) {
        add(`${actorPath}.${group}`, 'required_object', `actor.${group} is required.`);
        continue;
      }
      for (const [key, amount] of Object.entries(actor[group])) {
        optionalNumber(amount, `${actorPath}.${group}.${key}`, add);
        requireEvidence(`${group}.${key}`);
      }
    }
    if (isRecord(actor.personality) && Object.keys(actor.personality).length > 4) {
      add(`${actorPath}.personality`, 'too_many_dimensions', 'NPC personality may use at most four dimensions.');
    }
    if (!isRecord(actor.relationships)) {
      add(`${actorPath}.relationships`, 'required_object', 'actor.relationships is required.');
    } else {
      for (const [targetId, relation] of Object.entries(actor.relationships)) {
        if (!characterIds.has(targetId)) {
          add(`${actorPath}.relationships.${targetId}`, 'unknown_reference', `Unknown relationship target "${targetId}".`);
        }
        if (!isRecord(relation)) {
          add(`${actorPath}.relationships.${targetId}`, 'invalid_type', 'relationship dimensions must be an object.');
          continue;
        }
        if (Object.keys(relation).length > 3) add(`${actorPath}.relationships.${targetId}`, 'too_many_dimensions', 'A relationship may use at most three dimensions.');
        for (const [dimension, amount] of Object.entries(relation)) {
          optionalNumber(amount, `${actorPath}.relationships.${targetId}.${dimension}`, add);
          validateAttitudeRange(amount, `${actorPath}.relationships.${targetId}.${dimension}`, add);
          requireEvidence(`relationships.${targetId}.${dimension}`);
        }
      }
    }
    validateStringArray(actor.knowledge, `${actorPath}.knowledge`, add);
    if (knowledgeFactIds.size) {
      for (const factId of Array.isArray(actor.knowledge) ? actor.knowledge : []) {
        if (typeof factId === 'string' && !knowledgeFactIds.has(factId)) {
          add(`${actorPath}.knowledge`, 'unknown_knowledge', `Unknown knowledge fact "${factId}".`);
        }
      }
    }
    validateIdArray(actor.allowedActionIds, `${actorPath}.allowedActionIds`, add);
    for (const actionId of Array.isArray(actor.allowedActionIds) ? actor.allowedActionIds : []) {
      if (typeof actionId === 'string' && !boundActions.has(actionId)) add(`${actorPath}.allowedActionIds`, 'unbound_action', `Allowed action "${actionId}" has no stage binding.`);
    }
    if (actor.wake !== undefined && !isRecord(actor.wake)) {
      add(`${actorPath}.wake`, 'invalid_type', 'actor.wake must be an object.');
    } else if (isRecord(actor.wake)) {
      const tiers = ['local_critical', 'faction', 'offscreen_critical', 'minor', 'group'];
      if (!tiers.includes(String(actor.wake.tier))) {
        add(`${actorPath}.wake.tier`, 'invalid_enum', 'wake tier must be local_critical, faction, offscreen_critical, minor, or group.');
      }
      if (
        actor.wake.cadenceTurns !== undefined
        && (
          typeof actor.wake.cadenceTurns !== 'number'
          || !Number.isInteger(actor.wake.cadenceTurns)
          || actor.wake.cadenceTurns < 2
          || actor.wake.cadenceTurns > 5
        )
      ) {
        add(`${actorPath}.wake.cadenceTurns`, 'invalid_range', 'wake cadenceTurns must be an integer from 2 to 5.');
      }
      if (
        ['faction', 'group'].includes(String(actor.wake.tier))
        && actor.wake.cadenceTurns === undefined
      ) {
        add(`${actorPath}.wake.cadenceTurns`, 'required_number', 'faction and group wake tiers require cadenceTurns.');
      }
      validateIdArray(actor.wake.locationIds, `${actorPath}.wake.locationIds`, add);
      for (const locationId of Array.isArray(actor.wake.locationIds) ? actor.wake.locationIds : []) {
        if (typeof locationId === 'string' && !locationIds.has(locationId)) {
          add(`${actorPath}.wake.locationIds`, 'unknown_reference', `Unknown wake location "${locationId}".`);
        }
      }
      validateIdArray(actor.wake.factionIds, `${actorPath}.wake.factionIds`, add);
      for (const factionId of Array.isArray(actor.wake.factionIds) ? actor.wake.factionIds : []) {
        if (typeof factionId === 'string' && !factionIds.has(factionId)) {
          add(`${actorPath}.wake.factionIds`, 'unknown_reference', `Unknown wake faction "${factionId}".`);
        }
      }
    }
    forEachRecord(actor.agendas, `${actorPath}.agendas`, (agenda, agendaPath) => {
      validateId(agenda.id, `${agendaPath}.id`, add);
      requireString(agenda.goal, `${agendaPath}.goal`, add);
      optionalNumber(agenda.clock, `${agendaPath}.clock`, add);
      validateStringArray(agenda.escalation, `${agendaPath}.escalation`, add);
      if (typeof agenda.id === 'string') requireEvidence(`agendas.${agenda.id}.clock`);
    });
  });
}

function validateWorldOmen(
  value: unknown,
  path: string,
  add: AddIssue,
  characterIds: Set<string>,
  omenIds?: Set<string>,
): void {
  if (!isRecord(value)) {
    add(path, 'invalid_type', 'omen must be an object.');
    return;
  }
  if (validateId(value.id, `${path}.id`, add) && omenIds) {
    const omenId = String(value.id);
    if (omenIds.has(omenId)) add(`${path}.id`, 'duplicate_id', `Duplicate omen id "${omenId}".`);
    omenIds.add(omenId);
  }
  if (typeof value.afterTurns !== 'number' || !Number.isInteger(value.afterTurns) || value.afterTurns < 0) {
    add(`${path}.afterTurns`, 'invalid_range', 'afterTurns must be a non-negative integer.');
  }
  if (!Array.isArray(value.observableFacts) || value.observableFacts.length < 1) {
    add(`${path}.observableFacts`, 'required_array', 'omen requires at least one observable fact.');
  } else {
    validateStringArray(value.observableFacts, `${path}.observableFacts`, add);
  }
  requireString(value.environmentFallback, `${path}.environmentFallback`, add);
  if (!isRecord(value.presentation)) {
    add(`${path}.presentation`, 'required_object', 'omen presentation is required.');
  } else {
    if (typeof value.presentation.title !== 'string' || !value.presentation.title.trim()) {
      add(`${path}.presentation.title`, 'required_string', 'omen presentation title is required.');
    }
    if (typeof value.presentation.text !== 'string' || !value.presentation.text.trim()) {
      add(`${path}.presentation.text`, 'required_string', 'omen presentation text is required.');
    }
  }
  const omenText = [
    ...(Array.isArray(value.observableFacts) ? value.observableFacts : []),
    value.environmentFallback,
    isRecord(value.presentation) ? value.presentation.title : '',
    isRecord(value.presentation) ? value.presentation.text : '',
  ].filter(item => typeof item === 'string').join('｜');
  if (/(机会卡|世界回合|最后\s*\d+\s*轮|剩余\s*\d+\s*回合|倒计时)/u.test(omenText)) {
    add(`${path}.presentation.text`, 'meta_language', 'Omen text cannot use meta UI terms such as remaining turns or opportunity cards.');
  }
  if (/(将死|必死|终将(死亡|身亡|登基)|注定(死亡|身亡|登基)|必然(死亡|身亡|登基)|必定(死|登基|身亡)|一定(死|身亡|登基)|已经身亡|已经登基)/u.test(omenText)) {
    add(`${path}.presentation.text`, 'spoiler_outcome', 'Omen text may only describe observable pressure, not a predetermined outcome.');
  }
  if (value.transmitters === undefined) return;
  if (!Array.isArray(value.transmitters)) {
    add(`${path}.transmitters`, 'invalid_type', 'transmitters must be an array.');
    return;
  }
  value.transmitters.forEach((transmitter, index) => {
    const transmitterPath = `${path}.transmitters[${index}]`;
    if (!isRecord(transmitter)) {
      add(transmitterPath, 'invalid_type', 'transmitter must be an object.');
      return;
    }
    if (!WORLD_OMEN_TRANSMITTER_KINDS.has(String(transmitter.kind))) {
      add(`${transmitterPath}.kind`, 'invalid_enum', 'transmitter kind must be related_npc, companion, messenger, or environment.');
    }
    if (transmitter.characterId !== undefined
      && validateId(transmitter.characterId, `${transmitterPath}.characterId`, add)
      && !characterIds.has(String(transmitter.characterId))) {
      add(`${transmitterPath}.characterId`, 'unknown_reference', `Unknown character "${transmitter.characterId}".`);
    }
  });
}

function requireString(value: unknown, path: string, add: AddIssue): void {
  if (!isNonEmptyString(value)) add(path, 'required_string', `${path} must be a non-empty string.`);
}

function optionalString(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined && !isNonEmptyString(value)) add(path, 'invalid_string', `${path} must be a non-empty string.`);
}

function optionalStringOrNull(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined && value !== null && !isNonEmptyString(value)) add(path, 'invalid_string', `${path} must be a non-empty string or null.`);
}

function optionalNumber(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
    add(path, 'invalid_number', `${path} must be a finite number.`);
  }
}

function validateAttitudeRange(value: unknown, path: string, add: AddIssue): void {
  if (typeof value === 'number' && Number.isFinite(value) && (value < -100 || value > 100)) {
    add(path, 'invalid_range', `${path} must stay within the NPC attitude range -100..100.`);
  }
}

function optionalNumberOrNull(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value))) {
    add(path, 'invalid_number', `${path} must be a finite number or null.`);
  }
}

function optionalBoolean(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined && typeof value !== 'boolean') {
    add(path, 'invalid_type', `${path} must be a boolean.`);
  }
}

function validateId(value: unknown, path: string, add: AddIssue): value is string {
  if (!isNonEmptyString(value) || !ID_PATTERN.test(value)) {
    add(path, 'invalid_id', `${path} must use lowercase letters, numbers, dot, dash or underscore.`);
    return false;
  }
  return true;
}

function optionalId(value: unknown, path: string, add: AddIssue): void {
  if (value !== undefined) validateId(value, path, add);
}

function validateStringArray(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  value.forEach((entry, index) => requireString(entry, `${path}[${index}]`, add));
}

function normalizeIntentPhrase(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu, '');
}

const EVENT_ACTION_JUDGEMENT_KINDS = new Set([
  'combat', 'cultivate', 'craft', 'explore', 'social', 'escape', 'stealth', 'scheme',
]);
const EVENT_ACTION_JUDGEMENT_DIFFICULTIES = new Set(['easy', 'normal', 'hard', 'severe', 'extreme']);
const EVENT_ACTION_JUDGEMENT_SUCCESS = new Set(['success', 'great_success', 'perfect']);

function validateEventActionJudgement(
  value: unknown,
  path: string,
  characterIds: Set<string>,
  add: AddIssue,
): void {
  if (!isRecord(value)) {
    add(path, 'invalid_type', 'Event action judgement must be an object.');
    return;
  }
  if (!EVENT_ACTION_JUDGEMENT_KINDS.has(String(value.kind))) {
    add(`${path}.kind`, 'invalid_enum', 'Event action judgement kind is invalid.');
  }
  if (!EVENT_ACTION_JUDGEMENT_DIFFICULTIES.has(String(value.difficulty))) {
    add(`${path}.difficulty`, 'invalid_enum', 'Event action judgement difficulty is invalid.');
  }
  if (typeof value.difficultyValue !== 'number' || !Number.isFinite(value.difficultyValue) || value.difficultyValue < 1) {
    add(`${path}.difficultyValue`, 'invalid_number', 'Event action judgement difficultyValue must be a positive number.');
  }
  if (value.target !== undefined) {
    if (validateId(value.target, `${path}.target`, add) && !characterIds.has(String(value.target))) {
      add(`${path}.target`, 'unknown_reference', `Unknown character "${value.target}".`);
    }
  }
  if (!Array.isArray(value.successOutcomes) || value.successOutcomes.length < 1
    || value.successOutcomes.some(outcome => !EVENT_ACTION_JUDGEMENT_SUCCESS.has(String(outcome)))) {
    add(`${path}.successOutcomes`, 'invalid_enum', 'successOutcomes must contain success, great_success, and/or perfect.');
  }
  if (value.applyCultivationRecovery !== undefined && typeof value.applyCultivationRecovery !== 'boolean') {
    add(`${path}.applyCultivationRecovery`, 'invalid_type', 'applyCultivationRecovery must be a boolean.');
  }
  if (value.spiritCost !== undefined) {
    if (!isRecord(value.spiritCost)) {
      add(`${path}.spiritCost`, 'invalid_type', 'spiritCost must be an object.');
    } else {
      for (const key of ['onResolveRatio', 'criticalFailureRatio'] as const) {
        const ratio = value.spiritCost[key];
        if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) {
          add(`${path}.spiritCost.${key}`, 'invalid_number', `${key} must be a ratio from 0 to 1.`);
        }
      }
    }
  }
  if (value.allyFactors !== undefined) {
    forEachRecord(value.allyFactors, `${path}.allyFactors`, (factor, factorPath) => {
      if (validateId(factor.characterId, `${factorPath}.characterId`, add)
        && !characterIds.has(String(factor.characterId))) {
        add(`${factorPath}.characterId`, 'unknown_reference', `Unknown character "${factor.characterId}".`);
      }
      requireString(factor.label, `${factorPath}.label`, add);
      if (typeof factor.value !== 'number' || !Number.isFinite(factor.value)) {
        add(`${factorPath}.value`, 'invalid_number', 'Ally factor value must be a number.');
      }
    });
  }
  if (value.receiptFactors !== undefined) {
    forEachRecord(value.receiptFactors, `${path}.receiptFactors`, (factor, factorPath) => {
      validateId(factor.eventId, `${factorPath}.eventId`, add);
      requireString(factor.actionId, `${factorPath}.actionId`, add);
      requireString(factor.label, `${factorPath}.label`, add);
      if (typeof factor.value !== 'number' || !Number.isFinite(factor.value)) {
        add(`${factorPath}.value`, 'invalid_number', 'Receipt factor value must be a number.');
      }
    });
  }
  if (value.whyNow !== undefined) requireString(value.whyNow, `${path}.whyNow`, add);
  if (value.stakes !== undefined) {
    if (!isRecord(value.stakes)) {
      add(`${path}.stakes`, 'invalid_type', 'stakes must be an object.');
    } else {
      for (const key of ['success', 'partial', 'failure'] as const) {
        requireString(value.stakes[key], `${path}.stakes.${key}`, add);
      }
    }
  }
}

function validateIntentMatch(value: unknown, path: string, add: AddIssue): void {
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  const positive = new Set<string>();
  let hasPositive = false;
  for (const key of ['matchAny', 'matchAll'] as const) {
    const entries = value[key];
    if (entries === undefined) continue;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 8) {
      add(`${path}.${key}`, 'invalid_range', `${path}.${key} must contain 1 to 8 phrases.`);
      continue;
    }
    hasPositive = true;
    const local = new Set<string>();
    entries.forEach((entry, index) => {
      const entryPath = `${path}.${key}[${index}]`;
      if (!isNonEmptyString(entry)) {
        add(entryPath, 'required_string', `${entryPath} must be a non-empty string.`);
        return;
      }
      const normalized = normalizeIntentPhrase(entry.trim());
      if (!normalized) {
        add(entryPath, 'invalid_string', `${entryPath} must contain letters or numbers.`);
      } else if (local.has(normalized) || positive.has(normalized)) {
        add(entryPath, 'duplicate_value', `Duplicate normalized intent phrase "${normalized}".`);
      }
      local.add(normalized);
      positive.add(normalized);
    });
  }
  // describe：作者写给拍子判定小请求看的动作描述（只发给模型，不参与按字匹配）；只写 describe 的 intentMatch 不需要 matchAny／matchAll。
  const describe = value.describe;
  if (describe !== undefined && !isNonEmptyString(describe)) {
    add(`${path}.describe`, 'required_string', `${path}.describe must be a non-empty string.`);
  }
  if (!hasPositive && describe === undefined) {
    add(path, 'required_matcher', 'intentMatch must declare matchAny and/or matchAll.');
  }
  const rejected = value.rejectIf;
  if (rejected !== undefined) {
    if (!Array.isArray(rejected) || rejected.length < 1 || rejected.length > 8) {
      add(`${path}.rejectIf`, 'invalid_range', `${path}.rejectIf must contain 1 to 8 phrases.`);
      return;
    }
    const local = new Set<string>();
    rejected.forEach((entry, index) => {
      const entryPath = `${path}.rejectIf[${index}]`;
      if (!isNonEmptyString(entry)) {
        add(entryPath, 'required_string', `${entryPath} must be a non-empty string.`);
        return;
      }
      const normalized = normalizeIntentPhrase(entry.trim());
      if (!normalized) {
        add(entryPath, 'invalid_string', `${entryPath} must contain letters or numbers.`);
      } else if (local.has(normalized)) {
        add(entryPath, 'duplicate_value', `Duplicate normalized intent phrase "${normalized}".`);
      } else if (positive.has(normalized)) {
        add(entryPath, 'conflicting_value', `Rejected intent phrase "${normalized}" duplicates a positive phrase.`);
      }
      local.add(normalized);
    });
  }
}

function validateIdArray(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  value.forEach((entry, index) => validateId(entry, `${path}[${index}]`, add));
}

function validateNumber(value: unknown, path: string, min: number, max: number, add: AddIssue): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    add(path, 'invalid_number', `${path} must be a number from ${min} to ${max}.`);
  }
}

function validatePoint(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  validateNumber(value.x, `${path}.x`, 0, 10000, add);
  validateNumber(value.y, `${path}.y`, 0, 10000, add);
}

function validatePointArray(value: unknown, path: string, add: AddIssue, minItems: number): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  if (value.length < minItems) {
    add(path, 'too_few_points', `${path} must contain at least ${minItems} points.`);
  }
  value.forEach((entry, index) => validatePoint(entry, `${path}[${index}]`, add));
}

function validateWorldMap(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  optionalId(value.atlasId, `${path}.atlasId`, add);
  if (value.locked !== undefined && typeof value.locked !== 'boolean') {
    add(`${path}.locked`, 'invalid_type', `${path}.locked must be a boolean.`);
  }
  optionalString(value.backgroundImage, `${path}.backgroundImage`, add);
  if (value.mapConfig !== undefined) {
    if (!isRecord(value.mapConfig)) {
      add(`${path}.mapConfig`, 'invalid_type', `${path}.mapConfig must be an object.`);
    } else {
      validateNumber(value.mapConfig.width, `${path}.mapConfig.width`, 1, Number.MAX_SAFE_INTEGER, add);
      validateNumber(value.mapConfig.height, `${path}.mapConfig.height`, 1, Number.MAX_SAFE_INTEGER, add);
      ['minLng', 'maxLng', 'minLat', 'maxLat'].forEach(key => {
        if ((value.mapConfig as Record<string, unknown>)[key] !== undefined) {
          validateNumber((value.mapConfig as Record<string, unknown>)[key], `${path}.mapConfig.${key}`, -Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, add);
        }
      });
    }
  }
}

function validateCharacterProfile(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  optionalString(value.appearance, `${path}.appearance`, add);
  validateStringArray(value.personality, `${path}.personality`, add);
  optionalString(value.currentAppearance, `${path}.currentAppearance`, add);
  optionalString(value.currentThought, `${path}.currentThought`, add);
  validateStringArray(value.memories, `${path}.memories`, add);
  optionalString(value.race, `${path}.race`, add);
  optionalString(value.origin, `${path}.origin`, add);
  validateStringArray(value.notes, `${path}.notes`, add);
  optionalString(value.avatar, `${path}.avatar`, add);
  optionalString(value.portrait, `${path}.portrait`, add);
  if (value.spiritRoot !== undefined) {
    if (!isRecord(value.spiritRoot)) {
      add(`${path}.spiritRoot`, 'invalid_type', `${path}.spiritRoot must be an object.`);
    } else {
      requireString(value.spiritRoot.name, `${path}.spiritRoot.name`, add);
      optionalString(value.spiritRoot.tier, `${path}.spiritRoot.tier`, add);
      optionalString(value.spiritRoot.description, `${path}.spiritRoot.description`, add);
    }
  }
  if (value.talents !== undefined) {
    if (!Array.isArray(value.talents)) {
      add(`${path}.talents`, 'invalid_type', `${path}.talents must be an array.`);
    } else {
      value.talents.forEach((entry, index) => {
        const talentPath = `${path}.talents[${index}]`;
        if (!isRecord(entry)) {
          add(talentPath, 'invalid_type', `${talentPath} must be an object.`);
          return;
        }
        requireString(entry.name, `${talentPath}.name`, add);
        optionalString(entry.description, `${talentPath}.description`, add);
      });
    }
  }
  if (value.attributes !== undefined) {
    if (!isRecord(value.attributes)) {
      add(`${path}.attributes`, 'invalid_type', `${path}.attributes must be an object.`);
    } else {
      const attributes = value.attributes as Record<string, unknown>;
      ['rootBone', 'spirituality', 'comprehension', 'fortune', 'charm', 'temperament'].forEach(key => {
        if (attributes[key] !== undefined) validateInteger(attributes[key], `${path}.attributes.${key}`, 0, 10, add);
      });
    }
  }
}

function validateCharacterAffiliations(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  const entries = new Set<string>();
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      add(itemPath, 'invalid_type', `${itemPath} must be an object.`);
      return;
    }
    validateId(entry.factionId, `${itemPath}.factionId`, add);
    if (!['sect', 'military', 'state', 'clan', 'organization'].includes(String(entry.category))) {
      add(`${itemPath}.category`, 'invalid_enum', 'Affiliation category is invalid.');
    }
    optionalString(entry.role, `${itemPath}.role`, add);
    if (entry.exclusive !== undefined && typeof entry.exclusive !== 'boolean') {
      add(`${itemPath}.exclusive`, 'invalid_type', 'exclusive must be a boolean.');
    }
    const identity = `${String(entry.category)}:${String(entry.factionId)}`;
    if (entries.has(identity)) add(itemPath, 'duplicate_affiliation', `Duplicate affiliation "${identity}".`);
    entries.add(identity);
  });
}

function validateScore(value: unknown, path: string, add: AddIssue): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < -100 || value > 100) {
    add(path, 'invalid_score', `${path} must be a number from -100 to 100.`);
  }
}

function validateCreationPreset(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  requireString(value.characterName, `${path}.characterName`, add);
  requireString(value.gender, `${path}.gender`, add);
  requireString(value.race, `${path}.race`, add);
  validateInteger(value.age, `${path}.age`, 1, 3000, add);
  validatePresetNamedEntry(value.talentTier, `${path}.talentTier`, add);
  validatePresetNamedEntry(value.origin, `${path}.origin`, add);
  validatePresetNamedEntry(value.spiritRoot, `${path}.spiritRoot`, add, true);
  if (!Array.isArray(value.talents) || value.talents.length === 0) {
    add(`${path}.talents`, 'required_array', `${path}.talents must contain at least one talent.`);
  } else {
    value.talents.forEach((entry, index) => validatePresetNamedEntry(entry, `${path}.talents[${index}]`, add));
  }
  if (!isRecord(value.attributes)) {
    add(`${path}.attributes`, 'required_object', `${path}.attributes must be an object.`);
  } else {
    const attributes = value.attributes as Record<string, unknown>;
    ['rootBone', 'spirituality', 'comprehension', 'fortune', 'charm', 'temperament'].forEach(key => {
      validateInteger(attributes[key], `${path}.attributes.${key}`, 0, 10, add);
    });
  }
  if (value.locked !== undefined && typeof value.locked !== 'boolean') {
    add(`${path}.locked`, 'invalid_type', `${path}.locked must be a boolean.`);
  }
}

function validatePresetNamedEntry(value: unknown, path: string, add: AddIssue, spiritRoot = false): void {
  if (!isRecord(value)) {
    add(path, 'required_object', `${path} must be an object.`);
    return;
  }
  requireString(value.name, `${path}.name`, add);
  requireString(value.description, `${path}.description`, add);
  if (spiritRoot) {
    requireString(value.tier, `${path}.tier`, add);
    validateStringArray(value.specialEffects, `${path}.specialEffects`, add);
  }
}

function validateInteger(value: unknown, path: string, min: number, max: number, add: AddIssue): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    add(path, 'invalid_number', `${path} must be an integer from ${min} to ${max}.`);
  }
}

function validatePlayerRelationships(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) return add(itemPath, 'invalid_type', `${itemPath} must be an object.`);
    if (validateId(entry.characterId, `${itemPath}.characterId`, add)) {
      if (seen.has(entry.characterId)) add(itemPath, 'duplicate_player_relationship', `Duplicate player relationship for "${entry.characterId}".`);
      seen.add(entry.characterId);
    }
    requireString(entry.relation, `${itemPath}.relation`, add);
    validateScore(entry.favorability, `${itemPath}.favorability`, add);
    validateStringArray(entry.memories, `${itemPath}.memories`, add);
    if (entry.establishedBeforeStart !== undefined && typeof entry.establishedBeforeStart !== 'boolean') {
      add(`${itemPath}.establishedBeforeStart`, 'invalid_type', `${itemPath}.establishedBeforeStart must be a boolean.`);
    }
  });
}

function validateCharacterRelationships(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) return add(itemPath, 'invalid_type', `${itemPath} must be an object.`);
    const fromValid = validateId(entry.fromCharacterId, `${itemPath}.fromCharacterId`, add);
    const toValid = validateId(entry.toCharacterId, `${itemPath}.toCharacterId`, add);
    if (fromValid && toValid) {
      if (entry.fromCharacterId === entry.toCharacterId) add(itemPath, 'self_relationship', 'A relationship cannot point to the same character.');
      const identity = `${entry.fromCharacterId}::${entry.toCharacterId}`;
      if (seen.has(identity)) add(itemPath, 'duplicate_relationship', `Duplicate relationship "${identity}".`);
      seen.add(identity);
    }
    requireString(entry.relation, `${itemPath}.relation`, add);
    validateScore(entry.score, `${itemPath}.score`, add);
    if (entry.direction !== undefined && entry.direction !== 'directed' && entry.direction !== 'bidirectional') {
      add(`${itemPath}.direction`, 'invalid_enum', 'direction must be directed or bidirectional.');
    }
    validateStringArray(entry.tags, `${itemPath}.tags`, add);
    validateStringArray(entry.events, `${itemPath}.events`, add);
  });
}

function validateFactionRelationships(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) return add(itemPath, 'invalid_type', `${itemPath} must be an object.`);
    const fromValid = validateId(entry.fromFactionId, `${itemPath}.fromFactionId`, add);
    const toValid = validateId(entry.toFactionId, `${itemPath}.toFactionId`, add);
    if (fromValid && toValid) {
      if (entry.fromFactionId === entry.toFactionId) add(itemPath, 'self_relationship', 'A faction relationship cannot point to the same faction.');
      const identity = `${entry.fromFactionId}::${entry.toFactionId}`;
      if (seen.has(identity)) add(itemPath, 'duplicate_relationship', `Duplicate faction relationship "${identity}".`);
      seen.add(identity);
    }
    requireString(entry.relation, `${itemPath}.relation`, add);
    validateScore(entry.score, `${itemPath}.score`, add);
    if (entry.direction !== undefined && entry.direction !== 'directed' && entry.direction !== 'bidirectional') {
      add(`${itemPath}.direction`, 'invalid_enum', 'direction must be directed or bidirectional.');
    }
    validateStringArray(entry.tags, `${itemPath}.tags`, add);
  });
}

function validateEntityArray(
  value: unknown,
  path: string,
  ids: Set<string>,
  add: AddIssue,
  validateExtra: (entity: EntityRecord) => void,
  requireName = true,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  value.forEach((entry, index) => {
    const entityPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      add(entityPath, 'invalid_type', `${entityPath} must be an object.`);
      return;
    }
    if (validateId(entry.id, `${entityPath}.id`, add)) {
      if (ids.has(entry.id)) add(`${entityPath}.id`, 'duplicate_id', `Duplicate id "${entry.id}".`);
      ids.add(entry.id);
    }
    if (requireName) requireString(entry.name, `${entityPath}.name`, add);
    validateExtra({ ...entry, __path: entityPath });
  });
}

function validateFlags(value: unknown, path: string, add: AddIssue): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    add(path, 'invalid_type', `${path} must be an object.`);
    return;
  }
  for (const [key, flag] of Object.entries(value)) {
    if (!ID_PATTERN.test(key)) add(`${path}.${key}`, 'invalid_id', 'Flag key is invalid.');
    if (flag !== null && !['string', 'number', 'boolean'].includes(typeof flag)) {
      add(`${path}.${key}`, 'invalid_flag', 'Flag values must be string, number, boolean or null.');
    }
  }
}

interface LedgerConditionRef { parsed: ParsedLedgerPath; path: string }

/**
 * 账本路径引用收集处；variant＝narrativeVariants.when（eventNarrativeView 求值），否则走 runtime.ts 的 evaluateScenarioCondition。
 * unlockSite＝允许 unlock.*：只有事件 conditions、章节 activation 两处（太泉解锁设计稿 2026-10-27 §4.1），completion 等其余处不许；
 * narrativeVariants.when 也不许——变体求值不传存档，unlock.* 恒为 undefined，写了永远不成立（2026-10-27 收紧）。
 */
interface LedgerScope { refs: LedgerConditionRef[]; variant?: boolean; unlockSite?: boolean }

/** evaluateScenarioCondition 的 gt/gte/lt/lte 只比数字，相识等级、好感档的先后比较只在变体（与线卡表）里可用；attr.* / favor.<id> 是数字，各处都可比。 */
const RANK_OPERATORS_VARIANT_ONLY = new Set(['gt', 'gte', 'lt', 'lte']);

/**
 * 账本路径（身份账设计稿 §4.3，T4 放开）：narrativeVariants.when 与 conditions / completion / activation / successWhen / visibleWhen
 * 都可用（后者经 runtime.ts 的 resolveConditionValue 委托 resolveLedgerPath）；acq.* 的等级比较只在变体里可用。
 */
function validateLedgerCondition(condition: ScenarioCondition, itemPath: string, add: AddIssue, ledger: LedgerScope): void {
  const parsed = parseLedgerPath(condition.path);
  if (!parsed) return;
  if (parsed.invalid || !parsed.id) {
    add(`${itemPath}.path`, 'invalid_path', 'Ledger condition path is malformed.');
    return;
  }
  if (!ledgerOperatorsOf(parsed).includes(condition.operator)) {
    add(`${itemPath}.operator`, 'invalid_enum', `Operator "${String(condition.operator)}" is not supported for ${parsed.kind}.* paths.`);
    return;
  }
  if (parsed.kind === 'unlock' && !ledger.unlockSite) {
    add(`${itemPath}.path`, 'ledger_unlock_site', 'unlock.* is only allowed in event conditions and chapter activation (narrativeVariants.when cannot read the save, so it would never hold).');
    return;
  }
  const numeric = parsed.kind === 'attr' || (parsed.kind === 'favor' && parsed.field !== 'tier');
  if (!ledger.variant && !numeric && RANK_OPERATORS_VARIANT_ONLY.has(condition.operator)) {
    add(`${itemPath}.operator`, 'ledger_rank_variant_only', `Rank comparison "${condition.operator}" on ${parsed.kind}.* is only allowed in narrativeVariants.when; use eq/neq/exists here.`);
    return;
  }
  // attr.* / favor.*：conditions / completion 等走 runtime.ts 求值，那里读不到（undefined）时 neq 会成立，和变体、线卡表（读不到一律不成立）相反，故这些位置不许 neq
  if (!ledger.variant && (parsed.kind === 'attr' || parsed.kind === 'favor') && condition.operator === 'neq') {
    add(`${itemPath}.operator`, 'ledger_neq_variant_only', `"neq" on ${parsed.kind}.* is only allowed in narrativeVariants.when and line-compass tables (an unreadable value would pass here); use eq/gt/gte/lt/lte.`);
    return;
  }
  if (condition.operator !== 'exists') {
    const value = condition.value;
    const ok = parsed.kind === 'partyRejoin' ? ['normal', 'choice', 'blocked', 'leave'].includes(String(value))
      : parsed.kind === 'acq' ? isAcquaintanceKind(value)
      : parsed.kind === 'line' ? lineOutcomeTiers().includes(value as string)
        : parsed.kind === 'identity' && parsed.field === 'status' ? (PLAYER_IDENTITY_STATUSES as readonly unknown[]).includes(value)
          : parsed.kind === 'deadline' ? (DEADLINE_STATES as readonly unknown[]).includes(value)
          : numeric ? typeof value === 'number' && Number.isFinite(value)
          : parsed.kind === 'favor' ? affinityTierIds().includes(value as string)
          : (parsed.kind === 'identity' || parsed.kind === 'item') && parsed.field === 'from' ? typeof value === 'string' && value.length > 0
            : typeof value === 'boolean';
    if (!ok) add(`${itemPath}.value`, 'invalid_value', `Invalid comparison value for ${parsed.kind}.* path.`);
  }
  ledger.refs.push({ parsed, path: `${itemPath}.path` });
}

/**
 * 账本路径引用的 id 须存在：事件＝本 mod ∪ 已知事件表（缺省 knownEventIds()＝实体索引 ∪ 内容包关事件，编译器传本次编译出的事件表）；人物＝本 mod ∪ 名册；身份＝identities.json；线＝实体索引；
 * 道具＝规则表 itemGroups 的组 id ∪ 本 mod 物品 ∪ 实体索引 kind=item；在队人物＝实体索引 kind=character（在队账规则只收索引人物）；期限＝规则表 progressDeadlines 的 id；
 * 整线解锁＝story.lineUnlock 的线键。
 */
function checkLedgerRefs(refs: LedgerConditionRef[], eventIds: Set<string>, characterIds: Set<string>, itemIds: Set<string>, add: AddIssue, knownEvents: ReadonlySet<string> = knownEventIds()): void {
  if (!refs.length) return;
  const identityIds = new Set(playerIdentityDefs().map(def => def.id));
  const lineIds = indexIds('line');
  const hasItemRefs = refs.some(ref => ref.parsed.kind === 'item');
  const itemGroupIds = new Set(hasItemRefs ? (playerLedgerRules().itemGroups ?? []).map(group => group.id) : []);
  const indexItemIds = hasItemRefs ? indexIds('item') : new Set<string>();
  const indexCharacterIds = refs.some(ref => ref.parsed.kind === 'party') ? indexIds('character') : new Set<string>();
  const deadlineIds = new Set(refs.some(ref => ref.parsed.kind === 'deadline') ? (playerLedgerRules().progressDeadlines ?? []).map(def => def.id) : []);
  for (const { parsed, path } of refs) {
    const { kind, id } = parsed;
    if (kind === 'done' && !eventIds.has(id) && !knownEvents.has(id)) add(path, 'missing_reference', `Unknown event id "${id}".`);
    if (kind === 'identity' && !identityIds.has(id)) add(path, 'missing_reference', `Unknown identity id "${id}".`);
    if (kind === 'line' && !lineIds.has(id)) add(path, 'missing_reference', `Unknown line id "${id}".`);
    if ((kind === 'acq' || kind === 'favor') && !characterIds.has(id) && getRegistryNamesById(id).length === 0) add(path, 'missing_reference', `Unknown character id "${id}".`);
    if (kind === 'item' && !itemGroupIds.has(id) && !itemIds.has(id) && !indexItemIds.has(id)) add(path, 'missing_reference', `Unknown item or item group id "${id}".`);
    if (kind === 'partyRejoin' && !absenceBeats().some(rule => id === `${rule.eventId}:${rule.characterId}`)) {
      add(path, 'missing_reference', `Unknown party join "${id}".`);
    }
    if (kind === 'party' && !indexCharacterIds.has(id)) add(path, 'missing_reference', `Unknown character id "${id}" (party.* needs entity index kind=character).`);
    if (kind === 'deadline' && !deadlineIds.has(id)) add(path, 'missing_reference', `Unknown progress deadline id "${id}" (deadline.* needs player-ledger-rules progressDeadlines).`);
    if (kind === 'status' && !catalogStatus(id)) add(path, 'missing_reference', `Unknown status id "${id}" (status.* needs the status catalog).`);
    if (kind === 'unlock' && !lineUnlockConfig(id)) add(path, 'missing_reference', `Unknown line unlock id "${id}" (unlock.* needs story.lineUnlock.<lineId>).`);
  }
}

function validateConditions(value: unknown, path: string, add: AddIssue, ledger: LedgerScope): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, 'invalid_type', `${path} must be an array.`);
    return;
  }
  value.forEach((condition, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(condition)) {
      add(itemPath, 'invalid_type', `${itemPath} must be an object.`);
      return;
    }
    if (!validateScenarioPath(condition.path)) add(`${itemPath}.path`, 'invalid_path', 'Condition path is invalid or unsafe.');
    if (!CONDITION_OPERATORS.has(String(condition.operator))) add(`${itemPath}.operator`, 'invalid_enum', 'Condition operator is invalid.');
    else if (validateScenarioPath(condition.path)) validateLedgerCondition(condition as unknown as ScenarioCondition, itemPath, add, ledger);
    if (condition.operator !== 'exists' && !Object.prototype.hasOwnProperty.call(condition, 'value')) {
      add(`${itemPath}.value`, 'required_value', 'Condition value is required for this operator.');
    }
    const typed = condition as unknown as ScenarioCondition;
    if (typed.value !== undefined && typed.value !== null && !['string', 'number', 'boolean'].includes(typeof typed.value)) {
      add(`${itemPath}.value`, 'invalid_value', 'Condition value must be scalar.');
    }
  });
}

function registerGlobalIds(global: Map<string, string>, ids: Set<string>, path: string, add: AddIssue): void {
  for (const id of ids) {
    const previous = global.get(id);
    if (previous) add(path, 'duplicate_global_id', `ID "${id}" is already used in ${previous}.`);
    else global.set(id, path);
  }
}

function forEachRecord(
  value: unknown,
  basePath: string,
  callback: (entry: Record<string, unknown>, path: string) => void,
): void {
  if (!Array.isArray(value)) return;
  value.forEach((entry, index) => {
    if (isRecord(entry)) callback(entry, `${basePath}[${index}]`);
  });
}

function checkRef(value: unknown, ids: Set<string>, path: string, target: string, add: AddIssue): void {
  if (typeof value === 'string' && !ids.has(value)) add(path, 'missing_reference', `Unknown ${target} id "${value}".`);
}

function checkRefs(value: unknown, ids: Set<string>, path: string, target: string, add: AddIssue): void {
  if (!Array.isArray(value)) return;
  value.forEach((entry, index) => checkRef(entry, ids, `${path}[${index}]`, target, add));
}

/** 占位文案标记（与 lineCompass.ts 的 LINE_COMPASS_DRAFT_MARK 同值；validator 不反向依赖 lineCompass，以免成环）。 */
const LINE_COMPASS_DRAFT_MARK = '【待剧情策划】';
/** 只有 eventId 的步的通用句键与地点占位（与 lineCompass.ts 的 LINE_COMPASS_RETURN_KEY / LINE_COMPASS_PLACE_SLOT 同值）。 */
const LINE_COMPASS_RETURN_KEY = 'lineCompass.step.returnTo';
const LINE_COMPASS_PLACE_SLOT = '{地点}';

/**
 * 线的下一步表（内容包 line-compass.json，右栏线入口复用分析 2026-10-27 §5.2；结构与文案口径见 lineCompass.ts 的 LineCompassTable）。
 * - lineId 须为 7 条国家线、不重复；nameKey 须在 texts；anchorLine 须为 secondaryLines 的线 id；
 * - when / until / knownWhen / closedWhen 只许账本路径（不是账本前缀报 ledger_only），id 须存在；表求值时传存档，unlock.* 可用，相识等级比较可用；
 *   条件数组里可写 { anyOf: [...] } 组（分路线：组内任一条满足即成立），组内至少 2 条、只能是账本条件、不得嵌套、不得带其他字段；
 * - closedWhen 是收束事件，只许 done.*（lineClosed 规则表无本线规则时按编年史判；读 compass.* 报 compass_in_closed_when，其余非 done.* 报 closed_when_done_only）；
 * - 每步 id 线内唯一，eventId 与 hintKey 至少一个，eventId 须是已知事件；
 * - pending 步（总策划定：仓库还没有对应剧情事件，本次不新建）：eventId 与条件里的 done.* 可以是仓库尚无的事件 id（形如 <ns>.event.<id>），
 *   eventId 与 hintKey 都可缺（只占步序），须写 note 说明缺什么；
 *   运行时一律跳过、不进玩家可见；文案照正式步校验；不得同时是 draft；
 * - 正式步（非 draft）hintKey 须在 texts，文案不得带【待剧情策划】、不得超过 story.lineCompass.hint.maxChars 字、不得含 hint.bannedWords（§4.2）；
 * - 只有 eventId 的正式步（R-4／P-12）：焦点不在这一拍时显示通用句 texts[lineCompass.step.returnTo]「回到{地点}看看」，
 *   有这种步时模板须在 texts、含 {地点}；传了 places（eventId → 地点显示名，content-packs 编译时从各关事件 locationId 求得）时，代入后的句子同样守字数与定性词；
 * - travelHint 步（fix5939-2）：只能是 true，须同时有 eventId 与 hintKey，传了 places 时文案须含该事件地点名，否则 invalid_travel_hint；
 * - draft 步的文案（若有）须以【待剧情策划】开头，运行时一律跳过。
 * - keys（支线钥匙 PR-A）：数组；每把 { id, labelKey, when }，id 步内唯一，labelKey 须在 texts，when 非空、只许账本路径（同 when，可含 anyOf 组）。
 * - lineId 须在 nationLineIds 里（缺省 NATION_LINE_IDS；内容包编译时传这次编译出的 catalog.nationLines，不用磁盘上的旧 catalog，秦线 PR C／M2）。
 * - step.eventId 与 done.* 查 knownEvents（缺省运行时 knownEventIds()；内容包编译时传这次编译出的事件表，新线包关的事件单次编译即可通过，G1／M2）。
 */
export function validateLineCompassTable(table: unknown, texts: Readonly<Record<string, string>>, places?: Readonly<Record<string, string>>, nationLineIds: readonly string[] = NATION_LINE_IDS, knownEvents: ReadonlySet<string> = knownEventIds()): ScenarioModValidationIssue[] {
  const issues: ScenarioModValidationIssue[] = [];
  const add: AddIssue = (path, code, message) => issues.push({ path, code, message });
  if (!isRecord(table) || table.version !== 1 || !Array.isArray(table.lines)) {
    add('lineCompass', 'invalid_type', 'lineCompass must be { version: 1, lines: [] }.');
    return issues;
  }
  const ledger: LedgerScope = { refs: [], variant: true, unlockSite: true };
  // pending 步的引用另收：done.* 允许仓库尚无的事件（形如 <ns>.event.<id>），其余类照常核对
  const pendingLedger: LedgerScope = { refs: [], variant: true, unlockSite: true };
  // 单条账本条件：借 validateConditions 校验，问题与引用的路径改写回真实位置
  const oneCondition = (c: unknown, itemPath: string, scope: LedgerScope, opts: { noCompass?: boolean }): void => {
    const base = '@cond[0]';
    const fix = (p: string): string => (p.startsWith(base) ? itemPath + p.slice(base.length) : p);
    const before = scope.refs.length;
    validateConditions([c], '@cond', (p, code, message) => add(fix(p), code, message), scope);
    for (const ref of scope.refs.slice(before)) ref.path = fix(ref.path);
    if (!isRecord(c) || typeof c.path !== 'string') return;
    const parsed = parseLedgerPath(c.path);
    if (!parsed) add(`${itemPath}.path`, 'ledger_only', `lineCompass conditions only accept ledger paths (done.* / line.* / acq.* / identity.* / knows.player.* / item.* / party.* / deadline.* / unlock.* / compass.* / attr.* / favor.*), got "${c.path}".`);
    else if (opts.noCompass && parsed.kind === 'compass') add(`${itemPath}.path`, 'compass_in_closed_when', 'closedWhen cannot read compass.* (compass.anyLineClosed is derived from closedWhen).');
    else if (opts.noCompass && parsed.kind !== 'done') add(`${itemPath}.path`, 'closed_when_done_only', `closedWhen lists closing events and only accepts done.* (judged by the chronicle in lineClosed), got "${c.path}".`);
  };
  const isGroup = (c: unknown): c is Record<string, unknown> => isRecord(c) && Object.prototype.hasOwnProperty.call(c, 'anyOf');
  const conditions = (value: unknown, path: string, scope: LedgerScope = ledger, opts: { noCompass?: boolean } = {}): void => {
    if (value === undefined) return;
    if (!Array.isArray(value)) { validateConditions(value, path, add, scope); return; }
    value.forEach((c, i) => {
      const at = `${path}[${i}]`;
      if (!isGroup(c)) { oneCondition(c, at, scope, opts); return; }
      // anyOf 组（分路线）：组内任一条满足即成立
      for (const key of Object.keys(c)) if (key !== 'anyOf') add(`${at}.${key}`, 'unknown_field', `An anyOf group only has "anyOf", got "${key}".`);
      if (!Array.isArray(c.anyOf) || c.anyOf.length < 2) { add(`${at}.anyOf`, 'invalid_type', 'anyOf must be an array of at least 2 conditions.'); return; }
      c.anyOf.forEach((inner, k) => {
        if (isGroup(inner)) add(`${at}.anyOf[${k}]`, 'invalid_type', 'anyOf groups cannot be nested.');
        else oneCondition(inner, `${at}.anyOf[${k}]`, scope, opts);
      });
    });
  };
  const hint = GAME_NUMBERS.story.lineCompass.hint;
  const checkHintText = (value: string, path: string): void => {
    if ([...value].length > hint.maxChars) add(path, 'hint_too_long', `Step text is ${[...value].length} chars, over story.lineCompass.hint.maxChars (${hint.maxChars}): "${value}".`);
    for (const word of hint.bannedWords) if (value.includes(word)) add(path, 'hint_spoiler_word', `Step text uses characterising word "${word}" (分析稿 §4.2-2).`);
  };
  const returnTemplate = texts[LINE_COMPASS_RETURN_KEY];
  let returnTemplateChecked = false;
  const oldLineIds = new Set(SECONDARY_LINES.map(line => line.id));
  const seenLines = new Set<string>();
  table.lines.forEach((line, li) => {
    const at = `lineCompass.lines[${li}]`;
    if (!isRecord(line)) { add(at, 'invalid_type', `${at} must be an object.`); return; }
    for (const key of Object.keys(line)) if (!['lineId', 'nameKey', 'anchorLine', 'knownWhen', 'closedWhen', 'entryHint', 'steps', 'note'].includes(key)) add(`${at}.${key}`, 'unknown_field', `Unknown field "${key}".`);
    if (typeof line.lineId !== 'string' || !nationLineIds.includes(line.lineId)) add(`${at}.lineId`, 'invalid_enum', `lineId must be one of ${nationLineIds.join('/')}.`);
    else if (seenLines.has(line.lineId)) add(`${at}.lineId`, 'duplicate_id', `Duplicate line "${line.lineId}".`);
    else seenLines.add(line.lineId);
    if (typeof line.nameKey !== 'string' || !isNonEmptyString(texts[line.nameKey])) add(`${at}.nameKey`, 'missing_text', `Line name text "${String(line.nameKey)}" is missing.`);
    if (line.anchorLine !== undefined && (typeof line.anchorLine !== 'string' || !oldLineIds.has(line.anchorLine))) add(`${at}.anchorLine`, 'missing_reference', `Unknown secondary line "${String(line.anchorLine)}".`);
    optionalString(line.note, `${at}.note`, add);
    if (line.entryHint !== undefined) {
      const hint = line.entryHint;
      if (!isRecord(hint) || !isNonEmptyString(hint.stageId) || !isNonEmptyString(hint.hintKey)) add(`${at}.entryHint`, 'invalid_type', 'entryHint requires stageId and hintKey.');
      else if (!isNonEmptyString(texts[hint.hintKey])) add(`${at}.entryHint.hintKey`, 'missing_text', 'Entry hint text is missing.');
      else checkHintText(texts[hint.hintKey], `${at}.entryHint.hintKey`);
    }
    conditions(line.knownWhen, `${at}.knownWhen`);
    conditions(line.closedWhen, `${at}.closedWhen`, ledger, { noCompass: true });
    if (!Array.isArray(line.steps)) { add(`${at}.steps`, 'invalid_type', `${at}.steps must be an array.`); return; }
    const seenSteps = new Set<string>();
    line.steps.forEach((step, si) => {
      const sp = `${at}.steps[${si}]`;
      if (!isRecord(step)) { add(sp, 'invalid_type', `${sp} must be an object.`); return; }
      for (const key of Object.keys(step)) if (!['id', 'eventId', 'when', 'until', 'hintKey', 'travelHint', 'draft', 'pending', 'keys', 'note'].includes(key)) add(`${sp}.${key}`, 'unknown_field', `Unknown field "${key}".`);
      if (validateId(step.id, `${sp}.id`, add)) {
        if (seenSteps.has(step.id)) add(`${sp}.id`, 'duplicate_id', `Duplicate step id "${step.id}".`);
        seenSteps.add(step.id);
      }
      if (step.draft !== undefined && step.draft !== true) add(`${sp}.draft`, 'invalid_value', 'draft must be true or omitted.');
      if (step.pending !== undefined && step.pending !== true) add(`${sp}.pending`, 'invalid_value', 'pending must be true or omitted.');
      const pending = step.pending === true;
      if (pending && step.draft === true) add(`${sp}.pending`, 'invalid_value', 'A step cannot be both draft and pending.');
      if (pending && !isNonEmptyString(step.note)) add(`${sp}.note`, 'pending_note_required', 'A pending step must say in note what is missing from the repo.');
      optionalString(step.note, `${sp}.note`, add);
      if (!pending && step.eventId === undefined && step.hintKey === undefined) add(sp, 'required_value', 'A step needs eventId or hintKey.');
      if (step.eventId !== undefined) {
        if (typeof step.eventId !== 'string' || !(pending ? /^[a-z]+\.event\.[a-z0-9_]+$/.test(step.eventId) : knownEvents.has(step.eventId))) add(`${sp}.eventId`, 'missing_reference', `Unknown event id "${String(step.eventId)}".`);
      }
      conditions(step.when, `${sp}.when`, pending ? pendingLedger : ledger);
      conditions(step.until, `${sp}.until`, pending ? pendingLedger : ledger);
      if (step.keys !== undefined) {
        if (!Array.isArray(step.keys)) add(`${sp}.keys`, 'invalid_type', `${sp}.keys must be an array.`);
        else {
          const seenKeys = new Set<string>();
          step.keys.forEach((key, ki) => {
            const kp = `${sp}.keys[${ki}]`;
            if (!isRecord(key)) { add(kp, 'invalid_type', `${kp} must be an object.`); return; }
            for (const field of Object.keys(key)) if (!['id', 'labelKey', 'when'].includes(field)) add(`${kp}.${field}`, 'unknown_field', `Unknown field "${field}".`);
            if (validateId(key.id, `${kp}.id`, add)) {
              if (seenKeys.has(key.id)) add(`${kp}.id`, 'duplicate_id', `Duplicate key id "${key.id}".`);
              seenKeys.add(key.id);
            }
            if (typeof key.labelKey !== 'string' || !isNonEmptyString(texts[key.labelKey])) add(`${kp}.labelKey`, 'missing_text', `Key label text "${String(key.labelKey)}" is missing.`);
            if (!Array.isArray(key.when) || !key.when.length) add(`${kp}.when`, 'invalid_type', 'A key needs a non-empty when array.');
            else conditions(key.when, `${kp}.when`, pending ? pendingLedger : ledger);
          });
        }
      }
      // 只有 eventId 的正式步：通用句「回到{地点}看看」
      if (step.hintKey === undefined && !pending && step.draft !== true && typeof step.eventId === 'string') {
        if (!returnTemplateChecked) {
          returnTemplateChecked = true;
          if (!isNonEmptyString(returnTemplate) || !returnTemplate.includes(LINE_COMPASS_PLACE_SLOT)) add(`texts.${LINE_COMPASS_RETURN_KEY}`, 'missing_text', `eventId-only steps need texts["${LINE_COMPASS_RETURN_KEY}"] containing ${LINE_COMPASS_PLACE_SLOT}.`);
        }
        const place = places?.[step.eventId];
        if (place && isNonEmptyString(returnTemplate)) checkHintText(returnTemplate.split(LINE_COMPASS_PLACE_SLOT).join(place), `${sp}.eventId`);
      }
      // travelHint（fix5939-2）：hint 须是「去{该步事件地点}」类句子——要有 eventId 与 hintKey，文案含该事件地点名
      if (step.travelHint !== undefined) {
        if (step.travelHint !== true) add(`${sp}.travelHint`, 'invalid_travel_hint', 'travelHint must be true or omitted.');
        else if (typeof step.eventId !== 'string' || typeof step.hintKey !== 'string') add(`${sp}.travelHint`, 'invalid_travel_hint', 'travelHint needs both eventId and hintKey.');
        else {
          const place = places?.[step.eventId];
          const value = texts[step.hintKey];
          if (places && (!place || typeof value !== 'string' || !value.includes(place))) add(`${sp}.travelHint`, 'invalid_travel_hint', `travelHint step text must name its event's place "${place || ''}".`);
        }
      }
      if (step.hintKey === undefined) return;
      if (typeof step.hintKey !== 'string' || !step.hintKey) { add(`${sp}.hintKey`, 'invalid_type', 'hintKey must be a non-empty string.'); return; }
      const value = texts[step.hintKey];
      if (step.draft) {
        if (value !== undefined && !value.startsWith(LINE_COMPASS_DRAFT_MARK)) add(`${sp}.hintKey`, 'draft_unmarked', `Draft step text must start with ${LINE_COMPASS_DRAFT_MARK}.`);
        return;
      }
      if (!isNonEmptyString(value)) { add(`${sp}.hintKey`, 'missing_text', `Step text "${step.hintKey}" is missing.`); return; }
      if (value.includes(LINE_COMPASS_DRAFT_MARK)) add(`${sp}.hintKey`, 'draft_text', `Non-draft step text still carries ${LINE_COMPASS_DRAFT_MARK}; mark the step draft or rewrite it.`);
      checkHintText(value, `${sp}.hintKey`);
    });
  });
  checkLedgerRefs(ledger.refs, new Set(), new Set(), new Set(), add, knownEvents);
  const pendingRefs = pendingLedger.refs.filter(ref => {
    if (ref.parsed.kind !== 'done' || knownEvents.has(ref.parsed.id)) return true;
    if (!/^[a-z]+\.event\.[a-z0-9_]+$/.test(ref.parsed.id)) add(ref.path, 'missing_reference', `Pending done.* must still look like an event id, got "${ref.parsed.id}".`);
    return false;
  });
  checkLedgerRefs(pendingRefs, new Set(), new Set(), new Set(), add, knownEvents);
  return issues;
}
