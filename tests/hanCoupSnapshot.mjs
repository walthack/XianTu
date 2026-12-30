// 并步前快照只剥离 PR-H 的 14 个按钮、两处在场、两拍显示文案。合同本身由 hanCoup 和双哈希测试核对。
const extraActions = {
  '01': ['intel_movement', 'stance_neutral', 'hook_private_talk', 'private_pact', 'deploy_early', 'palace_contact', 'hold_troops'],
  '04': ['check_ambush', 'save_guard'], '07': ['receive_pass'],
  '09': ['show_signal', 'use_standdown', 'show_pass', 'call_guard'],
};
const oldObjectives = { '06': '到定陶王府救出刘建', '10': '到阙楼斩杀刘建' };
export function beforeCoupWindow(event) {
  const beat = /^lyl\.event\.han_palace_endgame_(\d\d)_beat$/.exec(event.id)?.[1];
  if (!extraActions[beat] && !oldObjectives[beat]) return event;
  const prior = structuredClone(event);
  if (beat === '01' || beat === '07') prior.relatedCharacterIds = prior.relatedCharacterIds.filter(id => id !== 'liuchao.character.lv_zhi');
  const contract = prior.playerCompletionContract;
  if (extraActions[beat]) contract.actions = contract.actions.filter(a => !extraActions[beat].includes(a.id));
  const text = oldObjectives[beat];
  if (text) {
    const action = contract.actions[0];
    prior.objective = action.label = text;
    action.actionText = '我按当前主线目标行动：' + text;
    action.outcomeText.success = '你已亲自执行“' + text + '”；事件完成真值将由本地引擎落账。';
  }
  return prior;
}
