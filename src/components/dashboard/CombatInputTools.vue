<template>
  <div class="combat-tools" role="group" aria-label="自由输入方式">
    <button type="button" v-for="item in modes" :key="item.mode" :disabled="busy"
      :data-testid="'combat-mode-' + item.mode" :aria-pressed="mode === item.mode"
      @click="emit('update:mode', item.mode)">{{ item.label }}</button>
    <button v-if="canEquip" type="button" data-testid="combat-prepare" :disabled="busy" @click="open">配招</button>
    <dialog ref="dialog" aria-label="配招">
      <form v-if="draft && save" @submit.prevent="confirm">
        <strong>出战招式</strong>
        <p>空位由通用招补齐。功法招遇到场合招时自动让位。</p>
        <label v-for="(move, slot) in preview" :key="slot">
          <span>{{ move.label }}</span>
          <select v-if="slot in draft.selection.bar" v-model="draft.selection.bar[slot]" :aria-label="'装备招式 · ' + move.label">
            <option value="">通用招</option>
            <option v-for="name in draft.choices" :key="name" :value="name"
              :disabled="draft.selection.bar.some((chosen, index) => index !== slot && chosen === name)">{{ name }}</option>
          </select>
          <select v-else-if="draft.techniques.length" v-model="draft.selection.technique" aria-label="功法招">
            <option value="">功法末式</option>
            <option v-for="name in draft.techniques" :key="name" :value="name">{{ name }}</option>
          </select>
          <small v-else>{{ move.techniqueRef ? '当前功法' : '通用招' }}</small>
        </label>
        <footer>
          <button type="button" @click="dialog?.close()">取消</button>
          <button type="submit" :disabled="busy" data-testid="combat-equip">保存配招</button>
        </footer>
      </form>
    </dialog>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SaveData } from '@/types/game';
import type { CombatInput } from '@/modules/sceneModule/freeTurn';
import { preparation, previewSelection, type MoveSelection } from './panelCombatMoves';
const props = defineProps<{ mode: CombatInput['mode']; save: SaveData | null; busy: boolean; canEquip: boolean }>();
const emit = defineEmits<{ 'update:mode': [mode: CombatInput['mode']]; equip: [moves: MoveSelection] }>();
const modes = [{ mode: 'action', label: '动作' }, { mode: 'dialogue', label: '对话' }] as const;
const dialog = ref<HTMLDialogElement>();
const draft = ref<ReturnType<typeof preparation>>();
const preview = computed(() => props.save && draft.value ? previewSelection(props.save, draft.value.selection) : []);
function open() {
  if (!props.save) return;
  draft.value = preparation(props.save);
  dialog.value?.showModal();
}
function confirm() {
  if (draft.value && props.canEquip) emit('equip', draft.value.selection);
  dialog.value?.close();
}
watch(() => props.save, () => { draft.value = undefined; dialog.value?.close(); });
</script>
<style scoped>
.combat-tools { display:flex; align-items:center; flex:none; font:inherit; color:var(--un-ink,var(--color-text)); }
button, select { font:inherit; color:inherit; border:thin solid var(--un-line2,var(--color-border)); background:transparent; padding:.4em .55em; cursor:pointer; white-space:nowrap; }
button:hover, button[aria-pressed=true], button[type=submit] { color:var(--un-acc,var(--color-primary)); background:color-mix(in srgb,currentColor 12%,transparent); border-color:currentColor; }
dialog { margin:auto; width:min(26rem,90vw); padding:1.25rem; background:var(--un-input-bg,var(--color-background)); border:thin solid var(--un-line2,var(--color-border)); color:inherit; }
dialog::backdrop { background:#08090bb0; }
label,footer { display:flex; justify-content:space-between; align-items:center; margin-block:.7em; gap:1em; }
select { width:55%; background:var(--un-input-bg,var(--color-background)); }
p,small { color:var(--un-sub,var(--color-text-secondary)); font-size:.9em; }
footer { justify-content:flex-end; margin-top:1.2em; }
</style>
