// 只使用本轮编译的数据。登记表授予事件写短名的权限，具体出口和回执取自同包作者合同。
export function compilePublicResults({ catalog, stages, registrations, lineOfStage, eventOwner, policy }) {
  const fail = message => { throw Error(`Content Pack: publicResult: ${message}`); };
  const { publicResultNamespace, reservedStageWrites, resultBindings, checkResultBindings, isReservedResultFlag } = policy;
  const definitions = [], byEvent = new Map(), flags = new Set();
  for (const { packId, row } of registrations) {
    if (!row || typeof row.eventId !== 'string' || typeof row.key !== 'string'
      || Object.keys(row).some(k => !['key', 'eventId'].includes(k))) fail('invalid registration');
    const ns = publicResultNamespace(packId, row.key);
    if (!ns) fail(`unauthorized key ${packId}/${row.key}`);
    const flag = `${ns.prefix}.${row.key}`;
    if (flags.has(flag) || byEvent.has(row.eventId)) fail(`duplicate registration ${flag}/${row.eventId}`);
    if (![ns.labels?.done, ns.labels?.undone].every(s => typeof s === 'string' && s.trim())) fail(`missing status labels for ${flag}`);
    const definition = { lineId: ns.lineId, flag, eventId: row.eventId, labels: ns.labels };
    byEvent.set(row.eventId, { definition, packId, key: row.key });
    flags.add(flag);
    definitions.push(definition);
  }
  for (const [stageId, stage] of stages) {
    const reserved = reservedStageWrites(stage.scenario);
    if (reserved.length) fail(`${stageId}: reserved flag ${reserved[0]}`);
    for (const event of stage.scenario.events || []) {
      const entry = byEvent.get(event.id);
      const bindings = resultBindings(event);
      if (!entry && !bindings.length) continue;
      if (!entry || entry.definition.stageId || event.questLineBeatId
        || lineOfStage(stageId) !== entry.definition.lineId
        || (eventOwner(event.id) && eventOwner(event.id) !== entry.packId)) fail(`unauthorized event ${event.id}`);
      const problem = checkResultBindings(event, entry.key, catalog.texts);
      if (problem) fail(`${event.id}: ${problem}`);
      Object.assign(entry.definition, { stageId, bindings });
    }
  }
  for (const def of definitions) if (!def.stageId) fail(`unknown event ${def.eventId}`);
  for (const line of catalog.nationLines) {
    for (const group of line.outcomeJudgement?.groups || []) for (const item of group.items) for (const c of item.when) {
      if (!c.path.startsWith('flags.')) continue;
      const flag = c.path.slice(6);
      if (isReservedResultFlag(flag) && (typeof c.value !== 'boolean'
        || !definitions.some(d => d.flag === flag && d.lineId === line.lineId))) fail(`invalid result reference ${c.path}`);
    }
  }
  const check = flag => {
    if (typeof flag === 'string' && isReservedResultFlag(flag)) fail(`reserved flag ${flag}`);
  };
  for (const contract of [...catalog.contracts, ...catalog.drafts]) {
    check(contract.meta?.hook?.escapeFlag);
    const closing = contract.closing || {};
    for (const branch of [closing.win, closing.lose, ...Object.values(closing.playerChoices || {}), contract.continuity])
      Object.keys(branch?.flags || {}).forEach(check);
  }
  for (const status of catalog.statuses) for (const rule of status.remove || []) if (rule.kind === 'story') check(rule.flag);
  for (const b of catalog.ifBranches?.branches || []) check(`branch.${b.branchId}.active`);
  for (const c of catalog.ifBranches?.consequences || []) check(c.flagKey);
  for (const line of catalog.questLines) for (const beat of line.beats || []) {
    for (const effect of [...(beat.onComplete || []), ...(beat.onExpire || []), ...Object.values(beat.byAction || {}).flat()])
      if (effect.kind === 'setState') check(effect.stateId);
  }
  // 无声明时不改变 catalog 版本，避免给旧档触发无关的内置数据更新。
  if (definitions.length) catalog.publicResults = definitions;
}
