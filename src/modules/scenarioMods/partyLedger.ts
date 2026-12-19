/**
 * 在队账（身份账补充设计稿 2026-10-26 §3；总策划已审 Q4）：party.<characterId> 的唯一数据源。
 * - 显式在队账＝开局关在队名单（partyOpenings）→ 按编年史完成顺序逐个事件应用离队/入队（partyLeaves / partyJoins，
 *   whenReceiptId 用路径回执区分玩家选择，如凝羽离队/留队；同一事件先离后入）→ 去掉场景账里记为死亡的人（sceneLedger.actors 的 status＝dead）。
 *   不读 runtime.departedCast：那份名单切关时会把只是暂时不在场的人也记进去（小紫、凝羽都在里面），拿它剔人会把还在队的人剔掉。
 *   没记进场景账的死亡或永久离场，要在规则表里写离队规则。
 * - 入离队不加存档字段：每次读取从编年史推导（orderedDoneEventIds），任何先后顺序都得到确定结果；入离队规则与离队状态分别读 player-ledger-rules.json、party-absence-rules.json。
 * - 启发式同行名单（travelLedger 的 currentTravelCompanions、locationLoot 的 presentCompanionIds）只用于演出，这里不读。
 * - 人数上限（用户 2026-11-28 定，story.party.maxSize，不算主角）：队满时新入队的人排进候补，有人离队或离场后按入队先后补上；
 *   候补读成「不在队」。
 * - 换人规则（用户 2026-12-18 19:49 定，规则库 R-025、R-026，取代「只在进线时换人」）：非战斗、非剧情锁定段随时可解散非强制同伴，
 *   被解散或换下的人回各自据点或商号待命，要到那里才能接回；判定在 partySwapRules.ts，总开关 party-swap-rules.json 的 enabled。
 * - 待命记录（存档字段 partyStandby）：解散不是事件，从编年史推不出来，所以落存档。每条记「谁、在哪个已完成事件之后」，
 *   推导时在那个事件的离队、入队规则之后把人移出在队和候补、记为待命；之后此人再有入队规则生效（含剧情强制同行）或走到离队规则，待命结束；记为死亡的人入队规则本来就不生效，不会算成待命。
 *   总开关关闭时不读这份记录，在队账和没有这个字段时一样。
 * - 接回（source 为 recall 的记录）：把正在待命的人放回队里；满员现场替换＝先一条解散记录、再一条接回记录，同一锚点按写入先后应用。
 * - 总开关打开后的入队拍（规则库 R-026）：未满直接入队，离队过的人也不再问带不带；满员且 inLineFullPolicy 为 swapAtJoin 时
 *   在当拍问换下谁（选择回执见 partyAbsenceRules 的 swapOutChoice），被换下的人记为待命；选「不带」照旧只是不在队。
 *   满员而没有选择回执的（老档）照旧排候补，读档修补再转待命。
 * - 剧情强制同行（用户 2026-11-30 01:20 提出）：入队规则带 plotForced: true 的人不占上限名额、不排候补，入队即在队，
 *   离队或死亡照常去掉。给剧情安排同路、不由玩家挑的人用（如南荒的武二郎、谢艺、云苍峰）。
 * - 规则可带 whenDoneEventId（此前已完成某事件才生效）、unlessDoneEventIds（此前完成过任一事件就不生效）。在用的两处：
 *   萧遥逸在宋线收束拍转成剧情强制同行进太泉（只在救下过他时，用户 2026-12-01 09:38 定），凝羽已接回后解蛊确认不再移出她。
 *   剧情强制的入队规则可带 onlyInStageIds：只在这几关里算在队。萧遥逸限在太泉三关，收束后改去别的线时不跟着。
 * - 推导失败按「不在队」处理（偏保守，倾向锁节点），记 LCQ-SAV-026；读取频繁，同一 reason 只记一次。
 */
