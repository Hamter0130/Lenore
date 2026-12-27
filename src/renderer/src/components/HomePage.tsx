import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Bookmark as BookmarkIcon, Clock, Image as ImageIcon, Loader2, Search, X } from 'lucide-react'
import type { Bookmark, HistoryEntry, HomeWallpaper, SpaceTheme } from '../../../shared/types'
import { getHomeSuggestions } from '../../../shared/homeSuggestions'
import { getGrainTexture } from '../../../shared/themes'
import { isPureBlackTheme, themeGradientStops } from '../../../shared/themeTokens'
import { transparencyAlphaFactor } from '../../../shared/appearance'
import {
  getFloatingAccent,
  getThemeAccentColor,
  parseThemeColor,
  themeColorHex,
  themeColorRgba
} from '../themeAccent'
import { LenoreMorphLogo } from './LenoreMorphLogo'

interface HomePageProps {
  /** Theme to draw: the wallpaper-derived palette when one is set, else the space's. */
  theme: SpaceTheme
  isLightBg: boolean
  /** Active homepage wallpaper (image shown full-bleed behind the search bar). */
  wallpaper: HomeWallpaper | null
  /** Active homepage tab id, or null when no tab is open. */
  tabId: string | null
  /** True while a search from this home tab is still waiting for its page view. */
  loading?: boolean
  /** Global Transparency slider value (0-100, 70 = tuned Zen Acrylic look). */
  transparency: number
  /** Effective grain layer opacity from the global Grain intensity slider. */
  grainOpacity: number
  /** Browsing history used to rank homepage search suggestions. */
  history: readonly HistoryEntry[]
  /** Bookmarks used to rank homepage search suggestions. */
  bookmarks: readonly Bookmark[]
  /** Default search engine template (`%s` placeholder) for Search suggestions. */
  searchEngineUrl?: string
}

/**
 * Lenore's built-in homepage (shown on new tabs). Rendered by the shell
 * itself rather than a page view, so it needs no renderer process and picks
 * up the active Space theme live. Its glass layers mirror the floating
 * sidebar so the homepage and sidebar read as the same material.
 */
