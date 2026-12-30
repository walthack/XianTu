// 六朝仙途 · 8095 切片 —— 独立存档与审计日志
// 切片存档只在自己的目录里：不写浏览器主存档、不建会话、不与主游戏共用回合锁。
//   · 存档号只收 ^[a-f0-9-]{6,40}$；写盘走「临时文件落稳 → 改名」，读到一半的坏档当作没有这个档；
//   · 审计只留排障用的结构化字段：不记玩家原话、裁判原文、正文与结算文字，不记档号（只留档号摘要）、不记任何凭据。
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

export const SAVE_ID = /^[a-f0-9-]{6,40}$/;
export const validId = (id) => typeof id === "string" && SAVE_ID.test(id);
const hashId = (id) => createHash("sha256").update(String(id || "")).digest("hex").slice(0, 12);

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const code = (v) => (typeof v === "string" && /^[\w:.#-]{1,64}$/.test(v) ? v : null); // 只放行代号样的短串：自由文本一律不进日志
const pickNums = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => typeof v === "number" || typeof v === "boolean").map(([k, v]) => [k, v]));

/** 审计脱敏：白名单逐项取，没列出来的字段一律不落盘。 */
export function scrubAudit(rec) {
  const r = rec || {}, j = r.judge || {};
  return {
    saveHash: hashId(r.save), scene: code(r.scene), sceneTag: code(r.sceneTag), stage: num(r.stage), turn: num(r.turn),
    kind: code(r.kind) || "turn", actionId: code(r.actionId), ledgerVer: num(r.ledgerVer), ledgerVerAfter: num(r.ledgerVerAfter),
    inputChars: typeof r.input === "string" ? r.input.length : null,
    judge: {
      inputHash: code(j.inputHash), requested: code(j.requested), used: code(j.used), model: code(j.model), cached: j.cached === true, outbound: num(j.outbound), ms: num(j.ms),
      promptChars: num(j.promptChars), promptTokens: num(j.promptTokens),
      degraded: j.degraded ? { from: code(j.degraded.from), reason: code(j.degraded.errorClass), httpStatus: num(j.degraded.httpStatus) } : null,
      attempts: (Array.isArray(j.attempts) ? j.attempts : []).map(a => ({ requestHash: code(a.requestHash), provider: code(a.provider), model: code(a.model), httpStatus: num(a.httpStatus), finishReason: code(a.finishReason), errorClass: code(a.errorClass), violations: num(a.violations), ms: num(a.ms) })),
      failStreak: num(j.failStreak), // 同一局面同一原话连续没判成的次数（只有数字，不含原话）
    },
    choice: r.choice ? { choice: code(r.choice.choice), confirms: Array.isArray(r.choice.confirms) ? r.choice.confirms.length : null } : null,
    roll: r.roll ? { ...pickNums(r.roll), tier: code(r.roll.tier), forced: code(r.roll.forced) } : null,
    writer: r.writer ? { model: code(r.writer.model), ...pickNums(r.writer) } : null,
    timing: pickNums(r.timing),
    // 通过 actionId 与字段路径回查私有行动记录。外部日志不复制原值或可能含原文的原因。
    reconcile: (Array.isArray(r.reconcile) ? r.reconcile : [])
      .filter(x => (x?.item === "safetyFloor" && x.verdict === "blocked" && x.stage === "judge") ||
        x?.verdict === "dropped" && /^(?:j_effects|k_great|s_fail|t_critical|m_tracks|p_impacts)(?:\[\d+\])?$/.test(x.item))
      .map(x => ({ item:x.item, verdict:x.verdict, stage:code(x.stage) })),
    diffCount: Array.isArray(r.diff) ? r.diff.length : null,
    errors: (Array.isArray(r.errors) ? r.errors : []).map(e => code(String(e).split(":")[0])).filter(Boolean),
  };
}

export function createStore({ saveDir, logDir }) {
  if (!saveDir || !logDir) throw new Error("切片存档：必须指定存档目录与日志目录");
  mkdirSync(saveDir, { recursive: true }); mkdirSync(logDir, { recursive: true });
  const fileOf = (id) => path.join(saveDir, `${id}.json`);
  return {
    saveDir, logDir, validId,
    save(S) {
      if (!validId(S && S.id)) throw new Error("切片存档：档号不合法");
      const tmp = path.join(saveDir, `.${S.id}.${randomUUID().slice(0, 8)}.tmp`);
      try { writeFileSync(tmp, JSON.stringify(S)); renameSync(tmp, fileOf(S.id)); }
      catch (e) { rmSync(tmp, { force: true }); throw e; }
    },
    load(id) {
      if (!validId(id)) return null;
      try { const S = JSON.parse(readFileSync(fileOf(id), "utf8")); return S && typeof S === "object" && S.id === id && typeof S.scene === "string" && Number.isInteger(S.stage) ? S : null; }
      catch { return null; } // 没有这个档、或档坏了：都当作没有
    },
    audit(rec) {
      const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
      appendFileSync(path.join(logDir, `slice-turns-${ymd}.jsonl`), JSON.stringify({ ts: d.toISOString(), ...scrubAudit(rec) }) + "\n");
    },
  };
}