import { orderedDoneEventIds, playerLedgerRules, type PartyRule, type PlayerLedgerRules } from './playerLedgerRules';
import { partyAbsence, rejoinDecision, isRejoinAllowed, partyAbsenceRules, swapOutChoice, REJOIN_RECEIPT_MARK, type PartyAbsenceRules } from './partyAbsenceRules';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { logEventOnce } from '../diagnostics/log';
import { debugLog } from '../diagnostics/debugLog';
import { partySwapEnabled, partySwapRules } from './partySwapRules';

interface PartyRuntime {
  modId?: string;
  chronicle?: Array<{ stageId?: string; sequence?: number }>;
  pathReceipts?: Record<string, unknown>;
  sceneLedger?: { actors?: Record<string, { status?: string } | undefined> };
  partyStandby?: PartyStandbyState;
}

/** 待命记录：characterId 在 afterEventId 完成之后被解散（source 为 recall 时是被接回）；afterEventId 缺省＝还没有完成任何事件时。 */
export interface PartyStandbyRecord { characterId: string; afterEventId?: string; source: 'dismiss' | 'legacyWaitlist' | 'recall' }
export interface PartyStandbyState { version: 1; records: PartyStandbyRecord[] }

/** 存档里格式正确的待命记录；总开关关闭时为空（不读）。 */
function standbyRecords(runtime: unknown): PartyStandbyRecord[] {
  const records = (runtime as PartyRuntime | null)?.partyStandby?.records;
  if (!Array.isArray(records) || !partySwapEnabled()) return [];
  return records.filter(record => record && typeof record.characterId === 'string' && record.characterId
    && (record.afterEventId === undefined || typeof record.afterEventId === 'string'));
}

/** 追加一条待命记录，接在当前最后一个已完成事件之后。调用方先过 partySwapRules 的判定。 */
export function appendStandbyRecord(runtime: unknown, characterId: string, source: PartyStandbyRecord['source']): void {
  const rt = runtime as PartyRuntime;
  const state = rt.partyStandby && Array.isArray(rt.partyStandby.records) ? rt.partyStandby : (rt.partyStandby = { version: 1, records: [] });
  const afterEventId = orderedDoneEventIds(runtime).at(-1);
  state.records.push(afterEventId === undefined ? { characterId, source } : { characterId, afterEventId, source });
}

/** 开局关：编年史 sequence 最小且带 stageId 的那条；没有编年史时取当前 modId（兼顾序幕开局与各试玩入口开局）。 */
export function partyOpeningStage(runtime: unknown): string | undefined {
  const rt = (runtime || {}) as PartyRuntime;
  let first: { stageId?: string; sequence?: number } | undefined;
  for (const entry of Array.isArray(rt.chronicle) ? rt.chronicle : []) {
    if (!entry?.stageId) continue;
    if (!first || (entry.sequence ?? 0) < (first.sequence ?? 0)) first = entry;
  }
  return first?.stageId || rt.modId || undefined;
}

