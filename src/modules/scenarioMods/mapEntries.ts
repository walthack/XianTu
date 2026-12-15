import { stageClosedByWorldEvent } from './worldEvents';
import type { SaveData } from '@/types/game';
import { CONTENT_PACKS } from '../contentPacks';
import { resolveLedgerPath } from './ledgerConditions';
import { activeScene } from '../sceneModule/host/ext';
import { syncPersistentLineEntries } from './persistentLineEntries';
import { activeLineCompassStep } from './lineCompass';
import { orderedDoneEventIds } from './playerLedgerRules';

export interface MapEntry {
  id: string; stageId: string; eventId?: string; locationId: string; readyPath: string;
  /** 与口信 eventId 二选一：指定关内真正的首拍，不能在入关时将它记为 done。 */
  start?: { chapterId: string; eventId: string };
  notAfterEventIds?: string[];
  previewTextId?: string; returnLabelTextId?: string; returnTextId?: string; returnChronicleTextId?: string;
}

function entryPathReady(save: SaveData, entry: MapEntry, rt: any): boolean {
  const step = /^step\.([^.]+)\.([^.]+)\.active$/.exec(entry.readyPath);
  return step ? activeLineCompassStep(save, step[1])?.id === step[2]
    : resolveLedgerPath(entry.readyPath, rt, save)?.value === true;
}

/** 章拍入口只在就绪时接管该地点（未解锁、已越过、已用过都照走原有地图路线）；秦口信入口沿用原规则，未就绪也占住该地点。 */
export function mapEntryAt(save: SaveData, locationId: string): MapEntry | undefined {
  return CONTENT_PACKS.mapEntries.find(entry => entry.locationId === locationId && (!entry.start || mapEntryReady(save, entry)));
}

export function mapEntryReady(save: SaveData, entry: MapEntry): boolean {
  const rt = (save as any).世界?.状态?.剧本模组;
  const ext = (save as any).系统?.扩展 || {};
  const done = new Set(orderedDoneEventIds(rt || {}));
  return !!rt && !rt.gameOver && !activeScene(save)
    && (entry.start ? !ext.mapEntryVisits?.[entry.id] && !done.has(entry.start.eventId)
      : rt.modId !== entry.stageId && !(rt.chronicle || []).some((e: any) => e?.stageId === entry.stageId))
    && !(entry.notAfterEventIds || []).some(id => done.has(id))
    && !ext.mapEntryResume
    && !Object.values(ext).some((v: any) => typeof v?.kind === 'string' && /demo|playtest/.test(v.kind))
    && entryPathReady(save, entry, rt);
}

/** At the post-ledger seam: persisted delivery survives stage changes; previews only change their clone. */
export function syncMapEntryMessages(save: SaveData, rt: any, transitions: Array<{ type: string; id: string }>): void {
  syncPersistentLineEntries(save);
  for (const entry of CONTENT_PACKS.mapEntries || []) {
    if (!entry.eventId) continue; // 章/拍入口没有要跨关投递的口信。
    if (stageClosedByWorldEvent(save, rt, entry.stageId)) continue;
    const previous = (save as any).系统?.扩展?.mapEntryMessages?.[entry.id];
    if (resolveLedgerPath(`done.${entry.eventId}`, rt, save)?.value === true) {
      if (previous) previous.done = true;
      continue;
    }
    if (previous?.done || !mapEntryReady(save, entry)) continue;
    const system = (save as any).系统 ||= {};
    const ext = system.扩展 ||= {};
    const state = (ext.mapEntryMessages ||= {})[entry.id] ||= {};
    const template = CONTENT_PACKS.stages.find(s => s.manifest.id === entry.stageId)?.scenario.events?.find(e => e.id === entry.eventId);
    if (!template) continue;
    if (!rt.events.some((e: any) => e.id === entry.eventId)) {
      // Optional message actions coexist with the current main story anchor.
      rt.events.push({ ...structuredClone(template), critical: false, exploration: true });
    }
    const chapter = rt.chapters.find((c: any) => c.id === rt.currentChapterId);
    if (chapter && !chapter.eventIds.includes(entry.eventId)) chapter.eventIds.push(entry.eventId);
    if (!rt.activeEventIds.includes(entry.eventId)) rt.activeEventIds.push(entry.eventId);
    if (!state.delivered) {
      state.delivered = true;
      transitions.push({ type: 'event_activated', id: entry.eventId });
    }
  }
}
