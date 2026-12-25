import React, { useEffect, useRef, useState } from 'react'
import { Columns2, Globe, Layers, Pin, PinOff, X } from 'lucide-react'
import type { BrowserTab, NotchShelfTheme } from '../../../shared/types'
import { isHomeUrl } from '../../../shared/internalPages'
import { NOTCH_FILLET, NOTCH_SHELF_H, NOTCH_SHELF_RADIUS } from '../../../shared/notchShelf'
import homeLogoUrl from '../assets/lenore-flame.png'

/** How long the outgoing row stays mounted while it fades/slides away. */
const LEAVE_FADE_MS = 150

/** Group badge shown in the notch when the hovered tab belongs to a tab group. */
export interface NotchHoverGroup {
  name: string
  color: string
}

interface RowFlags {
  isSplit: boolean
  isActive: boolean
  group: NotchHoverGroup | null
}

interface NotchHoverProps extends RowFlags {
  tab: BrowserTab
  title: string
  phase: 'open' | 'closing'
  /** Notch body left edge in bar-local CSS px. */
  left: number
  width: number
  /** Travel direction of the last slot-to-slot move (+1 right, -1 left). */
  direction: 1 | -1
  theme: NotchShelfTheme
  onPointerEnter: () => void
  onPointerLeave: () => void
  /** Close the notch immediately (action taken, × clicked). */
  onDismiss: () => void
}

interface LeavingRow extends RowFlags {
  key: number
  tab: BrowserTab
  title: string
  dir: 1 | -1
}

/**
 * Short, quiet suffix shown after the title ("Sleeping", "github.com", …).
 * `host` marks the plain-hostname suffix: for a grouped tab it gives way to the
 * group pill (the favicon already tells the site apart), while status suffixes
 * like "Sleeping" stay.
 */
function tabMeta(t: BrowserTab, grouped: boolean): { text: string; host: boolean } {
  if (t.isSleeping) return { text: 'Sleeping', host: false }
  if (t.easelId) return { text: 'Easel', host: false }
  if (isHomeUrl(t.url)) return { text: 'Lenore', host: false }
  if (grouped) return { text: '', host: true }
  try {
    const u = new URL(t.url)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return { text: u.hostname.replace(/^www\./, ''), host: true }
    }
  } catch {
    // fall through
  }
  return { text: '', host: true }
}

function TabIcon({ tab }: { tab: BrowserTab }): React.ReactElement {
  if (tab.easelId) return <Layers className="h-4 w-4 shrink-0 text-amber-400" />
  if (isHomeUrl(tab.url)) {
    return <img src={homeLogoUrl} alt="" draggable={false} className="h-4 w-4 shrink-0 object-contain" />
  }
  if (tab.favicon) {
    return (
      <img
        src={tab.favicon}
        alt=""
        draggable={false}
        className="h-4 w-4 shrink-0 rounded-[4px] object-contain"
        onError={(e) => {
          ;(e.currentTarget as HTMLImageElement).style.display = 'none'
        }}
      />
    )
  }
  return <Globe className="h-4 w-4 shrink-0 opacity-70" />
}

interface NotchRowProps {
  tab: BrowserTab
  title: string
  isSplit: boolean
  group: NotchHoverGroup | null
  /** False for the row that is fading out after a slide (no clicks, no tab stops). */
  interactive: boolean
  onDismiss: () => void
}

/**
 * The single line inside the notch: favicon, title (truncated with an
 * ellipsis), a muted host/status suffix, and at most three compact ghost icon
 * buttons on the right (Pin or Move to Today, Split, Close).
 */
const NotchRow: React.FC<NotchRowProps> = ({ tab, title, isSplit, group, interactive, onDismiss }) => {
  const meta = tabMeta(tab, Boolean(group)).text
  const glyph = 'lenore-notch-glyph'
  const act = (fn: () => void) => () => {
    if (!interactive) return
    fn()
    onDismiss()
  }

  const actions: React.ReactNode[] = []
  if (tab.tier === 'today') {
    actions.push(
      <button
        key="pin"
        type="button"
        className="lenore-notch-act"
        title="Pin to Space"
        aria-label="Pin to Space"
        tabIndex={interactive ? 0 : -1}
        onClick={act(() => window.lenore.moveTab(tab.id, { tier: 'pinned', folderId: null }))}
      >
        <Pin className={glyph} />
      </button>
    )
  } else if (tab.tier === 'pinned') {
    actions.push(
      <button
        key="today"
        type="button"
        className="lenore-notch-act"
        title="Move to Today"
        aria-label="Move to Today"
        tabIndex={interactive ? 0 : -1}
        onClick={act(() => window.lenore.moveTab(tab.id, { tier: 'today', folderId: null }))}
      >
        <PinOff className={glyph} />
      </button>
    )
  }
  if (!isSplit) {
    actions.push(
      <button
        key="split"
        type="button"
        className="lenore-notch-act"
        title="Open in split view"
        aria-label="Open in split view"
        tabIndex={interactive ? 0 : -1}
        onClick={act(() => window.lenore.splitWithTab(tab.id))}
      >
        <Columns2 className={glyph} />
      </button>
    )
  }
  actions.push(
    <button
      key="close"
      type="button"
      className="lenore-notch-close"
      title="Close tab"
      aria-label={`Close ${title}`}
      tabIndex={interactive ? 0 : -1}
      onClick={() => {
        if (!interactive) return
        window.lenore.closeTab(tab.id)
        onDismiss()
      }}
    >
      <X className={glyph} />
    </button>
  )

  return (
    <>
      <span className="lenore-notch-icon" aria-hidden="true">
        <TabIcon tab={tab} />
      </span>
      <span className="lenore-notch-label">
        <span className="lenore-notch-title">{title}</span>
        {group && (
          <span className="lenore-notch-groupname" data-notch-group-name={group.name}>
            {group.name}
          </span>
        )}
        {meta && (
          <span className="lenore-notch-meta" aria-hidden="true">
            {meta}
          </span>
        )}
      </span>
      <div className="lenore-notch-actions">{actions}</div>
    </>
  )
}

