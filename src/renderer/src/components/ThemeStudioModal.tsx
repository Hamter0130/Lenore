import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Palette,
  Sparkles,
  Sun,
  Moon,
  Monitor,
  SunMoon,
  Layers,
  Droplet,
  Search,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Check,
  Copy,
  Pipette,
  X
} from 'lucide-react'
import {
  THEME_PRESETS,
  colorsFromPickedColor,
  contrastForUiMode,
  normalizeGlassBlur,
  normalizeGlassDarken,
  normalizeGlassStyle,
  normalizeGlassTint,
  resolveUiMode,
  themeWithWallpaper,
  withUiMode
} from '../../../shared/themes'
import { getGlassPreviewVars, parseThemeColor } from '../themeAccent'
import { themeBackdropFor } from '../themeBackdrop'
import { clampAccentForContrast, wallpaperTintSwatches } from '../../../shared/themeTokens'
import type {
  GlassStyle,
  HomeWallpaper,
  LiquidGlassTint,
  LiquidGlassTuning,
  SidebarStyle,
  Space,
  SpaceTheme,
  WallpaperPalette
} from '../../../shared/types'
import logoUrl from '../assets/lenore-flame.png'
import watermarkUrl from '../assets/lenore-watermark.png'
import {
  LIQUID_GLASS_RANGES,
  normalizeLiquidGlassTuning,
  normalizeSidebarStyle
} from '../../../shared/sidebarStyle'
import { Sheet } from './Sheet'

const SIDEBAR_STYLE_OPTIONS: { value: SidebarStyle; label: string }[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'futuristic', label: 'Futuristic' }
]

/** Same choices as Settings > Appearance > Tabs & Sidebar. */
type TabLayoutOption = 'sidebar' | 'topbar' | 'notch'
type SidebarPlacement = 'docked' | 'floating'

const TAB_LAYOUT_OPTIONS: { value: TabLayoutOption; label: string }[] = [
  { value: 'sidebar', label: 'Vertical Sidebar' },
  { value: 'topbar', label: 'Horizontal Classic' },
  { value: 'notch', label: 'Horizontal Compact' }
]

const SIDEBAR_PLACEMENT_OPTIONS: { value: SidebarPlacement; label: string }[] = [
  { value: 'docked', label: 'Docked' },
  { value: 'floating', label: 'Floating Glass' }
]

const normalizeTabLayout = (value: unknown): TabLayoutOption =>
  value === 'topbar' || value === 'notch' ? value : 'sidebar'

const normalizeSidebarPlacement = (value: unknown): SidebarPlacement =>
  value === 'floating' ? 'floating' : 'docked'

const LIQUID_GLASS_TINT_OPTIONS: { value: LiquidGlassTint; label: string }[] = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'white', label: 'White' },
  { value: 'black', label: 'Black' }
]

/** Sliders shown only while Liquid Glass is the selected Glass mode. */
const LIQUID_GLASS_SLIDERS: {
  key: 'depth' | 'strength' | 'chromaticAberration' | 'blur'
  label: string
  min: number
  max: number
  step: number
  format: (value: number) => string
}[] = [
  {
    key: 'depth',
    label: 'Depth',
    min: LIQUID_GLASS_RANGES.depth.min,
    max: LIQUID_GLASS_RANGES.depth.max,
    step: 1,
    format: (v) => `${v}px`
  },
  {
    key: 'strength',
    label: 'Strength',
    min: LIQUID_GLASS_RANGES.strength.min,
    max: LIQUID_GLASS_RANGES.strength.max,
    step: 1,
    format: (v) => `${Math.round(v)}`
  },
  {
    key: 'chromaticAberration',
    label: 'Chromatic',
    min: LIQUID_GLASS_RANGES.chromaticAberration.min,
    max: LIQUID_GLASS_RANGES.chromaticAberration.max,
    step: 1,
    format: (v) => `${Math.round(v)}`
  },
  {
    key: 'blur',
    label: 'Blur',
    min: LIQUID_GLASS_RANGES.blur.min,
    max: LIQUID_GLASS_RANGES.blur.max,
    step: 0.5,
    format: (v) => `${v}px`
  }
]

interface ThemeStudioModalProps {
  /** The active Space with its own (source) theme. */
  space: Space
  /**
   * The drawn theme for the Space: the wallpaper palette when a homepage
   * wallpaper is active (and not overridden), otherwise the Space's own theme.
   * Controls and preview follow this; edits are persisted against `space.theme`.
   */
  effectiveTheme?: SpaceTheme
  /** True when the drawn theme is the homepage wallpaper's palette. */
  wallpaperActive?: boolean
  /**
   * Whether the active sidebar renders with the light UI (Space contrast
   * 'dark', incl. a wallpaper override). Only used to compute the live glass
   * preview tokens so the sidebar matches; falls back to the edited theme.
   */
  isLightBg?: boolean
  /** Current sidebar style ('classic' | 'futuristic'); omitted = Classic. */
  sidebarStyle?: SidebarStyle
  onUpdateSidebarStyle?: (style: SidebarStyle) => void
  /** Current tab layout ('sidebar' | 'topbar' | 'notch'); omitted = Vertical Sidebar. */
  tabLayout?: TabLayoutOption
  onUpdateTabLayout?: (layout: TabLayoutOption) => void
  /** Current sidebar placement ('docked' | 'floating'); omitted = Docked. */
  sidebarMode?: SidebarPlacement
  onUpdateSidebarMode?: (mode: SidebarPlacement) => void
  /** Persisted Liquid Glass tuning (only shown while Liquid Glass is the Glass mode). */
  liquidGlass?: LiquidGlassTuning
  onUpdateLiquidGlass?: (next: LiquidGlassTuning) => void
  /** Active homepage wallpaper (shown in the preview + saved-state + dial source). */
  homeWallpaper?: HomeWallpaper | null
  /** Persistent Saved Wallpapers library (app-wide, newest first). */
  savedWallpapers?: HomeWallpaper[]
  onClose: () => void
  onUpdateTheme: (theme: SpaceTheme) => void
}

type ToneMode = 'light' | 'dark' | 'auto'
type WebsiteAppearance = 'auto' | 'light' | 'dark'

const PRESETS_BY_SOURCE: Record<'all' | 'vivid' | 'calm', SpaceTheme[]> = {
  all: THEME_PRESETS,
  vivid: THEME_PRESETS.filter((p) => p.presetSource === 'vivid'),
  calm: THEME_PRESETS.filter((p) => p.presetSource === 'calm')
}

/** Eight curated tones — four calm, four vibrant — shown as the main color dots. */
const CURATED_DOTS: SpaceTheme[] = [
  'lenore-nebula',
  'lenore-nord',
  'lenore-forest',
  'lenore-rose-quartz',
  'lenore-twilight',
  'lenore-lavender',
  'lenore-ocean',
  'lenore-sunset'
]
  .map((id) => THEME_PRESETS.find((p) => p.id === id))
  .filter((p): p is SpaceTheme => Boolean(p))

const TONE_OPTIONS: { value: ToneMode; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'auto', label: 'Auto' }
]

const WEBSITE_OPTIONS: { value: WebsiteAppearance; label: string; icon: React.ReactNode }[] = [
  { value: 'auto', label: 'Auto', icon: <Monitor className="h-2.5 w-2.5" /> },
  { value: 'light', label: 'Light', icon: <Sun className="h-2.5 w-2.5" /> },
  { value: 'dark', label: 'Dark', icon: <Moon className="h-2.5 w-2.5" /> }
]

const GLASS_STYLE_OPTIONS: { value: GlassStyle; label: string }[] = [
  { value: 'solid', label: 'Solid' },
  { value: 'acrylic', label: 'Acrylic' },
  { value: 'frosted', label: 'Frosted' },
  { value: 'liquid-glass', label: 'Liquid Glass' }
]

/** Strips Electron's "Error invoking remote method '<channel>':" wrapper for display. */
function cleanIpcError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  const cleaned = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim()
  return cleaned || 'Something went wrong. Try again.'
}

/** Compact pill-shaped segmented control (Tone, Glass, Website appearance). */
const Segmented = ({
  options,
  value,
  onChange
}: {
  options: { value: string; label: string; icon?: React.ReactNode }[]
  value: string
  onChange: (value: string) => void
}) => (
  <div className="lenore-seg">
    {options.map((opt) => {
      const active = opt.value === value
      return (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={active}
          className="lenore-seg-btn"
        >
          {opt.icon}
          {opt.label}
        </button>
      )
    })}
  </div>
)

/** Studio sections shown in the left rail (all stay mounted; only the active one is shown). */
type StudioView = 'palettes' | 'color' | 'glass'

const VIEW_TITLES: Record<StudioView, string> = {
  palettes: 'Palettes',
  color: 'Color & Mode',
  glass: 'Glass & Sliders'
}

/** Short studio copy for each palette card (the preset name is rendered separately). */
const PALETTE_COPY: Record<string, string> = {
  'lenore-ocean': 'Deep cobalt blues with an electric edge for sharp, focused sessions.',
  'lenore-twilight': 'Dusky violet drifting into soft indigo twilight tones.',
  'lenore-sunset': 'Warm coral and amber gradients glowing like golden hour.',
  'lenore-mint': 'Fresh mint and sea-glass greens for a cool, airy workspace.',
  'lenore-lavender': 'Soft lavender haze with gentle lilac highlights.',
  'lenore-pure-black': 'True-black OLED surfaces with crisp hairlines and zero haze.',
  'lenore-graphite': 'Cool steel-blue graphite with a crisp metallic sheen.',
  'lenore-nebula': 'Cosmic violet and magenta bloom across a midnight sky.',
  'lenore-forest': 'Earthy matcha greens that feel grounded and natural.',
  'lenore-paper': 'Sun-warmed paper tones with a soft editorial calm.',
  'lenore-nord': 'Crisp Nordic frost blues and pale arctic greys.',
  'lenore-rose-quartz': 'Blushing quartz pinks with a delicate, polished finish.',
  'lenore-midnight-amber': 'Dark amber embers glowing against a deep midnight base.',
  'lenore-quiet-forest': 'Charcoal, moss and slate grounded by a warm sand accent.',
  'lenore-minimal-green': 'Deep forest greens with a calm sage accent for quiet focus.',
  'lenore-arabica-crema': 'Crema, caramel and arabica browns with a roasted olive accent.',
  'lenore-misty-slate': 'Cool cinder and chimney slates lifted by pale blue dolphin mist.',
  'lenore-eucalyptus-plaster': 'Eucalyptus sage and misty blue over warm plaster white.',
  'lenore-dusty-rose-taupe': 'Dusty rose, taupe and muted plum with a soft blue undertone.'
}

/**
 * Advanced Color Picker model. The dot matrix has 13 hue columns and 13
 * saturation rows (vivid at the top, neutral at the bottom); the vertical
 * double-pill slider beside it sets HSL lightness (white at the top, black at
 * the bottom). The picked color is hsl(hue[col], sat[row], lightness).
 */
