<template>
  <!-- 任务页（questBoard.ts）：当前／进行中／已完成三栏，依附关系用缩进的树表示。只读，不推进剧情。 -->
  <div class="quest-board" data-testid="quest-board">
    <div class="qb-tabs">
      <button v-for="item in tabs" :key="item.key" type="button" class="qb-tab" :class="{ on: tab === item.key }" data-testid="quest-board-tab" @click="tab = item.key">{{ t(item.label) }}<small v-if="item.count">（{{ item.count }}）</small></button>
    </div>
    <div v-show="tab === 'current'" class="qb-pane" data-testid="quest-board-current">
      <slot>
        <div v-for="row in currentRows" :key="row.node.key" class="qb-row" :class="['qb-' + row.node.kind]" :style="{ paddingLeft: row.depth * 1.4 + 'em' }">
          <span v-if="row.depth" class="qb-branch">└</span><b>{{ row.node.title }}</b><i v-if="row.node.status" class="qb-status" :class="row.node.status">{{ t(STATUS[row.node.status]) }}</i><template v-if="row.node.text">：{{ row.node.text }}</template>
        </div>
        <p v-if="!currentRows.length" class="qb-empty">{{ t('眼下没有记下的事') }}</p>
      </slot>
    </div>
    <div v-show="tab === 'active'" class="qb-pane" data-testid="quest-board-active">
      <div v-for="row in activeRows" :key="row.node.key" class="qb-row" :class="['qb-' + row.node.kind]" :style="{ paddingLeft: row.depth * 1.4 + 'em' }">
        <span v-if="row.depth" class="qb-branch">└</span><b>{{ row.node.title }}</b><i v-if="row.node.status" class="qb-status" :class="row.node.status">{{ t(STATUS[row.node.status]) }}</i><template v-if="row.node.text">：{{ row.node.text }}</template>
      </div>
      <p v-if="!activeRows.length" class="qb-empty">{{ t('眼下没有记下的事') }}</p>
    </div>
    <div v-show="tab === 'done'" class="qb-pane" data-testid="quest-board-done">
      <template v-for="row in doneRows" :key="row.node.key">
        <!-- 关这一行可以点开看里面每一拍；线和人物那组一直展开 -->
        <div class="qb-row" :class="['qb-' + row.node.kind, { 'qb-fold': row.fold }]" :style="{ paddingLeft: row.depth * 1.4 + 'em' }" @click="row.fold && toggle(row.node.key)">
          <span v-if="row.depth" class="qb-branch">{{ row.fold ? (open.has(row.node.key) ? '▾' : '▸') : '└' }}</span><b>{{ row.node.title }}</b><i v-if="row.node.status" class="qb-status" :class="row.node.status">{{ t(STATUS[row.node.status]) }}</i><small v-if="row.fold">（{{ row.node.children.length }}）</small><template v-if="row.node.text">：{{ row.node.text }}</template>
        </div>
      </template>
      <p v-if="!doneRows.length" class="qb-empty">{{ t('还没有做完的事') }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useGameStateStore } from '@/stores/gameStateStore';
import { useI18n } from '@/i18n';
import { questBoardView, type QuestBoardNode } from '@/modules/scenarioMods/questBoard';
import { BUILTIN_SCENARIO_MODS } from '@/modules/scenarioMods/builtins';
import { eventNameIndex, playerFacingText } from '@/utils/narrativeMetaWords';

type Row = { node: QuestBoardNode; depth: number; fold?: boolean };
const STATUS = { active: '进行中', closed: '已收束', known: '尚未动身', locked: '时机未到' } as const;
const { t } = useI18n();
const gameStateStore = useGameStateStore();
const tab = ref<'current' | 'active' | 'done'>('current');
const open = ref(new Set<string>());
const toggle = (key: string) => { const next = new Set(open.value); if (!next.delete(key)) next.add(key); open.value = next; };

let names: Map<string, string> | null = null;
const board = computed(() => {
  void (gameStateStore.worldState as any)?.剧本模组;
  void gameStateStore.systemExtensions;
  names ||= eventNameIndex(BUILTIN_SCENARIO_MODS as any);
  return questBoardView(gameStateStore.toSaveData(), { text: raw => playerFacingText(raw, id => names!.get(id)) });
});
const flatten = (nodes: QuestBoardNode[], depth = 0, folding = false): Row[] => nodes.flatMap(node => {
  const fold = folding && node.kind === 'stage';
  return [{ node, depth, fold }, ...(fold && !open.value.has(node.key) ? [] : flatten(node.children, depth + 1, folding))];
});
const currentRows = computed(() => flatten(board.value.active.slice(0, 1)));
const activeRows = computed(() => flatten(board.value.active));
const doneRows = computed(() => flatten(board.value.done, 0, true));
const tabs = computed(() => [
  { key: 'current' as const, label: '当前', count: 0 },
  { key: 'active' as const, label: '进行中', count: board.value.active.length },
  { key: 'done' as const, label: '已完成', count: board.value.doneCount },
]);
</script>

<style scoped>
.quest-board { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px; line-height: 1.7; min-height: 0; }
.qb-tabs { display: flex; gap: 8px; border-bottom: 1px solid color-mix(in srgb, currentColor 25%, transparent); padding-bottom: 8px; }
.qb-tab { background: transparent; color: inherit; font: inherit; border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 4px; padding: 2px 14px; cursor: pointer; opacity: .7; }
.qb-tab.on { opacity: 1; border-color: currentColor; font-weight: 600; }
.qb-tab small, .qb-row small { opacity: .7; font-size: .85em; }
.qb-pane { overflow-y: auto; min-height: 0; }
.qb-row b { font-weight: 500; }
.qb-line { margin-top: 8px; }
.qb-line > b { font-weight: 700; font-size: 1.05em; }
.qb-stage > b { font-weight: 600; }
.qb-fold { cursor: pointer; }
.qb-branch { display: inline-block; width: 1.2em; opacity: .55; }
.qb-note, .qb-beat { opacity: .92; }
.qb-person > b::before { content: '人物 · '; opacity: .7; font-weight: 400; }
.qb-optional > b::before { content: '可选 · '; opacity: .7; font-weight: 400; }
.qb-status { font-style: normal; font-size: .8em; margin-left: .6em; padding: 0 .5em; border: 1px solid currentColor; border-radius: 3px; opacity: .8; }
.qb-status.closed, .qb-status.known, .qb-status.locked { opacity: .5; }
.qb-empty { opacity: .6; text-align: center; margin: 2em 0; }
</style>
