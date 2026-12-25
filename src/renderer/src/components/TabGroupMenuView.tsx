import React, { useCallback, useEffect, useState } from 'react'
import type { AppSnapshot, TabGroupMenuState } from '../../../shared/types'
import { TabGroupMenu } from './TabGroupMenu'
import { useJournalSkin } from '../uiSkin'

/**
 * Tab / tab-group context menu renderer. It runs in its own transparent
 * full-window WebContentsView layered above the native page views (see
 * `openTabGroupMenu` in browserEngine.ts), so opening, using or closing the
 * menu never hides, detaches or re-creates the active tab's surface: the page
 * stays visible underneath the whole time.
 *
 * Main pushes `{ seq, target }` while a menu is open and `null` once it is
 * closed; the preload buffers the last state so a freshly loaded view shows
 * the current menu immediately.
 */
export const TabGroupMenuView: React.FC = () => {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [menu, setMenu] = useState<TabGroupMenuState | null>(null)
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)

  useEffect(() => {
    let cancelled = false
    let gotBroadcast = false
    const unsubSnap = window.lenore.onSnapshot((next) => {
      gotBroadcast = true
      if (!cancelled) setSnapshot(next)
    })
    void window.lenore.getSnapshot().then((initial) => {
      if (!cancelled && !gotBroadcast && initial) setSnapshot(initial)
    })
    const unsubMenu = window.lenore.onTabGroupMenuState((next) => {
      if (cancelled) return
      // Ignore stale / malformed pushes; only the latest open id wins.
      setMenu((cur) => {
        if (!next) return null
        if (cur && typeof cur.seq === 'number' && next.seq < cur.seq) return cur
        return next
      })
    })
    return () => {
      cancelled = true
      unsubSnap()
      unsubMenu()
    }
  }, [])

  const seq = menu?.seq
  const target = menu?.target ?? null

  // Close only the menu instance we are showing: main ignores the request if
  // a newer menu has replaced it in the meantime (stale async guard).
  const close = useCallback(() => {
    window.lenore.closeTabGroupMenu(seq)
  }, [seq])

  // If the target tab / group disappears while the menu is open (closed,
  // ungrouped, Space switched), dismiss the menu instead of leaving an empty
  // overlay on top of the page.
  const exists =
    target === null || snapshot === null
      ? false
      : target.kind === 'tab'
        ? snapshot.tabs.some((t) => t.id === target.tabId)
        : snapshot.folders.some((f) => f.id === target.folderId)

  useEffect(() => {
    if (target && snapshot && !exists) close()
  }, [target, snapshot, exists, close])

  if (!snapshot || !menu) return null

  return (
    <TabGroupMenu
      key={menu.seq}
      snapshot={snapshot}
      activeSpaceId={snapshot.activeSpaceId}
      target={menu.target}
      onClose={close}
    />
  )
}

export default TabGroupMenuView