export const HomePage: React.FC<HomePageProps> = ({
  theme,
  isLightBg,
  wallpaper,
  tabId,
  loading = false,
  transparency,
  grainOpacity,
  history,
  bookmarks,
  searchEngineUrl
}) => {
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const [suggestionsHidden, setSuggestionsHidden] = useState(false)
  const [activeSuggestion, setActiveSuggestion] = useState(-1)
  const [wallpaperBusy, setWallpaperBusy] = useState(false)
  const [wallpaperError, setWallpaperError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  // Fresh search bar + focus whenever a homepage tab is shown (new tab/switch).
  useEffect(() => {
    setQuery('')
    setFocused(false)
    setSuggestionsHidden(false)
    setActiveSuggestion(-1)
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [tabId])

  const suggestions = useMemo(
    () => getHomeSuggestions(query, { history, bookmarks, searchEngineUrl }),
    [query, history, bookmarks, searchEngineUrl]
  )
  const showSuggestions = focused && !suggestionsHidden && suggestions.length > 0
  const activeSuggestionId =
    showSuggestions && activeSuggestion >= 0 && activeSuggestion < suggestions.length
      ? `home-suggestion-${activeSuggestion}`
      : undefined

  const accent = useMemo(() => getFloatingAccent(theme, isLightBg), [theme, isLightBg])
  const accentColor = useMemo(() => getThemeAccentColor(theme), [theme])
  const accentHex = themeColorHex(accentColor)
  const grainTexture = useMemo(() => getGrainTexture(), [])
  // Pure Black (OLED): true #000000 canvas, elevated #050507-#0A0A0E glass
  // pills, crisp hairlines and NO sheen, pool, soft light or grain.
  const isOled = isPureBlackTheme(theme) && !isLightBg

  // Zen Mica canvas: the Space's own backdrop (deep tinted base + three
  // off-centre colour pools, painted on the shell behind this page) keeps
  // running through the homepage under the same frost as the top bar. The
  // homepage only adds a soft top sheen and two quiet accent glows over a
  // thin translucent wash - never an opaque slab - so header and canvas read
  // as one continuous Mica surface. Light Mode keeps a milky alabaster sheen
  // with dark ink over it. Pure Black (OLED) is a flat true-black canvas.
  const background = useMemo(() => {
    if (isOled) return '#000000'
    const glassOpacity = Math.max(0.1, Math.min(0.9, theme.glassOpacity ?? 0.25))
    // Global Transparency slider: 70% leaves every alpha exactly as tuned;
    // above fades toward clear glass, below densifies toward opaque.
    const alpha = transparencyAlphaFactor(transparency)
    const scaled = (value: number): number =>
      Math.round(Math.min(1, value * alpha) * 1000) / 1000
    // Light UI: a softer white top light lets the tinted wash read; dark UI
    // keeps the barely-there sheen. Both scale with Transparency.
    const sheen = isLightBg
      ? `radial-gradient(125% 80% at 16% 0%, rgba(255,255,255,${scaled(0.3)}) 0%, transparent 64%)`
      : `radial-gradient(125% 80% at 16% 0%, rgba(255,255,255,${scaled(0.03)}) 0%, transparent 64%)`
    // Dark UI keeps the accent glows quiet (18% / 8%) so the canvas stays a
    // clear pane over the Acrylic backdrop; light UI uses clearer accent
    // glows (16% / 9%) so the canvas picks up the Space's colour. Both scale
    // with Transparency.
    const glowTop = `radial-gradient(110% 68% at 50% -8%, ${themeColorRgba(
      accentColor,
      (isLightBg ? 0.16 : 0.18) * alpha
    )} 0%, transparent 70%)`
    const glowBottom = `radial-gradient(100% 58% at 50% 108%, ${themeColorRgba(
      accentColor,
      (isLightBg ? 0.09 : 0.08) * alpha
    )} 0%, transparent 72%)`
    // Thin translucent wash: in light UI it is the Space's own tinted gradient
    // stops (start -> end) at a denser alpha so the homepage reads as a tinted
    // Mica pane with a clear edge against the docked sidebar; in dark UI it is
    // a barely-there smoke tint (4-8% alpha). `homeLogoInk` samples this stack,
    // so the light wash stays plain hex/rgba stops.
    const lightStops = isLightBg ? themeGradientStops(theme) : null
    const veilTop = (lightStops && parseThemeColor(lightStops.start)) || accent.baseTop
    const veilBottom = (lightStops && parseThemeColor(lightStops.end)) || accent.baseBottom
    const tintTop = scaled(
      isLightBg
        ? Math.min(0.42, 0.24 + glassOpacity * 0.14)
        : Math.min(0.12, 0.035 + glassOpacity * 0.06)
    )
    const tintBottom = scaled(
      isLightBg
        ? Math.max(0.16, Math.min(0.36, 0.16 + glassOpacity * 0.12))
        : Math.min(0.1, 0.025 + glassOpacity * 0.05)
    )
    return [
      sheen,
      glowTop,
      glowBottom,
      `linear-gradient(180deg, ${themeColorRgba(veilTop, tintTop)} 0%, ${themeColorRgba(
        veilBottom,
        tintBottom
      )} 100%)`
    ].join(', ')
  }, [theme, isLightBg, accent, accentColor, isOled, transparency])

  const pickWallpaper = async (): Promise<void> => {
    if (wallpaperBusy) return
    setWallpaperBusy(true)
    setWallpaperError(null)
    try {
      await window.lenore.pickHomeWallpaper()
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      // Strip Electron's "Error invoking remote method '…': Error:" prefix.
      setWallpaperError(raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, ''))
    } finally {
      setWallpaperBusy(false)
    }
  }

  const removeWallpaper = async (): Promise<void> => {
    if (wallpaperBusy) return
    setWallpaperBusy(true)
    setWallpaperError(null)
    try {
      await window.lenore.removeHomeWallpaper()
    } catch {
      setWallpaperError("Couldn't remove the wallpaper. Try again.")
    } finally {
      setWallpaperBusy(false)
    }
  }

  // Frosted glass pills ("Add wallpaper" / "Change wallpaper"): a subtle
  // theme-tinted translucent fill + accent hairline + inner top light over a
  // soft backdrop blur, matching the URL and search pills. Light Mode keeps a
  // frosted-white fill with dark ink so the label and accent icon stay
  // clearly legible on the alabaster wash.
  const pillBlur = 'blur(22px) saturate(155%)'
  const pillStyle: React.CSSProperties = isOled
    ? {
        background: '#0A0A0E',
        borderColor: 'rgba(255,255,255,0.08)',
        backdropFilter: pillBlur,
        WebkitBackdropFilter: pillBlur,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)'
      }
    : {
        background: isLightBg
          ? `color-mix(in srgb, ${accentHex} 12%, rgba(255,255,255,0.82))`
          : `color-mix(in srgb, ${accentHex} 14%, rgba(255,255,255,0.07))`,
        borderColor: isLightBg
          ? `color-mix(in srgb, ${accentHex} 30%, rgba(23,22,28,0.26))`
          : `color-mix(in srgb, ${accentHex} 26%, rgba(255,255,255,0.12))`,
        backdropFilter: pillBlur,
        WebkitBackdropFilter: pillBlur,
        boxShadow: `0 12px 30px -18px ${
          isLightBg ? 'rgba(23,22,28,0.32)' : accent.shadowTint
        }, inset 0 1px 0 ${isLightBg ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.1)'}`
      }
  const pillClass = `home-pill inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition disabled:opacity-50 disabled:pointer-events-none ${
    isOled
      ? 'text-[#ECEAEF] hover:brightness-125'
      : isLightBg
        ? 'text-zinc-800 hover:brightness-[0.97]'
        : 'text-white hover:brightness-110'
  }`

  const navigateTo = (value: string): void => {
    const target = value.trim()
    if (!target) return
    if (tabId) {
      window.lenore.navigateTab(tabId, target)
    } else {
      void window.lenore.createTab({ url: target, tier: 'today', activate: true })
    }
    setQuery('')
    setSuggestionsHidden(false)
    setActiveSuggestion(-1)
  }

  const submit = (event: React.FormEvent): void => {
    event.preventDefault()
    navigateTo(query)
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Escape') {
      if (suggestions.length > 0) {
        event.preventDefault()
        setSuggestionsHidden(true)
        setActiveSuggestion(-1)
      }
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return
      event.preventDefault()
      const down = event.key === 'ArrowDown'
      if (suggestionsHidden) {
        setSuggestionsHidden(false)
        setActiveSuggestion(down ? 0 : suggestions.length - 1)
        return
      }
      setActiveSuggestion((prev) =>
        prev < 0 ? (down ? 0 : suggestions.length - 1) : (prev + (down ? 1 : -1) + suggestions.length) % suggestions.length
      )
      return
    }
    if (
      event.key === 'Enter' &&
      showSuggestions &&
      activeSuggestion >= 0 &&
      activeSuggestion < suggestions.length
    ) {
      event.preventDefault()
      navigateTo(suggestions[activeSuggestion].url)
    }
  }

  const suggestionMenuStyle = {
    background: isOled
      ? '#0A0A0E'
      : isLightBg
        ? `color-mix(in srgb, ${accentHex} 7%, rgba(255,255,255,0.9))`
        : `color-mix(in srgb, ${accentHex} 10%, rgba(16,17,26,0.86))`,
    borderColor: isLightBg ? 'rgba(23,22,28,0.12)' : 'rgba(255,255,255,0.12)',
    backdropFilter: pillBlur,
    WebkitBackdropFilter: pillBlur,
    boxShadow: isLightBg
      ? '0 20px 48px -22px rgba(23,22,28,0.42)'
      : '0 24px 56px -24px rgba(0,0,0,0.78)',
    color: isOled ? '#ECEAEF' : isLightBg ? '#18181b' : '#f4f4f5',
    '--hs-hover': isLightBg ? 'rgba(23,22,28,0.055)' : 'rgba(255,255,255,0.065)',
    '--hs-active': isLightBg ? 'rgba(23,22,28,0.09)' : 'rgba(255,255,255,0.115)',
    '--hs-icon-bg': isLightBg ? 'rgba(23,22,28,0.07)' : 'rgba(255,255,255,0.08)'
  } as React.CSSProperties

  // Acrylic search plate for the wallpaper homepage: a full-bleed photo is
  // busy and saturated, so the plain frost disappears into it. The pill gets a
  // denser theme-tinted fill, a stronger backdrop blur and a bright glass rim
  // (top highlight + bottom shade) so the field reads as its own pane of
  // frosted glass over any photo. Plain-canvas keeps the lighter Mica frost.
  const acrylicBlur = 'blur(30px) saturate(185%)'
  const wallpaperSearchStyle: React.CSSProperties = focused
    ? {
        backgroundColor: isLightBg
          ? `color-mix(in srgb, ${accentHex} 8%, rgba(255,255,255,0.68))`
          : `color-mix(in srgb, ${accentHex} 16%, rgba(12,13,22,0.64))`,
        backgroundImage: isLightBg
          ? 'linear-gradient(180deg, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0.1) 52%, rgba(255,255,255,0) 100%)'
          : 'linear-gradient(180deg, rgba(255,255,255,0.18) 0%, rgba(255,255,255,0.05) 46%, rgba(255,255,255,0) 100%)',
        backdropFilter: acrylicBlur,
        WebkitBackdropFilter: acrylicBlur,
        borderColor: themeColorRgba(accentColor, isLightBg ? 0.5 : 0.6),
        boxShadow: `0 0 0 4px ${themeColorRgba(
          accentColor,
          isLightBg ? 0.14 : 0.18
        )}, 0 26px 60px -24px ${
          isLightBg ? 'rgba(23,22,28,0.4)' : 'rgba(0,0,0,0.7)'
        }, inset 0 1px 0 ${
          isLightBg ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.26)'
        }, inset 0 -1px 0 ${isLightBg ? 'rgba(23,22,28,0.06)' : 'rgba(0,0,0,0.28)'}`
      }
    : {
        backgroundColor: isLightBg
          ? `color-mix(in srgb, ${accentHex} 7%, rgba(255,255,255,0.62))`
          : `color-mix(in srgb, ${accentHex} 12%, rgba(12,13,22,0.56))`,
        backgroundImage: isLightBg
          ? 'linear-gradient(180deg, rgba(255,255,255,0.46) 0%, rgba(255,255,255,0.08) 52%, rgba(255,255,255,0) 100%)'
          : 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.04) 46%, rgba(255,255,255,0) 100%)',
        backdropFilter: acrylicBlur,
        WebkitBackdropFilter: acrylicBlur,
        borderColor: isLightBg
          ? `color-mix(in srgb, ${accentHex} 18%, rgba(23,22,28,0.2))`
          : `color-mix(in srgb, ${accentHex} 24%, rgba(255,255,255,0.32))`,
        boxShadow: `0 24px 56px -24px ${
          isLightBg ? 'rgba(23,22,28,0.36)' : 'rgba(0,0,0,0.62)'
        }, inset 0 1px 0 ${
          isLightBg ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.26)'
        }, inset 0 -1px 0 ${isLightBg ? 'rgba(23,22,28,0.05)' : 'rgba(0,0,0,0.24)'}`
      }

  // Frosted search pill: theme-tinted translucent fill, accent-mixed hairline
  // and an inner top light over a soft backdrop blur so the Mica pools drift
  // visibly through the field; focus keeps the accent ring. Same geometry.
  // Over a wallpaper photo (non-OLED) the denser acrylic plate above is used.
  const searchShellStyle: React.CSSProperties = isOled
    ? focused
      ? {
          // OLED focus: elevated #0A0A0E pill with a crisp neutral accent ring.
          background: '#0A0A0E',
          backdropFilter: pillBlur,
          WebkitBackdropFilter: pillBlur,
          borderColor: 'rgba(236,234,239,0.45)',
          boxShadow:
            '0 0 0 4px rgba(236,234,239,0.10), inset 0 1px 0 rgba(255,255,255,0.06)'
        }
      : {
          background: '#050507',
          backdropFilter: pillBlur,
          WebkitBackdropFilter: pillBlur,
          borderColor: 'rgba(255,255,255,0.08)',
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.04)'
        }
    : wallpaper
    ? wallpaperSearchStyle
    : focused
    ? {
        background: isLightBg
          ? `color-mix(in srgb, ${accentHex} 8%, rgba(255,255,255,0.74))`
          : `color-mix(in srgb, ${accentHex} 16%, rgba(16,17,26,0.62))`,
        backdropFilter: pillBlur,
        WebkitBackdropFilter: pillBlur,
        borderColor: themeColorRgba(accentColor, isLightBg ? 0.42 : 0.55),
        boxShadow: `0 0 0 4px ${themeColorRgba(
          accentColor,
          isLightBg ? 0.12 : 0.14
        )}, 0 22px 54px -24px ${accent.shadowTint}, inset 0 1px 0 ${
          isLightBg ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.12)'
        }`
      }
    : {
        background: isLightBg
          ? 'linear-gradient(180deg, rgba(255,255,255,0.82) 0%, rgba(255,255,255,0.62) 100%)'
          : 'linear-gradient(180deg, rgba(255,255,255,0.085) 0%, rgba(255,255,255,0.04) 100%)',
        backdropFilter: pillBlur,
        WebkitBackdropFilter: pillBlur,
        borderColor: isLightBg
          ? `color-mix(in srgb, ${accentHex} 26%, rgba(23,22,28,0.28))`
          : `color-mix(in srgb, ${accentHex} 26%, rgba(255,255,255,0.12))`,
        boxShadow: `0 22px 48px -26px ${
          isLightBg ? 'rgba(23,22,28,0.38)' : accent.shadowTint
        }, 0 2px 6px -2px ${
          isLightBg ? 'rgba(23,22,28,0.12)' : 'rgba(0,0,0,0)'
        }, inset 0 1px 0 ${isLightBg ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.1)'}`
      }

  // Own compositor layer + isolated stacking context: the CSS gradient
  // background then repaints cleanly (like the full-bleed wallpaper <img>)
  // when the floating sidebar overlay closes above it.
  return (
    <div
      data-lenore-home
      data-mode={isLightBg ? 'light' : 'dark'}
      data-theme={isLightBg ? 'light' : 'dark'}
      data-oled={isOled ? 'true' : undefined}
      data-home-accent={accentHex}
      className={`relative w-full h-full flex items-center justify-center overflow-hidden ${
        isOled ? 'text-[#ECEAEF]' : isLightBg ? 'text-zinc-900' : 'text-white'
      }`}
      style={{ background, transform: 'translateZ(0)', isolation: 'isolate' }}
    >
      {/* Homepage wallpaper: the full-bleed photo paints directly, with no
          veil or centre radial over it, so the art stays crisp and true to
          colour. The logo canvas picks its ink from the photo and draws its
          own tight shadow / halo. */}
      {wallpaper ? (
        <>
          <img
            data-home-wallpaper
            src={wallpaper.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute inset-0 w-full h-full object-cover select-none"
          />
          {/* Mica micro-grain over the photo (the shell's grain sits under the
              wallpaper image, so the photo needs its own 3% noise veil).
              Skipped on Pure Black (OLED): no dusty overlay. */}
          {!isOled && grainOpacity > 0 && (
            <div
              data-home-mica-grain
              aria-hidden
              className="mica-grain lnr-appearance-grain pointer-events-none absolute inset-0"
              style={{ backgroundImage: grainTexture }}
            />
          )}
        </>
      ) : null}
      {/* Film grain for the plain canvas (a wallpaper photo gets the layer
          above instead, so only one grain layer paints at a time). Driven by
          Settings > Appearance > Grain intensity via --lenore-grain-opacity;
          never mounted at 0% or on Pure Black / OLED. */}
      {!wallpaper && !isOled && grainOpacity > 0 ? (
        <div
          data-home-grain
          aria-hidden
          className="mica-grain lnr-appearance-grain pointer-events-none absolute inset-0"
          style={{ backgroundImage: grainTexture }}
        />
      ) : null}
      <main
        data-home-content
        className="home-enter relative z-10 w-full max-w-[640px] px-6 flex flex-col items-center"
      >
        {/* Lenore mark: one monochrome canvas that shows the flame at rest and
            morphs into the word LENORE on hover, touch tap or keyboard focus
            (no caption). Its ink (black or white) and, only when neither
            clears 3:1, an opposite-colour halo are chosen from the pixels
            behind the logo: the wallpaper photo when one is set, otherwise the
            theme shell + homepage gradient stack. The 112x112 box is the logo
            slot; the canvas (900x700 with transparent margins) is positioned
            around it by .home-morph-logo and the 46.75px gap below keeps the
            search bar where it was. */}
        <div
          data-home-logo-wrap
          className="relative flex items-center justify-center"
          style={{ width: 112, height: 112, marginBottom: 46.75 }}
        >
          <LenoreMorphLogo
            wallpaperUrl={wallpaper?.url ?? null}
            theme={theme}
            isLightBg={isLightBg}
            isOled={isOled}
            transparency={transparency}
            grainOpacity={grainOpacity}
            homeBackgroundCss={background}
          />
        </div>

        <form data-home-search-form onSubmit={submit} className="relative w-full">
          <div
            data-home-search-shell
            data-acrylic={wallpaper && !isOled ? 'true' : undefined}
            className="home-search flex items-center gap-2 rounded-2xl border px-4 py-2 transition-all duration-200"
            style={searchShellStyle}
          >
            <Search
              className={`w-[18px] h-[18px] shrink-0 ${
                isOled
                  ? 'text-[#9E9AA6]'
                  : isLightBg
                    ? wallpaper
                      ? 'text-zinc-600'
                      : 'text-zinc-500'
                    : wallpaper
                      ? 'text-white/80'
                      : 'text-white/55'
              }`}
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              data-home-search
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setSuggestionsHidden(false)
                setActiveSuggestion(-1)
              }}
              onFocus={() => {
                setFocused(true)
                setSuggestionsHidden(false)
              }}
              onBlur={() => {
                setFocused(false)
                setActiveSuggestion(-1)
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search the web or type a URL"
              aria-label="Search the web or type a URL"
              role="combobox"
              aria-expanded={showSuggestions}
              aria-controls="home-suggestions"
              aria-autocomplete="list"
              aria-activedescendant={activeSuggestionId}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              className={`flex-1 min-w-0 bg-transparent outline-none text-[15px] py-1.5 ${
                isOled
                  ? 'text-[#ECEAEF] placeholder-[#9E9AA6]'
                  : isLightBg
                    ? 'text-zinc-900 placeholder-zinc-500'
                    : wallpaper
                      ? 'text-white placeholder-white/70'
                      : 'text-white placeholder-white/45'
              }`}
            />
            <button
              type="submit"
              data-home-submit
              aria-label="Search"
              title="Search"
              disabled={!query.trim()}
              className={`home-search-submit w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 transition disabled:opacity-40 disabled:pointer-events-none ${
                isOled
                  ? 'border-white/10 bg-white/[0.06] hover:bg-white/10'
                  : isLightBg
                    ? 'border-black/10 bg-white/70 hover:bg-white'
                    : wallpaper
                      ? 'border-white/25 bg-white/15 hover:bg-white/25'
                      : 'border-white/15 bg-white/10 hover:bg-white/20'
              }`}
              style={{ color: accent.usable }}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
          {showSuggestions && (
            <div
              id="home-suggestions"
              role="listbox"
              data-home-suggestions
              aria-label="Search suggestions"
              className="home-suggestions"
              style={suggestionMenuStyle}
            >
              {suggestions.map((suggestion, index) => {
                const active = index === activeSuggestion
                return (
                  <button
                    key={suggestion.id}
                    id={`home-suggestion-${index}`}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-home-suggestion
                    data-suggestion-kind={suggestion.kind}
                    data-suggestion-url={suggestion.url}
                    data-active={active ? 'true' : 'false'}
                    className="home-suggestion"
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveSuggestion(index)}
                    onClick={() => navigateTo(suggestion.url)}
                  >
                    <span className="home-suggestion-icon" aria-hidden="true">
                      {suggestion.kind === 'search' ? (
                        <Search className="w-3.5 h-3.5" />
                      ) : suggestion.kind === 'bookmark' ? (
                        <BookmarkIcon className="w-3.5 h-3.5" />
                      ) : suggestion.kind === 'history' ? (
                        <Clock className="w-3.5 h-3.5" />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <span className="home-suggestion-text">
                      <span className="home-suggestion-label">{suggestion.label}</span>
                      <span className="home-suggestion-detail">{suggestion.detail}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {loading ? (
            <div
              data-home-loading
              role="status"
              aria-live="polite"
              aria-label="Loading page"
              className={`home-loading pointer-events-none absolute left-1/2 top-[calc(100%+12px)] z-20 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium backdrop-blur-xl ${
                isOled
                  ? 'border-white/10 bg-[#0A0A0E] text-[#ECEAEF]'
                  : isLightBg
                    ? 'border-black/10 bg-white/75 text-zinc-700'
                    : 'border-white/15 bg-zinc-900/65 text-white/80'
              }`}
            >
              <Loader2
                className="h-3 w-3 animate-spin motion-reduce:animate-none"
                style={{ color: accent.usable }}
                aria-hidden="true"
              />
              <span>Loading…</span>
            </div>
          ) : null}
        </form>

        {wallpaperError ? (
          <div
            data-home-wallpaper-error
            role="alert"
            className={`mt-3 px-3 py-1.5 rounded-lg text-xs backdrop-blur-xl border ${
              isLightBg
                ? 'bg-white/80 border-rose-500/30 text-rose-700'
                : 'bg-rose-950/60 border-rose-400/30 text-rose-100'
            }`}
          >
            {wallpaperError}
          </div>
        ) : null}
      </main>

      {/* Wallpaper controls: subtle glass pills in the corner */}
      <div className="absolute bottom-4 right-4 z-10 flex items-center gap-1.5">
        {wallpaper ? (
          <>
            <button
              type="button"
              data-home-wallpaper-change
              onClick={() => void pickWallpaper()}
              disabled={wallpaperBusy}
              title="Change homepage wallpaper"
              className={pillClass}
              style={pillStyle}
            >
              <ImageIcon className="w-3.5 h-3.5" style={{ color: accent.usable }} />
              <span>Change wallpaper</span>
            </button>
            <button
              type="button"
              data-home-wallpaper-remove
              onClick={() => void removeWallpaper()}
              disabled={wallpaperBusy}
              title="Remove wallpaper (use your theme colors)"
              aria-label="Remove wallpaper"
              className={`${pillClass} px-2.5`}
              style={pillStyle}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        ) : (
          <button
            type="button"
            data-home-wallpaper-add
            onClick={() => void pickWallpaper()}
            disabled={wallpaperBusy}
            title="Add a homepage wallpaper — the theme will match its colors"
            className={pillClass}
            style={pillStyle}
          >
            <ImageIcon className="w-3.5 h-3.5" style={{ color: accent.usable }} />
            <span>Add wallpaper</span>
          </button>
        )}
      </div>
    </div>
  )
}