const PICKER_COLS = 13
const PICKER_ROWS = 13
const PICKER_HUES = [352, 20, 44, 80, 106, 133, 157, 180, 208, 236, 263, 294, 327]
const PICKER_SATS = Array.from(
  { length: PICKER_ROWS },
  (_, row) => 1 - (0.95 * row) / (PICKER_ROWS - 1)
)
const PICKER_LIGHT_MIN = 0.07
const PICKER_LIGHT_MAX = 0.96
const PICKER_PRESETS: { hex: string; name: string }[] = [
  { hex: '#ef4444', name: 'Red' },
  { hex: '#45a05e', name: 'Green' },
  { hex: '#8fe22e', name: 'Lime' },
  { hex: '#b58f8f', name: 'Mauve' },
  { hex: '#56b1f2', name: 'Blue' },
  { hex: '#0b0b0d', name: 'Black' }
]

/** Parses '#rgb' / '#rrggbb' (hash optional) into a lowercase '#rrggbb', or null. */
function normalizeHexColor(input: string): string | null {
  const raw = input.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw
      .split('')
      .map((c) => c + c)
      .join('')}`.toLowerCase()
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`.toLowerCase()
  return null
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  let h = 0
  let s = 0
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
    else if (max === gn) h = ((bn - rn) / d + 2) * 60
    else h = ((rn - gn) / d + 4) * 60
  }
  return { h, s: Math.max(0, Math.min(1, s)), l: Math.max(0, Math.min(1, l)) }
}

function hslToHex(h: number, s: number, l: number): string {
  const hn = ((h % 360) + 360) % 360
  const sn = Math.max(0, Math.min(1, s))
  const ln = Math.max(0, Math.min(1, l))
  const c = (1 - Math.abs(2 * ln - 1)) * sn
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1))
  const m = ln - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (hn < 60) [r, g, b] = [c, x, 0]
  else if (hn < 120) [r, g, b] = [x, c, 0]
  else if (hn < 180) [r, g, b] = [0, c, x]
  else if (hn < 240) [r, g, b] = [0, x, c]
  else if (hn < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const channel = (v: number): string =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0')
  return `#${channel(r)}${channel(g)}${channel(b)}`
}

