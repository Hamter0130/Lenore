/**
 * Case Files binary asset storage.
 *
 * Uploaded images and PDFs are kept as Blobs in IndexedDB (`lenore-case-files`)
 * so the hub in store.json only carries small metadata (assetId / assetName /
 * assetMime). The same database holds a fallback copy of the legacy Easel
 * backup when localStorage is full.
 *
 * Every entry point is defensive: IndexedDB may be unavailable or the quota may
 * be exhausted (QuotaExceededError), in which case callers fall back to an
 * inline image data URL or surface a notice instead of losing data.
 */
import { CASE_MIGRATION_BACKUP_KEY } from '../../shared/caseFiles'

const DB_NAME = 'lenore-case-files'
const DB_VERSION = 1
const ASSET_STORE = 'assets'
const META_STORE = 'meta'

/** Upload guards (the UI checks these before reading the file). */
export const CASE_ASSET_LIMITS = {
  imageBytes: 25 * 1024 * 1024,
  pdfBytes: 40 * 1024 * 1024
} as const

export const CASE_ASSET_MIMES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon'
] as const

export interface CaseAssetRecord {
  id: string
  blob: Blob
  name: string
  mime: string
  size: number
  updatedAt: number
}

interface CaseMetaRecord {
  key: string
  value: unknown
  savedAt: number
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    let settled = false
    const done = (db: IDBDatabase | null): void => {
      if (settled) return
      settled = true
      resolve(db)
    }
    let req: IDBOpenDBRequest
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION)
    } catch {
      done(null)
      return
    }
    req.onupgradeneeded = () => {
      const db = req.result
      try {
        if (!db.objectStoreNames.contains(ASSET_STORE)) {
          db.createObjectStore(ASSET_STORE, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' })
        }
      } catch {
        // The transaction aborts; openDb resolves null through onerror below.
      }
    }
    req.onsuccess = () => {
      const db = req.result
      db.onversionchange = () => {
        try {
          db.close()
        } catch {
          // already closed
        }
        dbPromise = null
      }
      db.onclose = () => {
        dbPromise = null
      }
      done(db)
    }
    req.onerror = () => done(null)
    req.onblocked = () => done(null)
  })
  return dbPromise
}

function txRequest<T>(storeName: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) {
          resolve(null)
          return
        }
        try {
          const tx = db.transaction(storeName, mode)
          const req = run(tx.objectStore(storeName))
          let result: T | null = null
          req.onsuccess = () => {
            result = (req.result as T) ?? null
          }
          tx.oncomplete = () => resolve(result)
          tx.onerror = () => resolve(null)
          tx.onabort = () => resolve(null)
        } catch {
          resolve(null)
        }
      })
  ).catch(() => null)
}

/** Stores (or replaces) one binary asset. False when storage failed (e.g. quota). */
export async function saveCaseAsset(asset: {
  id: string
  blob: Blob
  name: string
  mime: string
}): Promise<boolean> {
  const db = await openDb().catch(() => null)
  if (!db) return false
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readwrite')
      tx.objectStore(ASSET_STORE).put({
        id: asset.id,
        blob: asset.blob,
        name: asset.name.slice(0, 200),
        mime: asset.mime.slice(0, 80),
        size: asset.blob.size,
        updatedAt: Date.now()
      } satisfies CaseAssetRecord)
      // QuotaExceededError and other write failures abort/error the transaction.
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    }
  })
}

export async function loadCaseAsset(id: string): Promise<CaseAssetRecord | null> {
  const record = await txRequest<CaseAssetRecord>(ASSET_STORE, 'readonly', (store) => store.get(id))
  if (!record || typeof record !== 'object' || !(record.blob instanceof Blob)) return null
  return record
}

export async function removeCaseAsset(id: string): Promise<void> {
  await txRequest<unknown>(ASSET_STORE, 'readwrite', (store) => store.delete(id))
}

/** Reads several assets back as data URLs (used by hub export). */
export async function loadCaseAssetDataUrls(ids: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const unique = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id)))
  for (const id of unique) {
    const record = await loadCaseAsset(id)
    if (!record) continue
    try {
      out[id] = await blobToDataUrl(record.blob)
    } catch {
      // skip unreadable assets
    }
  }
  return out
}

/** Backup of legacy Easel records in IndexedDB, used when localStorage quota is exhausted. */
export async function saveLegacyEaselBackupIdb(records: unknown[]): Promise<boolean> {
  const saved = await txRequest<unknown>(META_STORE, 'readwrite', (store) =>
    store.put({
      key: CASE_MIGRATION_BACKUP_KEY,
      value: { savedAt: Date.now(), easels: records },
      savedAt: Date.now()
    } satisfies CaseMetaRecord)
  )
  return saved !== null
}

export async function loadLegacyEaselBackupIdb(): Promise<unknown | null> {
  const rec = await txRequest<CaseMetaRecord>(META_STORE, 'readonly', (store) =>
    store.get(CASE_MIGRATION_BACKUP_KEY)
  )
  return rec && typeof rec === 'object' ? (rec.value ?? null) : null
}

// ---- Encoding helpers ---------------------------------------------------------

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.onerror = () => reject(reader.error ?? new Error('Could not read file'))
      reader.readAsDataURL(blob)
    } catch (err) {
      reject(err)
    }
  })
}

/** Decodes a base64 `data:` URL into a Blob; null for anything malformed. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  if (typeof dataUrl !== 'string') return null
  const match = /^data:([a-z0-9.+/-]+);base64,([a-z0-9+/=\s]+)$/i.exec(dataUrl.trim())
  if (!match) return null
  try {
    const binary = atob(match[2].replace(/\s+/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: match[1].toLowerCase() })
  } catch {
    return null
  }
}

/** Normalizes a picked image file to one of the raster MIME types we store. */
export function resolveImageMime(file: File): string | null {
  const type = (file.type || '').toLowerCase()
  if ((CASE_ASSET_MIMES as readonly string[]).includes(type)) return type
  const ext = file.name.toLowerCase().split('.').pop() ?? ''
  const byExt: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon'
  }
  return byExt[ext] ?? null
}

export function isPdfFile(file: File): boolean {
  const type = (file.type || '').toLowerCase()
  if (type === 'application/pdf') return true
  return /\.pdf$/i.test(file.name || '')
}
