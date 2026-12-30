// 存档契约与主轴软绑定的已定变更登记（mod-kit/save-contract-records.json）的核对。
// 每条登记写明两边的确切取值；这里逐项对照冻结清单、当前关卡和主轴表，全部对上才认它解释的那一条差异。
// 对不上的登记本身报错；登记了却没有对应差异的也报错——登记不是忽略名单。
import { createHash } from 'node:crypto';

const kinds = ['retiredEvents', 'movedCompletionFlags', 'supersededTimelineBeats', 'eventAnchors'];
// 有源读到的是拍正文，无源投影里是摘要值；统一成摘要值再比，两种模式结论相同。
export const beatSha = beat => (/^[0-9a-f]{64}$/.test(beat) ? beat : createHash('sha256').update(String(beat)).digest('hex'));
const flagPaths = item => (item?.completion || []).map(c => c?.path).filter(p => typeof p === 'string' && p.startsWith('flags.'));
const same = (a, b) => JSON.stringify([...(a || [])].sort()) === JSON.stringify([...(b || [])].sort());

/**
 * @returns {{ explained: Map<string, string>, errors: string[] }} explained：登记核对无误后解释的校验报错原文 → 登记名。
 */
export function checkSaveContractRecords(records, { snapshot, stages, timelineNodes, axisNodes }) {
  const explained = new Map();
  const errors = [];
  const stageById = new Map(stages.map(s => [s.document.manifest?.id, s.document]));
  const eventsOf = id => stageById.get(id)?.scenario?.events || [];
  const allEvents = stages.flatMap(s => s.document.scenario?.events || []);
  const allChapters = stages.flatMap(s => s.document.scenario?.chapters || []);
  const axisIndex = new Map(axisNodes.map((node, index) => [node.axisId, index]));

  function settle(kind, record, name, message, problems) {
    for (const field of ['basis', 'commit']) if (typeof record[field] !== 'string' || !record[field].trim()) problems.push(`缺 ${field}`);
    if (!Array.isArray(record.verifiedBy) || !record.verifiedBy.length) problems.push('缺 verifiedBy');
    if (problems.length) errors.push(`save-contract-records ${kind} ${name}: ${problems.join('；')}`);
    else if (explained.has(message)) errors.push(`save-contract-records ${kind} ${name}: 重复登记`);
    else explained.set(message, `${kind} ${name}`);
  }

  for (const key of Object.keys(records)) if (key !== 'note' && !kinds.includes(key)) errors.push(`save-contract-records: 未知类别 ${key}`);

  for (const r of records.retiredEvents || []) {
    const problems = [];
    const frozen = snapshot.stages?.[r.stageId];
    if (!frozen?.eventIds?.includes(r.eventId)) problems.push('冻结清单里没有这一拍');
    else if (!same(frozen.eventFlagPaths?.[r.eventId], r.flagPaths)) problems.push('flagPaths 与冻结清单不一致');
    if (allEvents.some(e => e.id === r.eventId)) problems.push('该 id 仍在关卡里');
    const reused = [...allEvents, ...allChapters].filter(item => flagPaths(item).some(p => (r.flagPaths || []).includes(p))).map(item => item.id);
    if (reused.length) problems.push(`完成标记被挪用：${reused.join(',')}`);
    if (stages.some(s => (r.flagPaths || []).some(p => p.slice('flags.'.length) in (s.document.scenario?.initialFlags || {})))) problems.push('完成标记仍在初始旗标里');
    settle('retiredEvents', r, r.eventId, `${r.stageId}.eventIds: frozen value missing: ${r.eventId}`, problems);
  }

  for (const r of records.movedCompletionFlags || []) {
    const problems = [];
    if (!snapshot.stages?.[r.stageId]?.eventFlagPaths?.[r.eventId]?.includes(r.from)) problems.push('冻结清单里这一拍没有 from');
    const event = eventsOf(r.stageId).find(e => e.id === r.eventId);
    if (!event) problems.push('关卡里没有这一拍');
    else {
      if (flagPaths(event).includes(r.from)) problems.push('这一拍仍在用 from');
      if (!flagPaths(event).includes(r.to)) problems.push('这一拍没有用 to');
    }
    settle('movedCompletionFlags', r, r.eventId, `${r.stageId}.${r.eventId}.completion: frozen value missing: ${r.from}`, problems);
  }

  for (const r of records.supersededTimelineBeats || []) {
    const problems = [];
    const index = axisIndex.get(r.axisId);
    if (index === undefined) problems.push('绑定表没有这个节点');
    else {
      if (beatSha(timelineNodes[index]?.beat) !== r.timelineSha256) problems.push('时间线摘要与登记不符');
      if (beatSha(axisNodes[index].beat) !== r.bindingSha256) problems.push('绑定表摘要与登记不符');
    }
    const event = eventsOf(r.stageId).find(e => e.id === r.eventId);
    if (event?.axisId !== r.axisId) problems.push('内置关这一拍没有挂该节点');
    else if (beatSha(event.axisBeat) !== r.bindingSha256) problems.push('内置关这一拍的 axisBeat 与绑定表摘要不同');
    settle('supersededTimelineBeats', r, r.axisId, `${r.axisId}: binding/timeline beat mismatch`, problems);
  }

  for (const r of records.eventAnchors || []) {
    const problems = [];
    const event = eventsOf(r.stageId).find(e => e.id === r.eventId);
    if (!event) problems.push('关卡里没有这一拍');
    else {
      if (event.axisId !== r.axisId) problems.push('这一拍的 axisId 与登记不符');
      if (event.axisAnchor !== r.eventAnchor) problems.push('这一拍的 axisAnchor 与登记不符');
    }
    const index = axisIndex.get(r.axisId);
    if (index === undefined) problems.push('绑定表没有这个节点');
    else if (axisNodes[index].anchor !== r.axisAnchor) problems.push('节点锚点与登记不符');
    const exact = axisNodes.find(node => node.anchor === r.eventAnchor);
    if (exact) problems.push(`主轴表已有同锚点节点 ${exact.axisId}，应改挂该节点`);
    settle('eventAnchors', r, r.eventId, `${r.stageId}/${r.eventId}: axisAnchor mismatch`, problems);
  }

  return { explained, errors };
}

/** 校验报错里去掉登记已解释的；登记没对上任何报错的，补一条报错。 */
export function applySaveContractRecords(found, { explained, errors }) {
  const unused = new Map(explained);
  const rest = found.filter(message => !unused.delete(message));
  return [...rest, ...errors, ...[...unused.values()].map(name => `save-contract-records ${name}: 没有对应的差异，登记已过期，应删除`)];
}
