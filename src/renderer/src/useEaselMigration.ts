import { useEffect, useRef } from 'react'
import type { AppViewSnapshot } from '../../shared/types'
import {
  CASE_MIGRATION_BACKUP_KEY,
  CASE_MIGRATION_FLAG,
  ensureCaseFilesHub,
  planEaselMigration
} from '../../shared/caseFiles'
import { saveLegacyEaselBackupIdb } from './caseFilesAssets'

/**
 * One-time, idempotent migration of legacy Easel records (pre-Case-Files
 * `items[]` shape) into Case Files hubs (schemaVersion 2).
 *
 * 1. Only runs while the localStorage flag `lenore_easel_migrated_v1` is unset
 *    and the snapshot still contains legacy records.
 * 2. Before touching anything, the raw legacy records are copied verbatim to
 *    `lenore_easel_backup_v1` (localStorage, or the IndexedDB `meta` store when
 *    localStorage is full). If no backup can be written, migration is skipped
 *    and retried on a later launch, so nothing is rewritten without a backup.
 * 3. Each legacy record is rewritten as a hub in place through the existing
 *    `updateEasel` channel (same id, same Space, same tab). Main re-normalizes
 *    and broadcasts the migrated hub.
 * 4. The flag is set last; records whose write failed are retried next launch.
 *
 * The backup key is intentionally kept after migration for recovery.
 */
function hasMigratedFlag(): boolean {
  try {
    return window.localStorage.getItem(CASE_MIGRATION_FLAG) === '1'
  } catch {
    return false
  }
}

function setMigratedFlag(): void {
  try {
    window.localStorage.setItem(CASE_MIGRATION_FLAG, '1')
  } catch {
    // localStorage unavailable: the migration stays idempotent anyway because
    // migrated records no longer look legacy.
  }
}

async function backupLegacyRecords(records: unknown[]): Promise<boolean> {
  try {
    if (window.localStorage.getItem(CASE_MIGRATION_BACKUP_KEY)) return true
  } catch {
    // fall through to writing the backup
  }
  const payload = JSON.stringify({ savedAt: Date.now(), easels: records })
  try {
    window.localStorage.setItem(CASE_MIGRATION_BACKUP_KEY, payload)
    return true
  } catch {
    // QuotaExceededError or storage disabled: keep a copy in IndexedDB.
    return saveLegacyEaselBackupIdb(records).catch(() => false)
  }
}

export function useEaselMigration(snapshot: AppViewSnapshot | null): void {
  const startedRef = useRef(false)

  useEffect(() => {
    if (!snapshot || startedRef.current) return
    if (hasMigratedFlag()) return
    if (typeof window.lenore?.updateEasel !== 'function') return

    const { legacyIds } = planEaselMigration(snapshot.easels)
    if (legacyIds.length === 0) return

    startedRef.current = true
    const legacyIdsSet = new Set(legacyIds)
    const legacyRecords = snapshot.easels.filter((e) => legacyIdsSet.has(e.id))

    void (async () => {
      const backedUp = await backupLegacyRecords(legacyRecords)
      if (!backedUp) {
        // No backup, no rewrite: try again on a later snapshot / launch.
        startedRef.current = false
        return
      }
      let allAccepted = true
      for (const record of legacyRecords) {
        try {
          const hub = ensureCaseFilesHub(record)
          window.lenore.updateEasel(hub)
        } catch {
          allAccepted = false
        }
      }
      if (allAccepted) setMigratedFlag()
      else startedRef.current = false
    })()
  }, [snapshot])
}
