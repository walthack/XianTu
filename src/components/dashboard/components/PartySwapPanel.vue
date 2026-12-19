<template>
  <!-- 老档超员：须先选出回去待命的人，选完之前整页拦住（force 摆法，挂在 GameView）。 -->
  <div v-if="force" v-show="masking" class="party-over-mask" data-testid="party-over-capacity">
    <div ref="card" class="party-over-card" role="dialog" aria-modal="true" tabindex="-1">
      <p class="party-note">{{ view?.over?.note }}</p>
      <button v-for="member in overCandidates" :key="member.id" type="button" class="party-btn" data-testid="party-over-choice"
        :disabled="busy || uiStore.isAIProcessing" @click="dismiss(member.id)">{{ member.dismissLabel }}</button>
      <p v-if="message" class="party-message">{{ message }}</p>
    </div>
  </div>
  <!-- 同伴面板（右栏）：在队的人可解散，待命的人到了他的待命地点可接回。总开关关闭或没有同伴时整块不出。 -->
  <div v-else-if="view && (view.members.length || view.standby.length)" class="party-section" data-testid="party-swap-panel">
    <div class="party-header" @click="collapsed = !collapsed">
      <h3 class="party-title">{{ t('同伴') }}</h3>
      <span class="party-toggle">{{ collapsed ? '▸' : '▾' }}</span>
    </div>
    <div v-show="!collapsed" class="party-body">
      <p v-if="view.lockNote" class="party-note" data-testid="party-lock-note">{{ view.lockNote }}</p>
      <p v-if="view.over" class="party-note" data-testid="party-over-note">{{ view.over.note }}</p>
      <div v-for="member in view.members" :key="member.id" class="party-row" data-testid="party-member">
        <div class="party-name">{{ member.name }}<span v-if="member.forced" class="party-tag">{{ t('剧情同行') }}</span></div>
        <template v-if="member.dismissLabel">
          <div v-if="confirming === member.id" class="party-confirm">
            <button type="button" class="party-btn" data-testid="party-dismiss-confirm" :disabled="blocked" @click="dismiss(member.id)">{{ t('确认') }}</button>
            <button type="button" class="party-btn party-btn-plain" @click="confirming = ''">{{ t('取消') }}</button>
          </div>
          <button v-else type="button" class="party-btn" data-testid="party-dismiss" :disabled="blocked" :title="view.lockNote" @click="confirming = member.id">{{ member.dismissLabel }}</button>
        </template>
      </div>
      <div v-for="person in view.standby" :key="person.id" class="party-row" data-testid="party-standby">
        <div class="party-name">{{ person.name }}<span class="party-tag">{{ person.place }}</span></div>
        <template v-if="person.here">
          <button v-if="!person.replace.length" type="button" class="party-btn" data-testid="party-recall" :disabled="blocked" @click="recall(person.id)">{{ person.recallLabel }}</button>
          <button v-for="out in person.replace" v-else :key="out.id" type="button" class="party-btn" data-testid="party-recall-swap" :disabled="blocked" @click="recall(person.id, out.id)">{{ out.label }}</button>
        </template>
      </div>
      <p v-if="message" class="party-message" data-testid="party-message">{{ message }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useGameStateStore } from '@/stores/gameStateStore';
import { useUIStore } from '@/stores/uiStore';
import { useI18n } from '@/i18n';
import { logError } from '@/modules/diagnostics/log';
import { partySwapEnabled } from '@/modules/scenarioMods/partySwapRules';
import { partySwapDismiss, partySwapRecall, partySwapView } from '@/modules/scenarioMods/partySwapView';

const props = defineProps<{ force?: boolean }>();
const { t } = useI18n();
const gameStateStore = useGameStateStore();
const uiStore = useUIStore();
const collapsed = ref(false), confirming = ref(''), message = ref(''), busy = ref(false);

