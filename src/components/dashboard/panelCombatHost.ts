import { computed, watch, toRaw } from 'vue';
import { shouldRestorePreTurnSave } from '@/utils/saveTurnRollback';
import type { useGameStateStore } from '@/stores/gameStateStore';
import type { SaveData } from '@/types/game';
import type { CombatInput } from '@/modules/sceneModule/freeTurn';
import { activeScene, cloneSave } from '@/modules/sceneModule/host/ext';
import { openProvokedScene, submitJudgedTurn, type HostDeps, type JudgeDeps } from '@/modules/sceneModule/host/controller';
import { WorkingSlotError, writePreBattleSave } from '@/modules/sceneModule/host/preBattleSlot';
import { panelIntentPrompt } from '@/modules/scenarioMods/naturalIntentRouter';
import { PROVOKED_OBJECTIVE } from '@/modules/sceneModule/contracts/provokedContract';
import { GAME_NUMBERS } from '@/modules/sceneModule/numbers';

export class PanelCheckpointError extends Error {
  constructor(cause: unknown) {
    super('进度已在内存中更新，存档写入失败。请先手动保存，勿重复提交已结算的行动。', { cause });
  }
}

interface PanelStore {
  active(): { 角色ID: string; 存档槽位: string } | null | undefined;
  slotRecord(): object | null;
  read(): SaveData | null;
  reset(): number;
  busy(): boolean;
  publish(next: SaveData): Promise<void>;
  eventSystem?(): unknown;
  ownsExtensions?(next: SaveData): boolean;
  observeLoad?(start: (next: SaveData) => (() => void) | undefined): () => void;
  backup(slot: string): Promise<void>;
}

export function panelNarrativeStore(game: ReturnType<typeof useGameStateStore>): Pick<PanelStore, 'observeLoad' | 'ownsExtensions' | 'eventSystem'> {
  return {
    eventSystem: () => game.eventSystem,
    ownsExtensions: next => toRaw(game.systemExtensions) === next.系统.扩展,
    observeLoad: start => game.$onAction(({ name, args, after }) => {
      if (name !== 'loadFromSaveData') return;
      const loaded = start(args[0]);
      if (loaded) after(loaded);
    }),
  };
}

type Ask = NonNullable<HostDeps['askIntent']>;

const escalationFormat = [
  '判断 input 中的原话是否使当前情境升级为战斗。action 是动作，dialogue 是对话。由你决定双方、逃跑权限和后果。',
  `引擎只支持这一${PROVOKED_OBJECTIVE}。winCondition 仅作叙事情境说明，请与该条件保持一致。`,
  '只输出 JSON。战斗裁决字段为 escalate 布尔、opponents 数组、allies 数组、winCondition 字符串、loseOutcome 原样照填、allowEscape 布尔、stakes 字符串、evidence 非空连续原话。可选 context 和 lossText 为非空字符串。',
  '开战须有对手和非空的情境说明。双方用 roster 的 id，不重复。临场无名对手用 {"id":"unnamed 目录中的值","unnamed":true}。未升级时双方可为空数组。',
].join('');

const turnFormat = [
  '按战况裁决 input 原话。action 是动作，dialogue 是对话。由你决定可行性、耗拍、掷骰、目标、难度、反应和代价。只输出 JSON。',
  '必填 feasible、consumeBeat、roll 均为布尔，target 为非 assist 的 parties.id 或 null。',
  '掷骰时另填 difficulty 整数、grounded 布尔、success 和 failure 两个效果，由引擎掷骰选择。免骰时另填 difficulty 为 null 和 resolution 单个效果。不要混用分支。',
  '每个效果必填 text 非空叙述、enemyReaction 为 reactions.id 数组（可空且不重复）、cost 为含 text 字符串的对象，可带 status（statusIds 中任一值，施加于主角）。',
  '效果可带 progress 对象，track 为目标对应的 scales.id，step 为轨道 scale 的绝对整数下标且不超过 limit。不要输出其他字段。',
].join('');

