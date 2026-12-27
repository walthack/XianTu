// 不设 maxlength，超长粘贴也要保留完整草稿。选词回车可能晚于 compositionend。
export function bindInput(input, button, change, submit) {
  let composing = false,
    justEnded = false
  input.oninput = change
  input.addEventListener('compositionstart', () => {
    composing = true
  })
  input.addEventListener('compositionend', () => {
    composing = false
    justEnded = true
    setTimeout(() => {
      justEnded = false
    }, 0)
    change()
  })
  input.onpaste = (event) => {
    if (!event.clipboardData) return
    event.preventDefault()
    const text = event.clipboardData.getData('text/plain').replace(/\r\n?|\n/g, ' ')
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
    change()
  }
  input.onkeydown = (event) => {
    if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    if (!event.shiftKey && !event.repeat && !justEnded) submit()
  }
  button.onclick = () => {
    if (!composing) submit()
  }
}
