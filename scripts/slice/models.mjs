// 六朝仙途 · 8095 切片 —— 模型调用（裁判：本机或云端带额度闸；执笔：本机流式）
// createModels(env) 才读环境变量；导入本文件不发任何请求。测试一律注入假模型，不走这里。
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";

export class LlmError extends Error { constructor(code, message) { super(message); this.code = code; } }
const s = (v, max = 200) => String(v == null ? "" : v).replace(/\s+/g, " ").slice(0, max);

export function stripThink(text) {
  let t = String(text || "");
  t = t.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "");
  const close = t.search(/<\/think(?:ing)?>/i); // 只有闭合标签：取其后
  if (close >= 0) t = t.slice(close).replace(/<\/think(?:ing)?>/i, "");
  t = t.replace(/<think(?:ing)?>[\s\S]*$/i, ""); // 只有开标签且没闭合：整段丢弃
  return t.trim();
}

export function parseModelJson(raw) {
  const t = stripThink(raw).replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { return JSON.parse(t); } catch { /* 继续尝试截取 */ }
  const start = t.indexOf("{");
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(t.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

function classifyFetchError(err, offlineCode) {
  if (err instanceof LlmError) return err;
  const name = err && err.name;
  if (name === "AbortError" || name === "TimeoutError") return new LlmError("TIMEOUT", "模型在限定时间内没有答复");
  return new LlmError(offlineCode, "连不上模型服务");
}

async function postJson(url, body, signal, headers = {}, doFetch = fetch) {
  const r = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  return { status: r.status, text: await r.text() };
}

/** deps 只给测试用：quota（替身额度查询）、execFile（替身额度命令）、fetch（替身云端请求）。 */
export function createModels(env = process.env, deps = {}) {
  const OLLAMA = (env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/+$/, "");
  const LLM_TIMEOUT_MS = Number(env.LLM_TIMEOUT_MS || 45000);
  const LLM_NUM_CTX = Number(env.LLM_NUM_CTX || 8192); // 上下文窗口显式收小：提示词最长约 3k token
  const JUDGE_LOCAL_MODEL = env.V7_JUDGE_LOCAL || "qwen4-35b-a3b-openuncensored:q4_K_M";
  const WRITER_MODEL = env.V7_WRITER_MODEL || JUDGE_LOCAL_MODEL;
  const MM = {
    host: (env.MINIMAX_API_HOST || "https://api.minimaxi.com").replace(/\/+$/, ""),
    model: env.V7_MINIMAX_MODEL || "MiniMax-M3.1-Flash",
    maxCalls: Number(env.V7_MINIMAX_MAX_CALLS || 300),   // 本进程云端外发上限
    floorPct: Number(env.V7_MINIMAX_FLOOR_PCT || 30),    // 订阅窗剩余低于此值即停用云端
    timeoutMs: Number(env.V7_MINIMAX_TIMEOUT_MS || 45000),
  };
  const mmKey = () => env.MINIMAX_API_KEY || "";
  const JSTAT = {
    local: { outbound: 0, ok: 0, fail: 0 },
    minimax: { outbound: 0, ok: 0, refused: 0, quota402: 0, timeout: 0, network: 0, http: 0, empty: 0, auth: 0, degraded: 0, disabled: "", quota: null, quotaAt: 0 },
  };
  const judgeStats = () => ({ localModel: JUDGE_LOCAL_MODEL, writerModel: WRITER_MODEL, minimax: { model: MM.model, keyPresent: !!mmKey(), maxCalls: MM.maxCalls, floorPct: MM.floorPct, ...JSTAT.minimax }, local: { ...JSTAT.local } });

  // 订阅额度：调本机 mmx quota（它自己读密钥），只取 general 的 5 小时窗与周窗剩余百分比
  const mmxQuota = deps.quota || (() => new Promise((resolve) => {
    (deps.execFile || execFile)("mmx", ["quota"], { timeout: 15000, env: { ...env, PATH: `${env.HOME}/.local/bin:/opt/homebrew/bin:${env.PATH}` } }, (err, stdout) => {
      if (err) { resolve({ ok: false }); return; } // 命令出错（退出码非 0、被信号终止、超时、起不来）：输出再像样也不认，按未知处理
      try {
        const g = JSON.parse(stdout).model_remains.find(m => m.model_name === "general");
        resolve({ ok: true, intervalPct: g.current_interval_remaining_percent, weeklyPct: g.current_weekly_remaining_percent });
      } catch { resolve({ ok: false }); } // 查不到额度：按未知处理，云端暂停
    });
  }));
  const pct = (v) => typeof v === "number" && Number.isFinite(v);

  // 过闸即占一个外发名额：最后的上限检查与记数在同一段同步代码里，中间没有等待，几个档同时来也不会一起挤过最后一个名额
  async function minimaxGuard() {
    const m = JSTAT.minimax;
    if (!mmKey()) return "NO_KEY";
    if (m.disabled) return m.disabled;
    if (m.outbound >= MM.maxCalls) return (m.disabled = "CALL_CAP");
    if (!m.quota || m.outbound - m.quotaAt >= 10) { // 首次与每 10 次外发复核一次额度
      const q = await mmxQuota();
      // 查询失败、或两项百分比缺了、不是数字：额度未知。不记这次结果，云端一直停着，每一手重新查，查到有效额度才恢复
      if (!q || q.ok !== true || !pct(q.intervalPct) || !pct(q.weeklyPct)) { m.quota = null; return "QUOTA_UNKNOWN"; }
      m.quota = q; m.quotaAt = m.outbound;
      if (Math.min(q.intervalPct, q.weeklyPct) < MM.floorPct) return (m.disabled = "QUOTA_FLOOR");
    }
    if (m.disabled) return m.disabled; // 等额度查询的这段时间里，别的请求可能已经把云端停了、或占走了最后的名额
    if (m.outbound >= MM.maxCalls) return (m.disabled = "CALL_CAP");
    m.outbound += 1;
    return "";
  }

  async function minimaxOnce({ messages, numPredict }) {
    const t0 = Date.now(), m = JSTAT.minimax;
    const a = { provider: "minimax", model: MM.model, httpStatus: null, finishReason: null, errorClass: null, refusal: null, ms: 0 };
    let r, sent = false; // 名额已在额度闸里占好；sent：请求有没有真的交给网络
    const send = (...args) => { sent = true; return (deps.fetch || fetch)(...args); };
    try {
      r = await postJson(`${MM.host}/v1/chat/completions`, { model: MM.model, messages, temperature: 0.1, max_tokens: numPredict + 2500, stream: false, response_format: { type: "json_object" }, reasoning_effort: "low" }, AbortSignal.timeout(MM.timeoutMs), { Authorization: `Bearer ${mmKey()}` }, send);
    } catch (e) {
      a.ms = Date.now() - t0;
      if (!sent) { // 还没发出去就出了错：退回占着的名额（因为它才停用的上限也一并解除），不算一次外发
        m.outbound -= 1; if (m.disabled === "CALL_CAP") m.disabled = "";
        a.errorClass = "NOT_SENT";
        return { a, content: "", sent };
      }
      a.errorClass = e && (e.name === "AbortError" || e.name === "TimeoutError") ? "TIMEOUT" : "NETWORK";
      m[a.errorClass === "TIMEOUT" ? "timeout" : "network"] += 1;
      return { a, content: "", sent };
    }
    a.ms = Date.now() - t0; a.httpStatus = r.status;
    let j = null;
    try { j = JSON.parse(r.text); } catch { /* 非 JSON 响应体：下面按状态码归类 */ }
    const ch = j && j.choices && j.choices[0];
    a.finishReason = (ch && ch.finish_reason) || null;
    const base = (j && j.base_resp) || {};
    if (base.status_code) a.upstreamCode = base.status_code;
    const sensitive = j && (j.input_sensitive === true || j.output_sensitive === true);
    if (r.status === 402 || base.status_code === 1008) { a.errorClass = "QUOTA_402"; m.quota402 += 1; m.disabled = "QUOTA_402"; }
    else if (r.status === 401 || r.status === 403) { a.errorClass = "AUTH"; m.auth += 1; m.disabled = "AUTH"; }
    else if (sensitive || a.finishReason === "content_filter" || base.status_code === 1026 || base.status_code === 1027) {
      a.errorClass = "REFUSED"; m.refused += 1;
      a.refusal = { inputSensitive: !!(j && j.input_sensitive), outputSensitive: !!(j && j.output_sensitive), inputType: j && j.input_sensitive_type, outputType: j && j.output_sensitive_type, upstreamMsg: s(base.status_msg, 80) };
    } else if (r.status < 200 || r.status >= 300 || base.status_code) { a.errorClass = `HTTP_${r.status}`; a.upstreamMsg = s(base.status_msg, 80); m.http += 1; }
    const content = (ch && ch.message && ch.message.content) || "";
    if (!a.errorClass && !stripThink(content)) { a.errorClass = "EMPTY"; m.empty += 1; }
    if (!a.errorClass) m.ok += 1;
    a.promptTokens = (j && j.usage && j.usage.prompt_tokens) || null; a.completionTokens = (j && j.usage && j.usage.completion_tokens) || null;
    return { a, content, sent };
  }

  async function localJudgeOnce({ messages, schema, numPredict }) {
    const t0 = Date.now();
    const a = { provider: "local", model: JUDGE_LOCAL_MODEL, httpStatus: null, finishReason: null, errorClass: null, ms: 0 };
    JSTAT.local.outbound += 1;
    let r;
    try {
      r = await postJson(`${OLLAMA}/api/chat`, { model: JUDGE_LOCAL_MODEL, messages, stream: false, format: schema, think: false, keep_alive: "30m", options: { temperature: 0, seed: 7, num_predict: numPredict, num_ctx: LLM_NUM_CTX } }, AbortSignal.timeout(LLM_TIMEOUT_MS), {}, deps.fetch);
    } catch (e) { a.ms = Date.now() - t0; a.errorClass = e && (e.name === "AbortError" || e.name === "TimeoutError") ? "TIMEOUT" : "NETWORK"; JSTAT.local.fail += 1; return { a, content: "" }; }
    a.ms = Date.now() - t0; a.httpStatus = r.status;
    let j = null;
    try { j = JSON.parse(r.text); } catch { /* 非 JSON 响应体：下面按失败记 */ }
    if (r.status !== 200 || !j) { a.errorClass = `HTTP_${r.status}`; JSTAT.local.fail += 1; return { a, content: "" }; }
    a.finishReason = j.done_reason || null; a.promptTokens = j.prompt_eval_count || null; a.completionTokens = j.eval_count || null;
    const content = (j.message && j.message.content) || "";
    if (!content.trim()) { a.errorClass = "EMPTY"; JSTAT.local.fail += 1; } else JSTAT.local.ok += 1;
    return { a, content };
  }

  // 裁判：指定云端时先过额度闸，过不了或云端出错就明确降级到本机（降级原因随结果带回）
  async function callJudge({ provider, messages, schema, numPredict, remaining = Infinity, retryNote }) {
    const out = { ok: false, provider: "local", model: JUDGE_LOCAL_MODEL, content: "", attempts: [], outbound: 0, degraded: null, promptTokens: null };
    if (provider === "minimax") {
      const guard = await minimaxGuard();
      if (guard) out.degraded = { from: "minimax", errorClass: guard, httpStatus: null };
      else {
        const { a, content, sent } = await minimaxOnce({ messages, numPredict });
        out.attempts.push(a); if (sent) out.outbound += 1;
        if (!a.errorClass) return { ...out, ok: true, provider: "minimax", model: MM.model, content, promptTokens: a.promptTokens };
        out.degraded = { from: "minimax", errorClass: a.errorClass, httpStatus: a.httpStatus, finishReason: a.finishReason, refusal: a.refusal || null };
      }
      JSTAT.minimax.degraded += 1;
      if (out.attempts.length >= remaining) return { ...out, provider: "minimax", model: MM.model };
      if (retryNote && out.attempts.length) messages = [...messages, { role:"user", content:retryNote(out.attempts.length + 1, { cls:out.degraded.errorClass }) }];
    }
    const { a, content } = await localJudgeOnce({ messages, schema, numPredict });
    a.requestHash = createHash("sha256").update(JSON.stringify(messages)).digest("hex");
    out.attempts.push(a); out.outbound += 1;
    return { ...out, ok: !a.errorClass, content, promptTokens: a.promptTokens };
  }

  // 执笔：本机流式（think:false），逐块回调
  async function writerStream({ model, messages, numPredict, temperature, onChunk, signal }) {
    let r;
    try {
      r = await fetch(`${OLLAMA}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(LLM_TIMEOUT_MS * 2)]) : AbortSignal.timeout(LLM_TIMEOUT_MS * 2),
        body: JSON.stringify({ model, messages, stream: true, think: false, keep_alive: "30m", options: { temperature, num_predict: numPredict, num_ctx: LLM_NUM_CTX } }) });
    } catch (e) { throw classifyFetchError(e, "OLLAMA_OFFLINE"); }
    if (!r.ok || !r.body) throw new LlmError("UPSTREAM_HTTP", `Ollama 返回 HTTP ${r.status}`);
    const dec = new TextDecoder();
    let buf = "", text = "", promptTokens = null, evalCount = 0, doneReason = null;
    try { for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let j; try { j = JSON.parse(line); } catch { continue; }
        const t = (j.message && j.message.content) || "";
        if (t) { text += t; onChunk(t); }
        if (j.done) { promptTokens = j.prompt_eval_count || null; evalCount = j.eval_count || 0; doneReason = j.done_reason || null; }
      }
    } } catch (e) { throw classifyFetchError(e, "OLLAMA_OFFLINE"); }
    return { text, promptTokens, evalCount, doneReason };
  }

  return { callJudge, writerStream, judgeStats, writerModel: WRITER_MODEL, parseModelJson, stripThink };
}