/** 每面板一个宿主。以 Vue 对读档字段的依赖失效作为版本，避免用每次取档都会变的更新时间。 */
export function createPanelCombatHost(store: PanelStore) {
  // 写盘结束会浅拷贝角色商店根对象。只观察激活指针、槽记录和键，
  // 避免把本次备份的元数据刷新误当作读档。同步记录来回切换。
  let slotVersion = Symbol();
  watch([store.active, store.slotRecord, () => store.active()?.角色ID, () => store.active()?.存档槽位],
    () => { slotVersion = Symbol(); }, { flush: 'sync' });
  const version = computed(() => ({ save: store.read() }));
  let latest: symbol;
  return function begin(mode: CombatInput['mode'], ask: Ask, askNarrative?: HostDeps['askNarrative']) {
    let revision = version.value, slotStamp = slotVersion;
    const character = store.active()?.角色ID;
    let slot = store.active()?.存档槽位;
    if (!character || !slot || !revision.save || !store.slotRecord()) throw new Error('没有激活的存档');
    const source = cloneSave(revision.save);
    let expected = source;
    const reset = store.reset(), token = Symbol();
    latest = token;
    const ownsSlot = () => token === latest && store.reset() === reset
      && slotVersion === slotStamp && store.active()?.角色ID === character && store.active()?.存档槽位 === slot;
    const current = () => ownsSlot() && revision === version.value;
    let writeFailed = false;
    const aborted = () => writeFailed || !store.busy() || !current();
    const isCurrentSave = (save: SaveData) => save === expected && !aborted();
    function check() {
      if (aborted()) throw new Error('scene_host_aborted');
    }

    // 仅包住面板自己的同步旧档迁移，异步返回不得重新认领版本。
    function migrate(update: () => void) {
      check();
      update();
      revision = version.value;
      check();
    }

    // 冻结的叙事引擎在 loadFromSaveData 前后都询问 shouldAbort，稍后以同一对象回调
    // onStateChange。只对本次耗时回执（免耗时则为本拍新增的叙事）放行写后检查。
    // 未收到同一对象的提交回调之前，候选版本绝不能用于保存或回滚。
    function narrative(generation: string, text: string) {
      check();
      // 引擎首次排期会原位填入下次事件时间。整档重载、其他字段变化一律不认领。
      const events = store.eventSystem?.();
      let candidate: { next: SaveData; loaded: typeof revision } | undefined;
      const stop = store.observeLoad?.(next => {
        if (!current()) {
          candidate = undefined;
          return;
        }
        const history = next.系统?.历史?.叙事;
        const added = history && history.length > (revision.save?.系统?.历史?.叙事 ?? []).length
          && history.findLast(() => true)?.userIntent === text;
        if (!added && !(next.系统?.扩展 as any)?.actionTime?.receipts?.[generation]) return;
        return () => { candidate = { next, loaded: version.value }; };
      });
      return {
        shouldAbort() {
          if (!ownsSlot()) return true;
          if (revision === version.value || candidate?.loaded === version.value) return false;
          const previous = revision.save;
          const now = version.value.save;
          if (events && events === store.eventSystem?.() && previous?.社交?.事件 && now?.社交?.事件
            && !previous.社交.事件.下次事件时间 && now.社交.事件.下次事件时间) {
            const copy = structuredClone(previous);
            copy.社交.事件!.下次事件时间 = now.社交.事件.下次事件时间;
            if (!shouldRestorePreTurnSave(copy, now)) revision = version.value;
          }
          return !current();
        },
        onStateChange(next: SaveData) {
          if (!ownsSlot() || candidate?.next !== next) return;
          // 模块回执在 load 后同步补到系统扩展。中间另一次读档使候选失效。
          if (candidate.loaded === version.value || store.ownsExtensions?.(next)) revision = version.value;
          candidate = undefined;
          stop?.();
        },
        stop,
      };
    }

    // saveCurrentGame 同步更新派生字段，写盘期间不再认领任何版本。
    async function finish(write: () => Promise<void>) {
      if (!current() || writeFailed) throw new Error('scene_host_aborted');
      const writing = write();
      revision = version.value;
      await writing;
      if (!current()) throw new Error('scene_host_aborted');
    }

    let intent: string | undefined;
    const judge: JudgeDeps['judge'] = async request => {
      check();
      const context = {
        location: source.角色?.位置?.描述,
        narrative: source.系统?.历史?.叙事?.findLast?.((row: { content?: string }) => row.content)?.content,
      };
      const original = request.kind === 'escalation' ? panelIntentPrompt(source, request.input.text) : undefined;
      const system = request.kind === 'turn' ? turnFormat : !original ? escalationFormat : [
        '以下规则只适用于未开战时的 intent 子对象。', original.systemPrompt,
        '以下规则用于 combat 子对象。', escalationFormat,
        '最终只返回一个 JSON 对象，含 combat。仅 combat.escalate 为 false 时还必须包含上述完整 intent 对象。',
      ].join('\n');
      const raw = await ask({ system, user: JSON.stringify({ ...request, contextFacts: context,
        intentData: original && JSON.parse(original.userPrompt), baselineDc: GAME_NUMBERS.combat.baselineDc }) });
      check();
      if (!original) return raw;
      const { combat, intent: action } = JSON.parse(raw);
      if (combat?.escalate === false && (!action || typeof action.actionId !== 'string')) throw new Error('intent_format');
      intent = combat?.escalate === false ? JSON.stringify(action) : undefined;
      return combat;
    };
    const deps: JudgeDeps = {
      judge, isCurrentSave, turnJudge: { mode, judge, isCurrentSave }, aborted,
      askIntent: ask, askNarrative,
      async persist(next) {
        check();
        // 普通备份失败可继续，但迁移未完成时绝不向战前槽发布战中断点。
        if (slot === GAME_NUMBERS.combat.preBattleSave.slotName && activeScene(next)) {
          throw new WorkingSlotError();
        }
        // publish 同步替换内存态并启动写盘，先登记本次断点，绝不在 await 后领走别人的版本。
        const writing = store.publish(next);
        expected = next;
        revision = version.value;
        try { await writing; }
        catch (error) {
          // lcq-allow: 已同步发布的断点不可重放，区分过期请求和当前档写盘失败。
          check();
          writeFailed = true;
          throw new PanelCheckpointError(error);
        }
        check();
      },
      async beforeCombat() {
        check();
        await writePreBattleSave({
          activeSlot: () => slot,
          saveToSlot: async name => { if (!aborted()) await store.backup(name); },
          setActiveSlot: name => {
            if (aborted()) return;
            // 从战前档开打时，仅把后续写回改到工作槽，没有加载新档。
            store.active()!.存档槽位 = name;
            slot = name;
            slotStamp = slotVersion;
          },
        });
      },
    };
    async function submit(text: string) {
      const input = { mode, text };
      const response = activeScene(source)
        ? submitJudgedTurn(source, input, deps)
        : openProvokedScene(source, input, deps);
      const result = await response.catch(error => {
        // lcq-allow: 过期请求统一归还原话，其余错误由面板提示。
        if (error instanceof PanelCheckpointError) throw error;
        if (aborted()) return { ok: false, code: 'scene_changed', input } as const;
        throw error;
      });
      if (!result.ok) return result;
      check();
      if ('opened' in result && !result.opened) return { ok: true, route: 'ordinary', intent } as const;
      return { ok: true, route: 'combat', receipt: 'receipt' in result ? result.receipt : undefined } as const;
    }
    return { source, deps, submit, current, check, migrate, narrative, finish };
  };
}
