import { contextBridge, ipcRenderer } from 'electron'
import type {
  VaultAuthResult,
  VaultAuthStatus,
  VaultDeleteAllAuthResult,
  VaultImportPickResult
} from '../shared/vaultAuth'

/**
 * Minimal preload for the dedicated password-manager auth window ONLY.
 * Exposes `window.vaultAuth` and nothing else — no `window.lenore` bridge,
 * no snapshot/settings/tabs/clipboard/autofill methods, no vault listing, and
 * no channel that could read stored passwords. The main process enforces the
 * same separation with sender role `vault-auth` (src/main/ipcPolicies.ts).
 *
 * Master-password values passed to these methods go straight to main over the
 * `vault-auth:*` channels; this preload never stores, logs or relays them.
 */
export const vaultAuthApi = {
  /** Current mode + vault presence flags (no secrets). */
  status: (): Promise<VaultAuthStatus> => ipcRenderer.invoke('vault-auth:status'),
  /** Create a new vault with the provided master password. */
  create: (password: string): Promise<VaultAuthResult> =>
    ipcRenderer.invoke('vault-auth:create', { password }),
  /** Unlock the existing vault. */
  unlock: (password: string): Promise<VaultAuthResult> =>
    ipcRenderer.invoke('vault-auth:unlock', { password }),
  /** Change the master password (current + new). */
  changeMaster: (current: string, next: string): Promise<VaultAuthResult> =>
    ipcRenderer.invoke('vault-auth:change-master', { current, next }),
  /** Restore the primary from the encrypted backup. */
  restoreBackup: (password: string): Promise<VaultAuthResult> =>
    ipcRenderer.invoke('vault-auth:restore-backup', { password }),
  /**
   * Verify the master password in main and delete every saved login. Main
   * writes a separate timestamped encrypted backup before replacing the
   * primary; normal saves never overwrite that backup.
   */
  deleteAll: (password: string): Promise<VaultDeleteAllAuthResult> =>
    ipcRenderer.invoke('vault-auth:delete-all', { password }),
  /** Choose an encrypted vault file to import; returns only its display name. */
  pickImportFile: (): Promise<VaultImportPickResult> =>
    ipcRenderer.invoke('vault-auth:pick-import-file'),
  /**
   * Import the chosen encrypted vault (password unlocks the imported file).
   * Replacing an existing unlocked vault requires confirmReplace. Replacing a
   * locked or damaged current vault that cannot be authenticated requires both
   * confirmReplace and allowDamagedCurrent; main keeps timestamped copies of
   * the current primary and backup and never deletes either.
   */
  importFile: (
    password: string,
    options?: { confirmReplace?: boolean; allowDamagedCurrent?: boolean }
  ): Promise<VaultAuthResult> =>
    ipcRenderer.invoke('vault-auth:import-file', {
      password,
      confirmReplace: options?.confirmReplace === true,
      allowDamagedCurrent: options?.allowDamagedCurrent === true
    }),
  /** Cancel and close the auth window. */
  cancel: (): Promise<void> => ipcRenderer.invoke('vault-auth:cancel')
}

contextBridge.exposeInMainWorld('vaultAuth', vaultAuthApi)