function deriveRoster(runtime: unknown, rules: PlayerLedgerRules, absence: PartyAbsenceRules, pending?: Map<string, string[]>, refused?: Map<string, string>, forcedOut?: Set<string>, sideOut?: { standby: Set<string>; waiting: string[] }): Set<string> {
  const joins = rules.partyJoins ?? [];
  const leaves = rules.partyLeaves ?? [];
  const openings = rules.partyOpenings ?? [];
  const roster = new Set<string>();
  if (!joins.length && !leaves.length && !openings.length) return roster;
  const rt = (runtime || {}) as PartyRuntime;
  const stageId = partyOpeningStage(runtime);
  for (const id of openings.find(opening => opening.stageId === stageId)?.characterIds ?? []) roster.add(id);
  const opened = [...roster];
  const receipts = rt.pathReceipts && typeof rt.pathReceipts === 'object' ? rt.pathReceipts : {};
  // whenDoneEventId / unlessDoneEventIds 只看编年史里排在本事件之前（含本事件）的完成记录，先后顺序确定结果。
  const seen = new Set<string>();
  const applies = (rule: PartyRule): boolean => (rule.whenReceiptId === undefined || Boolean(receipts[rule.whenReceiptId]))
    && (rule.whenDoneEventId === undefined || seen.has(rule.whenDoneEventId))
    && !(rule.unlessDoneEventIds ?? []).some(id => seen.has(id));
  const applied: string[] = [];
  const cap = GAME_NUMBERS.story.party.maxSize;
  let waiting: string[] = [];
  const forced = new Set<string>();
  const stageBound = new Map<string, string[]>();
  const standby = new Set<string>();
  const remove = (id: string): void => { roster.delete(id); forced.delete(id); stageBound.delete(id); standby.delete(id); waiting = waiting.filter(w => w !== id); };
  const fill = (): void => { while (roster.size - forced.size < cap && waiting.length) roster.add(waiting.shift()!); };
  const left = new Map<string, string>();
  const statuses = new Map<string, ReturnType<typeof partyAbsence>>();
  function status(id: string) {
    if (!statuses.has(id)) statuses.set(id, partyAbsence(runtime, id, absence));
    return statuses.get(id);
  }
  // 待命记录：只对当时在队或在候补的普通同伴生效（剧情强制同行不可解散），其余记录当没写。接回记录只对当时正在待命的人生效，队满时当没写。
  const swapOn = partySwapEnabled(), askSwap = swapOn && partySwapRules().inLineFullPolicy === 'swapAtJoin';
  const done = orderedDoneEventIds(runtime);
  const anchored = new Set(done);
  // 按锚点分好：解散、接回多了以后，不用每个事件把全部记录扫一遍。锚点事件不在完成记录里的（不该出现）归到 LOST。
  const LOST = Symbol('lost'), byAnchor = new Map<string | symbol | undefined, PartyStandbyRecord[]>();
  for (const record of standbyRecords(runtime)) {
    const key = record.afterEventId !== undefined && !anchored.has(record.afterEventId) ? LOST : record.afterEventId;
    if (!byAnchor.has(key)) byAnchor.set(key, []);
    byAnchor.get(key)!.push(record);
  }
  const replay = (key: string | symbol | undefined): void => {
    for (const record of byAnchor.get(key) ?? []) {
      const id = record.characterId;
      if (record.source === 'recall') {
        if (!standby.has(id) || roster.size - forced.size >= cap) continue;
        standby.delete(id); roster.add(id); applied.push(`recall ${id}@${record.afterEventId ?? '开局'}`);
        continue;
      }
      if (forced.has(id) || !(roster.has(id) || waiting.includes(id))) continue;
      remove(id); standby.add(id); applied.push(`standby ${id}@${record.afterEventId ?? '开局'}`);
    }
  };
  replay(undefined);
  for (const eventId of done) {
    seen.add(eventId);
    for (const rule of leaves) if (rule.eventId === eventId && applies(rule)) { remove(rule.characterId); left.set(rule.characterId, eventId); refused?.delete(rule.characterId); applied.push(`leave ${rule.characterId}@${eventId}`); }
    for (const rule of joins) if (rule.eventId === eventId && applies(rule)) {
      const leftAt = left.get(rule.characterId);
      const decision = rejoinDecision(receipts, eventId, rule.characterId);
      const absent = leftAt !== eventId && (leftAt !== undefined || status(rule.characterId));
      // 只在没有选择回执时重放旧规则（包括白名单默认带上）。拒绝即使在离队状态消失后也有效。
      // 死亡、失踪一律不入队，白名单只豁免离队（总策划 2026-12-17 17:31 交办口径；死亡不复活见规则库 R-018）。
      // 总开关打开后不再问带不带：没有选择回执的一律按入队算。
      const dead = status(rule.characterId) === 'hard';
      const blocked = dead || (decision === undefined
        ? !swapOn && Boolean(absent) && !isRejoinAllowed(eventId, rule.characterId, absence)
        : decision !== 'take');
      // 满员时玩家在这一拍选了换下谁：那人回去待命，空出的名额在本事件末尾由新人补上。
      // 回执只在当时满员才写得出，重放时照回执办、不再重判满员：后来有人死亡让重算的队伍变成未满，也不撤销当时的换下。
      // 换入的新人自己后来死了（入队不算数）也一样：被换下的人仍在待命。
      const swapOutNow = (): void => {
        const out = askSwap ? swapOutChoice(receipts, eventId, rule.characterId) : undefined;
        if (out && roster.has(out) && !forced.has(out)) { remove(out); standby.add(out); applied.push(`swap out ${out}@${eventId}`); }
      };
      if (blocked) {
        if (dead) swapOutNow();
        // 玩家选了「不带」：只是不在队，往后遇到他的入队拍照样再问一次。
        if (decision === 'leave') { left.set(rule.characterId, eventId); refused?.set(rule.characterId, eventId); }
        applied.push('blocked join ' + rule.characterId + '@' + eventId);
        continue;
      }
      if (leftAt !== undefined) left.delete(rule.characterId);
      refused?.delete(rule.characterId);
      standby.delete(rule.characterId);
      // 附加输出只看最近一次生效的入队。独立于旧候补计算，普通入队也能覆盖此前的强制标记。
      if (rule.plotForced) forcedOut?.add(rule.characterId);
      else forcedOut?.delete(rule.characterId);
      if (rule.plotForced) { waiting = waiting.filter(w => w !== rule.characterId); forced.add(rule.characterId); roster.add(rule.characterId); if (rule.onlyInStageIds) stageBound.set(rule.characterId, rule.onlyInStageIds); else stageBound.delete(rule.characterId); }
      else if (!roster.has(rule.characterId) && !waiting.includes(rule.characterId)) {
        swapOutNow();
        waiting.push(rule.characterId);
      }
      applied.push(`join ${rule.characterId}@${eventId}`);
    }
    replay(eventId);
    fill();
  }
  // 锚点事件不在完成记录里的（不该出现）放到最后应用：宁可读成待命，不把已解散的人放回队。
  replay(LOST);
  fill();
  // 用同一份离队历史和规则前置预演未完成拍。不同待选事件互不影响，同拍先离后入不询问。
  // direct：同一拍里排在前面、不用问就直接入队的新人数。空位只够前几个人，轮到后面的人已满，要问换下谁。
  const direct = new Map<string, number>();
  if (pending) for (const rule of joins) {
    const { eventId, characterId } = rule;
    if (!pending.has(eventId) || seen.has(eventId)) continue;
    seen.add(eventId);
    const eligible = applies(rule) && !leaves.some(l => l.eventId === eventId && l.characterId === characterId && applies(l));
    seen.delete(eventId);
    if (!eligible || roster.has(characterId) || waiting.includes(characterId)) continue;
    // 关着：离队过的人问带不带。开着：只有满员才问（换下谁），未满直接入队。
    if (status(characterId) === 'hard') continue;
    if (!swapOn ? !left.has(characterId) && !status(characterId) : rule.plotForced || !askSwap) continue;
    if (rejoinDecision(receipts, eventId, characterId)) continue;
    const ahead = direct.get(eventId) ?? 0;
    if (swapOn && roster.size - forced.size + waiting.length + ahead < cap) { direct.set(eventId, ahead + 1); continue; }
    const ids = pending.get(eventId)!;
    if (!ids.includes(characterId)) ids.push(characterId);
  }
  // 限定了关的剧情强制同行：不在那几关时读成不在队（不占名额，去掉不影响别人）。
  for (const [id, stages] of stageBound) if (!stages.includes(String(rt.modId || ''))) roster.delete(id);
  const actors = rt.sceneLedger?.actors && typeof rt.sceneLedger.actors === 'object' ? rt.sceneLedger.actors : {};
  const dead = [...roster, ...waiting].filter(id => actors[id]?.status === 'dead');
  for (const id of dead) remove(id);
  fill();
  // 离队、死亡和超出 onlyInStageIds 的同伴都不再计入。
  if (forcedOut) for (const id of forcedOut) if (!roster.has(id)) forcedOut.delete(id);
  if (sideOut) { for (const id of standby) sideOut.standby.add(id); sideOut.waiting.push(...waiting); }
  debugLog('identity', `[在队账] 开局关=${stageId} 名单=${opened.join('、') || '无'} 应用 ${applied.join('、') || '无'} 去掉已死亡 ${dead.join('、') || '无'} 上限=${cap} 剧情强制=${[...forced].join('、') || '无'} 候补=${waiting.join('、') || '无'} 待命=${[...standby].join('、') || '无'} → ${[...roster].join('、') || '无'}`);
  return roster;
}

