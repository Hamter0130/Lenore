import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { SidebarBgSample, GlassPreviewVars } from '../../../shared/types'
import { useLenoreSnapshot } from '../useLenoreSnapshot'
import { glassPaneAppearance, getFloatingAccent, getGlassRecipe } from '../themeAccent'
import { normalizeGlassStyle, themeWithWallpaper } from '../../../shared/themes'
import {
  FUTURISTIC_SIDEBAR_WIDTH,
  getSidebarPanelWidth,
  normalizeLiquidGlassTuning,
  normalizeSidebarStyle
} from '../../../shared/sidebarStyle'
import { useLiquidGlass } from '../useLiquidGlass'
import { Sidebar } from './Sidebar'
import { FuturisticSidebar } from './FuturisticSidebar'
import { useJournalSkin } from '../uiSkin'

/** Transparent gap (px) around the glass card inside the overlay view; must match FLOATING_SIDEBAR_INSET in main. */
const OVERLAY_INSET = 8

/**
 * Floating sidebar renderer entry (loaded in a transparent WebContentsView
 * above the active page view). The page keeps its full bounds and the panel
 * hovers over it as frosted glass. The overlay view is sized to exactly the
 * panel's box and the panel fills it edge to edge, so there is no transparent
 * margin around the glass that could show up as a dark frame/band. The panel
 * paints nothing outside its own rounded box (no outer shadow); the frosted
 * look comes from the CSS backdrop blur of the page underneath.
 */
