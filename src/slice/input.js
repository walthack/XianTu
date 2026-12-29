import { speechEdit, speechPosition } from './speechSyntax.mjs'

export function selectionOf(input) {
  return {
    text: input.value,
    start: input.selectionStart,
    end: input.selectionEnd,
    direction: input.selectionDirection,
  }
}

// 不设 maxlength，超长粘贴也要保留完整草稿。切换只编辑当前框，不发送。
export function bindInput(input, button, change, submit, controls) {
  let composing = false,
    justEnded = false,
    pending = null
  // fresh 只标记刚插入的空对，auto 跟踪手打闭符可越过的那一对，都不决定高亮。
  let fresh, auto, lastEdit, undoFrom, move
  const sync = (message) => {
    if (!controls || input.isConnected === false) return
    const sel = selectionOf(input)
    if (
      move &&
      (sel.text !== move.before.text || sel.start !== move.caret || sel.end !== move.caret)
    )
      move = null
    const { speech, warning } = speechPosition(sel)
    controls.speech.setAttribute('aria-pressed', String(speech))
    controls.deed.setAttribute('aria-pressed', String(!speech))
    controls.hint.textContent = message || warning
    controls.remember(sel)
  }
  const restore = (sel) => {
    input.focus()
    input.setSelectionRange(sel.start, sel.end, sel.direction)
  }
  const changed = () => {
    change()
    sync()
  }

  // Chrome 的 setRangeText 不进原生撤销栈。用独立编辑事务保留前后普通打字的
  // 撤销顺序，重新聚焦隔开相邻键入。无编辑命令时只接管本次替换的撤销。
  function replace(before, edit) {
    const { start, end, insert, caret } = edit
    const doc = input.ownerDocument
    const previous = { ...before, fresh, auto }
    let native = false
    if (controls && doc?.execCommand) {
      input.blur()
      input.focus()
      input.setSelectionRange(start, end, before.direction)
      native = doc.execCommand(insert ? 'insertText' : 'delete', false, insert)
      input.blur()
      input.focus()
    }
    if (!native) {
      if (controls) input.focus()
      input.setRangeText(insert, start, end, 'end')
    }
    input.setSelectionRange?.(caret, caret)
    lastEdit = { native, before: previous, after: selectionOf(input) }
    fresh = start === end ? edit.auto : undefined
    auto = edit.auto
    changed()
  }
  function toggle(toSpeech) {
    if (composing || justEnded) {
      pending = toSpeech
      return
    }
    const before = selectionOf(input)
    const edit = speechEdit(before, toSpeech, fresh)
    if (edit.insert !== undefined) return replace(before, edit)
    restore(before)
    if (edit.caret !== undefined && (edit.caret !== before.start || edit.caret !== before.end)) {
      input.setSelectionRange(edit.caret, edit.caret)
      move = { before, caret: edit.caret }
    }
    sync(edit.hint)
  }
  if (controls) {
    for (const b of [controls.speech, controls.deed]) {
      b.onmousedown = (event) => event.preventDefault()
      b.onclick = () => toggle(b === controls.speech)
    }
    for (const name of ['selectionchange', 'select', 'keyup', 'mouseup', 'focus'])
      input.addEventListener(name, () => {
        if (!composing) sync()
      })
    sync()
  }
  input.onbeforeinput = (event) => {
    undoFrom = event.inputType === 'historyUndo' ? input.value : null
    if (composing || event.isComposing || auto == null) return
    const sel = selectionOf(input)
    const { inside } = speechPosition(sel)
    if (sel.start <= auto || inside?.start !== auto || sel.end >= inside.end) auto = undefined
    if (auto == null || event.inputType !== 'insertText' || event.data !== '」') return
    if (sel.start === sel.end && inside?.start === auto && sel.end === inside.end - 1) {
      event.preventDefault()
      input.setSelectionRange(inside.end, inside.end)
      sync()
    }
  }
  function undoSwitch() {
    const { before } = lastEdit
    lastEdit = null
    fresh = before.fresh
    auto = before.auto
    restore(before)
    changed()
  }
  input.oninput = (event) => {
    move = null
    // 原生删除空对的撤销选中整对，按快照还原到原来的中间位置。
    if (
      event?.inputType === 'historyUndo' &&
      lastEdit?.native &&
      undoFrom === lastEdit.after.text &&
      input.value === lastEdit.before.text
    )
      return undoSwitch()
    fresh = undefined
    if (auto != null && input.value[auto] !== '「') auto = undefined
    changed()
  }
  input.addEventListener('compositionstart', () => {
    composing = true
  })
  input.addEventListener('compositionend', () => {
    composing = false
    justEnded = true
    setTimeout(() => {
      justEnded = false
      if (composing || input.isConnected === false) return
      const intent = pending
      pending = null
      if (intent != null) toggle(intent)
      else sync()
    }, 0)
    changed()
  })
  input.onpaste = (event) => {
    if (!event.clipboardData || composing) return
    event.preventDefault()
    const insert = event.clipboardData.getData('text/plain').replace(/\r\n?|\n/g, ' ')
    const before = selectionOf(input)
    if (insert) replace(before, { ...before, insert, caret: before.start + insert.length })
  }
  input.onkeydown = (event) => {
    if (composing || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.shiftKey && !event.repeat && !justEnded) submit()
    } else if (event.key === 'F2' && controls && controls.shortcut !== false && input.ownerDocument.activeElement === input) {
      event.preventDefault()
      if (!justEnded && !event.repeat) toggle(!speechPosition(selectionOf(input)).speech)
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key === 'z') {
      // 仅移动光标没有原生历史。后续移动或打字已取消这一步，不截走普通撤销。
      if (
        move &&
        move.before.text === input.value &&
        move.caret === input.selectionStart &&
        move.caret === input.selectionEnd
      ) {
        event.preventDefault()
        restore(move.before)
        move = null
        sync()
      } else if (lastEdit && !lastEdit.native && lastEdit.after.text === input.value) {
        event.preventDefault()
        input.value = lastEdit.before.text
        undoSwitch()
      }
    }
  }
  button.onclick = () => {
    if (!composing && !justEnded) submit()
  }
}
