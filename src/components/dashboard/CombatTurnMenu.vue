<template>
  <section class="turn-menu" aria-label="战斗招式" data-testid="combat-turn-menu">
    <div v-if="menu.intents.length" data-testid="combat-enemy-intent">
      下回合意图 · {{ menu.intents.map(item => menu.names[item.party] + ' ' + item.label).join('、') }}
    </div>
    <div class="move-grid">
      <button v-for="move in menu.moves" :key="move.id" type="button" :disabled="busy || !move.usable"
        :title="move.label" @click="choose(move)">
        <small v-if="move.isSceneSpecial">场合招 · </small>{{ move.label }}
        <small v-if="move.usesLeft !== undefined">余 {{ move.usesLeft }} 次</small>
      </button>
    </div>
    <label v-if="targets.length">目标
      <select v-model="target" :disabled="busy">
        <option v-for="id in targets" :key="id" :value="id">{{ menu.names[id] }}</option>
      </select>
    </label>
    <small v-if="menu.locked">本场招式已锁定</small>
  </section>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { TurnMenuMove } from '@/modules/sceneModule/turnMenu';
import type { MoveSlip } from '@/modules/sceneModule/plan';
import type { panelTurnMenu } from './panelCombatMoves';
const props = defineProps<{ menu: NonNullable<ReturnType<typeof panelTurnMenu>>; busy: boolean }>();
const emit = defineEmits<{ move: [slip: MoveSlip] }>();
const targets = computed(() => [...new Set(props.menu.moves.flatMap(m => m.target === 'single' ? m.targets : []))]);
const target = ref('');
watch(targets, ids => {
  const [first] = ids;
  if (!ids.includes(target.value)) target.value = first ?? '';
}, { immediate: true });
function choose(move: TurnMenuMove) {
  const slip = move.target === 'single' && move.targets.includes(target.value)
    ? { ...move.slip, targets: [target.value] } : move.slip;
  emit('move', slip);
}
</script>
<style scoped>
.turn-menu { color:var(--un-ink,var(--color-text)); display:grid; gap:.45em; padding:.3em; }
.un-plan-b .turn-menu { padding-block-start:1.4em; }
.move-grid { display:grid; grid-template-columns:1fr 1fr; gap:.4em; }
button,select { font:inherit; color:inherit; background:var(--un-input-bg,var(--color-background)); border:thin solid var(--un-line2,var(--color-border)); padding:.45em; cursor:pointer; }
button:hover:enabled,button:focus-visible { border-color:currentColor; color:var(--un-acc,var(--color-primary)); }
button:disabled { opacity:.55; cursor:default; }
small { color:var(--un-sub,var(--color-text-secondary)); }
</style>