// 总开关关闭时不取整档快照。
const view = computed(() => {
  if (!partySwapEnabled()) return undefined;
  const save = gameStateStore.toSaveData();
  return save ? partySwapView(save) : undefined;
});
// 战斗中、剧情锁定段点不了（判定函数也会拒）；模型正在写这一手时不改存档。
const blocked = computed(() => busy.value || uiStore.isAIProcessing || !!view.value?.lockNote);
const overCandidates = computed(() => (view.value?.members ?? []).filter(member => view.value?.over?.candidates.includes(member.id) && member.dismissLabel));

// 强制选人弹层盖着时键盘也拦住：按键不传给页面上别的快捷键，弹层外的按键作废，焦点留在弹层里。
const card = ref<HTMLElement>();
const masking = computed(() => !!props.force && !!view.value?.over?.mustChoose);
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;
const inCard = (event: Event) => !!card.value?.contains(event.target as Node);
const focusCard = () => (card.value?.querySelector<HTMLElement>('button:not(:disabled)') ?? card.value)?.focus();
function guardKey(event: Event): void {
  event.stopImmediatePropagation();
  if (inCard(event)) return;
  event.preventDefault();
  focusCard();
}
function guardFocus(event: Event): void {
  if (!inCard(event)) focusCard();
}
function guardKeyboard(on: boolean): void {
  for (const type of KEY_EVENTS) window[on ? 'addEventListener' : 'removeEventListener'](type, guardKey, true);
  window[on ? 'addEventListener' : 'removeEventListener']('focusin', guardFocus, true);
  if (on) focusCard();
}
watch(masking, guardKeyboard, { immediate: true, flush: 'post' });
onBeforeUnmount(() => guardKeyboard(false));

async function run(action: (save: NonNullable<ReturnType<typeof gameStateStore.toSaveData>>) => { ok: boolean; note?: string }): Promise<void> {
  if (busy.value || uiStore.isAIProcessing) return;
  const save = gameStateStore.toSaveData();
  if (!save) return;
  busy.value = true;
  confirming.value = '';
  try {
    const result = action(save);
    // 被拒时存档没动，界面按钮本来就跟着判定走，不另编提示。
    if (!result.ok) return;
    gameStateStore.loadFromSaveData(save);
    await gameStateStore.saveGame();
    message.value = result.note ?? '';
  } catch (error) {
    logError('LCQ-SAV-026', error, { detail: { reason: 'party_swap_ui' } });
  } finally {
    busy.value = false;
  }
}
const dismiss = (id: string) => run(save => partySwapDismiss(save, id));
const recall = (id: string, replaceId?: string) => run(save => partySwapRecall(save, id, replaceId));
</script>

<style scoped>
.party-section { margin-bottom: 10px; background: rgba(var(--color-surface-rgb), 0.5); border: 1px solid rgba(var(--color-border-rgb), 0.4); border-radius: 10px; }
.party-header { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; cursor: pointer; }
.party-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--color-text); }
.party-toggle { font-size: 11px; color: var(--color-text-secondary); }
.party-body { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 6px; }
.party-row { display: flex; flex-direction: column; gap: 3px; }
.party-name { font-size: 12px; line-height: 1.5; color: var(--color-text); }
.party-tag { margin-left: 6px; font-size: 11px; opacity: 0.6; }
.party-note { margin: 0; font-size: 12px; line-height: 1.5; color: #d99a70; }
.party-message { margin: 0; font-size: 11px; line-height: 1.5; color: #8fc98f; }
.party-confirm { display: flex; gap: 6px; }
.party-btn { width: 100%; padding: 5px 8px; font-size: 12px; border: 1px solid var(--color-accent, #d4af37); background: transparent; color: var(--color-accent, #d4af37); border-radius: 4px; cursor: pointer; }
.party-btn:hover:not(:disabled) { background: rgba(212,175,55,0.15); }
.party-btn:disabled { opacity: 0.5; cursor: default; }
.party-btn-plain { border-color: rgba(var(--color-border-rgb), 0.6); color: var(--color-text-secondary); }
.party-over-mask { position: fixed; inset: 0; z-index: 3000; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.6); }
.party-over-card { width: min(360px, 90vw); padding: 16px; display: flex; flex-direction: column; gap: 8px; background: var(--color-surface, #1e1b16); border: 1px solid var(--color-accent, #d4af37); border-radius: 8px; }
</style>
