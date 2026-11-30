// 新界面图片件换皮（方向 B）：图片不进仓库，放在站点 ui-skin/ 下；全套加载成功才给外壳挂 .un-skin 和变量，否则保持原样。
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const S = await loadTs('../src/composables/uiNewSkin.ts');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('变量表：21 个文件，一个文件一个 --un-k* 变量，目录带不带斜杠都行', () => {
  const vars = S.uiSkinVars('http://h/ui-skin');
  assert.equal(Object.keys(vars).length, 21);
  assert.equal(vars['--un-k1'], 'url("http://h/ui-skin/frame_scene.png")');
  assert.equal(vars['--un-k6'], 'url("http://h/ui-skin/bg_base.jpg")');
  assert.deepEqual(S.uiSkinVars('http://h/ui-skin/'), vars);
  assert.equal(new Set(Object.values(S.UI_SKIN_PIECES)).size, 21);
});

test('样式里用到的图片变量都在变量表里；规则全挂在 .ui-new.un-skin 下，不带图片时不生效', () => {
  const css = read('src/styles/ui-new-skin.css');
  const used = new Set([...css.matchAll(/var\((--un-k\d+[a-z-]*)\)/g)].map(m => m[1]).filter(name => name !== '--un-k1-bar'));
  const known = new Set(Object.keys(S.uiSkinVars('x')));
  assert.deepEqual([...used].filter(name => !known.has(name)), []);
  assert.deepEqual([...known].filter(name => !used.has(name)), [], '每个文件都用上了');
  const selectors = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map(block => block.split('{')[0].trim()).filter(Boolean);
  for (const selector of selectors) for (const one of selector.split(',')) assert.match(one.trim(), /^\.ui-new\.un-skin/, one);
});

test('外壳接线：有变量表才加 .un-skin；图片文件不在仓库里', () => {
  const shell = read('src/components/uiNew/UiNewShell.vue');
  assert.match(shell, /:style="uiNewSkin \|\| undefined" :class="\[uiNewSkin \? 'un-skin' : ''/);
  assert.match(shell, /const uiNewSkin = useUiNewSkin\(\);/);
  assert.equal(existsSync(new URL('../src/assets/ui', import.meta.url)), false);
});
