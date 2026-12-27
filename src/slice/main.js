import { watch } from 'vue'
import { useUiNewSkin } from '../composables/uiNewSkin.ts'
import { bootMain, NEW_KEY, OLD_KEY } from './api.js'
import { createShell } from './shell.js'

const shell = document.getElementById('shell')
watch(useUiNewSkin(), (vars) => {
  if (!vars) return
  for (const [key, value] of Object.entries(vars)) shell.style.setProperty(key, value)
  shell.classList.add('un-skin')
})

bootMain(window, { NEW_KEY, OLD_KEY }, (boot) => createShell(window, boot).start())
