import React, { useMemo, useRef, useState } from 'react'
import { Globe } from 'lucide-react'
import type { BrowserTab } from '../../../shared/types'
import {
  fallbackFaviconAssetUrl,
  fallbackFaviconUrls,
  storedFallbackProviderUrl
} from '../../../shared/favicon'

interface SiteFaviconProps {
  tab: Pick<BrowserTab, 'id' | 'url' | 'favicon'>
  /** True when the tile sits on a dark surface (picks theme-specific icons). */
  dark?: boolean
  /** Tailwind size classes for both the image and the final Globe fallback. */
  size?: string
  /** Extra classes applied to the loaded image (rounded corners etc.). */
  imageClassName?: string
  /** Extra classes applied to the final Globe fallback. */
  globeClassName?: string
}

interface FaviconCandidate {
  src: string
  /** Raw provider URL persisted once this fallback candidate loads. */
  remote?: string
}

/**
 * Renders a tab/site favicon with a real-icon fallback chain:
 *   1. the stored real site favicon (already rewritten to lenore-asset://),
 *   2. a theme-specific site variant when available (GitHub's white mark on
 *      dark tiles),
 *   3. DuckDuckGo's icon service for the tab's hostname (transparent site icon),
 *   4. Google's S2 favicon service for the same hostname,
 *   5. Globe only when every candidate fails (offline / blocked / bad URL).
 *
 * Stored fallback-provider URLs are re-resolved from the current theme so a
 * light/dark switch never keeps the wrong variant. A successfully loaded
 * fallback icon is persisted through the existing updateTabMeta IPC so the
 * next startup shows it immediately.
 */
export const SiteFavicon: React.FC<SiteFaviconProps> = ({
  tab,
  dark = false,
  size = 'w-4 h-4',
  imageClassName = 'rounded-sm',
  globeClassName = 'opacity-70'
}) => {
  const candidates = useMemo<FaviconCandidate[]>(() => {
    const list: FaviconCandidate[] = []
    const seen = new Set<string>()
    const add = (candidate: FaviconCandidate): void => {
      if (!candidate.src || seen.has(candidate.src)) return
      seen.add(candidate.src)
      list.push(candidate)
    }
    const stored = tab.favicon?.trim()
    // Real site favicons (from page-favicon-updated) stay first. A stored
    // fallback-provider URL is skipped so the chain below can pick the variant
    // for the current light/dark appearance.
    if (stored && !storedFallbackProviderUrl(stored)) add({ src: stored })
    for (const remote of fallbackFaviconUrls(tab.url, dark)) {
      add({ src: fallbackFaviconAssetUrl(remote), remote })
    }
    return list
  }, [tab.favicon, tab.url, dark])
  const signature = candidates.map((candidate) => candidate.src).join('\n')

  // Failure progress is tied to the candidate chain it was recorded against,
  // so a changed tab/URL/stored favicon starts again from the first candidate
  // without an intermediate Globe flash.
  const [failure, setFailure] = useState<{ signature: string; index: number }>({
    signature: '',
    index: 0
  })
  const index = failure.signature === signature ? failure.index : 0
  const persistedRef = useRef<string | null>(null)

  const candidate = index < candidates.length ? candidates[index] : undefined
  if (!candidate) {
    return <Globe className={`${size} ${globeClassName} shrink-0`} />
  }

  return (
    <img
      key={`${tab.id}:${candidate.src}`}
      src={candidate.src}
      alt=""
      draggable={false}
      className={`${size} shrink-0 object-contain ${imageClassName}`}
      onLoad={() => {
        const remote = candidate.remote
        if (!remote) return
        const persistKey = `${tab.id}\n${remote}`
        if (persistedRef.current === persistKey) return
        persistedRef.current = persistKey
        if (typeof window !== 'undefined' && window.lenore?.updateTabMeta) {
          window.lenore.updateTabMeta(tab.id, { favicon: remote })
        }
      }}
      onError={() => {
        setFailure({ signature, index: index + 1 })
      }}
    />
  )
}