/** Nearest dot-matrix hue column (circular hue distance). */
function nearestPickerCol(h: number): number {
  let best = 0
  let bestD = 361
  PICKER_HUES.forEach((ph, i) => {
    const d = Math.abs(((((h - ph + 180) % 360) + 360) % 360) - 180)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** Nearest dot-matrix saturation row. */
function nearestPickerRow(s: number): number {
  let best = 0
  let bestD = 2
  PICKER_SATS.forEach((ps, i) => {
    const d = Math.abs(ps - s)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/**
 * Memoized preset card for the Palettes grid: glowing ambient corner, faint
 * Lenore flame watermark bleeding off the top-right corner, title + copy, three
 * palette dots and an iOS-style apply switch. Only re-renders when its selected
 * state flips.
 */
const PresetCard = React.memo<{
  preset: SpaceTheme
  selected: boolean
  onSelect: (preset: SpaceTheme) => void
}>(({ preset, selected, onSelect }) => {
  const primary = preset.accent || preset.colors[0]
  const isCalm = preset.presetSource === 'calm'
  // Pure Black carries its own OLED pill label on the Calm badge style.
  const isOledPreset = preset.id === 'lenore-pure-black'
  const description =
    PALETTE_COPY[preset.id] ?? `${isCalm ? 'Calm' : 'Vivid'} Lenore palette for your Space.`
  const badgeBackground = `linear-gradient(140deg, ${preset.colors[0]}, ${
    preset.colors[preset.colors.length - 1]
  })`
  return (
    <button
      type="button"
      onClick={() => onSelect(preset)}
      aria-pressed={selected}
      data-palette-card={preset.id}
      className="ts-card"
      style={{ '--ts-primary': primary } as React.CSSProperties}
    >
      <span className="ts-card-glow" aria-hidden="true" />
      <img
        className="ts-card-watermark"
        src={watermarkUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <span className="ts-card-top">
        <span className="ts-card-badge" style={{ background: badgeBackground }}>
          <Palette className="h-[15px] w-[15px]" aria-hidden="true" />
        </span>
        <span
          className={`ts-card-pill ${
            isCalm || isOledPreset ? 'is-calm' : 'is-vivid'
          }`}
        >
          {isOledPreset ? 'OLED' : isCalm ? 'Calm' : 'Vivid'}
        </span>
      </span>
      <span className="ts-card-title">{preset.name}</span>
      <span className="ts-card-desc">{description}</span>
      <span className="ts-card-foot">
        <span className="ts-card-dots" aria-hidden="true">
          {preset.colors.map((c, i) => (
            <span key={i} className="ts-card-dot" style={{ backgroundColor: c }} />
          ))}
        </span>
        <span className="ts-card-connect">
          <span className="ts-card-connect-label">{selected ? 'Connected' : 'Apply'}</span>
          <span className="ts-switch" data-on={selected ? 'true' : 'false'} aria-hidden="true">
            <span className="ts-switch-knob" />
          </span>
        </span>
      </span>
    </button>
  )
})
PresetCard.displayName = 'PresetCard'

/** Normalizes any theme for display in the studio (chrome defaults, no grain). */
function normalizeDisplayTheme(theme: SpaceTheme): SpaceTheme {
  return {
    vibrancy: 0.95,
    harmony: 'analogous',
    ...theme,
    // Dark Mode is every theme's default: only an explicit Tone 'light'
    // selects Light UI, and `contrast` always follows that resolved mode.
    ...withUiMode(theme),
    // Acrylic is the default sidebar surface; grain is no longer exposed.
    glassStyle: normalizeGlassStyle(theme.glassStyle),
    // Frosted Blur and Tint are separate sliders (0..1 each); profiles saved
    // before the split only carry glassOpacity, which seeds both so nothing
    // changes visually until a slider is moved.
    glassBlur: normalizeGlassBlur(theme.glassBlur, theme.glassOpacity ?? 0.25),
    glassTint: normalizeGlassTint(theme.glassTint, theme.glassOpacity ?? 0.25),
    // Frosted Darken (0..1, default 0 = untouched glass) is per Space.
    glassDarken: normalizeGlassDarken(theme.glassDarken),
    grain: 0
  }
}

/**
 * Resolves the wallpaper-drawn theme for a Space's own theme, mirroring what
 * the main process broadcasts, so the studio preview matches after a save.
 */
function wallpaperDrawnTheme(base: SpaceTheme, palette: WallpaperPalette): SpaceTheme {
  const wallpaperLike = {
    file: palette.sourceFile ?? '',
    url: '',
    addedAt: 0,
    theme: {
      id: 'wallpaper',
      name: 'Wallpaper',
      colors: palette.colors,
      angle: 145,
      grain: 0,
      glassOpacity: base.glassOpacity ?? 0.25,
      accent: palette.contrast === 'dark' ? palette.accentOnLight : palette.accentOnDark,
      contrast: palette.contrast,
      presetSource: 'custom' as const
    }
  }
  const next = normalizeDisplayTheme(
    themeWithWallpaper(withUiMode({ ...base, wallpaperOverride: false }), wallpaperLike)
  )
  // Drawing the pure wallpaper palette never carries a picked wallpaper tint.
  delete next.wallpaperTint
  return next
}

/** Identity key for a theme: changes only when something visible in the studio changes. */
function themeIdentity(theme: SpaceTheme): string {
  return [
    theme.id,
    theme.name,
    theme.accent,
    theme.contrast,
    theme.toneMode ?? '',
    theme.colors.join(','),
    theme.glassStyle ?? '',
    theme.glassOpacity ?? '',
    theme.glassBlur ?? '',
    theme.glassTint ?? '',
    theme.glassDarken ?? '',
    theme.websiteAppearance ?? '',
    theme.wallpaperOverride === true ? '1' : '0',
    theme.wallpaperTint ?? '',
    theme.wallpaperPalette?.sourceFile ?? '',
    theme.wallpaperPalette?.accentOnDark ?? '',
    theme.wallpaperPalette?.accentOnLight ?? '',
    theme.wallpaperPalette?.contrast ?? '',
    theme.wallpaperPalette?.colors.join(',') ?? '',
    theme.wallpaperPalette?.swatches?.join(',') ?? ''
  ].join('|')
}

export const ThemeStudioModal: React.FC<ThemeStudioModalProps> = ({
  space,
  effectiveTheme,
  isLightBg: surfaceLight,
  sidebarStyle = 'classic',
  onUpdateSidebarStyle,
  tabLayout = 'sidebar',
  onUpdateTabLayout,
  sidebarMode = 'docked',
  onUpdateSidebarMode,
  liquidGlass,
  onUpdateLiquidGlass,
  homeWallpaper = null,
  savedWallpapers = [],
  onClose,
  onUpdateTheme
}) => {
  const lgTuning = normalizeLiquidGlassTuning(liquidGlass)
  // The studio shows the *drawn* theme for the Space (the wallpaper palette
  // when a homepage wallpaper is active and not overridden) but persists edits
  // against the Space's own stored theme (`space.theme`), so the wallpaper
  // palette is never frozen into a manual preset unless the user edits colors.
  const sourceTheme = space.theme
  const drawnTheme = effectiveTheme ?? sourceTheme
  const incomingDisplay = normalizeDisplayTheme(drawnTheme)
  const incomingKey = themeIdentity(incomingDisplay)
  const sourceKey = themeIdentity(normalizeDisplayTheme(sourceTheme))
  const [theme, setTheme] = useState<SpaceTheme>(() => incomingDisplay)
  const [view, setView] = useState<StudioView>('palettes')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'vivid' | 'calm'>('all')

  // Persist drag/slider changes at most every ~220 ms, and flush on close.
  const themeRef = useRef(theme)
  themeRef.current = theme
  const updateThemeRef = useRef(onUpdateTheme)
  updateThemeRef.current = onUpdateTheme
  const saveTimerRef = useRef<number | null>(null)

  // Pointer drags on the color picker are coalesced to one update per animation frame.
  const pickerRafRef = useRef<number | null>(null)
  const pendingPickRef = useRef<string | null>(null)
  // Hex field draft (null = show the live hex) + copy-to-clipboard feedback.
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  const [hexCopied, setHexCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const nativeColorRef = useRef<HTMLInputElement | null>(null)

  // Wallpaper preview / library UI state.
  const [wallpaperBusy, setWallpaperBusy] = useState(false)
  const [wallpaperError, setWallpaperError] = useState<string | null>(null)
  const [wallpaperNotice, setWallpaperNotice] = useState<string | null>(null)
  const [wallpaperDragOver, setWallpaperDragOver] = useState(false)
  const [wallpaperPreviewFailed, setWallpaperPreviewFailed] = useState(false)

  // New wallpaper URL → give the image another chance to load.
  useEffect(() => {
    setWallpaperPreviewFailed(false)
  }, [homeWallpaper?.url])

  // Auto-dismiss the short success notice ("Saved to your library", ...).
  useEffect(() => {
    if (!wallpaperNotice) return
    const t = window.setTimeout(() => setWallpaperNotice(null), 2800)
    return () => window.clearTimeout(t)
  }, [wallpaperNotice])

  // Preview facts: a real custom image (that loaded) or the built-in default
  // look (theme gradient + Lenore flame logo, mirroring the new-tab page).
  const previewIsCustom = Boolean(homeWallpaper && !wallpaperPreviewFailed)
  const previewSrc = previewIsCustom ? homeWallpaper!.url : logoUrl
  const defaultPreviewStyle: React.CSSProperties = {
    background: `linear-gradient(145deg, ${theme.colors.join(', ')})`
  }
  const activeWallpaperHash = homeWallpaper?.hash ?? ''
  const isWallpaperSaved = Boolean(
    homeWallpaper &&
      activeWallpaperHash &&
      savedWallpapers.some((s) => s.hash === activeWallpaperHash)
  )

  // The Space's own stored theme (without the drawn wallpaper palette): chrome
  // and tone edits made while the wallpaper is drawn persist onto this.
  const sourceRef = useRef<SpaceTheme>(normalizeDisplayTheme(sourceTheme))
  const sourceKeyRef = useRef(sourceKey)
  if (sourceKeyRef.current !== sourceKey) {
    sourceKeyRef.current = sourceKey
    sourceRef.current = normalizeDisplayTheme(sourceTheme)
  }
  const incomingKeyRef = useRef(incomingKey)

  /** Translates the displayed theme into what gets saved on the Space. */
  const toPersisted = (display: SpaceTheme): SpaceTheme => {
    const base = sourceRef.current
    const palette = base.wallpaperPalette ?? display.wallpaperPalette
    const pickedTone =
      display.toneMode === 'light' || display.toneMode === 'dark' || display.toneMode === 'auto'
    if (display.id === 'wallpaper-tint') {
      // A color picked from the wallpaper's "From wallpaper" options: persist
      // it as a tint on top of the Space's own base preset (which stays intact
      // for when the wallpaper is removed) and lock the manual override.
      return {
        ...base,
        grain: 0,
        contrast: pickedTone ? display.contrast : base.contrast,
        toneMode: display.toneMode,
        glassStyle: display.glassStyle,
        glassOpacity: display.glassOpacity,
        glassBlur: display.glassBlur,
        glassTint: display.glassTint,
        glassDarken: display.glassDarken,
        websiteAppearance: display.websiteAppearance,
        wallpaperPalette: palette,
        wallpaperOverride: true,
        wallpaperTint: display.wallpaperTint ?? base.wallpaperTint
      }
    }
    if (display.id !== 'wallpaper') {
      // A manual palette (preset, custom hue, or explicit override): save it
      // as-is, keeping the wallpaper palette attached so the Wallpaper dot can
      // restore it later (unless the wallpaper was removed). Any wallpaper tint
      // is dropped: the manual palette's own accent wins.
      const next: SpaceTheme = {
        ...display,
        grain: 0,
        wallpaperPalette: palette,
        wallpaperOverride: display.wallpaperOverride === true
      }
      delete next.wallpaperTint
      return next
    }
    // Still drawing the wallpaper palette: persist only the chrome/tone keys
    // onto the Space's own theme, plus the override flag (no tint).
    const next: SpaceTheme = {
      ...base,
      grain: 0,
      contrast: pickedTone ? display.contrast : base.contrast,
      toneMode: display.toneMode,
      glassStyle: display.glassStyle,
      glassOpacity: display.glassOpacity,
      glassBlur: display.glassBlur,
      glassTint: display.glassTint,
      glassDarken: display.glassDarken,
      websiteAppearance: display.websiteAppearance,
      wallpaperPalette: palette,
      wallpaperOverride: display.wallpaperOverride === true
    }
    delete next.wallpaperTint
    return next
  }
  const toPersistedRef = useRef(toPersisted)
  toPersistedRef.current = toPersisted

  // Adopt external changes (wallpaper added/removed, Space switch, the sidebar
  // popover Dark/Light toggle) unless the local state already matches them.
  useEffect(() => {
    if (incomingKeyRef.current === incomingKey) return
    incomingKeyRef.current = incomingKey
    if (themeIdentity(themeRef.current) === incomingKey) return
    const nextDisplay = normalizeDisplayTheme(effectiveTheme ?? sourceTheme)
    themeRef.current = nextDisplay
    setTheme(nextDisplay)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingKey, sourceKey])

  useEffect(
    () => () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
        updateThemeRef.current(toPersistedRef.current(themeRef.current))
      }
      if (pickerRafRef.current !== null) window.cancelAnimationFrame(pickerRafRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    },
    []
  )

  const commit = (next: SpaceTheme, immediate = false) => {
    // Grain stays at 0 so the glass never picks up the dusty texture again.
    const clean: SpaceTheme = { ...next, grain: 0 }
    const persisted = toPersisted(clean)
    themeRef.current = clean
    setTheme(clean)
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (immediate) {
      onUpdateTheme(persisted)
      return
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      updateThemeRef.current(toPersistedRef.current(clean))
    }, 220)
  }

  // The wallpaper palette attached to the Space (null when no wallpaper).
  const wallpaperPalette = drawnTheme.wallpaperPalette ?? sourceTheme.wallpaperPalette ?? null

  // Any manual edit detaches the theme from its preset: give it its own
  // identity so the old preset card is no longer shown as selected and the
  // preview label reflects that this is a custom theme.
  const asCustomTheme = (next: SpaceTheme): SpaceTheme => ({
    ...next,
    id: 'custom',
    name: 'Custom Theme',
    presetSource: 'custom'
  })

  // ---------------------------------------------------------------------------
  // Wallpaper preview + Saved Wallpapers library actions
  // ---------------------------------------------------------------------------
  const runWallpaper = async (task: () => Promise<void>): Promise<void> => {
    if (wallpaperBusy) return
    setWallpaperBusy(true)
    setWallpaperError(null)
    setWallpaperNotice(null)
    try {
      await task()
    } catch (err) {
      setWallpaperError(cleanIpcError(err))
    } finally {
      setWallpaperBusy(false)
    }
  }

  const handleChangeWallpaper = (): void => {
    void runWallpaper(async () => {
      const result = await window.lenore.pickHomeWallpaper()
      if (result) setWallpaperNotice(null)
    })
  }

  /** Handles an image dropped on the preview box (or its buttons). */
  const handleWallpaperDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    e.stopPropagation()
    setWallpaperDragOver(false)
    const file = e.dataTransfer?.files?.[0]
    if (!file) return
    void runWallpaper(async () => {
      if (file.type && !file.type.startsWith('image/')) {
        throw new Error('Unsupported image type. Choose a PNG or JPG image.')
      }
      const filePath = window.lenore.getPathForFile(file)
      if (!filePath) {
        throw new Error("Couldn't read that file. Try a PNG or JPG image.")
      }
      const result = await window.lenore.setHomeWallpaper(filePath)
      if (!result) throw new Error("Couldn't read that image. Try a PNG or JPG file.")
    })
  }

  const handleWallpaperDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!Array.from(e.dataTransfer?.types ?? []).includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    if (!wallpaperDragOver) setWallpaperDragOver(true)
  }

  const handleWallpaperDragLeave = (e: React.DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const next = e.relatedTarget as Node | null
    if (next && e.currentTarget.contains(next)) return
    setWallpaperDragOver(false)
  }

  const handleSaveWallpaper = (): void => {
    void runWallpaper(async () => {
      const entry = await window.lenore.saveHomeWallpaper()
      if (!entry) throw new Error('Set a wallpaper before saving it to your library.')
      setWallpaperNotice('Saved to your library')
    })
  }

  const handleResetWallpaper = (): void => {
    void runWallpaper(async () => {
      await window.lenore.removeHomeWallpaper()
      setWallpaperNotice('Restored the default Lenore wallpaper')
    })
  }

  const handleApplySavedWallpaper = (entry: HomeWallpaper): void => {
    void runWallpaper(async () => {
      const result = await window.lenore.applySavedWallpaper(entry.file)
      if (!result) {
        throw new Error("Couldn't apply that wallpaper. It may have been removed.")
      }
    })
  }

  const handleDeleteSavedWallpaper = (entry: HomeWallpaper): void => {
    void runWallpaper(async () => {
      const removed = await window.lenore.deleteSavedWallpaper(entry.file)
      if (!removed) throw new Error("Couldn't remove that saved wallpaper. Try again.")
    })
  }

  const handleReextractColors = (): void => {
    void runWallpaper(async () => {
      const result = await window.lenore.reextractWallpaperColors()
      if (!result) throw new Error('Set a wallpaper to extract colors from it.')
      setWallpaperNotice('Colors re-extracted from the wallpaper')
    })
  }

  // Filter tabs (All / Vivid / Calm) + the palette search box.
  const paletteResults = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return PRESETS_BY_SOURCE[filter]
    return PRESETS_BY_SOURCE[filter].filter((preset) => {
      const copy = PALETTE_COPY[preset.id] ?? ''
      return `${preset.name} ${copy} ${preset.presetSource ?? ''}`.toLowerCase().includes(q)
    })
  }, [filter, query])

  const isLightBg = theme.contrast === 'dark'

  // Extra color options sampled from the wallpaper (dominant colors extracted
  // from the image, or the tonal fallback for palettes saved before extraction
  // existed). Picking one uses it as the Space's accent and locks the manual
  // theme (Match Wallpaper turns OFF) with the wallpaper still behind. Mirrors
  // themeWithWallpaper's contrast rule so the pressed swatch matches the accent
  // the Theme Engine resolves for the picked tint. This same list is the
  // Advanced Dial's stops, so swatches and dial always agree.
  // Dark UI unless the Space's Tone explicitly says 'light' (same rule as
  // themeWithWallpaper / resolveUiMode: unset / 'auto' / 'dark' all draw dark).
  const wallpaperTintUiContrast: 'light' | 'dark' =
    resolveUiMode(sourceTheme) === 'light' ? 'dark' : 'light'
  const wallpaperSwatches = wallpaperPalette
    ? wallpaperTintSwatches(wallpaperPalette).map((raw) => ({
        raw,
        accent: clampAccentForContrast(raw, wallpaperTintUiContrast)
      }))
    : []

  // ---------------------------------------------------------------------------
  // Advanced Color Picker. The card beside the extracted-colors panel is a
  // dot-matrix HSL picker (13 hue columns x 13 saturation rows) with a vertical
  // lightness slider, a hex field (copy + eyedropper) and preset swatches.
  // Picking any color builds a whole theme from it: the gradient stops are
  // derived from the picked color (colorsFromPickedColor) and the accent is
  // that color, so the shell backdrop, sidebar fill, tab strip and panels all
  // follow the picker. With a wallpaper active the pick is stored as the
  // wallpaper override tint (same path as the "From wallpaper" swatches);
  // without one it recolors the Space's own theme directly. The extracted
  // wallpaper colors stay one click away in the side panel and keep the
  // picker's selection in sync when they are applied.
  // ---------------------------------------------------------------------------
  const extractedStops = wallpaperSwatches
  const stopCount = extractedStops.length
  const hasStops = stopCount > 0

  // Nearest extracted color to the drawn accent (fallback selection while the
  // wallpaper palette itself is what's being drawn).
  const nearestStopRaw = (() => {
    if (!stopCount) return -1
    const accent = theme.accent.toLowerCase()
    const exact = extractedStops.findIndex((s) => s.accent.toLowerCase() === accent)
    if (exact >= 0) return exact
    const rgb = parseThemeColor(theme.accent)
    if (!rgb) return 0
    let best = 0
    let bestD = Infinity
    extractedStops.forEach((s, i) => {
      const c = parseThemeColor(s.raw)
      if (!c) return
      const d = (c.r - rgb.r) ** 2 + (c.g - rgb.g) ** 2 + (c.b - rgb.b) ** 2
      if (d < bestD) {
        bestD = d
        best = i
      }
    })
    return best
  })()

  // The color the picker shows: an explicitly picked wallpaper tint wins, then
  // the nearest extracted color while the wallpaper palette is drawn, else the
  // Space's own accent.
  const pickedTint =
    theme.wallpaperOverride === true && typeof theme.wallpaperTint === 'string'
      ? normalizeHexColor(theme.wallpaperTint)
      : null
  const pickerHex = (
    pickedTint ??
    (hasStops && theme.wallpaperOverride !== true
      ? extractedStops[nearestStopRaw].raw
      : theme.accent)
  ).toLowerCase()
  const pickerHexUpper = pickerHex.toUpperCase()
  const pickerRgb = parseThemeColor(pickerHex) ?? { r: 128, g: 128, b: 128 }
  const pickerHsl = rgbToHsl(pickerRgb.r, pickerRgb.g, pickerRgb.b)
  const pickerCol = nearestPickerCol(pickerHsl.h)
  const pickerRow = nearestPickerRow(pickerHsl.s)
  const pickerLight = Math.max(PICKER_LIGHT_MIN, Math.min(PICKER_LIGHT_MAX, pickerHsl.l))
  const pickerHueColor = hslToHex(PICKER_HUES[pickerCol], 0.9, 0.55)
  // Lightness slider thumb position (0 = top / white, 1 = bottom / black).
  const pickerLightT = 1 - pickerLight
  // Index of the extracted stop the current color matches exactly, if any.
  const matchedStop = extractedStops.findIndex((s) => s.raw.toLowerCase() === pickerHex)

  // Static dot colors: one per (hue column, saturation row) cell.
  const pickerDots = useMemo(() => {
    const list: { col: number; row: number; color: string }[] = []
    for (let row = 0; row < PICKER_ROWS; row++) {
      for (let col = 0; col < PICKER_COLS; col++) {
        list.push({ col, row, color: hslToHex(PICKER_HUES[col], PICKER_SATS[row], 0.56) })
      }
    }
    return list
  }, [])

  /** Applies any picked color as the Space's theme (gradient + accent, live preview, saved). */
  const applyPickerColor = (raw: string): void => {
    const hex = normalizeHexColor(raw)
    if (!hex) return
    pendingPickRef.current = null
    if (wallpaperPalette) {
      handleSelectWallpaperTint(hex)
      return
    }
    // No wallpaper behind the Space: recolor its own theme directly — the
    // gradient stops follow the picked color, not just the accent.
    const base = sourceRef.current
    // Single source of truth: Dark UI unless the Space's Tone is 'light'.
    const contrast: 'dark' | 'light' = contrastForUiMode(resolveUiMode(base))
    const accent = clampAccentForContrast(hex, contrast)
    const colors = colorsFromPickedColor(hex, contrast) ?? base.colors
    commit(
      {
        ...base,
        id: 'custom',
        name: 'Custom Theme',
        colors,
        accent,
        presetSource: 'custom'
      },
      true
    )
  }

  /** Coalesces drag updates to one apply per animation frame. */
  const queuePick = (hex: string): void => {
    pendingPickRef.current = hex
    if (pickerRafRef.current !== null) return
    pickerRafRef.current = window.requestAnimationFrame(() => {
      pickerRafRef.current = null
      const next = pendingPickRef.current
      pendingPickRef.current = null
      if (next) applyPickerColor(next)
    })
  }

  // Apply the extracted color at `index` (side-panel swatch button).
  const applyStop = (index: number): void => {
    if (!hasStops) return
    const clamped = Math.max(0, Math.min(stopCount - 1, index))
    const stop = extractedStops[clamped]
    if (stop) applyPickerColor(stop.raw)
  }

  /** Color for a matrix cell at the given lightness (0..1). */
  const pickerColorAt = (col: number, row: number, light: number): string =>
    hslToHex(PICKER_HUES[col], PICKER_SATS[row], light)

  // Drag / click on the dot matrix: snap to the cell under the pointer.
  const handleFieldPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.type === 'pointermove' && e.buttons !== 1) return
    if (e.type === 'pointerdown') {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.focus({ preventScroll: true })
    }
    const dots = e.currentTarget.querySelector('.ts-picker-dots')
    if (!dots) return
    const rect = dots.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const col = Math.max(
      0,
      Math.min(PICKER_COLS - 1, Math.floor(((e.clientX - rect.left) / rect.width) * PICKER_COLS))
    )
    const row = Math.max(
      0,
      Math.min(PICKER_ROWS - 1, Math.floor(((e.clientY - rect.top) / rect.height) * PICKER_ROWS))
    )
    queuePick(pickerColorAt(col, row, pickerLight))
  }

  // Keyboard on the dot matrix: arrows step hue (left/right) and saturation
  // (up/down); Home/End jump to the red / pink end of the hue row.
  const handleFieldKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    let col = pickerCol
    let row = pickerRow
    if (e.key === 'ArrowLeft') col -= 1
    else if (e.key === 'ArrowRight') col += 1
    else if (e.key === 'ArrowUp') row -= 1
    else if (e.key === 'ArrowDown') row += 1
    else if (e.key === 'Home') col = 0
    else if (e.key === 'End') col = PICKER_COLS - 1
    else return
    e.preventDefault()
    col = Math.max(0, Math.min(PICKER_COLS - 1, col))
    row = Math.max(0, Math.min(PICKER_ROWS - 1, row))
    if (col === pickerCol && row === pickerRow) return
    applyPickerColor(pickerColorAt(col, row, pickerLight))
  }

  // Drag / click on the lightness slider (top = white, bottom = black).
  const handleLightPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.type === 'pointermove' && e.buttons !== 1) return
    if (e.type === 'pointerdown') {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      e.currentTarget.focus({ preventScroll: true })
    }
    const rect = e.currentTarget.getBoundingClientRect()
    if (!rect.height) return
    const t = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    const light = Math.max(PICKER_LIGHT_MIN, Math.min(PICKER_LIGHT_MAX, 1 - t))
    queuePick(hslToHex(PICKER_HUES[pickerCol], PICKER_SATS[pickerRow], light))
  }

  // Keyboard on the lightness slider: 5% steps (Shift = 10%), Home/End extremes.
  const handleLightKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? 0.1 : 0.05
    let light = pickerLight
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') light += step
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') light -= step
    else if (e.key === 'Home') light = PICKER_LIGHT_MAX
    else if (e.key === 'End') light = PICKER_LIGHT_MIN
    else return
    e.preventDefault()
    light = Math.max(PICKER_LIGHT_MIN, Math.min(PICKER_LIGHT_MAX, light))
    applyPickerColor(pickerColorAt(pickerCol, pickerRow, light))
  }

  // The hex field edits a local draft (#rrggbb or #rgb) and commits on Enter.
  const commitHexDraft = (): void => {
    if (hexDraft === null) return
    const parsed = normalizeHexColor(hexDraft)
    if (parsed) {
      setHexDraft(null)
      applyPickerColor(parsed)
    }
  }

  const handleCopyHex = (): void => {
    const text = pickerHexUpper
    const done = (): void => {
      setHexCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setHexCopied(false), 1400)
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(done).catch(() => {})
      }
    } catch {
      /* clipboard unavailable: nothing to copy into */
    }
  }

  // Eyedropper: the screen EyeDropper API when the runtime offers it, otherwise
  // the native color input (which opens the OS color dialog / picker).
  const handleEyedropper = (): void => {
    type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> }
    const Ctor = (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper
    if (Ctor) {
      try {
        new Ctor()
          .open()
          .then((res) => {
            if (res && res.sRGBHex) applyPickerColor(res.sRGBHex)
          })
          .catch(() => {
            /* cancelled */
          })
        return
      } catch {
        /* fall through to the native color input */
      }
    }
    const input = nativeColorRef.current
    if (input) input.click()
  }

  const handleSelectPreset = (preset: SpaceTheme): void => {
    // Each preset opens in the tone it was designed for: dark palettes open in
    // Dark Mode (the default); a preset carrying `toneMode: 'light'` opens in
    // Light UI with its paired contrast. Tone > Light/Dark still flips either.
    const uiMode = resolveUiMode(preset)
    commit(
      {
        ...preset,
        grain: 0,
        contrast: contrastForUiMode(uiMode),
        toneMode: uiMode,
        websiteAppearance: themeRef.current.websiteAppearance ?? 'auto',
        // The Glass Style is a chrome preference: keep the user's pick when
        // switching palettes instead of snapping back to Acrylic.
        glassStyle: themeRef.current.glassStyle ?? 'acrylic',
        // Frosted Blur + Tint are chrome preferences too: a preset only brings
        // its own glassOpacity, so keep the Space's separate slider values.
        glassBlur: normalizeGlassBlur(themeRef.current.glassBlur, themeRef.current.glassOpacity ?? 0.25),
        glassTint: normalizeGlassTint(themeRef.current.glassTint, themeRef.current.glassOpacity ?? 0.25),
        // Frosted Darken is a chrome preference too: keep it per Space.
        glassDarken: normalizeGlassDarken(themeRef.current.glassDarken),
        // A preset picked while the wallpaper is drawn becomes a manual
        // override; the palette stays attached so "Wallpaper" can restore it.
        ...(wallpaperPalette ? { wallpaperPalette, wallpaperOverride: true } : {})
      },
      true
    )
  }

  /** Returns to the wallpaper palette (clears a manual override). */
  const handleSelectWallpaper = (): void => {
    const palette = wallpaperPalette
    if (!palette) return
    // Resolve through the shared wallpaper resolver so the drawn theme matches
    // exactly what the main process will broadcast after the save.
    const next = wallpaperDrawnTheme(sourceRef.current, palette)
    commit({ ...next, wallpaperOverride: false }, true)
  }

  // Match Wallpaper (per Space): ON draws the wallpaper palette everywhere;
  // OFF locks the Space to its own manually selected preset colors while the
  // wallpaper stays visible behind the New Tab page.
  const matchWallpaper = Boolean(wallpaperPalette) && theme.id === 'wallpaper'

  const setMatchWallpaper = (on: boolean): void => {
    const palette = wallpaperPalette
    if (!palette) return
    if (on) {
      handleSelectWallpaper()
      return
    }
    // OFF: draw the Space's own stored preset again (manual override), keeping
    // the wallpaper palette attached so the toggle can turn back on later.
    const manual: SpaceTheme = normalizeDisplayTheme({
      ...sourceRef.current,
      wallpaperPalette: palette,
      wallpaperOverride: true
    })
    delete manual.wallpaperTint
    commit(manual, true)
  }

  // Applies a picked color (the color picker, its extracted swatches and the
  // "From wallpaper" row) as a full theme over the wallpaper: gradient stops
  // derived from the color + that color as the accent. Persisted as the base
  // preset plus a wallpaper override tint.
  const handleSelectWallpaperTint = (raw: string): void => {
    const palette = wallpaperPalette
    if (!palette) return
    const drawn = wallpaperDrawnTheme(sourceRef.current, palette)
    const contrast: 'dark' | 'light' = contrastForUiMode(resolveUiMode(drawn))
    const accent = clampAccentForContrast(raw, contrast)
    const colors = colorsFromPickedColor(raw, contrast) ?? drawn.colors
    commit(
      {
        ...drawn,
        id: 'wallpaper-tint',
        name: 'Picked Color',
        colors,
        accent,
        presetSource: 'custom',
        wallpaperOverride: true,
        wallpaperTint: raw
      },
      true
    )
  }

  // Unset Tone reads as Dark (the default); only an explicit 'light' is Light.
  const toneValue: ToneMode = theme.toneMode ?? 'dark'

  const setTone = (mode: string): void => {
    const current = themeRef.current
    const nextTone = mode as ToneMode
    // Dark Mode is always the default: 'light' is the only value that selects
    // Light UI. 'auto' (and anything else) resolves to Dark UI — it no longer
    // follows the wallpaper's brightness, the palette luminance or the OS.
    const contrast: SpaceTheme['contrast'] =
      nextTone === 'light' ? 'dark' : 'light'
    commit({ ...current, contrast, toneMode: nextTone }, true)
  }

  const setWebsiteAppearance = (mode: string): void => {
    commit({ ...themeRef.current, websiteAppearance: mode as WebsiteAppearance }, true)
  }

  const glassStyleValue: GlassStyle = normalizeGlassStyle(theme.glassStyle)

  const setGlassStyle = (mode: string): void => {
    commit({ ...themeRef.current, glassStyle: normalizeGlassStyle(mode) }, true)
  }

  // Blur & tint slider: persist on the usual debounce, but push the live glass
  // tokens (--glass-blur / --glass-alpha / --glass-saturate) over IPC on EVERY
  // input event so the docked sidebar and the floating sidebar overlay update
  // their backdrop blur and tint while dragging — no need to close/reopen.
  const handleGlassSlider = (value: number): void => {
    const next: SpaceTheme = { ...themeRef.current, glassOpacity: value }
    window.lenore.previewGlass(getGlassPreviewVars(next, surfaceLight ?? next.contrast === 'dark'))
    commit(next)
  }

  // Pushes the live glass tokens (blur/alpha/saturate + Frostpane tint, blur
  // and darken) to the sidebars so any slider updates in place.
  const previewGlassVars = (next: SpaceTheme): void => {
    window.lenore.previewGlass(getGlassPreviewVars(next, surfaceLight ?? next.contrast === 'dark'))
  }

  // Frosted Blur slider (0..100% → 0px..24px): changes ONLY the backdrop blur
  // radius. The Tint strength and the active theme color stay exactly as they are.
  const handleFrostedBlurSlider = (value: number): void => {
    const next: SpaceTheme = { ...themeRef.current, glassBlur: normalizeGlassBlur(value, 0.25) }
    previewGlassVars(next)
    commit(next)
  }

  // Frosted Tint slider (0..100%): changes ONLY how strongly the active theme
  // color is layered over the pane (0% clear glass … 100% full theme color).
  // Blur is untouched, and the color itself comes from --accent (see CSS).
  const handleFrostedTintSlider = (value: number): void => {
    const next: SpaceTheme = { ...themeRef.current, glassTint: normalizeGlassTint(value, 0.25) }
    previewGlassVars(next)
    commit(next)
  }

  // Frosted Darken slider (0..100%): lays a black layer over the blurred page
  // and the theme-colour tint (0% = untouched glass, 100% = black glass).
  // Blur and Tint stay exactly as they are.
  const handleFrostedDarkenSlider = (value: number): void => {
    const next: SpaceTheme = {
      ...themeRef.current,
      glassDarken: normalizeGlassDarken(value)
    }
    previewGlassVars(next)
    commit(next)
  }

  // Frosted slider readouts: Blur maps to px (0-24px slider, rendered blur is
  // clamped to 16px by getGlassRecipe / the Frostpane CSS), Tint and Darken are
  // percentages.
  const frostedBlurShown = normalizeGlassBlur(theme.glassBlur, theme.glassOpacity ?? 0.25)
  const frostedTintShown = normalizeGlassTint(theme.glassTint, theme.glassOpacity ?? 0.25)
  const frostedDarkenShown = normalizeGlassDarken(theme.glassDarken)
  const frostedBlurPx = Math.min(16, Math.round(frostedBlurShown * 24))

  // Studio header / status-card labels (presentation only).
  const toneLabel = toneValue === 'light' ? 'Light' : toneValue === 'dark' ? 'Dark' : 'Auto'
  const glassStyleLabel =
    GLASS_STYLE_OPTIONS.find((opt) => opt.value === glassStyleValue)?.label ?? 'Acrylic'

  // Same dark obsidian backdrop as the Settings sheet: the two faint glow
  // families are re-hued from the theme being previewed (live), shaded to the
  // original crimson/violet luminance so only the hues move, never the depth.
  const studioBackdrop = useMemo(() => themeBackdropFor(theme), [theme])

  return (
    <Sheet variant="studio" label="Lenore Theme Studio" onClose={onClose}>
      <div
        className="ts-shell"
        data-ts-view={view}
        style={{ background: studioBackdrop }}
      >
        {/* ---------- Left rail ---------- */}
        <aside className="ts-rail">
          <div className="ts-brand">
            <span className="ts-brand-mark" aria-hidden="true">
              <Palette className="h-4 w-4" />
            </span>
            <span className="ts-brand-text">
              <span className="ts-brand-name">Lenore Theme</span>
              <span className="ts-brand-sub">Studio</span>
            </span>
            <span className="ts-brand-pill">Personal</span>
            <button
              type="button"
              className="ts-rail-back"
              onClick={onClose}
              aria-label="Back to Browser"
              title="Back to Browser"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          </div>

          <nav className="ts-nav" aria-label="Theme Studio sections">
            <div className="ts-nav-group">
              <span className="ts-nav-heading">Theme Studio</span>
              <button
                type="button"
                className="ts-nav-item"
                data-ts-nav="palettes"
                aria-current={view === 'palettes' ? 'page' : undefined}
                onClick={() => setView('palettes')}
              >
                <Layers className="ts-nav-icon" aria-hidden="true" />
                <span className="ts-nav-label">Palettes</span>
                <span className="ts-nav-badge">{THEME_PRESETS.length}</span>
              </button>
              <button
                type="button"
                className="ts-nav-item"
                data-ts-nav="color"
                aria-current={view === 'color' ? 'page' : undefined}
                onClick={() => setView('color')}
              >
                <SunMoon className="ts-nav-icon" aria-hidden="true" />
                <span className="ts-nav-label">Color &amp; Mode</span>
              </button>
              <button
                type="button"
                className="ts-nav-item"
                data-ts-nav="glass"
                aria-current={view === 'glass' ? 'page' : undefined}
                onClick={() => setView('glass')}
              >
                <Droplet className="ts-nav-icon" aria-hidden="true" />
                <span className="ts-nav-label">Glass &amp; Sliders</span>
              </button>
            </div>
          </nav>

          <div className="ts-status">
            <div className="ts-status-top">
              <span
                className="ts-status-live"
                aria-hidden="true"
                style={{ background: theme.accent, boxShadow: `0 0 10px ${theme.accent}` }}
              />
              <span className="ts-status-kicker">Live preview</span>
            </div>
            <div className="ts-status-name">{theme.name}</div>
            <div className="ts-status-meta">
              {space.emoji} {space.name} · {toneLabel} · {glassStyleLabel}
            </div>
            <button type="button" className="ts-back-btn" onClick={onClose}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Browser
            </button>
          </div>
        </aside>

        {/* ---------- Main area ---------- */}
        <section className="ts-main">
          <header className="ts-head">
            <div className="ts-head-text">
              <h2 className="ts-head-title">
                {VIEW_TITLES[view]}
                {view === 'palettes' && (
                  <span className="ts-head-count"> ({paletteResults.length})</span>
                )}
              </h2>
              <p className="ts-head-sub">Personal · Wallpaper</p>
            </div>
            <div className="ts-head-actions">
              <Segmented options={TONE_OPTIONS} value={toneValue} onChange={setTone} />
              <button
                type="button"
                onClick={onClose}
                className="lenore-sheet-close ts-close"
                title="Close (Esc)"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </header>

          <div className="ts-viewport">
            {/* ============ 1. PALETTES ============ */}
            <section
              className="ts-view"
              data-view="palettes"
              data-active={view === 'palettes'}
              aria-hidden={view !== 'palettes'}
            >
              <div className="ts-toolbar">
                <label className="ts-search">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search palettes..."
                    aria-label="Search palettes"
                    spellCheck={false}
                    autoComplete="off"
                  />
                </label>
                <div className="ts-filters" role="tablist" aria-label="Filter palettes">
                  {(['all', 'vivid', 'calm'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      role="tab"
                      aria-selected={filter === f}
                      onClick={() => setFilter(f)}
                      className="ts-filter-btn"
                      data-palette-filter={f}
                    >
                      {f === 'all' ? 'All' : f === 'vivid' ? 'Vivid' : 'Calm'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ts-grid">
                {paletteResults.map((preset) => (
                  <PresetCard
                    key={preset.id}
                    preset={preset}
                    selected={theme.id === preset.id}
                    onSelect={handleSelectPreset}
                  />
                ))}
                {paletteResults.length === 0 && (
                  <div className="ts-empty">
                    <div className="ts-empty-title">No palettes match “{query.trim()}”</div>
                    <div className="ts-empty-sub">
                      Try another name, or clear the search and browse all{' '}
                      {PRESETS_BY_SOURCE[filter].length} palettes.
                    </div>
                    <button type="button" className="ts-pill-btn" onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* ============ 2. COLOR & MODE ============ */}
            <section
              className="ts-view"
              data-view="color"
              data-active={view === 'color'}
              aria-hidden={view !== 'color'}
            >
              <div className="ts-cols">
                {/* Color dots + tone pill */}
                <section className="ts-panel">
                  <div className="ts-panel-head">
                    <div className="ts-panel-heading">
                      <span className="lenore-label">Color</span>
                      <p className="ts-panel-sub">
                        Choose the base mode Lenore uses for chrome and surfaces.
                      </p>
                    </div>
                    <Segmented options={TONE_OPTIONS} value={toneValue} onChange={setTone} />
                  </div>
                  <div className="ts-panel-divider" />
                  <div className="ts-field-label">Accent swatches</div>
                  <div className="ts-swatches">
                    {wallpaperPalette && (
                      <button
                        type="button"
                        onClick={handleSelectWallpaper}
                        title="Wallpaper"
                        aria-label="Wallpaper"
                        aria-pressed={theme.id === 'wallpaper'}
                        data-theme-dot="wallpaper"
                        className="ts-swatch"
                        style={{
                          background: `linear-gradient(135deg, ${wallpaperPalette.colors.join(', ')})`,
                          boxShadow:
                            theme.id === 'wallpaper'
                              ? '0 0 0 2px #0f0f12, 0 0 0 4px rgba(255, 255, 255, 0.88)'
                              : 'inset 0 0 0 1px rgba(255, 255, 255, 0.16)'
                        }}
                      />
                    )}
                    {CURATED_DOTS.map((preset) => {
                      const selected = theme.id === preset.id
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleSelectPreset(preset)}
                          title={preset.name}
                          aria-label={preset.name}
                          aria-pressed={selected}
                          className="ts-swatch"
                          style={{
                            background: `linear-gradient(135deg, ${preset.colors.join(', ')})`,
                            boxShadow: selected
                              ? '0 0 0 2px #0f0f12, 0 0 0 4px rgba(255, 255, 255, 0.88)'
                              : 'inset 0 0 0 1px rgba(255, 255, 255, 0.16)'
                          }}
                        />
                      )
                    })}
                  </div>
                  <p className="ts-panel-note">
                    Wallpaper, curated accents, or colors extracted from your wallpaper — the live
                    preview follows instantly.
                  </p>
                  <button
                    type="button"
                    className="ts-link-btn"
                    onClick={() => {
                      const dial = document.querySelector('[data-advanced-dial]')
                      if (dial && typeof dial.scrollIntoView === 'function') {
                        dial.scrollIntoView({ behavior: 'smooth', block: 'start' })
                      }
                    }}
                  >
                    Open Color Picker
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </section>

                {/* Match Wallpaper + From wallpaper */}
                <section className="ts-panel">
                  <div className="ts-panel-head">
                    <div className="ts-panel-heading">
                      <span className="lenore-label">Wallpaper sync</span>
                      <p className="ts-panel-sub">
                        Draw colors from the homepage wallpaper for this Space.
                      </p>
                    </div>
                  </div>
                  <div className="ts-panel-divider" />

                  {/* Current Wallpaper preview (always visible, even with Match Wallpaper off).
                      Accepts an image dropped straight onto it. */}
                  <div
                    className="ts-wallpaper-preview"
                    data-wallpaper-preview
                    data-has-wallpaper={previewIsCustom ? 'true' : 'false'}
                    data-drag-over={wallpaperDragOver ? 'true' : 'false'}
                    style={previewIsCustom ? undefined : defaultPreviewStyle}
                    onDragEnter={handleWallpaperDragOver}
                    onDragOver={handleWallpaperDragOver}
                    onDragLeave={handleWallpaperDragLeave}
                    onDrop={handleWallpaperDrop}
                    aria-label="Current wallpaper preview"
                  >
                    <img
                      key={previewSrc}
                      data-wallpaper-preview-img
                      src={previewSrc}
                      alt={previewIsCustom ? 'Current wallpaper' : 'Default Lenore wallpaper'}
                      draggable={false}
                      className={
                        previewIsCustom
                          ? 'ts-wallpaper-img'
                          : 'ts-wallpaper-img ts-wallpaper-img--default'
                      }
                      onError={() => {
                        if (previewIsCustom) setWallpaperPreviewFailed(true)
                      }}
                    />
                    <div className="ts-wallpaper-overlay" aria-hidden="true" />
                    <span className="ts-wallpaper-badge">
                      {previewIsCustom ? 'Current wallpaper' : 'Default Lenore wallpaper'}
                    </span>
                    <span className="ts-wallpaper-hint">
                      {wallpaperDragOver ? 'Drop image to set wallpaper' : 'Drag & drop an image here'}
                    </span>
                  </div>

                  {/* Action buttons below the preview */}
                  <div className="ts-wallpaper-actions">
                    <button
                      type="button"
                      className="ts-pill-btn ts-wallpaper-btn"
                      data-wallpaper-change
                      onClick={handleChangeWallpaper}
                      disabled={wallpaperBusy}
                      title="Choose an image for your wallpaper"
                    >
                      Change wallpaper
                    </button>
                    <button
                      type="button"
                      className="ts-pill-btn ts-wallpaper-btn"
                      data-wallpaper-save
                      data-saved={isWallpaperSaved ? 'true' : 'false'}
                      onClick={handleSaveWallpaper}
                      disabled={wallpaperBusy || !homeWallpaper || isWallpaperSaved}
                      title={
                        !homeWallpaper
                          ? 'Set a wallpaper first'
                          : isWallpaperSaved
                            ? 'Already in your Saved Wallpapers'
                            : 'Save this wallpaper to reuse it anytime'
                      }
                    >
                      {isWallpaperSaved ? 'Saved ✓' : 'Save wallpaper'}
                    </button>
                    <button
                      type="button"
                      className="ts-pill-btn ts-wallpaper-btn"
                      data-wallpaper-reset
                      onClick={handleResetWallpaper}
                      disabled={wallpaperBusy || !homeWallpaper}
                      title="Restore the default Lenore wallpaper"
                    >
                      Reset
                    </button>
                  </div>
                  {wallpaperError && (
                    <div className="ts-wallpaper-error" data-wallpaper-error role="alert">
                      {wallpaperError}
                    </div>
                  )}
                  {wallpaperNotice && (
                    <div className="ts-wallpaper-notice" data-wallpaper-notice role="status">
                      {wallpaperNotice}
                    </div>
                  )}

                  {/* Saved Wallpapers library (persists across restarts) */}
                  <div className="ts-saved-head">
                    <span className="ts-field-label">Saved wallpapers</span>
                    <span className="ts-saved-count" data-saved-count>
                      {savedWallpapers.length}
                    </span>
                  </div>
                  {savedWallpapers.length > 0 ? (
                    <div className="ts-saved-grid" data-saved-wallpapers role="list">
                      {savedWallpapers.map((entry) => {
                        const active = Boolean(
                          activeWallpaperHash && entry.hash === activeWallpaperHash
                        )
                        return (
                          <div
                            key={entry.file}
                            className="ts-saved-item"
                            data-saved-wallpaper={entry.file}
                            data-active={active ? 'true' : 'false'}
                            role="listitem"
                          >
                            <button
                              type="button"
                              className="ts-saved-apply"
                              onClick={() => handleApplySavedWallpaper(entry)}
                              disabled={wallpaperBusy}
                              title={active ? 'Currently active' : 'Apply this wallpaper'}
                              aria-label={
                                active ? 'Current saved wallpaper' : 'Apply saved wallpaper'
                              }
                              aria-pressed={active}
                            >
                              <img src={entry.url} alt="" draggable={false} loading="lazy" />
                            </button>
                            <button
                              type="button"
                              className="ts-saved-delete"
                              data-saved-delete
                              onClick={() => handleDeleteSavedWallpaper(entry)}
                              disabled={wallpaperBusy}
                              title="Remove from saved wallpapers"
                              aria-label="Delete saved wallpaper"
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="ts-saved-empty" data-saved-empty>
                      No saved wallpapers yet. Use “Save wallpaper” to keep this one for one-click
                      reuse.
                    </p>
                  )}
                  <div className="ts-panel-divider" />

                  {/* Match Wallpaper: per-Space sync of the wallpaper palette into chrome */}
                  <div
                    className="ts-row"
                    data-match-wallpaper-row
                    data-wallpaper-set={wallpaperPalette ? 'true' : 'false'}
                  >
                    <div className="min-w-0">
                      <div
                        className={`lenore-label ${wallpaperPalette ? '' : 'opacity-60'}`}
                        data-match-wallpaper-label
                      >
                        Match Wallpaper
                      </div>
                      {!wallpaperPalette && (
                        <div
                          className="mt-1 text-[11px] leading-tight text-zinc-500"
                          data-match-wallpaper-note
                        >
                          Set a wallpaper to sync colors
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={matchWallpaper}
                      aria-label="Match Wallpaper"
                      data-match-wallpaper
                      disabled={!wallpaperPalette}
                      title={
                        wallpaperPalette
                          ? matchWallpaper
                            ? 'Using colors from your wallpaper. Turn off to keep your preset colors.'
                            : 'Locked to your preset colors. Turn on to sync with the wallpaper.'
                          : 'Set a wallpaper to sync colors'
                      }
                      onClick={() => setMatchWallpaper(!matchWallpaper)}
                      className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-150 ${
                        wallpaperPalette ? 'cursor-pointer' : 'cursor-not-allowed opacity-40'
                      }`}
                      style={{
                        background: matchWallpaper ? theme.accent : 'rgba(255, 255, 255, 0.08)',
                        borderColor: matchWallpaper
                          ? 'rgba(255, 255, 255, 0.32)'
                          : 'rgba(255, 255, 255, 0.12)'
                      }}
                    >
                      <span
                        className={`absolute left-[3px] top-[3px] h-[16px] w-[16px] rounded-full bg-white shadow transition-transform duration-150 ${
                          matchWallpaper ? 'translate-x-5' : ''
                        }`}
                      />
                    </button>
                  </div>

                  {/* Extra accent options sampled from the wallpaper */}
                  {wallpaperPalette && (
                    <div className="ts-row ts-row--wallpaper" data-wallpaper-colors-row>
                      <span className="text-[12px] text-zinc-400">From wallpaper</span>
                      <div
                        className="flex items-center gap-2"
                        role="group"
                        aria-label="Colors from wallpaper"
                      >
                        {wallpaperSwatches.map((swatch) => {
                          const selected =
                            theme.id === 'wallpaper-tint' &&
                            theme.accent.toLowerCase() === swatch.accent.toLowerCase()
                          return (
                            <button
                              key={swatch.raw}
                              type="button"
                              onClick={() => handleSelectWallpaperTint(swatch.raw)}
                              title={`Use ${swatch.raw} from the wallpaper`}
                              aria-label={`Wallpaper color ${swatch.raw}`}
                              aria-pressed={selected}
                              data-wallpaper-color={swatch.raw}
                              className="h-[22px] w-[22px] rounded-full transition-transform duration-150 hover:scale-110"
                              style={{
                                background: swatch.raw,
                                boxShadow: selected
                                  ? '0 0 0 2px #0f0f12, 0 0 0 4px rgba(255, 255, 255, 0.88)'
                                  : 'inset 0 0 0 1px rgba(255, 255, 255, 0.2)'
                              }}
                            />
                          )
                        })}
                      </div>
                    </div>
                  )}
                </section>

                {/* Website appearance */}
                <section className="ts-panel">
                  <div className="ts-panel-head">
                    <div className="ts-panel-heading">
                      <span className="lenore-label" title="How websites look in this Space">
                        Websites
                      </span>
                      <p className="ts-panel-sub">
                        Preferred appearance for pages opened in this Space.
                      </p>
                    </div>
                    <Segmented
                      options={WEBSITE_OPTIONS}
                      value={theme.websiteAppearance ?? 'auto'}
                      onChange={setWebsiteAppearance}
                    />
                  </div>
                </section>
              </div>
              {/* ---------- Advanced Color Picker: dot-matrix HSL picker + extracted wallpaper colors ---------- */}
              <section
                className="ts-adv-section"
                data-advanced-dial
                data-color-picker
                aria-label="Advanced Color Picker"
              >
                <div className="ts-adv-head">
                  <div className="ts-panel-heading">
                    <span className="lenore-label">Advanced Color Picker</span>
                    <p className="ts-panel-sub">
                      Pick any color on the dot grid, fine-tune its lightness, or jump straight to a
                      color extracted from your wallpaper.
                    </p>
                  </div>
                  <span className="ts-adv-count" title="Selected color or extracted stop">
                    <span data-dial-count>
                      {matchedStop >= 0 ? `${matchedStop + 1}/${stopCount}` : pickerHexUpper}
                    </span>
                  </span>
                </div>
                <div className="ts-adv-layout">
                  <div
                    className="ts-picker"
                    data-picker
                    data-picker-hex={pickerHex}
                    style={
                      {
                        '--pk-color': pickerHex,
                        '--pk-hue': pickerHueColor,
                        '--pk-t': pickerLightT
                      } as React.CSSProperties
                    }
                  >
                    <div className="ts-picker-top">
                      {/* Lightness: vertical double-pill slider (white -> hue -> black). */}
                      <div
                        className="ts-picker-light"
                        data-picker-light
                        role="slider"
                        tabIndex={0}
                        aria-label="Lightness"
                        aria-orientation="vertical"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(pickerLight * 100)}
                        aria-valuetext={`${Math.round(pickerLight * 100)}% lightness`}
                        data-light={Math.round(pickerLight * 100)}
                        onPointerDown={handleLightPointer}
                        onPointerMove={handleLightPointer}
                        onKeyDown={handleLightKey}
                      >
                        <span className="ts-picker-light-seg is-top" aria-hidden="true" />
                        <span className="ts-picker-light-seg is-bottom" aria-hidden="true" />
                        <span className="ts-picker-light-thumb" aria-hidden="true" />
                      </div>

                      {/* Dot matrix: 13 hue columns x 13 saturation rows. */}
                      <div
                        className="ts-picker-field"
                        data-picker-field
                        role="slider"
                        tabIndex={0}
                        aria-label="Hue and saturation"
                        aria-valuemin={0}
                        aria-valuemax={PICKER_COLS * PICKER_ROWS - 1}
                        aria-valuenow={pickerRow * PICKER_COLS + pickerCol}
                        aria-valuetext={`${pickerHexUpper}, hue column ${pickerCol + 1} of ${PICKER_COLS}, saturation row ${pickerRow + 1} of ${PICKER_ROWS}`}
                        data-sel-col={pickerCol + 1}
                        data-sel-row={pickerRow + 1}
                        data-cols={PICKER_COLS}
                        data-rows={PICKER_ROWS}
                        onPointerDown={handleFieldPointer}
                        onPointerMove={handleFieldPointer}
                        onKeyDown={handleFieldKey}
                      >
                        <span className="ts-picker-dots" aria-hidden="true">
                          {pickerDots.map((dot) => {
                            const dc = Math.abs(dot.col - pickerCol)
                            const dr = Math.abs(dot.row - pickerRow)
                            const dist = Math.max(dc, dr)
                            // Spotlight: the selected cell is covered by the ring, its
                            // neighbours swell, the selected row stays lit all the way
                            // across, the selected column fades after a few rows and
                            // everything else stays small and dim.
                            let tier = 'far'
                            if (dist === 0) tier = 'sel'
                            else if (dist === 1) tier = 'near'
                            else if (dr === 0) tier = 'line'
                            else if (dc === 0) tier = dr <= 4 ? 'line' : 'aura'
                            else if (dist === 2) tier = 'halo'
                            return (
                              <span
                                key={`${dot.col}-${dot.row}`}
                                className="ts-picker-dot"
                                data-tier={tier}
                                style={{ background: dot.color }}
                              />
                            )
                          })}
                        </span>
                        <span
                          className="ts-picker-ring"
                          aria-hidden="true"
                          style={{
                            left: `calc(12px + (100% - 24px) * ${(pickerCol + 0.5) / PICKER_COLS})`,
                            top: `calc(12px + (100% - 24px) * ${(pickerRow + 0.5) / PICKER_ROWS})`
                          }}
                        />
                      </div>
                    </div>

                    <div className="ts-picker-divider" aria-hidden="true" />

                    <div className="ts-picker-readout">
                      <span className="ts-picker-chip" data-picker-chip aria-hidden="true" />
                      <div
                        className="ts-picker-hex"
                        data-invalid={
                          hexDraft !== null && !normalizeHexColor(hexDraft) ? 'true' : 'false'
                        }
                      >
                        <input
                          className="ts-picker-hex-input"
                          data-picker-hex-input
                          type="text"
                          spellCheck={false}
                          autoComplete="off"
                          maxLength={7}
                          value={hexDraft ?? pickerHexUpper}
                          aria-label="Hex color"
                          onChange={(e) => setHexDraft(e.target.value)}
                          onFocus={(e) => e.currentTarget.select()}
                          onBlur={() => {
                            commitHexDraft()
                            setHexDraft(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              commitHexDraft()
                            } else if (e.key === 'Escape') {
                              setHexDraft(null)
                              e.currentTarget.blur()
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="ts-picker-copy"
                          data-picker-copy
                          data-copied={hexCopied ? 'true' : 'false'}
                          onClick={handleCopyHex}
                          title="Copy hex code"
                          aria-label="Copy hex code"
                        >
                          {hexCopied ? (
                            <Check className="h-[17px] w-[17px]" aria-hidden="true" />
                          ) : (
                            <Copy className="h-[17px] w-[17px]" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      <button
                        type="button"
                        className="ts-picker-tool"
                        data-picker-eyedrop
                        onClick={handleEyedropper}
                        title="Pick a color from the screen"
                        aria-label="Pick a color from the screen"
                      >
                        <Pipette className="h-[18px] w-[18px]" aria-hidden="true" />
                      </button>
                      <input
                        ref={nativeColorRef}
                        type="color"
                        className="ts-picker-native"
                        data-picker-native
                        tabIndex={-1}
                        aria-hidden="true"
                        value={pickerHex}
                        onChange={(e) => applyPickerColor(e.target.value)}
                      />
                    </div>

                    <div className="ts-picker-divider" aria-hidden="true" />

                    <div className="ts-picker-presets" role="group" aria-label="Preset colors">
                      {PICKER_PRESETS.map((preset) => {
                        const on = preset.hex === pickerHex
                        return (
                          <button
                            key={preset.hex}
                            type="button"
                            className="ts-picker-preset"
                            data-picker-preset={preset.hex}
                            data-on={on ? 'true' : 'false'}
                            aria-pressed={on}
                            aria-label={`${preset.name} ${preset.hex.toUpperCase()}`}
                            title={`${preset.name} ${preset.hex.toUpperCase()}`}
                            style={{ '--pk-swatch': preset.hex } as React.CSSProperties}
                            onClick={() => applyPickerColor(preset.hex)}
                          />
                        )
                      })}
                    </div>
                  </div>

                  <div className="ts-panel ts-adv-side" data-extracted-panel>
                    <div className="ts-panel-head">
                      <div className="ts-panel-heading">
                        <span className="lenore-label">Extracted Wallpaper Colors</span>
                        <p className="ts-panel-sub">
                          Dominant colors pulled from your active wallpaper. Pick one to jump the
                          picker straight to it.
                        </p>
                      </div>
                    </div>

                    {/* Media row: 16:9 wallpaper thumbnail beside the extracted swatches
                        (stacks to one column when the panel gets narrow). */}
                    <div className="ts-adv-media">
                      {/* small thumbnail of the active wallpaper */}
                      <div
                        className="ts-adv-thumb"
                        data-adv-wallpaper-thumb
                        data-has-wallpaper={previewIsCustom ? 'true' : 'false'}
                        style={previewIsCustom ? undefined : defaultPreviewStyle}
                      >
                        <img
                          key={`adv-${previewSrc}`}
                          src={previewSrc}
                          alt={previewIsCustom ? 'Active wallpaper' : 'Default Lenore wallpaper'}
                          draggable={false}
                          onError={() => {
                            if (previewIsCustom) setWallpaperPreviewFailed(true)
                          }}
                        />
                        <span className="ts-adv-thumb-tag">
                          {previewIsCustom ? 'Active wallpaper' : 'Default wallpaper'}
                        </span>
                      </div>

                      {hasStops ? (
                        <div
                          role="group"
                          aria-label="Extracted wallpaper colors"
                          className="ts-adv-swatches"
                        >
                          {extractedStops.map((stop, i) => {
                            const selected = stop.raw.toLowerCase() === pickerHex
                            return (
                              <button
                                key={stop.raw}
                                type="button"
                                onClick={() => applyStop(i)}
                                title={`Apply ${stop.raw.toUpperCase()} (color ${i + 1} / ${stopCount})`}
                                aria-label={`Extracted color ${i + 1} of ${stopCount}: ${stop.raw.toUpperCase()}`}
                                aria-pressed={selected}
                                data-extracted-color={stop.raw}
                                data-stop-index={i + 1}
                                className="ts-adv-swatch"
                                style={{
                                  background: stop.raw,
                                  boxShadow: selected
                                    ? `0 0 0 2px #111114, 0 0 0 4px ${stop.raw}, 0 0 18px -2px ${stop.raw}`
                                    : 'inset 0 1px 0 rgba(255,255,255,0.3), 0 2px 6px rgba(0,0,0,0.45)'
                                }}
                              />
                            )
                          })}
                        </div>
                      ) : (
                        <p className="ts-panel-note" data-extracted-empty>
                          Set a wallpaper to extract its dominant colors. They will show up here
                          as one-click picks for the color picker.
                        </p>
                      )}
                    </div>

                    <div className="ts-panel-divider" />
                    <div className="ts-facts">
                      <div className="ts-fact">
                        <span className="ts-fact-label">Picked</span>
                        <span className="ts-fact-value" data-adv-picked>
                          {pickerHexUpper}
                        </span>
                      </div>
                      <div className="ts-fact">
                        <span className="ts-fact-label">Wallpaper color</span>
                        <span className="ts-fact-value" data-adv-stop>
                          {matchedStop >= 0 ? `${matchedStop + 1} / ${stopCount}` : '—'}
                        </span>
                      </div>
                      <div className="ts-fact">
                        <span className="ts-fact-label">Accent</span>
                        <span className="ts-fact-value ts-fact-accent">
                          <span
                            className="ts-mini-dot"
                            aria-hidden="true"
                            style={{ background: theme.accent }}
                          />
                          {theme.accent}
                        </span>
                      </div>
                    </div>

                    {hasStops && (
                      <div className="ts-panel-note">
                        Palette preview
                        <span className="ts-adv-preview" aria-hidden="true">
                          {theme.colors.map((c, i) => (
                            <span key={i} className="ts-adv-chip" style={{ background: c }} />
                          ))}
                        </span>
                      </div>
                    )}

                    <button
                      type="button"
                      className="ts-pill-btn ts-reextract-btn"
                      data-reextract-colors
                      onClick={handleReextractColors}
                      disabled={wallpaperBusy || !homeWallpaper}
                      title="Refresh the extracted colors from the active wallpaper"
                    >
                      {wallpaperBusy ? 'Extracting…' : 'Re-extract colors'}
                    </button>
                    {wallpaperError && (
                      <div className="ts-wallpaper-error" data-wallpaper-error role="alert">
                        {wallpaperError}
                      </div>
                    )}
                    {wallpaperNotice && (
                      <div className="ts-wallpaper-notice" data-wallpaper-notice role="status">
                        {wallpaperNotice}
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </section>

            {/* ============ 3. GLASS & SLIDERS ============ */}
            <section
              className="ts-view"
              data-view="glass"
              data-active={view === 'glass'}
              aria-hidden={view !== 'glass'}
            >
              <div className="ts-glass-layout">
                {/* NOTE: [data-sidebar-style-row] and the Glass section below must stay
                    direct siblings — probes locate the Glass row through the sidebar
                    row's parent. */}
                <div className="ts-glass-col">
                  {/* Tab layout: the same choices as Settings > Appearance. Applies
                      everywhere (every Space), so editing it here mirrors the
                      Appearance segmented control. */}
                  {onUpdateTabLayout && (
                    <section className="ts-panel ts-row-panel" data-tab-layout-row>
                      <div className="ts-panel-heading">
                        <span
                          className="lenore-label"
                          title="How tabs are laid out across the window"
                        >
                          Tab layout
                        </span>
                        <p className="ts-panel-sub">
                          Vertical Sidebar keeps tabs in a rail; Horizontal Classic and Horizontal
                          Compact run them along the top bar.
                        </p>
                      </div>
                      <Segmented
                        options={TAB_LAYOUT_OPTIONS}
                        value={normalizeTabLayout(tabLayout)}
                        onChange={(next) => onUpdateTabLayout(normalizeTabLayout(next))}
                      />
                    </section>
                  )}

                  {/* Sidebar layout: Classic (untouched original) or Futuristic HUD rail */}
                  {onUpdateSidebarStyle && (
                    <section className="ts-panel ts-row-panel" data-sidebar-style-row>
                      <div className="ts-panel-heading">
                        <span className="lenore-label" title="How the sidebar looks in every Space">
                          Sidebar
                        </span>
                        <p className="ts-panel-sub">
                          Classic keeps the original sidebar; Futuristic swaps in the HUD rail.
                        </p>
                      </div>
                      <Segmented
                        options={SIDEBAR_STYLE_OPTIONS}
                        value={normalizeSidebarStyle(sidebarStyle)}
                        onChange={(next) => onUpdateSidebarStyle(normalizeSidebarStyle(next))}
                      />
                    </section>
                  )}

                  {/* Sidebar placement: Docked beside the page vs Floating Glass over it
                      (Sidebar layout only) - same choices as Settings > Appearance. */}
                  {onUpdateSidebarMode && (
                    <section className="ts-panel ts-row-panel" data-sidebar-placement-row>
                      <div className="ts-panel-heading">
                        <span
                          className="lenore-label"
                          title="Where the sidebar sits in Vertical Sidebar layout"
                        >
                          Sidebar placement
                        </span>
                        <p className="ts-panel-sub">
                          Docked sits beside the page and reflows it; Floating Glass hovers over the
                          page as glass. Sidebar layout only.
                        </p>
                      </div>
                      <Segmented
                        options={SIDEBAR_PLACEMENT_OPTIONS}
                        value={normalizeSidebarPlacement(sidebarMode)}
                        onChange={(next) => onUpdateSidebarMode(normalizeSidebarPlacement(next))}
                      />
                    </section>
                  )}

                  {/* Glass style: Solid / Acrylic / Frosted / Liquid Glass for the floating
                      sidebar. Liquid Glass tuning is shown only while Liquid Glass is the
                      Glass mode. */}
                  <section className="ts-panel ts-glass-panel">
                    <div className="ts-panel-head">
                      <div className="ts-panel-heading">
                        <span className="lenore-label">Glass</span>
                        <p className="ts-panel-sub">Surface material for the floating sidebar.</p>
                      </div>
                      <Segmented
                        options={GLASS_STYLE_OPTIONS}
                        value={glassStyleValue}
                        onChange={setGlassStyle}
                      />
                    </div>
                    <div className="ts-panel-divider" />

                    {glassStyleValue === 'liquid-glass' && onUpdateLiquidGlass ? (
                      <div className="ts-tuning" data-liquid-tuning>
                        <div className="ts-row">
                          <span
                            className="lenore-label"
                            title="Tint painted over the refracted glass"
                          >
                            Glass tint
                          </span>
                          <Segmented
                            options={LIQUID_GLASS_TINT_OPTIONS}
                            value={lgTuning.tint}
                            onChange={(next) =>
                              onUpdateLiquidGlass({ ...lgTuning, tint: next as LiquidGlassTint })
                            }
                          />
                        </div>
                        {/* Tint slider: opacity of the active theme color layered over the
                            refracted glass, on top of the Transparent / White / Black base tint. */}
                        <div className="ts-slider-row" data-liquid-row="tintOpacity">
                          <span
                            className="ts-slider-label"
                            title="Opacity of the active theme color layered over the refracted glass"
                          >
                            Tint
                          </span>
                          <input
                            type="range"
                            min={LIQUID_GLASS_RANGES.tintOpacity.min}
                            max={LIQUID_GLASS_RANGES.tintOpacity.max}
                            step={1}
                            value={lgTuning.tintOpacity}
                            aria-label="Liquid Glass tint"
                            aria-valuetext={`${Math.round(lgTuning.tintOpacity)}%`}
                            onChange={(e) =>
                              onUpdateLiquidGlass({
                                ...lgTuning,
                                tintOpacity: parseFloat(e.target.value)
                              })
                            }
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value">
                            {Math.round(lgTuning.tintOpacity)}%
                          </span>
                        </div>
                        {LIQUID_GLASS_SLIDERS.map((s) => (
                          <div key={s.key} className="ts-slider-row" data-liquid-row={s.key}>
                            <span className="ts-slider-label">{s.label}</span>
                            <input
                              type="range"
                              min={s.min}
                              max={s.max}
                              step={s.step}
                              value={lgTuning[s.key]}
                              aria-label={`Liquid Glass ${s.label}`}
                              onChange={(e) =>
                                onUpdateLiquidGlass({
                                  ...lgTuning,
                                  [s.key]: parseFloat(e.target.value)
                                })
                              }
                              className="lenore-range min-w-0 flex-1"
                              style={
                                { '--lenore-range-thumb': theme.accent } as React.CSSProperties
                              }
                            />
                            <span className="ts-slider-value">{s.format(lgTuning[s.key])}</span>
                          </div>
                        ))}
                        <div className="ts-tuning-note">
                          Applies to the floating sidebar. Docked placement keeps the Classic
                          sidebar.
                        </div>
                      </div>
                    ) : glassStyleValue === 'solid' ? (
                      <div className="ts-tuning">
                        <div className="ts-tuning-note">Blur &amp; tint are off with Solid.</div>
                      </div>
                    ) : glassStyleValue === 'frosted' ? (
                      <div className="ts-tuning">
                        {/* Frosted: Blur (0–24px) and Tint (0–100% active theme color) are
                            two independent sliders, plus Darken. */}
                        <div className="ts-slider-row" data-frosted-slider="blur">
                          <span className="ts-slider-label">Blur</span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={frostedBlurShown}
                            aria-label="Frosted blur"
                            aria-valuetext={`${frostedBlurPx}px`}
                            onChange={(e) => handleFrostedBlurSlider(parseFloat(e.target.value))}
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value" data-frosted-value="blur">
                            {frostedBlurPx}px
                          </span>
                        </div>
                        <div className="ts-slider-row" data-frosted-slider="tint">
                          <span
                            className="ts-slider-label"
                            title="Opacity of the active theme color layered onto the glass"
                          >
                            Tint
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={frostedTintShown}
                            aria-label="Frosted tint"
                            aria-valuetext={`${Math.round(frostedTintShown * 100)}%`}
                            onChange={(e) => handleFrostedTintSlider(parseFloat(e.target.value))}
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value" data-frosted-value="tint">
                            {Math.round(frostedTintShown * 100)}%
                          </span>
                        </div>
                        {/* Darken: black layer over the blurred page + theme tint (0% = untouched). */}
                        <div className="ts-slider-row" data-frosted-slider="darken">
                          <span
                            className="ts-slider-label"
                            title="Darkens the glass: how much black is layered over the blurred page and the theme-color tint"
                          >
                            Darken
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={frostedDarkenShown}
                            aria-label="Frosted darken"
                            aria-valuetext={`${Math.round(frostedDarkenShown * 100)}%`}
                            onChange={(e) =>
                              handleFrostedDarkenSlider(parseFloat(e.target.value))
                            }
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value" data-frosted-value="darken">
                            {Math.round(frostedDarkenShown * 100)}%
                          </span>
                        </div>
                        <div className="ts-tuning-note" data-frosted-auto-hint>
                          Text and contrast adapt automatically to the page behind the sidebar.
                        </div>
                      </div>
                    ) : (
                      /* Acrylic keeps its single Blur & tint slider, unchanged. */
                      <div className="ts-tuning">
                        <div className="ts-slider-row">
                          <span className="ts-slider-label">Blur &amp; tint</span>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.01}
                            value={theme.glassOpacity}
                            aria-label="Glass blur and tint"
                            onChange={(e) => handleGlassSlider(parseFloat(e.target.value))}
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value">
                            {Math.round(theme.glassOpacity * 100)}%
                          </span>
                        </div>
                      </div>
                    )}
                  </section>
                </div>

                {/* Live read-out + guide */}
                <aside className="ts-panel ts-glass-info">
                  <div className="ts-kicker">Current setup</div>
                  <div className="ts-info-name">{glassStyleLabel}</div>
                  <p className="ts-panel-sub">
                    {glassStyleValue === 'liquid-glass'
                      ? 'Liquid Glass refracts the page behind the floating sidebar. Tune the base tint and the five sliders to taste.'
                      : glassStyleValue === 'frosted'
                        ? 'Frosted blurs and tints the page behind the floating sidebar. Blur, Tint and Darken are independent.'
                        : glassStyleValue === 'solid'
                          ? 'Solid paints an opaque surface with no blur or tint behind the floating sidebar.'
                          : 'Acrylic blurs the page behind the floating sidebar with one combined Blur & tint slider.'}
                  </p>
                  <div className="ts-panel-divider" />
                  <div className="ts-facts">
                    <div className="ts-fact">
                      <span className="ts-fact-label">Sidebar</span>
                      <span className="ts-fact-value">
                        {normalizeSidebarStyle(sidebarStyle) === 'futuristic'
                          ? 'Futuristic'
                          : 'Classic'}
                      </span>
                    </div>
                    <div className="ts-fact">
                      <span className="ts-fact-label">Layout</span>
                      <span className="ts-fact-value">
                        {normalizeTabLayout(tabLayout) === 'topbar'
                          ? 'Horizontal Classic'
                          : normalizeTabLayout(tabLayout) === 'notch'
                            ? 'Horizontal Compact'
                            : 'Vertical Sidebar'}
                      </span>
                    </div>
                    <div className="ts-fact">
                      <span className="ts-fact-label">Placement</span>
                      <span className="ts-fact-value">
                        {normalizeSidebarPlacement(sidebarMode) === 'floating'
                          ? 'Floating Glass'
                          : 'Docked'}
                      </span>
                    </div>
                    <div className="ts-fact">
                      <span className="ts-fact-label">Glass</span>
                      <span className="ts-fact-value">{glassStyleLabel}</span>
                    </div>
                    <div className="ts-fact">
                      <span className="ts-fact-label">Appearance</span>
                      <span className="ts-fact-value">{toneLabel}</span>
                    </div>
                    <div className="ts-fact">
                      <span className="ts-fact-label">Websites</span>
                      <span className="ts-fact-value">
                        {theme.websiteAppearance === 'light'
                          ? 'Light'
                          : theme.websiteAppearance === 'dark'
                            ? 'Dark'
                            : 'Auto'}
                      </span>
                    </div>
                  </div>
                  <p className="ts-panel-note">
                    Everything here previews live in the floating sidebar and saves to this Space.
                  </p>
                </aside>
              </div>
            </section>
          </div>
        </section>
      </div>
    </Sheet>
  )
}
