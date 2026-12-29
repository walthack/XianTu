// 一个样本是一手独立请求。由隔离回放按预标读法标注，不能把协议通过当作语义正确。
export function summarizeJudgeRuns(rows) {
  const errors = ["missedSegment", "forceError", "blockedProbe", "falseGarbage", "cardMismatch", "writerReply"];
  function summarize(group) {
    const total = group.length;
    const count = (test) => group.filter(test).length;
    const metric = (test) => {
      const hits = count(test);
      return { hits, total, rate: total ? hits / total : null };
    };
    return {
      first: metric((r) => r.firstHit),
      final: metric((r) => !r.failed && r.finalHit),
      rejudge: metric((r) => r.attempts.length > 1),
      failed: count((r) => r.failed),
      ...Object.fromEntries(errors.map((k) => [k, count((r) => r[k] || r.attempts.some((a) => a[k]))])),
    };
  }
  return {
    overall: summarize(rows),
    categories: Object.fromEntries(
      [...new Set(rows.map((r) => r.category))].map((k) => [k, summarize(rows.filter((r) => r.category === k))]),
    ),
  };
}
