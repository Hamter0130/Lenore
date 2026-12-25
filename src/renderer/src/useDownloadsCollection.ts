import { useEffect, useState } from 'react'
import type { DownloadEntry, DownloadsDelta } from '../../shared/types'
import { createCollectionSync } from './useCollectionSync'

/**
 * Downloads collection only (common bridge methods: `getDownloads` /
 * `onDownloadsDelta`), for the Downloads popover and other popup views. Kept in
 * its own module so the popup import closure never pulls in shell/overlay
 * bridge methods used by `useLenoreSnapshot`.
 */
export function useDownloadsCollection(): DownloadEntry[] | null {
  const [downloads, setDownloads] = useState<DownloadEntry[] | null>(null)

  useEffect(() => {
    let cancelled = false
    const sync = createCollectionSync<DownloadEntry, DownloadsDelta>({
      fetch: () => window.lenore.getDownloads(),
      onEntries: (entries) => {
        if (!cancelled) setDownloads(entries)
      }
    })
    const unsub = window.lenore.onDownloadsDelta((delta) => sync.push(delta))
    sync.start()
    return () => {
      cancelled = true
      unsub()
      sync.stop()
    }
  }, [])

  return downloads
}
