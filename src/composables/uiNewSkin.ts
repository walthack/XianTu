/**
 * 新界面「图片件」换皮（方向 B 乌木鎏金，绘图 2026-11-30 交的 14 件 21 个文件）。
 * 图片不进仓库（公开仓库，和立绘、场景图同样处理）：放在站点根下的 ui-skin/ 目录，由网页服务器当静态文件发。
 * 进界面时逐个试着加载，21 个全部加载成功才换皮（给外壳加 .un-skin 和一组 --un-k* 变量，样式在 ui-new-skin.css）；
 * 缺任何一个就不换，界面保持程序画的样子，不报错。
 */
import { ref, type Ref } from 'vue';

export const UI_SKIN_DIR = 'ui-skin/';

/** CSS 变量名（去掉 --un- 前缀）→ 文件名。文件名照 work/2026-11-26-新界面图片件要求-给绘图.md 的规格表；底板不透明，本地转成 jpg 再放。 */
export const UI_SKIN_PIECES: Readonly<Record<string, string>> = {
  k1: 'frame_scene.png',
  k1b: 'frame_scene_mid.png',
  k2: 'frame_text.png',
  k3: 'btn_big.png',
  'k3-on': 'btn_big_on.png',
  'k3-dim': 'btn_big_dim.png',
  k3s: 'btn_small.png',
  'k3s-on': 'btn_small_on.png',
  'k3s-dim': 'btn_small_dim.png',
  k4: 'tag_name.png',
  k5: 'opt_row.png',
  'k5-hover': 'opt_row_hover.png',
  k6: 'bg_base.jpg',
  k7: 'bullet.png',
  'k7-on': 'bullet_on.png',
  k8: 'bar_slot.png',
  k9: 'card_small.png',
  k10: 'card_big.png',
  k11: 'slot_item.png',
  'k11-on': 'slot_item_on.png',
  k12: 'line_rule.png',
};

/** 目录网址 → 要挂到外壳上的变量表（--un-k1: url("…/frame_scene.png") …）。 */
export function uiSkinVars(baseUrl: string): Record<string, string> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return Object.fromEntries(Object.entries(UI_SKIN_PIECES).map(([key, file]) => [`--un-${key}`, `url("${base}${file}")`]));
}

function loads(url: string): Promise<boolean> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

let probing: Promise<Record<string, string> | null> | null = null;
function probe(): Promise<Record<string, string> | null> {
  if (probing) return probing;
  const base = new URL(UI_SKIN_DIR, document.baseURI).href;
  probing = Promise.all(Object.values(UI_SKIN_PIECES).map(file => loads(base + file)))
    .then(all => (all.every(Boolean) ? uiSkinVars(base) : null));
  return probing;
}

/** 外壳用：全套图片到齐后变成变量表，否则一直是 null。整个页面只探一次。 */
export function useUiNewSkin(): Ref<Record<string, string> | null> {
  const skin = ref<Record<string, string> | null>(null);
  if (typeof document !== 'undefined' && typeof Image !== 'undefined') void probe().then(vars => { skin.value = vars; });
  return skin;
}