/** 一次推导取同一时刻的在队、强制、待命与候补名单。出错与空队分开，避免误放行接回。 */
export function partyRosterWithForced(runtime: unknown): { roster: Set<string>; forced: Set<string>; standby: Set<string>; waiting: string[] } | undefined {
  try {
    const forced = new Set<string>(), side = { standby: new Set<string>(), waiting: [] as string[] };
    const roster = deriveRoster(runtime, playerLedgerRules(), partyAbsenceRules(), undefined, undefined, forced, side);
    return { roster, forced, ...side };
  } catch (error) {
    logEventOnce('LCQ-SAV-026:swap_roster_failed', { code: 'LCQ-SAV-026', cause: error, detail: { reason: 'swap_roster_failed' } });
    return undefined;
  }
}

export function partyForcedMembers(runtime: unknown): Set<string> {
  return partyRosterWithForced(runtime)?.forced ?? new Set();
}

/** 正在待命的人（已解散、此后没有再入队）。总开关关闭或推导失败时为空。 */
export function partyStandbyMembers(runtime: unknown): Set<string> {
  return partyRosterWithForced(runtime)?.standby ?? new Set();
}

/** 合同组装与点击时的可见性复核共用。 */
export function pendingPartyRejoins(runtime: unknown, eventIds: string[], rules = playerLedgerRules()): Map<string, string[]> {
  const pending = new Map(eventIds.map(id => [id, [] as string[]]));
  deriveRoster(runtime, rules, partyAbsenceRules(), pending);
  return pending;
}

