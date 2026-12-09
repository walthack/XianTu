/**
 * 任务页（用户 2026-12-09 15:44／15:46：任务清单要有单独的界面，打开后看得到完整的「当前／进行中／已完成」，并体现依附关系）。
 * 只读存档，不写任何东西；任务引导开关（story.quest）开或关都能用。
 *
 * 依附关系用树表示：国家线 → 关 → 拍；人物的事、此刻可做的可选事挂在当前这一拍下面。
 * - 进行中：当前所在的线（线 → 章节 → 这一拍 → 挂在这一拍上的人物事／可选事），再加别处已知、未收束的线（同右栏「当前线」卡的已知／收束／解锁口径，lineCompassView）。
 *   国家线全列（总策划 2026-12-09 20:10 代定）：还没知道的线也列一行，只有线名和「尚未动身」，不带任何提示（不剧透）。
 * - 已完成：编年史里记过的每一拍，按 线 → 关 归拢，顺序同编年史；线名后标「已收束」或「进行中」。不属任何国家线的关按地区名归拢。
 *   关名用内容包 texts 的 `questBoard.stageTitle.<关 id>`（给玩家看的章名）；没写的退回编年史里的关名。
 *   人物回应拍的收场（已回应／略过／到期）和人物归宿另成一组。
 */
import { CONTENT_PACKS } from '../contentPacks';
import { resolveScenarioEventNarrative, storyChapterTitle } from './eventNarrativeView';
import { lineCompassTable, lineCompassView, lineOfEvent, lineOfStage } from './lineCompass';
import { lineClosed } from './lineOutcomes';
import { lineClosedByWorldEvent } from './worldEvents';
import { questLineView } from './questLineView';
import { questLogView } from './questLog';
import { STAGE_REGION } from './reputationLedger';
import { getCurrentStoryExplorationActions, getScenarioFocusEvent } from './runtime';
import { currentLocation } from './travel/travelLedger';
import type { SaveData } from '@/types/game';

export type QuestBoardKind = 'line' | 'stage' | 'beat' | 'person' | 'optional' | 'note';
export interface QuestBoardNode {
  key: string;
  kind: QuestBoardKind;
  title: string;
  /** 冒号后面的那句（目标、提示、完成时记下的一句） */
  text?: string;
  /** 线的状态：active＝进行中，closed＝已收束，known＝知道但还没动，locked＝时机未到；别的节点不带 */
  status?: 'active' | 'closed' | 'known' | 'locked';
  children: QuestBoardNode[];
}
export interface QuestBoardView {
  active: QuestBoardNode[];
  done: QuestBoardNode[];
  /** 已完成的拍数（不含线、关这些归拢用的行） */
  doneCount: number;
}
export interface QuestBoardOptions {
  /** 把内部用词、事件 id 换成玩家看得懂的字（页面传 playerFacingText）；缺省原样 */
  text?: (raw: string) => string;
}

const runtimeOf = (save: SaveData | null | undefined): any => (save as any)?.世界?.状态?.剧本模组;
const node = (key: string, kind: QuestBoardKind, title: string, extra: Partial<QuestBoardNode> = {}): QuestBoardNode => ({ key, kind, title, children: [], ...extra });
const lineName = (lineId: string): string => {
  const line = lineCompassTable().lines.find(item => item.lineId === lineId);
  return (line && CONTENT_PACKS.texts[line.nameKey]) || lineId;
};
/** 关的显示名：编年史「完成「某关」」那一条里的名字。 */
const stageTitleOf = (entry: any): string | undefined => /「(.+)」/.exec(String(entry?.title || ''))?.[1];
/** 给玩家看的章名（各线包 texts）；没写的关返回 undefined。 */
const playerStageTitle = (stageId: string): string | undefined => CONTENT_PACKS.texts[`questBoard.stageTitle.${stageId}`];

