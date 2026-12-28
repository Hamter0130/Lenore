import './vaultAuth.css'
import type {
  VaultAuthMode,
  VaultAuthResult,
  VaultAuthStatus
} from '@shared/vaultAuth'
import { messageForVaultAuthError } from './vaultErrors'

/**
 * Renderer for the dedicated password-manager auth window (phase 1 skeleton).
 *
 * Security notes:
 *  - this document only talks to `window.vaultAuth` (minimal auth preload);
 *  - master-password field values are read into local variables and cleared
 *    from the DOM immediately on submit; they are never stored, logged or
 *    kept in global state;
 *  - nothing is persisted in web storage or indexed database APIs.
 */

// Presentational skin passed by main (?skin=journal); default chrome otherwise.
if (new URLSearchParams(window.location.search).get('skin') === 'journal') {
  document.documentElement.dataset.uiSkin = 'journal'
}

const MODES: readonly VaultAuthMode[] = ['create', 'unlock', 'change', 'restore', 'import', 'delete-all']

const MODE_COPY: Record<VaultAuthMode, { title: string; subtitle: string; submit: string }> = {
  create: {
    title: 'Create your vault',
    subtitle: 'Choose a master password. Lenore cannot recover it if you forget it.',
    submit: 'Create vault'
  },
  unlock: {
    title: 'Unlock your vault',
    subtitle: 'Enter your master password to unlock saved passwords.',
    submit: 'Unlock'
  },
  change: {
    title: 'Change master password',
    subtitle: 'Enter your current password, then choose a new one.',
    submit: 'Change password'
  },
  restore: {
    title: 'Restore from backup',
    subtitle: 'Enter the master password for the last encrypted backup.',
    submit: 'Restore backup'
  },
  import: {
    title: 'Import encrypted vault',
    subtitle: 'Choose an encrypted .lenorevault file and enter its master password.',
    submit: 'Import vault'
  },
  'delete-all': {
    title: 'Delete all saved logins?',
    subtitle: 'Enter your master password to permanently remove every saved login.',
    submit: 'Delete all logins'
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function modeFromQuery(): VaultAuthMode {
  const raw = new URLSearchParams(window.location.search).get('mode')
  return raw && (MODES as readonly string[]).includes(raw) ? (raw as VaultAuthMode) : 'unlock'
}

function passwordField(labelText: string, placeholder: string): { wrap: HTMLElement; input: HTMLInputElement } {
  const wrap = el('label', 'field-wrap')
  wrap.appendChild(el('span', 'field-label', labelText))
  const input = el('input', 'field')
  input.type = 'password'
  input.autocomplete = 'off'
  input.spellcheck = false
  input.autocapitalize = 'off'
  input.placeholder = placeholder
  wrap.appendChild(input)
  return { wrap, input }
}

function readAndClear(...inputs: HTMLInputElement[]): string[] {
  const values = inputs.map((input) => input.value)
  for (const input of inputs) input.value = ''
  return values
}

function render(root: HTMLElement, mode: VaultAuthMode, hasBackup: boolean): void {
  const copy = MODE_COPY[mode]
  root.replaceChildren()

  const shell = el('div', 'auth-shell')

  const titlebar = el('div', 'titlebar')
  titlebar.appendChild(el('span', 'titlebar-title', 'Lenore Passwords'))
  const closeBtn = el('button', 'titlebar-close', '×')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', 'Close')
  closeBtn.addEventListener('click', () => void cancel())
  titlebar.appendChild(closeBtn)
  shell.appendChild(titlebar)

  const body = el('div', 'auth-body')
  body.appendChild(el('h1', 'auth-title', copy.title))
  body.appendChild(el('p', 'auth-subtitle', copy.subtitle))

  const form = el('form', 'auth-form')
  form.noValidate = true

  const fields: {
    current?: HTMLInputElement
    next?: HTMLInputElement
    confirm?: HTMLInputElement
    unlock?: HTMLInputElement
    importPassword?: HTMLInputElement
    deleteAllPassword?: HTMLInputElement
  } = {}

  if (mode === 'create') {
    const first = passwordField('Master password', 'At least 12 characters')
    const second = passwordField('Confirm master password', 'Type it again')
    fields.next = first.input
    fields.confirm = second.input
    form.append(first.wrap, second.wrap)
  } else if (mode === 'unlock') {
    const only = passwordField('Master password', 'Enter your master password')
    fields.unlock = only.input
    form.append(only.wrap)
  } else if (mode === 'change') {
    body.appendChild(
      el(
        'p',
        'auth-note',
        'The encrypted backup is re-created under your new password. Older exported vault files still use the password they were exported with.'
      )
    )
    const current = passwordField('Current master password', 'Current password')
    const next = passwordField('New master password', 'At least 12 characters')
    const confirm = passwordField('Confirm new master password', 'Type it again')
    fields.current = current.input
    fields.next = next.input
    fields.confirm = confirm.input
    form.append(current.wrap, next.wrap, confirm.wrap)
  } else if (mode === 'restore') {
    const only = passwordField('Backup master password', 'Password for the encrypted backup')
    fields.unlock = only.input
    form.append(only.wrap)
    body.appendChild(
      el(
        'p',
        'auth-note',
        hasBackup
          ? 'An encrypted backup was found on this device. Restoring replaces the active vault with that backup.'
          : 'No encrypted backup was found on this device.'
      )
    )
  } else if (mode === 'delete-all') {
    body.appendChild(
      el(
        'p',
        'auth-note',
        'A separate timestamped encrypted backup of the current vault is kept in the vault folder before anything is deleted. Restore it later with Import encrypted vault and this master password.'
      )
    )
    const only = passwordField('Master password', 'Enter your master password')
    fields.deleteAllPassword = only.input
    form.append(only.wrap)
  } else if (mode === 'import') {
    const pickRow = el('div', 'pick-row')
    const pickBtn = el('button', 'btn-secondary', 'Choose encrypted file…')
    pickBtn.type = 'button'
    const fileName = el('span', 'pick-name', 'No file chosen')
    pickBtn.addEventListener('click', () => {
      void (async () => {
        setBusy(true)
        try {
          const picked = await window.vaultAuth.pickImportFile()
          if (picked.ok) {
            fileName.textContent = picked.picked && picked.fileName ? picked.fileName : 'No file chosen'
          } else {
            showMessage(messageForVaultAuthError(picked.error), true)
          }
        } catch {
          showMessage('Could not open the file picker.', true)
        } finally {
          setBusy(false)
        }
      })()
    })
    pickRow.append(pickBtn, fileName)
    const only = passwordField('File master password', 'Password for the encrypted file')
    fields.importPassword = only.input
    form.append(pickRow, only.wrap)
    body.appendChild(
      el(
        'p',
        'auth-note',
        'If a vault already exists you will be asked to confirm. Lenore keeps timestamped copies of the current vault and its backup and never deletes either before replacing the active vault.'
      )
    )
  }

  const submitBtn = el('button', 'btn-primary', copy.submit)
  submitBtn.type = 'submit'
  const cancelBtn = el('button', 'btn-secondary', 'Cancel')
  cancelBtn.type = 'button'
  cancelBtn.addEventListener('click', () => void cancel())
  const actions = el('div', 'auth-actions')
  actions.append(submitBtn, cancelBtn)
  form.appendChild(actions)

  const message = el('p', 'auth-message')
  message.setAttribute('role', 'status')
  message.setAttribute('aria-live', 'polite')

  // Explicit replacement confirmation for import over an existing, locked or
  // damaged vault. The master password is never kept after the request ends;
  // it only stays in a local variable while this prompt is open.
  let resolveConfirm: ((confirmed: boolean) => void) | null = null
  const confirmBox = el('div', 'auth-confirm')
  const confirmText = el('p', 'auth-confirm-text')
  const confirmReplace = el('button', 'btn-primary', 'Replace vault')
  confirmReplace.type = 'button'
  const confirmKeep = el('button', 'btn-secondary', 'Keep current vault')
  confirmKeep.type = 'button'
  const confirmActions = el('div', 'auth-actions')
  confirmActions.append(confirmReplace, confirmKeep)
  confirmBox.append(confirmText, confirmActions)
  confirmBox.hidden = true
  const askConfirm = (code: 'confirmation-required' | 'current-vault-damaged'): Promise<boolean> => {
    confirmText.textContent =
      code === 'current-vault-damaged'
        ? 'The current vault is locked or damaged and could not be authenticated. Lenore will keep timestamped copies of the current vault and its backup before replacing anything, and will never delete either. Replace the active vault with the imported file?'
        : 'An existing vault was found. A timestamped copy of the current vault will be kept and the existing backup will not be changed or deleted. Replace the active vault with the imported file?'
    confirmBox.hidden = false
    // Focus the safe choice so a stray Enter does not replace the vault.
    confirmKeep.focus()
    return new Promise<boolean>((resolve) => {
      resolveConfirm = resolve
    })
  }
  const finishConfirm = (confirmed: boolean): void => {
    confirmBox.hidden = true
    const resolve = resolveConfirm
    resolveConfirm = null
    resolve?.(confirmed)
  }
  confirmReplace.addEventListener('click', () => finishConfirm(true))
  confirmKeep.addEventListener('click', () => finishConfirm(false))

  body.appendChild(form)
  body.appendChild(confirmBox)
  body.appendChild(message)
  // Inner column lets short modes sit vertically centred in the fixed-size
  // dialog while tall modes (change password) still scroll from the top.
  const inner = el('div', 'auth-inner')
  inner.append(...Array.from(body.childNodes))
  body.appendChild(inner)
  shell.appendChild(body)
  root.appendChild(shell)

  const controls = Array.from(form.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button'))

  function setBusy(busy: boolean): void {
    for (const control of controls) control.disabled = busy
    shell.classList.toggle('is-busy', busy)
  }

  function showMessage(text: string, isError: boolean): void {
    message.textContent = text
    message.classList.toggle('is-error', isError)
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault()
    void (async () => {
      let result: VaultAuthResult | null = null
      let importSecret = ''
      setBusy(true)
      try {
        if (mode === 'create') {
          const [password, confirm] = readAndClear(fields.next!, fields.confirm!)
          if (password.length < 12) {
            showMessage('Master password must be at least 12 characters.', true)
            return
          }
          if (password !== confirm) {
            showMessage('The passwords do not match.', true)
            return
          }
          result = await window.vaultAuth.create(password)
        } else if (mode === 'unlock') {
          const [password] = readAndClear(fields.unlock!)
          result = await window.vaultAuth.unlock(password)
        } else if (mode === 'change') {
          const [current, next, confirm] = readAndClear(fields.current!, fields.next!, fields.confirm!)
          if (next.length < 12) {
            showMessage('New master password must be at least 12 characters.', true)
            return
          }
          if (next !== confirm) {
            showMessage('The new passwords do not match.', true)
            return
          }
          result = await window.vaultAuth.changeMaster(current, next)
        } else if (mode === 'restore') {
          const [password] = readAndClear(fields.unlock!)
          result = await window.vaultAuth.restoreBackup(password)
        } else if (mode === 'delete-all') {
          const [password] = readAndClear(fields.deleteAllPassword!)
          result = await window.vaultAuth.deleteAll(password)
        } else {
          ;[importSecret] = readAndClear(fields.importPassword!)
          result = await window.vaultAuth.importFile(importSecret)
          if (
            !result.ok &&
            (result.error === 'confirmation-required' || result.error === 'current-vault-damaged')
          ) {
            const confirmed = await askConfirm(result.error)
            if (!confirmed) {
              importSecret = ''
              showMessage('Import cancelled. Nothing was changed.', false)
              return
            }
            result = await window.vaultAuth.importFile(importSecret, {
              confirmReplace: true,
              allowDamagedCurrent: true
            })
          }
          importSecret = ''
        }
        if (result && !result.ok) showMessage(messageForVaultAuthError(result.error), true)
        else if (result && result.ok) showMessage('Done.', false)
      } catch {
        importSecret = ''
        showMessage('Something went wrong. Nothing was changed.', true)
      } finally {
        importSecret = ''
        setBusy(false)
      }
    })()
  })
}

async function cancel(): Promise<void> {
  try {
    await window.vaultAuth.cancel()
  } catch {
    // window may already be closing
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    void cancel()
  }
})

async function init(): Promise<void> {
  const root = document.getElementById('vault-auth-root')
  if (!root) return
  let status: VaultAuthStatus | null = null
  try {
    status = await window.vaultAuth.status()
  } catch {
    status = null
  }
  const mode = status?.mode ?? modeFromQuery()
  render(root, mode, status?.hasBackup === true)
}

void init()
