// 共识 §3.2。只标记定界符，不判断说话人或行为。偏移为 UTF-16 [start, end)，
// 可直接用于 slice 和输入框选区。quotes 含定界符，segments 只指向原文内容。
const pairs = new Map([
  ['「', '」'],
  ['『', '』'],
  ['“', '”'],
])
const closers = new Set(pairs.values())

export function scanSpeechSyntax(input) {
  const quotes = []
  const stack = []
  let lastContent = -1
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    if (pairs.has(ch)) {
      const quote = { start: i, end: input.length, depth: stack.length, status: 'unclosed' }
      quotes.push(quote)
      stack.push({ quote, invalid: false })
    } else if (closers.has(ch)) {
      const frame = stack.pop()
      if (!frame) {
        quotes.push({ start: i, end: i + 1, depth: 0, status: 'unexpected' })
        continue
      }
      const { quote } = frame
      quote.end = i + 1
      // 错闭符只消耗最近一层，不跨层配对。外层即使闭合也不能掩盖内部错配。
      if (pairs.get(input[quote.start]) !== ch) quote.status = 'mismatched'
      else if (frame.invalid) quote.status = 'invalid'
      else quote.status = lastContent > quote.start ? 'closed' : 'empty'
      if (stack.length && (quote.status === 'mismatched' || quote.status === 'invalid')) {
        stack.at(-1).invalid = true
      }
    } else if (ch.trim()) {
      lastContent = i
    }
  }

  // 按开符顺序选择最外层完整引文。歧义部分留作未标记文字，仍保留其中配对正确的段。
  const segments = []
  let cursor = 0
  for (const { start, end, status } of quotes) {
    if (start < cursor || (status !== 'closed' && status !== 'empty')) continue
    if (start > cursor) segments.push({ start: cursor, end: start, quoted: false })
    if (status === 'closed') segments.push({ start: start + 1, end: end - 1, quoted: true })
    cursor = end
  }
  if (cursor < input.length) segments.push({ start: cursor, end: input.length, quoted: false })
  return { quotes, segments }
}

// 只用于完整引文的缺省朗读。无字的引文保留为停顿，不能用它判断整句是否有意义。
export const hasVoice = (text) => /[\p{L}\p{N}]/u.test(text)