export const FloatingSidebarView: React.FC = () => {
  // PERF-01: structural snapshot + stats + history + downloads via the shared hook.
  const snapshot = useLenoreSnapshot()
  // Notebook / Field Journal UI (experimental): purely visual root attribute.
  useJournalSkin(snapshot?.settings.experimentalJournalUi === true)
  const [present, setPresent] = useState(false)

  useEffect(() => {
    let cancelled = false
    // Presence drives the spring reveal / fade-out animation. The view is only
    // hidden by main after the exit animation has played.
    const unsubPresence = window.lenore.onFloatingSidebarPresence((shown) => {
      if (!cancelled) setPresent(shown)
    })
    return () => {
      cancelled = true
      unsubPresence()
    }
  }, [])

  // Memory monitor: the overlay being present AND expanded is what makes the
  // footer/badges visible, so only then does main sample RAM for it.
  // Futuristic keeps its ring gauge / segmented meter live in rail mode too.
  const memoryWatchOn =
    Boolean(snapshot) &&
    present &&
    (!snapshot?.settings.sidebarCollapsed ||
      normalizeSidebarStyle(snapshot?.settings.sidebarStyle) === 'futuristic')
  useEffect(() => {
    window.lenore.setSidebarMemoryWatch('floating', memoryWatchOn)
  }, [memoryWatchOn])
  useEffect(
    () => () => {
      window.lenore.setSidebarMemoryWatch('floating', false)
    },
    []
  )

  const activeSpace = useMemo(() => {
    if (!snapshot) return null
    return snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0]
  }, [snapshot])

  // Match the rest of the chrome: a homepage wallpaper overrides the palette.
  const displayTheme = useMemo(
    () =>
      activeSpace
        ? themeWithWallpaper(activeSpace.theme, snapshot?.settings.homeWallpaper ?? null)
        : null,
    [activeSpace, snapshot?.settings.homeWallpaper]
  )

  // Background sample: main samples the page behind the floating card while a
  // page-sampling material (Frosted or Liquid Glass) is active and pushes its
  // mean colour (null = no sample right now, e.g. home tab or the sidebar is
  // hidden). The pane's ink follows it.
  const [bgSample, setBgSample] = useState<SidebarBgSample | null>(null)
  useEffect(() => {
    const unsub = window.lenore.onSidebarBgSample((sample) => setBgSample(sample))
    return () => unsub()
  }, [])

  // Live glass tokens from the Theme Studio sliders (relayed over IPC on every
  // input event by main): write them straight onto the panel so
  // --glass-blur / --glass-alpha / --glass-saturate and the Frostpane tokens
  // update while dragging, without waiting for the debounced theme save +
  // snapshot broadcast. Ink appearance is never written from a preview: it is
  // derived from the committed theme + the page sampled behind the card.
  const panelRef = useRef<HTMLDivElement>(null)
  /** Last adaptive glass ink appearance (hysteresis + fallback when the sample drops). */
  const appearanceRef = useRef<'light' | 'dark' | undefined>(undefined)
  useEffect(() => {
    const apply = (vars: GlassPreviewVars): void => {
      const el = panelRef.current
      if (!el) return
      if (vars['--glass-blur']) el.style.setProperty('--glass-blur', vars['--glass-blur'])
      if (vars['--glass-alpha']) el.style.setProperty('--glass-alpha', vars['--glass-alpha'])
      if (vars['--glass-saturate']) el.style.setProperty('--glass-saturate', vars['--glass-saturate'])
      if (vars['--glass-tint-source'] !== undefined) {
        el.style.setProperty('--glass-tint-source', vars['--glass-tint-source'])
      } else {
        el.style.removeProperty('--glass-tint-source')
      }
      // Frostpane layered tokens (Frosted only): the Blur slider moves the
      // ::before blur radius and the Tint slider sets how strongly the active
      // theme color is mixed into the ::after overlay. Preview payloads for the
      // other modes omit them, so clear any stale inline override. A leftover
      // --fp-glass-bg from an older build is always dropped: CSS color-mix()
      // owns that variable now and an inline value would override it.
      el.style.removeProperty('--fp-glass-bg')
      if (vars['--fp-glass-tint'] !== undefined) el.style.setProperty('--fp-glass-tint', vars['--fp-glass-tint'])
      else el.style.removeProperty('--fp-glass-tint')
      if (vars['--fp-glass-blur'] !== undefined) el.style.setProperty('--fp-glass-blur', vars['--fp-glass-blur'])
      else el.style.removeProperty('--fp-glass-blur')
      // Darken slider: how much black the ::after overlay lays over the blurred
      // page + theme-colour tint (Frosted only).
      if (vars['--fp-glass-darken'] !== undefined) el.style.setProperty('--fp-glass-darken', vars['--fp-glass-darken'])
      else el.style.removeProperty('--fp-glass-darken')
    }
    return window.lenore.onGlassPreview(apply)
  }, [])

  // Liquid Glass tuning (normalized: clamped ranges, defaults for old profiles)
  // and whether the active Space's Glass mode is Liquid Glass. Liquid Glass is
  // a Glass mode now, so it applies to whichever floating sidebar layout is
  // active (Classic three-tier panel or Futuristic HUD rail).
  const liquidGlassTuning = useMemo(
    () => normalizeLiquidGlassTuning(snapshot?.settings.liquidGlass),
    [snapshot?.settings.liquidGlass]
  )
  const sideStyle = normalizeSidebarStyle(snapshot?.settings.sidebarStyle)
  const liquidGlass = normalizeGlassStyle(displayTheme?.glassStyle) === 'liquid-glass'
  const frostedMode = normalizeGlassStyle(displayTheme?.glassStyle) === 'frosted'

  // Leaving Frosted (Solid / Acrylic / Liquid Glass): strip any inline
  // Frostpane overrides the Theme Studio preview may have written so the other
  // modes keep their own styling untouched.
  useEffect(() => {
    const el = panelRef.current
    if (!el || frostedMode) return
    el.style.removeProperty('--fp-glass-bg')
    el.style.removeProperty('--fp-glass-tint')
    el.style.removeProperty('--fp-glass-blur')
    el.style.removeProperty('--fp-glass-darken')
  }, [frostedMode])

  // Liquid Glass refraction (shared helper): measures the floating panel and
  // (re)generates the SVG displacement filter whenever its box or any tuning
  // value changes. The map is a function of the exact width/height, so a window
  // resize or the collapse/expand width spring rebuilds it. Switching away from
  // Liquid Glass (or unmounting) disconnects the observer and clears the inline
  // backdrop-filter + radius so Solid / Acrylic / Frosted are left untouched.
  useLiquidGlass(panelRef, liquidGlass, liquidGlassTuning)

  if (!snapshot || !activeSpace || !displayTheme) {
    return <div className="w-full h-full" style={{ background: 'transparent' }} />
  }

  const displaySpace = displayTheme === activeSpace.theme ? activeSpace : { ...activeSpace, theme: displayTheme }
  const isLightBg = displayTheme.contrast === 'dark'
  const collapsed = snapshot.settings.sidebarCollapsed
  const panelWidth = getSidebarPanelWidth(snapshot.settings)
  const autoHide = Boolean(snapshot.settings.sidebarAutoHide)
  const futuristic = sideStyle === 'futuristic'

  // A restrained dash of the accent so the floating glass belongs to the
  // current theme instead of reading as neutral grey.
  const accent = getFloatingAccent(displayTheme, isLightBg)
  // Shared glass material for the active Space (Solid / Acrylic / Frosted /
  // Liquid Glass), tinted by the Space's Color theme. Frosted and Liquid Glass
  // ink follows the page sampled behind the card automatically (light pane →
  // dark ink, deep pane → light ink); the previous appearance is kept inside
  // the hysteresis band so small page changes never flicker the text.
  const adaptiveInk = frostedMode || liquidGlass
  const paneAppearance = adaptiveInk
    ? glassPaneAppearance(
        displayTheme,
        isLightBg,
        accent,
        bgSample,
        liquidGlassTuning,
        appearanceRef.current
      )
    : undefined
  appearanceRef.current = paneAppearance
  const glass = getGlassRecipe(
    displayTheme,
    isLightBg,
    accent,
    liquidGlassTuning,
    paneAppearance
  )
  const sheen = isLightBg
    ? 'radial-gradient(130% 80% at 18% 0%, rgba(255,255,255,0.55) 0%, transparent 62%)'
    : 'radial-gradient(130% 80% at 18% 0%, rgba(255,255,255,0.14) 0%, transparent 62%)'
  // Accent washes follow the resolved picker tint source; when the mode's
  // tint control is off (tintColor null) they are omitted so no chromatic tint
  // leaks through.
  const tintAccent = glass.tintColor
    ? getFloatingAccent({ ...displayTheme, accent: glass.tintColor }, isLightBg)
    : null
  const accentTopGlow = tintAccent
    ? `radial-gradient(120% 62% at 50% -8%, ${tintAccent.glowTop} 0%, transparent 64%)`
    : ''
  const accentBottomGlow = tintAccent
    ? `radial-gradient(110% 52% at 50% 108%, ${tintAccent.glowBottom} 0%, transparent 66%)`
    : ''
  // Frosted: the pane is ONLY the white-fog gradient scrim (dense at the top,
  // fading to fully clear by ~56% height) over the live backdrop blur — no
  // sheen, no accent glow wash, no radial light, so the real blurred colours
  // behind the glass stay clean and vibrant. Solid/Acrylic keep the accent
  // glows + gradient fill.
  const frostedPane = glass.style === 'frosted'
  const panelBackground = frostedPane
    ? glass.fill
    : [sheen, accentTopGlow, accentBottomGlow, glass.fill].filter(Boolean).join(', ')
  // Inset specular highlight + whatever outerShadow the style declares (Frosted
  // keeps its soft elevation; Liquid Glass only a 1px rim, no shadow on the
  // page). Frosted is painted entirely by the Frostpane CSS layers
  // (.glass-frosted / ::before / ::after), so it hands background, border and
  // box-shadow over to CSS.
  const edgeShadow = glass.outerShadow
    ? `${glass.highlight}, ${glass.outerShadow}`
    : glass.highlight
  // --glass-backdrop carries the non-Liquid-Glass backdrop-filter (Solid none,
  // Acrylic / Frosted blur(var(--glass-blur)) saturate(var(--glass-saturate))).
  // Liquid Glass sets its refraction filter inline from the shared hook and
  // clears it again when switching away, so CSS never fights the cleanup.
  const glassVars = {
    ...glass.cssVars,
    '--glass-backdrop': liquidGlass ? 'none' : glass.backdropFilter
  } as React.CSSProperties
  const send = (action: string, payload?: { tab?: string }): void => {
    window.lenore.floatingSidebarAction(action, payload)
  }

  return (
    // Every wrapper between the view's root and the glass panel stays fully
    // transparent (no opaque background on html/body/#root or these divs), so
    // the panel's backdrop-filter can blur the page behind the overlay view.
    <div className="relative w-full h-full" style={{ background: 'transparent' }}>
      {futuristic ? (
        // Futuristic style: the outer transparent box animates width + radius
        // and clips a fixed-width inner glass layer (.ft-glass) that holds the
        // fill + backdrop blur, so the blur surface itself never resizes.
        // Liquid Glass switches the inner layer transparent and refracts the
        // page through the outer box itself (radius written by the hook).
        <div
          ref={panelRef}
          data-lenore-floating-sidebar
          data-sidebar-style="futuristic"
          data-liquid-tint={liquidGlass ? liquidGlassTuning.tint : undefined}
          data-present={present}
          data-collapsed={collapsed ? 'true' : 'false'}
          data-theme={isLightBg ? 'light' : 'dark'}
          data-appearance={glass.appearance}
          data-glass-style={glass.style}
          data-glass={glass.style}
          data-floating-accent={accent.accent}
          className={`floating-sidebar-panel floating-sidebar-panel--futuristic absolute flex overflow-hidden${
            liquidGlass ? ' sidebar-liquid-glass' : ''
          }${frostedPane ? ' glass-frosted' : ''}`}
          style={{
            left: OVERLAY_INSET,
            top: OVERLAY_INSET,
            bottom: OVERLAY_INSET,
            width: panelWidth,
            ...glassVars,
            // Frosted: the outer panel is the Frostpane root - its ::before
            // blurs the page and its ::after lays the tint + inset highlight.
            ...(frostedPane
              ? {}
              : liquidGlass
                ? { background: glass.fill, boxShadow: edgeShadow }
                : glass.outerShadow
                  ? { boxShadow: glass.outerShadow }
                  : {})
          }}
        >
          <div
            className="ft-glass"
            style={{
              width: FUTURISTIC_SIDEBAR_WIDTH,
              // Solid/Acrylic use the accent glows + gradient fill; Liquid
              // Glass and Frosted keep the inner glass layer transparent (their
              // material is painted by the outer panel / hook).
              background: liquidGlass || frostedPane ? 'transparent' : panelBackground,
              backdropFilter: liquidGlass || frostedPane ? 'none' : 'var(--glass-backdrop)',
              WebkitBackdropFilter: liquidGlass || frostedPane ? 'none' : 'var(--glass-backdrop)'
            }}
          >
            <FuturisticSidebar
              snapshot={snapshot}
              activeSpace={displaySpace}
              collapsed={collapsed}
              autoHideEnabled={autoHide}
              floating
              surfaceLight={glass.appearance === 'light'}
              onOpenCommandBar={() => send('command-bar')}
              onOpenThemeStudio={() => send('theme-studio')}
              onOpenSettings={(tab = 'general') => send('settings', { tab })}
              onOpenAtc={() => send('atc')}
              onCreateSpace={() => send('create-space')}
              onOpenPrivacy={() => send('privacy')}
              onOpenPasswords={() => send('passwords')}
            />
          </div>
          {/* Specular overlay above the content (Liquid Glass): purely
              decorative and click-through so every control stays usable. */}
          {liquidGlass && <span className="sidebar-liquid-glass-overlay" aria-hidden />}
          <span
            className="ft-rim"
            aria-hidden
            style={{
              borderColor: liquidGlass || frostedPane ? 'transparent' : glass.border,
              boxShadow: liquidGlass || frostedPane ? 'none' : glass.highlight
            }}
          />
        </div>
      ) : (
      <div
        ref={panelRef}
        data-lenore-floating-sidebar
        data-liquid-tint={liquidGlass ? liquidGlassTuning.tint : undefined}
        data-present={present}
        data-theme={isLightBg ? 'light' : 'dark'}
        data-appearance={glass.appearance}
        data-glass-style={glass.style}
        data-glass={glass.style}
        data-floating-accent={accent.accent}
        className={`floating-sidebar-panel absolute flex overflow-hidden ${
          frostedPane ? 'lenore-surface glass-frosted' : 'lenore-surface'
        }${liquidGlass ? ' sidebar-liquid-glass' : ''}`}
        style={{
          // Floating card: the overlay view is the panel PLUS an 8px
          // transparent inset on each side (main adds the same +16px width
          // buffer), so the glass sits inset from the top, left and bottom
          // edges with an even gap at all four rounded corners and never
          // touches the view edge during the open/close animation. Width still
          // animates inside the view during the collapse/expand spring; the
          // spare strip stays transparent and shows the page.
          left: OVERLAY_INSET,
          top: OVERLAY_INSET,
          bottom: OVERLAY_INSET,
          width: panelWidth,
          // --glass-blur / --glass-alpha / --glass-saturate / --accent /
          // --glass-backdrop (and, for Frosted, the Frostpane --fp-glass-tint /
          // --fp-glass-blur tokens) are read by CSS; the Theme Studio sliders
          // push new values onto this element on every input event.
          ...glassVars,
          // Frosted: background, border and shadow are owned by the Frostpane
          // CSS (.glass-frosted + its ::before / ::after layers), so nothing
          // inline can override them.
          ...(frostedPane
            ? {}
            : {
                background: liquidGlass ? glass.fill : panelBackground,
                // Accent hairline for Solid / Acrylic, transparent for Liquid
                // Glass (its inset ring lives in the highlight).
                ...(liquidGlass ? {} : { borderColor: glass.border }),
                // Liquid Glass edge: inset specular highlight + 1px rim, no
                // drop shadow cast onto the page. Solid / Acrylic keep the
                // inset highlight only.
                boxShadow: glass.outerShadow || liquidGlass ? edgeShadow : glass.highlight
              })
        }}
      >
        <Sidebar
          snapshot={snapshot}
          activeSpace={displaySpace}
          collapsed={collapsed}
          autoHideEnabled={autoHide}
          floating
          surfaceLight={glass.appearance === 'light'}
          onOpenCommandBar={() => send('command-bar')}
          onOpenThemeStudio={() => send('theme-studio')}
          onOpenSettings={(tab = 'general') => send('settings', { tab })}
          onOpenAtc={() => send('atc')}
          onCreateSpace={() => send('create-space')}
          onOpenPrivacy={() => send('privacy')}
          onOpenPasswords={() => send('passwords')}
        />
        {/* Specular overlay above the content (Liquid Glass): purely
            decorative and click-through so every control stays usable. */}
        {liquidGlass && <span className="sidebar-liquid-glass-overlay" aria-hidden />}
      </div>
      )}
    </div>
  )
}
