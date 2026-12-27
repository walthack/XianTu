// PR-B 给没进作者奖励清单的事件逐条标了 sharedExperience: 'suppress'（一刀切共历加分不再自动发），补丁表同步加了 insertKeys。
// 并步各批「和并步前完全一样」的对照看的是合同与文字，这个记账标记不在对照范围内：两边都先拿掉再比。
const isMarkOp = op => op?.op === 'insertKeys' && JSON.stringify(op.entries) === '{"sharedExperience":"suppress"}';

/** 就地拿掉 suppress 标记（关卡事件上的字段、补丁表里只加这个字段的 op），返回原对象。 */
export function sansSharedSuppress(value) {
  if (Array.isArray(value)) { for (const item of value) sansSharedSuppress(item); return value; }
  if (!value || typeof value !== 'object') return value;
  if (value.sharedExperience === 'suppress') delete value.sharedExperience;
  if (Array.isArray(value.ops)) value.ops = value.ops.filter(op => !isMarkOp(op));
  for (const child of Object.values(value)) sansSharedSuppress(child);
  return value;
}

/** JSON.parse 后拿掉标记。 */
export const parseSansSuppress = text => sansSharedSuppress(JSON.parse(text));
