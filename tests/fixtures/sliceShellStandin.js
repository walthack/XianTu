// 切片测试用的替身壳：只保留外置壳里与「进场、发请求、行动、确认与撤回、换幕」有关的调用路径，写法与锚点同外置壳，不画界面、不带任何数据。
// 外置壳本身不入仓库；tests/sliceShellRace.test.mjs 默认用这份替身跑交错用例，给了 SLICE_COMPAT_ROOT 时再用锁定的外置壳各跑一遍。
/* eslint-disable @typescript-eslint/no-unused-vars -- enter、act、resolve、nextStage 由测试在闭包末尾引出 */
(function () {
  "use strict";
  const store = window.__SL_BOOT.loadStore("standin");
  store.saves = store.saves || {}; store.judge = store.judge || "local";
  const st = { mode: "map", sceneId: null, view: null, busy: "", card: null, lastInput: "", draft: "", banner: "", stream: null, es: null, picks: {}, verb: null, page: 0 };
  const render = () => {}, refocus = () => {}, focusInput = () => {}, judgeBanner = () => {}, toast = (text) => { st.toast = text; };

  async function api(path, body) {
    try {
      const r = await fetch(`./api/v7/${path}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
      const j = await r.json();
      return j && typeof j === "object" ? window.__SL_BOOT.seen(path, j) : { ok: false, message: "代理返回异常" };
    } catch { return { ok: false, code: "PROXY_UNREACHABLE", message: "连不上切片服务" }; }
  }
  function setMode(mode) {
    st.mode = mode;
  }
  async function enter(sceneId, fresh) {
    if (st.busy) return;
    if (st.es) { st.es.close(); st.es = null; }
    let v = null;
    if (!fresh && store.saves[sceneId]) { const r = await api(`view?save=${store.saves[sceneId]}`); if (r.ok) v = r.view; else { toast("这一场的存档暂时读不到，没有另开新档。请再试一次。"); return; } }
    if (!v) { const r = await api("open", { scene: sceneId }); if (!r.ok) { toast(r.message || "开场失败"); return; } v = r.view; store.saves[sceneId] = r.save; }
    Object.assign(st, { sceneId, view: v, card: v.pending || null, picks: {}, busy: "", banner: "", stream: null, draft: "", lastInput: "", verb: null, page: 0 });
    setMode("scene");
  }
  async function act(raw, shown, target) {
    const text = String(raw || "").trim(), draft = shown || text;
    if (!text || st.busy || st.card || !st.view) return;
    st.draft = ""; st.banner = ""; st.lastInput = draft; st.busy = "裁判正在读你的原话…"; render();
    const r = await api("act", { save: st.view.save, text, judge: store.judge, alwaysCard: store.rollCard !== false, ...(target ? { target } : {}) });
    st.busy = "";
    if (r.view) st.view = r.view;
    judgeBanner(r.judge);
    if (!r.ok) { st.banner = r.message || "这一步没有成功，请再试。"; st.draft = draft; render(); return; }
    if (r.kind === "card") { st.card = r.card; st.picks = {}; render(); return; }
    if (r.kind === "result") startStream(r.actionId);
    render(); refocus();
  }
  async function resolve(choice, forceRoll) {
    const c = st.card; if (!c || st.busy) return;
    const confirms = {}; for (const x of c.confirms) confirms[x.id] = st.picks[x.id] !== false;
    if (choice === "roll") { st.busy = "落账中…"; render(); }
    const r = await api("resolve", { save: st.view.save, actionId: c.actionId, choice, confirms, ...(forceRoll ? { forceRoll } : {}) });
    st.busy = ""; st.card = null;
    if (r.view) st.view = r.view;
    if (!r.ok) { st.banner = r.message || "这张卡已失效。"; render(); return; }
    if (r.kind === "revised") { st.draft = st.lastInput || r.text || ""; st.verb = "act"; render(); focusInput(); return; }
    if (r.kind === "result") startStream(r.actionId);
    render(); refocus();
  }
  function startStream(actionId) {
    if (st.es) st.es.close();
    st.stream = { actionId, text: "", done: false };
    st.es = new EventSource(`./api/v7/stream?save=${st.view.save}&action=${actionId}`);
  }
  async function nextStage() {
    if (st.busy || st.card) return;
    st.verb = null; st.lastInput = ""; st.draft = ""; st.busy = "时辰推移…"; render();
    const r = await api("stage", { save: st.view.save });
    st.busy = ""; if (r.view) st.view = r.view;
    if (!r.ok) st.banner = r.message || "眼下还不能往后走"; else { st.page = 0; }
    render();
  }
})();
