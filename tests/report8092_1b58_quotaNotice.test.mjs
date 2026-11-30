// REPORT-8092-1b587f36 P2：主模型返回 402（额度不足）时，局内提示成了「AI响应格式不正确」。
// AIBS 的旧返回协议会吞掉异常、回一个占位响应，界面只能靠 captureAIResponseError 拿回真实原因；原先只回传审核拦截一类。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const A = await loadTs('../src/services/apiErrorMessage.ts');
const capture = raw => A.captureAIResponseError(async () => { A.toUserFacingAIError(raw); return { text: '（AI生成失败）' }; });

test('密钥、额度、权限三类错误回传给当前回合，提示如实写原因', async () => {
  const quota = await capture(Object.assign(new Error('API错误 402: Payment Required'), { status: 402 }));
  assert.match(quota.error.message, /额度或账户余额不足/);
  const quotaByText = await capture(new Error('insufficient_quota: You exceeded your current quota'));
  assert.match(quotaByText.error.message, /额度或账户余额不足/);
  assert.match((await capture(Object.assign(new Error('Unauthorized'), { status: 401 }))).error.message, /密钥无效或已过期/);
  assert.match((await capture(Object.assign(new Error('Forbidden'), { status: 403 }))).error.message, /拒绝访问（403）/);
});

test('会自动重试的那几类（429、5xx、断网）和普通错误不回传，不沿用上一回合的错误', async () => {
  for (const raw of [Object.assign(new Error('Too Many Requests'), { status: 429 }), Object.assign(new Error('Bad Gateway'), { status: 502 }), Object.assign(new Error('fetch failed'), { kind: 'network' }), new Error('随便一条')]) {
    assert.equal((await capture(raw)).error, undefined, raw.message);
  }
  await capture(Object.assign(new Error('Payment Required'), { status: 402 }));
  assert.equal((await A.captureAIResponseError(async () => ({ text: 'ok' }))).error, undefined);
});

test('界面接线：结构校验没过时先用回传的原因，没有才说格式不正确', () => {
  const panel = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const at = panel.indexOf('if (captured.error) { noteTurnFailure(captured.error.message); aiResponse = null; return; }');
  assert.ok(at > 0 && at < panel.indexOf("noteTurnFailure('AI响应格式不正确，已保留你的输入，可手动重试。')"));
});