/**
 * The attached hover notch of the Horizontal Compact strip.
 *
 * It hangs flush from the bottom edge of the tab bar: the strip positions the
 * element (`top: 100%`, `translate3d(--notch-x, 0, 0)`) so moving between
 * adjacent favicons slides the same element horizontally. Everything visible
 * is plain CSS (see the "Attached hover notch" block in `index.css`): the body
 * is a rounded-bottom rectangle painted from the bar's own `--surface-tabstrip`
 * token, two 10px concave fillets join its top corners to the bar through the
 * drop layer's ::before/::after radial gradients, and a soft accent-tinted
 * glow is clipped inside the box. This component only renders the row; when
 * the hovered tab changes, the outgoing row fades and slides out while the
 * incoming one slides and fades in over it.
 */
export const NotchHover: React.FC<NotchHoverProps> = ({
  tab,
  title,
  isSplit,
  isActive,
  group,
  phase,
  left,
  width,
  direction,
  theme,
  onPointerEnter,
  onPointerLeave,
  onDismiss
}) => {
  // The row currently shown plus the one that is fading out after a slide.
  const [shown, setShown] = useState<{ tab: BrowserTab; title: string; flags: RowFlags }>({
    tab,
    title,
    flags: { isSplit, isActive, group }
  })
  const [leaving, setLeaving] = useState<LeavingRow | null>(null)
  const seqRef = useRef(0)

  const flags: RowFlags = { isSplit, isActive, group }
  const groupId = group?.name ?? null
  const groupKey = group ? `${group.name}|${group.color}` : null
  if (shown.tab.id !== tab.id) {
    seqRef.current += 1
    setLeaving({
      key: seqRef.current,
      tab: shown.tab,
      title: shown.title,
      ...shown.flags,
      dir: direction
    })
    setShown({ tab, title, flags })
  } else if (
    shown.tab !== tab ||
    shown.title !== title ||
    shown.flags.isSplit !== isSplit ||
    shown.flags.isActive !== isActive ||
    (shown.flags.group ? `${shown.flags.group.name}|${shown.flags.group.color}` : null) !== groupKey
  ) {
    setShown({ tab, title, flags })
  }

  useEffect(() => {
    if (!leaving) return
    const key = leaving.key
    const timer = window.setTimeout(() => {
      setLeaving((cur) => (cur && cur.key === key ? null : cur))
    }, LEAVE_FADE_MS)
    return () => window.clearTimeout(timer)
  }, [leaving])

  // Snap the horizontal offset and the width to whole CSS pixels so the body
  // and its fillets land on whole pixels (no fractional translateX seam).
  const style = {
    '--notch-x': `${Math.round(left)}px`,
    '--text-primary': theme.textPrimary,
    '--text-muted': theme.textMuted,
    '--surface-hover': theme.surfaceHover,
    width: Math.round(width),
    height: NOTCH_SHELF_H
  } as React.CSSProperties

  return (
    <div
      className="lenore-notch no-drag"
      data-phase={phase}
      data-theme={theme.mode}
      data-fillet={NOTCH_FILLET}
      data-radius={NOTCH_SHELF_RADIUS}
      role="dialog"
      aria-label={`${title}${group ? ` (${group.name} group)` : ''} - tab actions`}
      data-group={groupId ?? undefined}
      style={style}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className="lenore-notch-drop">
        <div className="lenore-notch-body">
          {/* Inner ambient glow: clipped by the body's overflow + bottom radius. */}
          <div className="lenore-notch-glow" aria-hidden="true" />
          <div className="lenore-notch-stack">
            {leaving && (
              <div
                key={`out-${leaving.key}`}
                className="lenore-notch-content is-leaving"
                data-dir={leaving.dir}
                aria-hidden="true"
              >
                <NotchRow
                  tab={leaving.tab}
                  title={leaving.title}
                  isSplit={leaving.isSplit}
                  group={leaving.group}
                  interactive={false}
                  onDismiss={onDismiss}
                />
              </div>
            )}
            <div
              key={`in-${shown.tab.id}`}
              className="lenore-notch-content is-entering"
              data-dir={direction}
            >
              <NotchRow
                tab={shown.tab}
                title={shown.title}
                isSplit={shown.flags.isSplit}
                group={shown.flags.group}
                interactive
                onDismiss={onDismiss}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
