// 只在连续触边处羽化。沿边双向扫描，得到每行（列）到最近截断段的距离。
// 画布内有透明留白时，只有足够长的直线才视为截断，避免误伤完整轮廓。
function edgeDistance(length, inset, alpha) {
  const distance = new Float32Array(length).fill(Infinity)
  const minRun = Math.max(4, Math.ceil(length * (inset ? 0.1 : 0.005)))
  let start = 0,
    found = false
  for (let i = 0; i <= length; i++) {
    if (i < length && alpha(i) >= 48) continue
    if (i - start >= minRun) {
      distance.fill(0, start, i)
      found = true
    }
    start = i + 1
  }
  if (!found) return null
  for (let i = 1; i < length; i++) distance[i] = Math.min(distance[i], distance[i - 1] + 1)
  for (let i = length - 2; i >= 0; i--) distance[i] = Math.min(distance[i], distance[i + 1] + 1)
  return distance
}

export function portraitEdges(w, h, alpha) {
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x] < 48) continue
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = y
    }
  }
  if (x1 < 0) return { foot: 0, feather: null }
  const left = edgeDistance(h, x0, (y) => alpha[y * w + x0])
  const right = edgeDistance(h, w - 1 - x1, (y) => alpha[y * w + x1])
  const top = edgeDistance(w, y0, (x) => alpha[y0 * w + x])
  // 横截的下摆贴框，不做淡化。完整鞋尖下的小段透明留白照旧。
  const pad = h - 1 - y1
  const foot = pad && edgeDistance(w, pad, (x) => alpha[y1 * w + x]) ? pad / h : 0
  if (!left && !right && !top) return { foot, feather: null }

  // 圆滑收住截断段两端，避免整侧淡化（例如同侧未触边的手指）。
  const radius = Math.min(w, h) * 0.12
  function feather(x, y) {
    let d = radius
    if (left && x - x0 < d) d = Math.min(d, Math.hypot(x - x0, left[y]))
    if (right && x1 - x < d) d = Math.min(d, Math.hypot(x1 - x, right[y]))
    if (top && y - y0 < d) d = Math.min(d, Math.hypot(y - y0, top[x]))
    const t = d / radius
    return t * t * (3 - 2 * t)
  }
  return { foot, feather }
}

// 遮罩只存平滑的权重，原图仍由浏览器直接绘制。查看取同一曲线乘原图 alpha。
function readPortrait(document, img) {
  const c = document.createElement('canvas')
  const w = (c.width = img.naturalWidth)
  const h = (c.height = img.naturalHeight)
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0)
  const px = g.getImageData(0, 0, w, h).data
  const alpha = new Uint8Array(w * h)
  for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3]
  const { foot, feather } = portraitEdges(w, h, alpha)
  let mask = ''
  if (feather) {
    const size = 256
    c.width = c.height = size
    const weights = g.createImageData(size, size)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        weights.data[4 * (y * size + x) + 3] =
          255 * feather(Math.round((x * (w - 1)) / (size - 1)), Math.round((y * (h - 1)) / (size - 1)))
      }
    }
    g.putImageData(weights, 0, 0)
    mask = 'url(' + c.toDataURL() + ')'
  }
  return {
    mask,
    foot,
    alpha(u, v) {
      const x = Math.min(w - 1, Math.floor(u * w)),
        y = Math.min(h - 1, Math.floor(v * h))
      return alpha[y * w + x] * (feather ? feather(x, y) : 1)
    },
  }
}

export function portraitCache(document) {
  const cache = new Map()
  return (img) => {
    const src = img.currentSrc || img.src
    if (!cache.has(src)) {
      try {
        cache.set(src, readPortrait(document, img))
      } catch {
        // lcq-allow: 浏览器禁止读像素时保留原图，查看沿用人物热区兜底
        cache.set(src, { mask: '', foot: 0, alpha: () => null })
      }
    }
    return cache.get(src)
  }
}