export function questBoardView(save: SaveData | null | undefined, options: QuestBoardOptions = {}): QuestBoardView {
  const rt = runtimeOf(save);
  if (!save || !rt) return { active: [], done: [], doneCount: 0 };
  const show = options.text ?? ((raw: string) => raw);
  const chronicle: any[] = Array.isArray(rt.chronicle) ? rt.chronicle : [];
  const table = lineCompassTable();

  // ── 已完成：线 → 关 → 拍 ──
  const stageNames = new Map<string, string>();
  for (const entry of chronicle) if (entry?.type === 'stage' && stageTitleOf(entry)) stageNames.set(String(entry.stageId), stageTitleOf(entry)!);
  const done: QuestBoardNode[] = [];
  const seen = new Set<string>();
  const startedLines = new Set<string>();
  let doneCount = 0;
  for (const entry of [...chronicle].sort((a, b) => Number(a?.sequence || 0) - Number(b?.sequence || 0))) {
    if (entry?.type !== 'event' || typeof entry.title !== 'string' || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const stageId = String(entry.stageId || '');
    const lineId = lineOfStage(stageId);
    if (lineId) startedLines.add(lineId);
    const groupKey = lineId ? `line:${lineId}` : `region:${STAGE_REGION[stageId] || ''}`;
    let group = done.find(item => item.key === groupKey);
    if (!group) {
      group = lineId
        ? node(groupKey, 'line', lineName(lineId), { status: lineClosed(lineId, rt, { lines: table.lines }) ? 'closed' : 'active' })
        : node(groupKey, 'line', STAGE_REGION[stageId] || '其他');
      done.push(group);
    }
    let stage = group.children.find(item => item.key === `stage:${stageId}`);
    if (!stage) {
      // 正在走的这一关还没有「完成某关」那一条，名字取当前章节
      stage = node(`stage:${stageId}`, 'stage', playerStageTitle(stageId) ?? show(stageNames.get(stageId) || (stageId === rt.modId ? String(rt.modName || '') : '') || '这一程'));
      group.children.push(stage);
    }
    stage.children.push(node(String(entry.id), 'beat', show(entry.title), typeof entry.detail === 'string' && entry.detail.trim() ? { text: show(entry.detail) } : {}));
    doneCount += 1;
  }
  const lines = questLineView(save);
  const people = [...lines.closed, ...lines.resolved].map((row: any, index: number) => node(`person-done:${row.beatId || row.resolutionId || index}`, 'person', row.name, { text: show(row.objective) }));
  if (people.length) done.push(node('people', 'line', '人物', { children: people }));

  // ── 进行中 ──
  const active: QuestBoardNode[] = [];
  const focus = getScenarioFocusEvent(rt) as any;
  const compass = lineCompassView(save, { focusEventId: focus?.id, atLocationId: currentLocation(save).canonicalLocationId, compassPointer: () => '' });
  const log = questLogView(save);
  const focusEntry = focus ? log.current.find(entry => entry.eventId === focus.id) : undefined;
  const objective = focus
    ? focusEntry?.objective || String(resolveScenarioEventNarrative(focus, rt.flags || {}, rt.divergences, rt, save).objective || focus.name || '')
    : log.current[0]?.objective || '';
  const attached: QuestBoardNode[] = [
    ...lines.character.map((row: any) => node(`person:${row.beatId}`, 'person', row.name, { text: show(row.objective) })),
    // 此刻可做的可选事：引擎已经放出来的探索拍（页面上本来就有按钮），人物线自己的拍上面列过了
    ...[...new Set(getCurrentStoryExplorationActions(save).map(action => action.eventId))]
      .filter(eventId => !lines.character.some((row: any) => row.eventId === eventId))
      .flatMap(eventId => {
        const event = (rt.events || []).find((item: any) => item?.id === eventId);
        if (!event) return [];
        const view = resolveScenarioEventNarrative(event, rt.flags || {}, rt.divergences, rt, save);
        return [node(`optional:${eventId}`, 'optional', show(String(view.name || event.name || '')), { text: show(String(view.objective || '')) })];
      }),
  ];
  const chapter = focus ? (rt.chapters || []).find((item: any) => item?.eventIds?.includes(focus.id)) : undefined;
  const beat = objective ? node(`beat:${focus?.id || 'departure'}`, 'beat', '眼下', { text: show(objective), children: attached }) : undefined;
  const stage = chapter
    ? node(`chapter:${chapter.id}`, 'stage', show(storyChapterTitle(rt.modId, focus?.id, chapter.title || chapter.id)), { children: beat ? [beat] : [] })
    : beat;
  const currentLineId = compass.current?.lineId ?? (focus ? lineOfEvent(focus.id, rt.modId, table) : lineOfStage(rt.modId));
  if (stage || compass.current) {
    const title = currentLineId ? lineName(currentLineId) : STAGE_REGION[rt.modId] || '主线';
    const top = node(currentLineId ? `line:${currentLineId}` : 'line:main', 'line', title, { ...(currentLineId ? { status: 'active' as const } : {}), children: stage ? [stage] : [] });
    // 当前线不是眼下这一拍所在的线（最近推进过的那条）时，把它的下一步提示单独挂一行
    if (compass.current?.step && compass.current.source === 'recent') top.children.push(node(`step:${compass.current.lineId}`, 'note', show(compass.current.step)));
    active.push(top);
  }
  for (const other of compass.others) {
    if (other.lineId === currentLineId) continue;
    const hints = [...other.hintLines, ...compass.entryHints.filter(hint => hint.lineId === other.lineId).map(hint => hint.text)];
    // 没解锁的线 other.name 是「某线 · 时机未到」，这里状态另标，名字只取线名
    active.push(node(`line:${other.lineId}`, 'line', other.locked ? lineName(other.lineId) : other.name, {
      status: other.locked ? 'locked' : startedLines.has(other.lineId) ? 'active' : 'known',
      children: hints.map((hint, index) => node(`hint:${other.lineId}:${index}`, 'note', show(hint))),
    }));
  }
  // 国家线全列：上面没列到、也没收束的线补一行「尚未动身」；收束了但编年史里没有它的拍（被世界事件关掉）的，在已完成里补一行「已收束」
  for (const line of table.lines) {
    const key = `line:${line.lineId}`;
    if (active.some(item => item.key === key)) continue;
    const closed = lineClosed(line.lineId, rt, { lines: table.lines }) || lineClosedByWorldEvent(save, rt, line.lineId);
    if (!closed) active.push(node(key, 'line', lineName(line.lineId), { status: startedLines.has(line.lineId) ? 'active' : 'known' }));
    else if (!done.some(item => item.key === key)) done.push(node(key, 'line', lineName(line.lineId), { status: 'closed' }));
  }
  return { active, done, doneCount };
}
