import { useEffect } from 'react'
import type { AppSnapshot, BrowserSettings, JournalStickers } from '../../shared/types'

/**
 * Notebook / Field Journal UI (experimental, purely presentational).
 *
 * The whole skin lives in CSS under `[data-ui-skin='journal']` (see the block at
 * the end of index.css). This module only toggles the root attribute (plus the
 * decorative `data-journal-season` attribute for the sticker pack), so every
 * popup/overlay view, portaled menu and dialog inherits the skin without any
 * extra IPC: settings travel in the existing `lenore:snapshot` stream.
 *
 * No navigation, tab, Space, download or extension behaviour is touched here.
 */

/** Root attribute value the CSS layer keys off. */
const SKIN_ATTR = 'data-ui-skin'
const SKIN_VALUE = 'journal'
/** Decorative season attribute (`spring` / `summer` / `autumn` / `winter`). */
const SEASON_ATTR = 'data-journal-season'

export type JournalSeason = 'spring' | 'summer' | 'autumn' | 'winter'

/**
 * Resolve the sticker season: an explicit pick wins, 'auto' (or missing)
 * follows the month: Mar-May spring, Jun-Aug summer, Sep-Nov autumn,
 * Dec-Feb winter.
 */
export function resolveJournalSeason(
  stickers?: JournalStickers | null,
  now: Date = new Date()
): JournalSeason {
  if (
    stickers === 'spring' ||
    stickers === 'summer' ||
    stickers === 'autumn' ||
    stickers === 'winter'
  ) {
    return stickers
  }
  const month = now.getMonth()
  if (month >= 2 && month <= 4) return 'spring'
  if (month >= 5 && month <= 7) return 'summer'
  if (month >= 8 && month <= 10) return 'autumn'
  return 'winter'
}

/** Set or clear the root skin attribute. Missing/disabled = default Lenore UI. */
export function setJournalSkin(enabled: boolean): void {
  const root = document.documentElement
  if (!root) return
  if (enabled) {
    // `dataset.uiSkin` writes `data-ui-skin`.
    root.dataset.uiSkin = SKIN_VALUE
  } else {
    if (root.dataset.uiSkin === SKIN_VALUE) {
      delete root.dataset.uiSkin
    }
    // Season only exists for the journal skin; never leak it to other views.
    delete root.dataset.journalSeason
  }
}

/**
 * Write `data-journal-season` while the journal skin is active; clear it when
 * the skin is off. Purely decorative (see `.jn-pack--*` in index.css).
 */
export function setJournalSeason(
  stickers?: JournalStickers | null,
  now: Date = new Date()
): void {
  const root = document.documentElement
  if (!root) return
  if (root.dataset.uiSkin !== SKIN_VALUE) {
    delete root.dataset.journalSeason
    return
  }
  // `dataset.journalSeason` writes `data-journal-season`.
  root.dataset.journalSeason = resolveJournalSeason(stickers, now)
}

/** Apply the skin + sticker season from a settings object (or null). */
export function applyUiSkin(settings?: Partial<BrowserSettings> | null): void {
  setJournalSkin(settings?.experimentalJournalUi === true)
  setJournalSeason(settings?.journalStickers)
}

/**
 * React hook for views that already hold a snapshot (shell, sidebar overlay,
 * popups, tab-group menu): keeps the root attribute in sync with the setting.
 */
export function useJournalSkin(enabled: boolean): void {
  useEffect(() => {
    setJournalSkin(enabled)
  }, [enabled])
}

/**
 * React hook for the shell: keeps the seasonal sticker attribute in sync with
 * the `journalStickers` setting (and with the month when set to 'auto').
 * `enabled` is part of the dependency list so the season attribute is
 * re-applied after the skin is switched off and on again (the skin-off effect
 * clears it, while `stickers` itself has not changed).
 */
export function useJournalSeason(
  stickers?: JournalStickers | null,
  enabled: boolean = true
): void {
  useEffect(() => {
    if (enabled) setJournalSeason(stickers)
  }, [stickers, enabled])
}

/**
 * React hook for views without their own snapshot state (Find bar, Lenore Mini
 * window). Reads the current snapshot once and follows the live stream, so a
 * toggle mid-session or a restart with the setting saved both apply.
 */
export function useJournalSkinSync(): void {
  useEffect(() => {
    const api = window.lenore as
      | {
          getSnapshot?: () => Promise<AppSnapshot>
          onSnapshot?: (cb: (snapshot: AppSnapshot) => void) => () => void
        }
      | undefined
    if (!api) return
    let unsub: (() => void) | undefined
    if (typeof api.onSnapshot === 'function') {
      unsub = api.onSnapshot((next) => applyUiSkin(next?.settings))
    }
    if (typeof api.getSnapshot === 'function') {
      void api.getSnapshot().then((snapshot) => {
        applyUiSkin(snapshot?.settings)
      })
    }
    return () => {
      if (unsub) unsub()
    }
  }, [])
}
