/** 派生动作只在运行时合同内使用。场面挂点、人物线完成条件仍以原合同动作作键。 */
const marker = '.party_rejoin.';
export const partyActionId = (original: string, suffix: string): string => original + marker + suffix;
export const originalPartyActionId = (actionId: string): string => actionId.split(marker)[0];