/**
 * 玩家选了「不带」、此后既没带上也没走到他自己离队那一拍的人：角色 id → 拒绝他的那一拍。只从回执推导，不写存档。
 * 走到离队规则的拍就不再算拒绝：那之后的正文本来就按他不在队写。推导失败按没人被拒绝处理，不挡主线。
 */
export function refusedCompanions(runtime: unknown): Map<string, string> {
  const refused = new Map<string, string>();
  const receipts = (runtime as PartyRuntime | undefined)?.pathReceipts;
  if (!receipts || !Object.keys(receipts).some(key => key.includes(REJOIN_RECEIPT_MARK))) return refused;
  try {
    deriveRoster(runtime, playerLedgerRules(), partyAbsenceRules(), undefined, refused);
  } catch (error) {
    logEventOnce('LCQ-SAV-026:derive_failed', { code: 'LCQ-SAV-026', cause: error, detail: { reason: 'derive_failed', modId: (runtime as PartyRuntime | undefined)?.modId } });
    return new Map();
  }
  return refused;
}

/** 在队角色 id 集合（纯推导，不写存档）。规则表为空且无开局名单时为空集；规则表或推导出错时为空集并记 LCQ-SAV-026。 */
export function partyRoster(runtime: unknown, rules?: PlayerLedgerRules): Set<string> {
  let table: PlayerLedgerRules;
  try {
    table = rules ?? playerLedgerRules();
  } catch (error) {
    logEventOnce('LCQ-SAV-026:rules_invalid', { code: 'LCQ-SAV-026', cause: error, detail: { reason: 'rules_invalid' } });
    return new Set();
  }
  try {
    return deriveRoster(runtime, table, partyAbsenceRules());
  } catch (error) {
    logEventOnce('LCQ-SAV-026:derive_failed', { code: 'LCQ-SAV-026', cause: error, detail: { reason: 'derive_failed', modId: (runtime as PartyRuntime | undefined)?.modId } });
    return new Set();
  }
}

/** party.<characterId> 的读值：在队为 true，否则 false（不是 undefined）。 */
export function isInParty(runtime: unknown, characterId: string): boolean {
  return partyRoster(runtime).has(characterId);
}
