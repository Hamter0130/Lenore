import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
  ChevronDown,
  Check,
  Copy,
  Pipette,
  Minus,
  Plus,
  Undo2,
  RotateCcw,
  Save,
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
import {
  COLORED_PICKER_DEFAULT_GRAIN,
  COLORED_PICKER_DEFAULT_OPACITY,
  COLORED_PICKER_MAX_NODES,
  COLORED_PICKER_PRIMARY_ID,
  activePickerColor,
  activePickerNode,
  addPickerNode,
  colorAtFieldPosition,
  colorForNode,
  colorTintSourceForState,
  createPickerStateForColor,
  derivePickerTheme,
  moveActivePickerNode,
  movePickerNode,
  normalizeColoredPickerState,
  normalizePickerSymmetry,
  pickerPositionForColor,
  removePickerNode,
  selectPickerNode,
  setPickerSymmetry,
  setPickerTuning
} from '../../../shared/coloredPicker'
import type { PickerThemeDerivation } from '../../../shared/coloredPicker'
import {
  appearancePatch,
  normalizeGrainIntensity,
  normalizeOpacityPercent,
  normalizeTransparency,
  opacityToTransparency,
  pickerAppearanceFromSettings
} from '../../../shared/appearance'
import type {
  ColoredPickerNode,
  ColoredPickerPolarity,
  ColoredPickerState,
  ColoredPickerSymmetry,
  GlassStyle,
  HomeWallpaper,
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
  formatLiquidGlassTint,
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
  /** Shared Grain intensity 0-100% (Settings > Appearance); canonical source. */
  grainIntensity?: number
  /** Shared Transparency 0-100% (Settings > Appearance); inverse of Opacity. */
  transparency?: number
  /** Persists canonical Grain/Transparency through the existing settings path. */
  onUpdateAppearance?: (patch: { grainIntensity?: number; transparency?: number }) => void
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

/**
 * Quiet period after the last scroll event before the palette grid re-checks
 * which card (if any) sits under the stationary pointer. Keeps fast wheel or
 * trackpad scrolling from firing a wave of card hover transitions through every
 * intermediate card, without polling while idle. Long enough to bridge discrete
 * mouse-wheel notches while spinning, short enough to feel immediate at rest.
 */
const PALETTE_SCROLL_SETTLE_MS = 120

/** Trailing debounce for persisting theme edits (drag/slider input). */
const THEME_COMMIT_DEBOUNCE_MS = 100

/** Trailing debounce for coalescing shared Appearance (Grain/Transparency) IPC. */
const APPEARANCE_DEBOUNCE_MS = 100

/**
 * Keeps a visited-but-inactive Studio view mounted (so its state and DOM stay
 * alive) while skipping React reconciliation of its subtree until it becomes
 * active again.
 */
const FreezeWhenInactive = React.memo<{ active: boolean; children: React.ReactNode }>(
  function FreezeWhenInactive({ children }) {
    return <>{children}</>
  },
  (prev, next) => !prev.active && !next.active
)
FreezeWhenInactive.displayName = 'FreezeWhenInactive'

type PickerPresetItem = (typeof PICKER_PRESETS)[number]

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
 * Zen-style multi-node "Colored" Picker presets. The picker field is a muted
 * atmospheric plane (hue across, lightness/depth down) with draggable nodes;
 * each preset stores its field position plus the colour sampled there, so
 * clicking one lands on that exact muted hex.
 */
const PICKER_PRESETS: { hex: string; name: string; x: number; y: number }[] = [
  { name: 'Clay', x: 0.03, y: 0.24 },
  { name: 'Amber', x: 0.11, y: 0.3 },
  { name: 'Moss', x: 0.28, y: 0.28 },
  { name: 'Sage', x: 0.4, y: 0.22 },
  { name: 'Tide', x: 0.52, y: 0.28 },
  { name: 'Sky', x: 0.63, y: 0.24 },
  { name: 'Iris', x: 0.76, y: 0.28 },
  { name: 'Mauve', x: 0.91, y: 0.24 }
].map((preset) => ({ ...preset, hex: colorAtFieldPosition(preset.x, preset.y) }))

const PICKER_SYMMETRY_OPTIONS: { value: ColoredPickerSymmetry; label: string; title: string }[] = [
  { value: 'single', label: 'Single', title: 'Independent nodes' },
  { value: 'mirror-x', label: 'Mirror X', title: 'Mirror left / right across the vertical centre' },
  { value: 'mirror-y', label: 'Mirror Y', title: 'Mirror top / bottom across the horizontal centre' },
  { value: 'quad', label: 'Quad', title: 'Mirror across both axes (4 balanced nodes)' }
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

/** Hex a swatch maps to on the chromatic field (swatches are approximated). */
function fieldMappedPickerHex(raw: string): string {
  const pos = pickerPositionForColor(raw)
  return colorAtFieldPosition(pos.x, pos.y)
}

/**
 * Memoized preset card for the Palettes grid: a miniature browser window drawn
 * in the palette's own gradient (toolbar, active tab, address bar), with title,
 * copy, palette dots and an apply / connected checkmark footer. Only re-renders
 * when its selected state flips. The preview uses flat gradients only (no
 * images, blur or shadows) so Palettes scrolling stays cheap.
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
  const badgeBackground = `linear-gradient(140deg, ${preset.colors[0]}, ${preset.colors[preset.colors.length - 1]})`
  const browserBackground = `linear-gradient(${Math.round(preset.angle ?? 135)}deg, ${preset.colors.join(', ')})`
  const previewLine = preset.id === 'lenore-pure-black' ? 'OLED' : preset.name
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
        loading="lazy"
        decoding="async"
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
      <span className="ts-card-browser" aria-hidden="true">
        <span className="ts-card-browser-bar" style={{ background: browserBackground }}>
          <span className="ts-card-browser-tab">
            <span className="ts-card-browser-tab-dot" style={{ backgroundColor: primary }} />
            <span className="ts-card-browser-tab-name">{previewLine}</span>
          </span>
          <span className="ts-card-browser-tab is-idle">
            <span className="ts-card-browser-tab-line" />
          </span>
          <span className="ts-card-browser-lines">
            <span className="ts-card-browser-line" />
            <span className="ts-card-browser-line" />
          </span>
        </span>
        <span className="ts-card-browser-address">
          <span className="ts-card-browser-pill" />
        </span>
        <span className="ts-card-browser-page">
          <span className="ts-card-browser-hero" style={{ background: browserBackground }} />
          <span className="ts-card-browser-text">
            <span className="ts-card-browser-text-line is-wide" />
            <span className="ts-card-browser-text-line" />
            <span className="ts-card-browser-text-line is-short" />
          </span>
        </span>
      </span>
      <span className="ts-card-foot">
        <span className="ts-card-dots" aria-hidden="true">
          {preset.colors.map((c, i) => (
            <span key={i} className="ts-card-dot" style={{ backgroundColor: c }} />
          ))}
        </span>
        <span className="ts-card-connect">
          <span className="ts-card-connect-label">{selected ? 'Connected' : 'Apply'}</span>
          <span className="ts-card-check" data-on={selected ? 'true' : 'false'} aria-hidden="true">
            {selected ? <Check className="h-[13px] w-[13px]" aria-hidden="true" /> : null}
          </span>
        </span>
      </span>
    </button>
  )
})
PresetCard.displayName = 'PresetCard'

/** Curated accent swatches, memoized so heavy studio updates skip the static row. */
const AccentSwatches = React.memo<{
  wallpaperPalette: WallpaperPalette | null
  selectedId: string
  onSelectWallpaper: () => void
  onSelectPreset: (preset: SpaceTheme) => void
}>(({ wallpaperPalette, selectedId, onSelectWallpaper, onSelectPreset }) => (
  <div className="ts-swatches">
    {wallpaperPalette && (
      <button
        type="button"
        onClick={onSelectWallpaper}
        title="Wallpaper"
        aria-label="Wallpaper"
        aria-pressed={selectedId === 'wallpaper'}
        data-theme-dot="wallpaper"
        className="ts-swatch"
        style={{
          background: `linear-gradient(135deg, ${wallpaperPalette.colors.join(', ')})`,
          boxShadow:
            selectedId === 'wallpaper'
              ? '0 0 0 2px #0f0f12, 0 0 0 4px rgba(255, 255, 255, 0.88)'
              : 'inset 0 0 0 1px rgba(255, 255, 255, 0.16)'
        }}
      />
    )}
    {CURATED_DOTS.map((preset) => {
      const selected = selectedId === preset.id
      return (
        <button
          key={preset.id}
          type="button"
          onClick={() => onSelectPreset(preset)}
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
))
AccentSwatches.displayName = 'AccentSwatches'

/** Memoized picker preset row: only re-renders when the selected hex flips. */
const PickerPresetsRow = React.memo<{
  selectedHex: string
  onPick: (preset: PickerPresetItem) => void
}>(({ selectedHex, onPick }) => (
  <div className="ts-picker-presets" role="group" aria-label="Preset colors">
    {PICKER_PRESETS.map((preset) => {
      const on = preset.hex === selectedHex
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
          onClick={() => onPick(preset)}
        />
      )
    })}
  </div>
))
PickerPresetsRow.displayName = 'PickerPresetsRow'

/** Memoized symmetry control row: only re-renders when the mode changes. */
const PickerSymmetryRow = React.memo<{
  symmetry: ColoredPickerSymmetry
  onSelect: (mode: ColoredPickerSymmetry) => void
}>(({ symmetry, onSelect }) => (
  <div className="ts-picker-sym" role="group" aria-label="Symmetry layout">
    {PICKER_SYMMETRY_OPTIONS.map((opt) => {
      const on = symmetry === opt.value
      return (
        <button
          key={opt.value}
          type="button"
          className="ts-picker-sym-btn"
          data-picker-symmetry={opt.value}
          data-on={on ? 'true' : 'false'}
          aria-pressed={on}
          title={opt.title}
          onClick={() => onSelect(opt.value)}
        >
          {opt.label}
        </button>
      )
    })}
  </div>
))
PickerSymmetryRow.displayName = 'PickerSymmetryRow'

/** Memoized wallpaper-extracted swatch list (re-renders only when selection moves). */
const ExtractedSwatches = React.memo<{
  stops: { raw: string; accent: string }[]
  selectedIndex: number
  onApply: (index: number) => void
}>(({ stops, selectedIndex, onApply }) => (
  <div role="group" aria-label="Extracted wallpaper colors" className="ts-adv-swatches">
    {stops.map((stop, i) => {
      const selected = selectedIndex === i
      return (
        <button
          key={stop.raw}
          type="button"
          onClick={() => onApply(i)}
          title={`Apply ${stop.raw.toUpperCase()} (color ${i + 1} / ${stops.length})`}
          aria-label={`Extracted color ${i + 1} of ${stops.length}: ${stop.raw.toUpperCase()}`}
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
))
ExtractedSwatches.displayName = 'ExtractedSwatches'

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
    theme.colorTintSource ?? '',
    JSON.stringify(theme.colorPicker ?? null),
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
  grainIntensity,
  transparency,
  onUpdateAppearance,
  onClose,
  onUpdateTheme
}) => {
  const lgTuning = normalizeLiquidGlassTuning(liquidGlass)
  const [liquidDraft, setLiquidDraft] = useState<LiquidGlassTuning | null>(null)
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
  // Views mount their content on first visit only (lazy); visited views stay
  // mounted but are frozen while inactive.
  const [visitedViews, setVisitedViews] = useState<Record<StudioView, boolean>>({
    palettes: true,
    color: false,
    glass: false
  })
  const selectView = useCallback((next: StudioView): void => {
    setView(next)
    setVisitedViews((prev) => (prev[next] ? prev : { ...prev, [next]: true }))
  }, [])
  // Advanced Color Picker starts collapsed; collapsing never touches picker state.
  const [advancedPickerOpen, setAdvancedPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'vivid' | 'calm'>('all')

  // Persist drag/slider changes at most every ~220 ms, and flush on close.
  const themeRef = useRef(theme)
  themeRef.current = theme
  const updateThemeRef = useRef(onUpdateTheme)
  updateThemeRef.current = onUpdateTheme
  const saveTimerRef = useRef<number | null>(null)

  // Picker drags paint imperatively inside one rAF per frame; theme state and
  // persistence are only committed once on pointerup (no mid-drag broadcasts).
  const pickerRafRef = useRef<number | null>(null)
  const pendingPickerPreviewRef = useRef<{
    state: ColoredPickerState
    hex: string
  } | null>(null)
  const pickerRootRef = useRef<HTMLDivElement | null>(null)
  const pickerFieldRef = useRef<HTMLDivElement | null>(null)
  const hexInputRef = useRef<HTMLInputElement | null>(null)
  const countRef = useRef<HTMLSpanElement | null>(null)
  const pickerStateRef = useRef<ColoredPickerState | null>(null)
  const pickerDragRef = useRef<{
    pointerId: number
    nodeId: string
    left: number
    top: number
    width: number
    height: number
    moved: boolean
    /** True when adding a node already recorded the pre-add state. */
    skipHistory: boolean
  } | null>(null)
  const endPickerDragRef = useRef<(pointerId?: number) => void>(() => {})
  const applyPickerDragPointRef = useRef<
    (pointerId: number, clientX: number, clientY: number) => void
  >(() => {})
  const extractedStopsRef = useRef<{ raw: string }[]>([])
  const hexDraftRef = useRef<string | null>(null)
  // Glass preview IPC is coalesced to one post per animation frame.
  const previewRafRef = useRef<number | null>(null)
  const pendingPreviewRef = useRef<SpaceTheme | null>(null)
  // Shared Appearance (Grain/Transparency) IPC is debounced + flushed on release.
  const appearanceTimerRef = useRef<number | null>(null)
  const flushAppearanceRef = useRef<() => void>(() => {})
  // Liquid Glass tuning IPC is debounced the same way.
  const liquidTimerRef = useRef<number | null>(null)
  const liquidDraftRef = useRef<LiquidGlassTuning | null>(null)
  const onUpdateLiquidGlassRef = useRef(onUpdateLiquidGlass)
  onUpdateLiquidGlassRef.current = onUpdateLiquidGlass
  // Cached picker field rect (set on pointerdown / resize; never per frame).
  const pickerRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(
    null
  )
  // Nodes whose inline --pk-color drives only the chip + tune slider accents.
  const pickerChipRef = useRef<HTMLSpanElement | null>(null)
  const pickerOpacityRangeRef = useRef<HTMLInputElement | null>(null)
  const pickerGrainRangeRef = useRef<HTMLInputElement | null>(null)
  // Cached swatch DOM + mapped hex values for imperative drag paints.
  const swatchCacheRef = useRef<{
    scope: ParentNode
    stopsRef: unknown
    presets: { el: HTMLElement; hex: string }[]
    extracted: { el: HTMLElement; mapped: string }[]
  } | null>(null)
  // Stable callbacks for memoized picker subcomponents.
  const pickerPresetPickRef = useRef<(preset: PickerPresetItem) => void>(() => {})
  const pickerSymmetrySelectRef = useRef<(mode: ColoredPickerSymmetry) => void>(() => {})
  const applyStopRef = useRef<(index: number) => void>(() => {})
  // Hex field draft (null = show the live hex) + copy-to-clipboard feedback.
  const [hexDraft, setHexDraft] = useState<string | null>(null)
  hexDraftRef.current = hexDraft
  const [hexCopied, setHexCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)
  const nativeColorRef = useRef<HTMLInputElement | null>(null)
  // Picker-specific Undo stack + Save feedback (kept out of the Space history).
  const pickerHistoryRef = useRef<ColoredPickerState[]>([])
  const [pickerCanUndo, setPickerCanUndo] = useState(false)
  const [pickerSaved, setPickerSaved] = useState(false)
  const savedTimerRef = useRef<number | null>(null)

  // Palette grid hover is delegated and scroll-aware. Pointer moves only record
  // coordinates; card hover lives in a data attribute (no React re-render) so
  // fast scrolling can clear it immediately and re-hit-test once scrolling
  // settles. Idle cards render no animation at all.
  const paletteViewRef = useRef<HTMLElement | null>(null)
  const paletteGridRef = useRef<HTMLDivElement | null>(null)
  const paletteHoveredRef = useRef<HTMLElement | null>(null)
  const palettePointerRef = useRef<{ x: number; y: number } | null>(null)
  const paletteScrollingRef = useRef(false)
  const paletteScrollTimerRef = useRef<number | null>(null)

  const setPaletteHover = useCallback((card: HTMLElement | null): void => {
    const previous = paletteHoveredRef.current
    if (previous === card) return
    if (previous) previous.removeAttribute('data-hovered')
    if (card) card.setAttribute('data-hovered', 'true')
    paletteHoveredRef.current = card
  }, [])

  // Hover is driven only by real pointer movement. Chromium dispatches
  // synthetic pointerover/out events when content scrolls under a stationary
  // cursor (before the scroll listener runs), which used to flash hover onto
  // cards passing under the pointer. pointermove is not synthesized on scroll,
  // and ignoring a repeat of the same coordinates also filters any synthetic
  // move so scrolling can never activate intermediate cards.
  const handlePalettePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>): void => {
      const previous = palettePointerRef.current
      if (previous && previous.x === event.clientX && previous.y === event.clientY) return
      palettePointerRef.current = { x: event.clientX, y: event.clientY }
      if (paletteScrollingRef.current) return
      const grid = paletteGridRef.current
      const target = event.target instanceof Element ? event.target : null
      const card = target && grid ? (target.closest('.ts-card') as HTMLElement | null) : null
      if (card && grid?.contains(card)) setPaletteHover(card)
      else setPaletteHover(null)
    },
    [setPaletteHover]
  )

  const handlePalettePointerLeave = useCallback((): void => {
    palettePointerRef.current = null
    setPaletteHover(null)
  }, [setPaletteHover])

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
        wallpaperOverride: true,
        wallpaperTint: display.wallpaperTint ?? base.wallpaperTint
      }
      // Colored Picker state rides along only when the display theme carries
      // it (picker interactions); a plain wallpaper-tint swatch clears it.
      if (display.colorPicker) next.colorPicker = display.colorPicker
      else delete next.colorPicker
      if (display.colorTintSource) next.colorTintSource = display.colorTintSource
      else delete next.colorTintSource
      return next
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
    if (display.colorPicker) next.colorPicker = display.colorPicker
    else delete next.colorPicker
    if (display.colorTintSource) next.colorTintSource = display.colorTintSource
    else delete next.colorTintSource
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
      if (appearanceTimerRef.current !== null) {
        window.clearTimeout(appearanceTimerRef.current)
        appearanceTimerRef.current = null
        flushAppearanceRef.current()
      }
      if (liquidTimerRef.current !== null) {
        window.clearTimeout(liquidTimerRef.current)
        liquidTimerRef.current = null
        if (onUpdateLiquidGlassRef.current && liquidDraftRef.current) {
          onUpdateLiquidGlassRef.current(liquidDraftRef.current)
        }
      }
      if (pickerRafRef.current !== null) window.cancelAnimationFrame(pickerRafRef.current)
      if (previewRafRef.current !== null) window.cancelAnimationFrame(previewRafRef.current)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
    },
    []
  )

  // Fast scrolling under a stationary cursor: clear hover on the first scroll
  // tick and re-enable it only after scrolling settles (one-shot timer).
  useEffect(() => {
    const viewEl = paletteViewRef.current
    if (!viewEl) return
    const handleScroll = (): void => {
      if (!paletteScrollingRef.current) {
        paletteScrollingRef.current = true
        viewEl.setAttribute('data-palette-scrolling', 'true')
      }
      setPaletteHover(null)
      if (paletteScrollTimerRef.current !== null) {
        window.clearTimeout(paletteScrollTimerRef.current)
      }
      paletteScrollTimerRef.current = window.setTimeout(() => {
        paletteScrollTimerRef.current = null
        paletteScrollingRef.current = false
        viewEl.removeAttribute('data-palette-scrolling')
        const pointer = palettePointerRef.current
        const grid = paletteGridRef.current
        if (!pointer || !grid) return
        const hit = document.elementFromPoint(pointer.x, pointer.y)
        const card = hit instanceof Element ? (hit.closest('.ts-card') as HTMLElement | null) : null
        if (card && grid.contains(card)) setPaletteHover(card)
      }, PALETTE_SCROLL_SETTLE_MS)
    }
    viewEl.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      viewEl.removeEventListener('scroll', handleScroll)
      if (paletteScrollTimerRef.current !== null) {
        window.clearTimeout(paletteScrollTimerRef.current)
        paletteScrollTimerRef.current = null
      }
      paletteScrollingRef.current = false
      viewEl.removeAttribute('data-palette-scrolling')
    }
  }, [setPaletteHover])

  // Leaving the Palettes view clears any hover state and pending scroll timer.
  useEffect(() => {
    if (view === 'palettes') return
    paletteScrollingRef.current = false
    palettePointerRef.current = null
    if (paletteScrollTimerRef.current !== null) {
      window.clearTimeout(paletteScrollTimerRef.current)
      paletteScrollTimerRef.current = null
    }
    paletteViewRef.current?.removeAttribute('data-palette-scrolling')
    setPaletteHover(null)
  }, [view, setPaletteHover])

  // Stable identity so memoized preset cards / swatches skip unrelated renders.
  const commit = useCallback((next: SpaceTheme, immediate = false): void => {
    // Grain stays at 0 so the glass never picks up the dusty texture again.
    const clean: SpaceTheme = { ...next, grain: 0 }
    themeRef.current = clean
    setTheme(clean)
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (immediate) {
      updateThemeRef.current(toPersistedRef.current(clean))
      return
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      updateThemeRef.current(toPersistedRef.current(themeRef.current))
    }, THEME_COMMIT_DEBOUNCE_MS)
  }, [])

  /** Persists the latest pending debounced theme edit right now (drag end / close). */
  const flushThemeSave = useCallback((): void => {
    if (saveTimerRef.current === null) return
    window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
    updateThemeRef.current(toPersistedRef.current(themeRef.current))
  }, [])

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
  const wallpaperSwatches = useMemo(
    () =>
      wallpaperPalette
        ? wallpaperTintSwatches(wallpaperPalette).map((raw) => ({
            raw,
            accent: clampAccentForContrast(raw, wallpaperTintUiContrast)
          }))
        : [],
    [wallpaperPalette, wallpaperTintUiContrast]
  )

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
  extractedStopsRef.current = extractedStops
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
  const fallbackPickerHex = (
    pickedTint ??
    (hasStops && theme.wallpaperOverride !== true
      ? extractedStops[nearestStopRaw].raw
      : theme.accent)
  ).toLowerCase()
  // Zen-style multi-node picker: stored state when present (legacy profiles
  // stay without one until the user touches the picker), otherwise derived
  // from the current accent so the field has a sensible starting node.
  const storedPickerState = useMemo<ColoredPickerState>(
    () =>
      theme.colorPicker
        ? normalizeColoredPickerState(theme.colorPicker, fallbackPickerHex)
        : createPickerStateForColor(fallbackPickerHex),
    [theme.colorPicker, fallbackPickerHex]
  )
  // Shared Appearance settings are canonical: picker Grain mirrors Grain
  // intensity 1:1 and picker Opacity is 100 - Transparency. Stored picker
  // tuning fields are kept as unit mirrors for derivePickerTheme/persistence.
  // Local state keeps drags instant while IPC is debounced (see queueAppearance).
  const initialAppearance = pickerAppearanceFromSettings(
    grainIntensity !== undefined
      ? grainIntensity
      : Math.round((storedPickerState.grain ?? COLORED_PICKER_DEFAULT_GRAIN) * 100),
    transparency !== undefined
      ? transparency
      : opacityToTransparency(
          Math.round((storedPickerState.opacity ?? COLORED_PICKER_DEFAULT_OPACITY) * 100)
        )
  )
  const [appearance, setAppearance] = useState<{ grainIntensity: number; transparency: number }>(
    () => ({
      grainIntensity: initialAppearance.grainIntensity,
      transparency: initialAppearance.transparency
    })
  )
  const appearanceRef = useRef(appearance)
  appearanceRef.current = appearance
  // Last values handed to the settings path (equality guard against loops).
  const appearanceSentRef = useRef({
    grainIntensity: initialAppearance.grainIntensity,
    transparency: initialAppearance.transparency
  })
  // Adopt external Appearance changes only while no local IPC is pending, so
  // our own broadcast can never overwrite or echo back into another update.
  useEffect(() => {
    if (appearanceTimerRef.current !== null) return
    if (grainIntensity === undefined && transparency === undefined) return
    setAppearance((prev) => {
      const nextGrain =
        grainIntensity !== undefined ? normalizeGrainIntensity(grainIntensity) : prev.grainIntensity
      const nextTransparency =
        transparency !== undefined ? normalizeTransparency(transparency) : prev.transparency
      if (
        nextGrain === prev.grainIntensity &&
        nextTransparency === prev.transparency
      ) {
        return prev
      }
      appearanceSentRef.current = {
        grainIntensity: nextGrain,
        transparency: nextTransparency
      }
      return { grainIntensity: nextGrain, transparency: nextTransparency }
    })
  }, [grainIntensity, transparency])
  // Adopt external Liquid Glass tuning once no local IPC is pending.
  useEffect(() => {
    if (liquidTimerRef.current !== null) return
    liquidDraftRef.current = null
    setLiquidDraft(null)
  }, [liquidGlass])
  const canonicalAppearance = useMemo(
    () => pickerAppearanceFromSettings(appearance.grainIntensity, appearance.transparency),
    [appearance.grainIntensity, appearance.transparency]
  )
  const pickerState = useMemo<ColoredPickerState>(
    () =>
      setPickerTuning(storedPickerState, {
        opacity: canonicalAppearance.opacity,
        grain: canonicalAppearance.grain
      }),
    [storedPickerState, canonicalAppearance.opacity, canonicalAppearance.grain]
  )
  if (!pickerDragRef.current) pickerStateRef.current = pickerState
  const pickerActive = activePickerNode(pickerState)
  const pickerHex = colorForNode(pickerActive)
  const pickerHexUpper = pickerHex.toUpperCase()
  const pickerTintSource = colorTintSourceForState(pickerState)
  const pickerSymmetry = normalizePickerSymmetry(pickerState.symmetry)
  const pickerOpacityPercent = canonicalAppearance.opacityPercent
  const pickerGrainPercent = canonicalAppearance.grainPercent
  const pickerPolarity: ColoredPickerPolarity = resolveUiMode(theme) === 'light' ? 'light' : 'dark'
  const canRemovePickerNode =
    pickerSymmetry === 'single' &&
    pickerState.nodes.length > 1 &&
    pickerState.activeId !== COLORED_PICKER_PRIMARY_ID
  const canAddPickerNode =
    pickerSymmetry === 'single' && pickerState.nodes.length < COLORED_PICKER_MAX_NODES
  // Index of the extracted stop the current color matches on the muted field.
  const matchedStop = useMemo(
    () => extractedStops.findIndex((s) => fieldMappedPickerHex(s.raw) === pickerHex),
    [extractedStops, pickerHex]
  )
  // Only node geometry / selection changes need the imperative DOM sync; tuning
  // (opacity/grain) and unrelated theme edits must not force layout reads.
  const pickerNodesKey =
    pickerState.nodes.map((n) => `${n.id}:${n.x.toFixed(4)}:${n.y.toFixed(4)}`).join('|') +
    `|${pickerState.activeId}|${pickerState.symmetry}`

  const [pickerDragging, setPickerDragging] = useState(false)
  const dragActive = pickerDragging || pickerDragRef.current !== null

  /** Positions the node elements with compositor transforms from pickerStateRef. */
  const syncPickerNodeDom = useCallback((): void => {
    const root = pickerRootRef.current
    const field = pickerFieldRef.current
    const state = pickerStateRef.current
    if (!root || !field || !state) return
    const rect = field.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    pickerRectRef.current = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height
    }
    root.querySelectorAll<HTMLElement>('[data-picker-node-id]').forEach((el) => {
      const id = el.getAttribute('data-picker-node-id')
      const node = state.nodes.find((n) => n.id === id)
      if (!node) return
      el.style.transform = `translate3d(${(node.x * rect.width).toFixed(2)}px, ${(node.y * rect.height).toFixed(2)}px, 0) translate(-50%, -50%)`
      const active = node.id === state.activeId
      if ((el.getAttribute('data-active') === 'true') !== active) {
        el.setAttribute('data-active', active ? 'true' : 'false')
      }
    })
  }, [])

  useLayoutEffect(() => {
    if (view !== 'color' || pickerDragRef.current) return
    syncPickerNodeDom()
  }, [pickerNodesKey, view, syncPickerNodeDom])

  useEffect(() => {
    if (view !== 'color') return
    const field = pickerFieldRef.current
    if (!field) return
    const ro = new ResizeObserver(() => {
      if (!pickerDragRef.current) syncPickerNodeDom()
    })
    ro.observe(field)
    return () => ro.disconnect()
  }, [view, visitedViews.color, syncPickerNodeDom])

  const pushPickerHistory = (prev: ColoredPickerState | null): void => {
    if (!prev) return
    const stack = pickerHistoryRef.current
    const last = stack[stack.length - 1]
    if (last && JSON.stringify(last) === JSON.stringify(prev)) return
    stack.push(prev)
    if (stack.length > 30) stack.shift()
    setPickerCanUndo(true)
  }

  /**
   * Applies a picker state: derives ordered gradient stops, accent token,
   * tint-source and polarity from the node list, then commits the theme once.
   * Glass details (style, opacity, tint, blur, darken, liquid tuning) are
   * spread from the existing theme untouched.
   */
  const applyPickerTheme = (
    next: ColoredPickerState,
    immediate = true,
    opts: { history?: boolean; polarity?: ColoredPickerPolarity; toneMode?: ToneMode } = {}
  ): void => {
    const prev = pickerStateRef.current
    if (opts.history !== false && prev && JSON.stringify(prev) !== JSON.stringify(next)) {
      pushPickerHistory(prev)
    }
    const base = sourceRef.current
    const polarity: ColoredPickerPolarity =
      opts.polarity ?? (resolveUiMode(base) === 'light' ? 'light' : 'dark')
    const derived = derivePickerTheme(next, { polarity })
    const hex = activePickerColor(next)
    const pickerFields = {
      colorPicker: next,
      colorTintSource: derived.tintSource
    }
    pickerStateRef.current = next
    setPickerSaved(false)
    if (wallpaperPalette) {
      handleSelectWallpaperTint(hex, immediate, pickerFields, derived, opts.toneMode)
    } else {
      // No wallpaper palette is active: recolor the Space's own theme from the
      // ordered picker nodes + polarity + opacity/grain.
      commit(
        {
          ...base,
          id: 'custom',
          name: 'Custom Theme',
          colors: derived.colors,
          accent: derived.accent,
          contrast: derived.contrast,
          toneMode: opts.toneMode ?? base.toneMode ?? polarity,
          presetSource: 'custom',
          ...pickerFields
        },
        immediate
      )
    }
  }

  /** Moves the active node to the nearest chromatic position for a hex color. */
  const applyPickerColor = (raw: string, immediate = true): void => {
    const hex = normalizeHexColor(raw)
    if (!hex) return
    const pos = pickerPositionForColor(hex)
    const current = pickerStateRef.current ?? pickerState
    applyPickerTheme(moveActivePickerNode(current, pos.x, pos.y), immediate)
  }

  /**
   * Paints a drag preview straight onto the DOM (no React render, no theme
   * commit, no IPC). Runs inside the picker's single rAF per frame.
   */
  const paintPickerPreview = useCallback((state: ColoredPickerState, hex: string): void => {
    const root = pickerRootRef.current
    const field = pickerFieldRef.current
    if (!root || !field) return
    const rect = pickerRectRef.current
    const tint = colorTintSourceForState(state)
    root.setAttribute('data-picker-hex', hex)
    root.setAttribute('data-active-node', state.activeId)
    root.setAttribute('data-tint-source', tint)
    // Only the chip + tune slider accents consume --pk-color; writing it on
    // those two elements avoids invalidating the whole picker per frame.
    pickerChipRef.current?.style.setProperty('--pk-color', hex)
    pickerOpacityRangeRef.current?.style.setProperty('--pk-color', hex)
    pickerGrainRangeRef.current?.style.setProperty('--pk-color', hex)
    if (rect && rect.width > 0 && rect.height > 0) {
      root.querySelectorAll<HTMLElement>('[data-picker-node-id]').forEach((el) => {
        const id = el.getAttribute('data-picker-node-id')
        const node = state.nodes.find((n) => n.id === id)
        if (!node) return
        el.style.transform = `translate3d(${(node.x * rect.width).toFixed(2)}px, ${(node.y * rect.height).toFixed(2)}px, 0) translate(-50%, -50%)`
        const active = node.id === state.activeId
        if ((el.getAttribute('data-active') === 'true') !== active) {
          el.setAttribute('data-active', active ? 'true' : 'false')
        }
      })
      const active = state.nodes.find((n) => n.id === state.activeId) ?? state.nodes[0]
      field.setAttribute('aria-valuenow', String(Math.round((active?.x ?? 0) * 100)))
      field.setAttribute(
        'aria-valuetext',
        `${hex.toUpperCase()}, ${Math.round((active?.x ?? 0) * 100)}% hue, ${Math.round((active?.y ?? 0) * 100)}% depth`
      )
    }
    const upper = hex.toUpperCase()
    const input = hexInputRef.current
    if (input && hexDraftRef.current === null && document.activeElement !== input) {
      input.value = upper
    }
    const native = nativeColorRef.current
    if (native && native.value.toLowerCase() !== hex) native.value = hex
    // Cached preset + extracted swatch DOM lists (no per-frame querySelectorAll
    // and no per-frame color math for every extracted stop).
    const scope = root.closest('.ts-adv-layout') ?? root
    const stops = extractedStopsRef.current
    let cache = swatchCacheRef.current
    if (
      !cache ||
      cache.scope !== scope ||
      cache.stopsRef !== stops ||
      cache.extracted.length !== stops.length ||
      (cache.presets.length > 0 && !cache.presets[0].el.isConnected) ||
      (cache.extracted.length > 0 && !cache.extracted[0].el.isConnected)
    ) {
      cache = {
        scope,
        stopsRef: stops,
        presets: [...scope.querySelectorAll<HTMLElement>('[data-picker-preset]')].map((el) => ({
          el,
          hex: (el.getAttribute('data-picker-preset') ?? '').toLowerCase()
        })),
        extracted: [...scope.querySelectorAll<HTMLElement>('[data-extracted-color]')].map(
          (el) => ({
            el,
            mapped: fieldMappedPickerHex(el.getAttribute('data-extracted-color') ?? '')
          })
        )
      }
      swatchCacheRef.current = cache
    }
    for (const preset of cache.presets) {
      const on = preset.hex === hex
      if ((preset.el.getAttribute('data-on') === 'true') !== on) {
        preset.el.setAttribute('data-on', on ? 'true' : 'false')
        preset.el.setAttribute('aria-pressed', on ? 'true' : 'false')
      }
    }
    let matchedExtracted = false
    for (const item of cache.extracted) {
      const on = !matchedExtracted && item.mapped === hex
      if (on) matchedExtracted = true
      if ((item.el.getAttribute('aria-pressed') === 'true') !== on) {
        item.el.setAttribute('aria-pressed', on ? 'true' : 'false')
      }
    }
    const count = countRef.current
    if (count) {
      const match = cache.extracted.findIndex((item) => item.mapped === hex)
      count.textContent = match >= 0 ? `${match + 1}/${cache.extracted.length}` : upper
    }
  }, [])

  /** Coalesces drag previews to one DOM paint per animation frame. */
  const queuePickerPreview = (state: ColoredPickerState, hex: string): void => {
    pendingPickerPreviewRef.current = { state, hex }
    if (pickerRafRef.current !== null) return
    pickerRafRef.current = window.requestAnimationFrame(() => {
      pickerRafRef.current = null
      const next = pendingPickerPreviewRef.current
      pendingPickerPreviewRef.current = null
      if (next) paintPickerPreview(next.state, next.hex)
    })
  }

  /** Ends a node drag: release capture, paint the final state, commit + save once. */
  const endPickerDrag = (pointerId?: number): void => {
    const drag = pickerDragRef.current
    if (!drag) return
    if (pointerId !== undefined && pointerId !== drag.pointerId) return
    pickerDragRef.current = null
    const el = pickerFieldRef.current
    if (el) {
      try {
        if (el.hasPointerCapture(drag.pointerId)) el.releasePointerCapture(drag.pointerId)
      } catch {
        /* capture already released */
      }
    }
    if (pickerRafRef.current !== null) {
      window.cancelAnimationFrame(pickerRafRef.current)
      pickerRafRef.current = null
    }
    const finalPreview = pendingPickerPreviewRef.current
    pendingPickerPreviewRef.current = null
    if (finalPreview) paintPickerPreview(finalPreview.state, finalPreview.hex)
    setPickerDragging(false)
    const finalState = finalPreview?.state ?? pickerStateRef.current
    if (finalState && drag.moved) {
      applyPickerTheme(finalState, true, { history: !drag.skipHistory })
    } else syncPickerNodeDom()
  }
  endPickerDragRef.current = endPickerDrag

  // Pointer tracking is window-level so a drag keeps following the pointer even
  // if Chromium drops implicit capture or the window briefly blurs mid-drag
  // (both observed intermittently on Windows). A drag ends on pointerup/cancel,
  // when the document is hidden, or as soon as a move reports no buttons held
  // (and a fresh pointerdown ends any stale drag first), so it cannot get stuck.
  useEffect(() => {
    const onWindowMove = (e: PointerEvent): void => {
      const drag = pickerDragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      if (e.pointerType === 'mouse' && e.buttons === 0) {
        endPickerDragRef.current(e.pointerId)
        return
      }
      e.preventDefault()
      applyPickerDragPointRef.current(e.pointerId, e.clientX, e.clientY)
    }
    const onWindowEnd = (e: PointerEvent): void => {
      endPickerDragRef.current(e.pointerId)
    }
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') endPickerDragRef.current()
    }
    window.addEventListener('pointermove', onWindowMove, true)
    window.addEventListener('pointerup', onWindowEnd, true)
    window.addEventListener('pointercancel', onWindowEnd, true)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pointermove', onWindowMove, true)
      window.removeEventListener('pointerup', onWindowEnd, true)
      window.removeEventListener('pointercancel', onWindowEnd, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  // Apply the extracted color at `index` (side-panel swatch button).
  const applyStop = (index: number): void => {
    if (!hasStops) return
    const clamped = Math.max(0, Math.min(stopCount - 1, index))
    const stop = extractedStops[clamped]
    if (stop) applyPickerColor(stop.raw)
  }

  // Pointer drag / click on the chromatic field: drag a node under the pointer,
  // or drag the active node to the clicked position. Coordinates are clamped
  // strictly to [0, 1] from the measured field rect.
  const handleFieldPointer = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.type === 'pointerdown') {
      if (e.button !== 0) return
      // A new press means any previous drag never saw its pointerup (e.g. it
      // was released outside the window); finish it before starting fresh.
      if (pickerDragRef.current) endPickerDrag()
      const el = e.currentTarget
      const rect = el.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      pickerRectRef.current = {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      }
      e.preventDefault()
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* capture unavailable: window pointerup fallback still ends the drag */
      }
      el.focus({ preventScroll: true })
      let state = pickerStateRef.current ?? pickerState
      const target = e.target instanceof Element ? e.target : null
      const nodeEl = target?.closest('[data-picker-node-id]') as HTMLElement | null
      const hitId = nodeEl?.getAttribute('data-picker-node-id') ?? ''
      const hitNode = state.nodes.some((n) => n.id === hitId)
      let nodeId = state.activeId
      let skipHistory = false
      let movedOnDown = false
      if (hitNode) {
        nodeId = hitId
        if (nodeId !== state.activeId) {
          state = selectPickerNode(state, nodeId)
          movedOnDown = true
        }
      } else if (
        normalizePickerSymmetry(state.symmetry) === 'single' &&
        state.nodes.length < COLORED_PICKER_MAX_NODES
      ) {
        // Clicking empty field space adds a new node at that point (Zen style)
        // and immediately starts dragging it. Commit the added node first so
        // React renders its element before pointermove paints transforms.
        const clickedX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
        const clickedY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
        const added = addPickerNode(state, { x: clickedX, y: clickedY })
        if (added.nodes.length > state.nodes.length) {
          applyPickerTheme(added, true)
          state = added
          nodeId = added.activeId
          skipHistory = true
          movedOnDown = true
        }
      }
      pickerDragRef.current = {
        pointerId: e.pointerId,
        nodeId,
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        // An empty-field click moves (or adds) a node at the pointer position;
        // a node hit only moves if the pointer actually travels (or selection changed).
        moved: !hitNode || movedOnDown,
        skipHistory
      }
      pickerStateRef.current = state
      setPickerDragging(true)
    } else {
      // pointerup / pointercancel
      endPickerDrag(e.pointerId)
      return
    }
    // On pointerdown, update the node immediately to the pointer position.
    applyPickerDragPointRef.current(e.pointerId, e.clientX, e.clientY)
  }

  // Moves the dragged node to a viewport point, clamped to the field rect.
  const applyPickerDragPoint = (pointerId: number, clientX: number, clientY: number): void => {
    const drag = pickerDragRef.current
    if (!drag || drag.pointerId !== pointerId || drag.width <= 0 || drag.height <= 0) return
    const x = Math.max(0, Math.min(1, (clientX - drag.left) / drag.width))
    const y = Math.max(0, Math.min(1, (clientY - drag.top) / drag.height))
    const current = pickerStateRef.current
    if (!current) return
    const next = movePickerNode(current, drag.nodeId, x, y)
    const movedNode = next.nodes.find((n) => n.id === drag.nodeId)
    const prevNode = current.nodes.find((n) => n.id === drag.nodeId)
    if (
      movedNode &&
      prevNode &&
      (Math.abs(movedNode.x - prevNode.x) > 1e-6 || Math.abs(movedNode.y - prevNode.y) > 1e-6)
    ) {
      drag.moved = true
    }
    pickerStateRef.current = next
    queuePickerPreview(next, colorForNode(movedNode ?? next.nodes[0]))
  }
  applyPickerDragPointRef.current = applyPickerDragPoint

  // Keyboard on the field: arrows move the active node in 2% steps
  // (Shift = 10%); Home/End jump across hue.
  const handleFieldKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const current = pickerStateRef.current ?? pickerState
    const active = activePickerNode(current)
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (active.id !== COLORED_PICKER_PRIMARY_ID) {
        e.preventDefault()
        handleRemoveNode(active.id)
      }
      return
    }
    const step = e.shiftKey ? 0.1 : 0.02
    let x = active.x
    let y = active.y
    if (e.key === 'ArrowLeft') x -= step
    else if (e.key === 'ArrowRight') x += step
    else if (e.key === 'ArrowUp') y -= step
    else if (e.key === 'ArrowDown') y += step
    else if (e.key === 'Home') x = 0
    else if (e.key === 'End') x = 1
    else return
    e.preventDefault()
    x = Math.max(0, Math.min(1, x))
    y = Math.max(0, Math.min(1, y))
    if (x === active.x && y === active.y) return
    applyPickerTheme(moveActivePickerNode(current, x, y), true)
  }

  const handleSelectNode = (id: string): void => {
    const current = pickerStateRef.current ?? pickerState
    if (id === current.activeId) return
    applyPickerTheme(selectPickerNode(current, id), true)
  }

  const handleAddNode = (): void => {
    const current = pickerStateRef.current ?? pickerState
    if (current.nodes.length >= COLORED_PICKER_MAX_NODES) return
    const next = addPickerNode(current)
    if (next.nodes.length === current.nodes.length) return
    applyPickerTheme(next, true)
  }

  const handleRemoveNode = (id: string): void => {
    const current = pickerStateRef.current ?? pickerState
    if (id === COLORED_PICKER_PRIMARY_ID || current.nodes.length <= 1) return
    if (normalizePickerSymmetry(current.symmetry) !== 'single') return
    if (!current.nodes.some((n) => n.id === id)) return
    const next = removePickerNode(current, id)
    if (next.nodes.length === current.nodes.length) return
    applyPickerTheme(next, true)
  }

  const handleSymmetry = (mode: ColoredPickerSymmetry): void => {
    const current = pickerStateRef.current ?? pickerState
    const next = setPickerSymmetry(current, mode)
    if (JSON.stringify(next) === JSON.stringify(current)) return
    applyPickerTheme(next, true)
  }

  // Stable identities for the memoized picker rows (handlers read live refs).
  pickerPresetPickRef.current = (preset: PickerPresetItem): void => {
    const current = pickerStateRef.current ?? pickerState
    applyPickerTheme(moveActivePickerNode(current, preset.x, preset.y), true)
  }
  pickerSymmetrySelectRef.current = handleSymmetry
  applyStopRef.current = applyStop
  const handlePickerPresetPick = useCallback((preset: PickerPresetItem): void => {
    pickerPresetPickRef.current(preset)
  }, [])
  const handleSymmetrySelect = useCallback((mode: ColoredPickerSymmetry): void => {
    pickerSymmetrySelectRef.current(mode)
  }, [])
  const handleExtractedApply = useCallback((index: number): void => {
    applyStopRef.current(index)
  }, [])

  /** Picker state's Opacity % (integer), independent of stale snapshot props. */
  const pickerOpacityPercentOf = (state: ColoredPickerState | null): number =>
    normalizeOpacityPercent(
      Math.round((state?.opacity ?? COLORED_PICKER_DEFAULT_OPACITY) * 100)
    )

  /** Picker state's Grain % (integer), independent of stale snapshot props. */
  const pickerGrainPercentOf = (state: ColoredPickerState | null): number =>
    normalizeGrainIntensity(Math.round((state?.grain ?? COLORED_PICKER_DEFAULT_GRAIN) * 100))

  /** Sends the latest local Appearance values if they differ from what was sent. */
  const flushAppearance = useCallback((): void => {
    if (appearanceTimerRef.current !== null) {
      window.clearTimeout(appearanceTimerRef.current)
      appearanceTimerRef.current = null
    }
    const desired = appearanceRef.current
    const sent = appearanceSentRef.current
    const patch = appearancePatch(desired, sent)
    if (!onUpdateAppearance || Object.keys(patch).length === 0) return
    appearanceSentRef.current = { ...desired }
    onUpdateAppearance(patch)
  }, [onUpdateAppearance])
  flushAppearanceRef.current = flushAppearance

  // Trailing debounce: a continuous slider drag sends one update on release
  // (and at most one per ~100 ms pause), while local state stays instant.
  const queueAppearance = useCallback(
    (next: { grainIntensity: number; transparency: number }): void => {
      appearanceRef.current = next
      setAppearance((prev) =>
        prev.grainIntensity === next.grainIntensity && prev.transparency === next.transparency
          ? prev
          : next
      )
      if (appearanceTimerRef.current !== null) {
        window.clearTimeout(appearanceTimerRef.current)
      }
      appearanceTimerRef.current = window.setTimeout(() => {
        appearanceTimerRef.current = null
        flushAppearanceRef.current()
      }, APPEARANCE_DEBOUNCE_MS)
    },
    []
  )

  /** Re-syncs shared Grain/Transparency from a picker state (Undo/Reset). */
  const syncAppearanceFromPickerState = (state: ColoredPickerState): void => {
    if (!onUpdateAppearance) return
    const desired = appearanceRef.current
    const next = {
      grainIntensity: pickerGrainPercentOf(state),
      transparency: opacityToTransparency(pickerOpacityPercentOf(state))
    }
    if (
      next.grainIntensity === desired.grainIntensity &&
      next.transparency === desired.transparency
    ) {
      return
    }
    queueAppearance(next)
    flushAppearanceRef.current()
  }

  // Picker sliders work in whole percentages (0-100) matching GLASS & GRAIN.
  // Opacity writes Transparency = 100 - Opacity; Grain writes Grain intensity
  // directly. Only user input pushes settings, so snapshot broadcasts can never
  // feed back into another update loop. Compare against the latest local state
  // (not the last snapshot prop) so a quick reversal is never dropped in flight.
  const handlePickerTuning = (key: 'opacity' | 'grain', value: number): void => {
    const current = pickerStateRef.current ?? pickerState
    const percent =
      key === 'opacity' ? normalizeOpacityPercent(value) : normalizeGrainIntensity(value)
    const currentPercent =
      key === 'opacity' ? pickerOpacityPercentOf(current) : pickerGrainPercentOf(current)
    if (percent === currentPercent) return
    const next = setPickerTuning(current, { [key]: percent / 100 })
    if (JSON.stringify(next) === JSON.stringify(current)) return
    const nextAppearance =
      key === 'opacity'
        ? { ...appearanceRef.current, transparency: opacityToTransparency(percent) }
        : { ...appearanceRef.current, grainIntensity: percent }
    queueAppearance(nextAppearance)
    applyPickerTheme(next, false)
  }

  const handlePickerUndo = (): void => {
    const stack = pickerHistoryRef.current
    const prev = stack.pop()
    setPickerCanUndo(stack.length > 0)
    if (!prev) return
    // Undo restores the picker's tuning too, so re-sync the shared settings.
    syncAppearanceFromPickerState(prev)
    applyPickerTheme(prev, true, { history: false })
  }

  const handlePickerReset = (): void => {
    const seed = createPickerStateForColor(fallbackPickerHex)
    // Reset returns the picker (including Opacity/Grain) to its defaults and
    // syncs the shared Transparency / Grain intensity to match.
    syncAppearanceFromPickerState(seed)
    applyPickerTheme(seed, true)
  }

  const handlePickerSave = (): void => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    updateThemeRef.current(toPersistedRef.current(themeRef.current))
    setPickerSaved(true)
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null
      setPickerSaved(false)
    }, 1400)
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

  const handleSelectPreset = useCallback(
    (preset: SpaceTheme): void => {
      // Each preset opens in the tone it was designed for: dark palettes open in
      // Dark Mode (the default); a preset carrying `toneMode: 'light'` opens in
      // Light UI with its paired contrast. Tone > Light/Dark still flips either.
      const uiMode = resolveUiMode(preset)
      const next: SpaceTheme = {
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
        glassBlur: normalizeGlassBlur(
          themeRef.current.glassBlur,
          themeRef.current.glassOpacity ?? 0.25
        ),
        glassTint: normalizeGlassTint(
          themeRef.current.glassTint,
          themeRef.current.glassOpacity ?? 0.25
        ),
        // Frosted Darken is a chrome preference too: keep it per Space.
        glassDarken: normalizeGlassDarken(themeRef.current.glassDarken),
        // A preset picked while the wallpaper is drawn becomes a manual
        // override; the palette stays attached so "Wallpaper" can restore it.
        ...(wallpaperPalette ? { wallpaperPalette, wallpaperOverride: true } : {})
      }
      // Picking a new palette resets the Colored Picker; it re-seeds from the
      // preset's accent on the next render.
      delete next.colorPicker
      delete next.colorTintSource
      pickerHistoryRef.current = []
      setPickerCanUndo(false)
      commit(next, true)
    },
    [wallpaperPalette, commit]
  )

  /** Returns to the wallpaper palette (clears a manual override). */
  const handleSelectWallpaper = useCallback((): void => {
    const palette = wallpaperPalette
    if (!palette) return
    // Resolve through the shared wallpaper resolver so the drawn theme matches
    // exactly what the main process will broadcast after the save.
    const next = wallpaperDrawnTheme(sourceRef.current, palette)
    delete next.colorPicker
    delete next.colorTintSource
    pickerHistoryRef.current = []
    setPickerCanUndo(false)
    commit({ ...next, wallpaperOverride: false }, true)
  }, [wallpaperPalette, commit])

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
    delete manual.colorPicker
    delete manual.colorTintSource
    pickerHistoryRef.current = []
    setPickerCanUndo(false)
    commit(manual, true)
  }

  // Applies a picked color (the color picker, its extracted swatches and the
  // "From wallpaper" row) as a full theme over the wallpaper: gradient stops
  // derived from the color + that color as the accent. Persisted as the base
  // preset plus a wallpaper override tint.
  const handleSelectWallpaperTint = (
    raw: string,
    immediate = true,
    pickerFields?: { colorPicker?: ColoredPickerState; colorTintSource?: string },
    derived?: PickerThemeDerivation | null,
    toneModeOverride?: ToneMode
  ): void => {
    const palette = wallpaperPalette
    if (!palette) return
    const drawn = wallpaperDrawnTheme(sourceRef.current, palette)
    const contrast: 'dark' | 'light' =
      derived?.contrast ?? contrastForUiMode(resolveUiMode(drawn))
    const accent = derived?.accent ?? clampAccentForContrast(raw, contrast)
    const colors = derived?.colors ?? colorsFromPickedColor(raw, contrast) ?? drawn.colors
    const next: SpaceTheme = {
      ...drawn,
      id: 'wallpaper-tint',
      name: 'Picked Color',
      colors,
      accent,
      contrast,
      toneMode: toneModeOverride ?? derived?.toneMode ?? drawn.toneMode,
      presetSource: 'custom',
      wallpaperOverride: true,
      wallpaperTint: raw
    }
    if (pickerFields?.colorPicker) next.colorPicker = pickerFields.colorPicker
    else delete next.colorPicker
    if (pickerFields?.colorTintSource) next.colorTintSource = pickerFields.colorTintSource
    else delete next.colorTintSource
    commit(next, immediate)
  }

  // Unset Tone reads as Dark (the default); only an explicit 'light' is Light.
  const toneValue: ToneMode = theme.toneMode ?? 'dark'

  const setTone = (mode: string): void => {
    const current = themeRef.current
    const nextTone = mode as ToneMode
    // Dark Mode is always the default: 'light' is the only value that selects
    // Light UI. 'auto' (and anything else) resolves to Dark UI - it no longer
    // follows the wallpaper's brightness, the palette luminance or the OS.
    const contrast: SpaceTheme['contrast'] =
      nextTone === 'light' ? 'dark' : 'light'
    if (current.colorPicker) {
      // Re-derive the picker theme for the new polarity (charcoal vs mist)
      // without touching any Glass slider values.
      applyPickerTheme(normalizeColoredPickerState(current.colorPicker, fallbackPickerHex), true, {
        history: false,
        polarity: nextTone === 'light' ? 'light' : 'dark',
        toneMode: nextTone
      })
      return
    }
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
  // Pushes the live glass tokens (blur/alpha/saturate + Frostpane tint, blur
  // and darken) to the sidebars so any slider updates in place. Pointer drags
  // fire many input events per frame, so previews are coalesced to one IPC
  // post per animation frame.
  const previewGlassVars = (next: SpaceTheme): void => {
    pendingPreviewRef.current = next
    if (previewRafRef.current !== null) return
    previewRafRef.current = window.requestAnimationFrame(() => {
      previewRafRef.current = null
      const latest = pendingPreviewRef.current
      pendingPreviewRef.current = null
      if (!latest) return
      window.lenore.previewGlass(
        getGlassPreviewVars(latest, surfaceLight ?? latest.contrast === 'dark')
      )
    })
  }

  /** Flushes the pending (debounced) Liquid Glass tuning to settings right now. */
  const flushLiquidTuning = useCallback((): void => {
    if (liquidTimerRef.current !== null) {
      window.clearTimeout(liquidTimerRef.current)
      liquidTimerRef.current = null
    }
    const draft = liquidDraftRef.current
    const cb = onUpdateLiquidGlassRef.current
    if (!draft || !cb) return
    liquidDraftRef.current = null
    cb(draft)
  }, [])

  /** Local-first Liquid Glass tuning; IPC is debounced until pause/release. */
  const queueLiquidTuning = useCallback((next: LiquidGlassTuning): void => {
    liquidDraftRef.current = next
    setLiquidDraft(next)
    if (liquidTimerRef.current !== null) window.clearTimeout(liquidTimerRef.current)
    liquidTimerRef.current = window.setTimeout(() => {
      liquidTimerRef.current = null
      const draft = liquidDraftRef.current
      const cb = onUpdateLiquidGlassRef.current
      if (draft && cb) cb(draft)
    }, THEME_COMMIT_DEBOUNCE_MS)
  }, [])

  const lgShown = liquidDraft ?? lgTuning

  const handleGlassSlider = (value: number): void => {
    const next: SpaceTheme = { ...themeRef.current, glassOpacity: value }
    previewGlassVars(next)
    commit(next)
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
  const backdropKey = `${theme.id}|${theme.name}|${theme.colors.join(',')}|${theme.accent}|${theme.contrast}|${theme.toneMode ?? ''}`
  const studioBackdrop = useMemo(
    () => themeBackdropFor(theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [backdropKey]
  )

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
                onClick={() => selectView('palettes')}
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
                onClick={() => selectView('color')}
              >
                <SunMoon className="ts-nav-icon" aria-hidden="true" />
                <span className="ts-nav-label">Color &amp; Mode</span>
              </button>
              <button
                type="button"
                className="ts-nav-item"
                data-ts-nav="glass"
                aria-current={view === 'glass' ? 'page' : undefined}
                onClick={() => selectView('glass')}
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
              ref={paletteViewRef}
              className="ts-view"
              data-view="palettes"
              data-active={view === 'palettes'}
              aria-hidden={view !== 'palettes'}
              onPointerMove={handlePalettePointerMove}
              onPointerLeave={handlePalettePointerLeave}
              onPointerCancel={handlePalettePointerLeave}
            >
              {visitedViews.palettes && (
                <FreezeWhenInactive active={view === 'palettes'}>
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

              <div ref={paletteGridRef} className="ts-grid">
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
                </FreezeWhenInactive>
              )}
            </section>

            {/* ============ 2. COLOR & MODE ============ */}
            <section
              className="ts-view"
              data-view="color"
              data-active={view === 'color'}
              aria-hidden={view !== 'color'}
            >
              {visitedViews.color && (
                <FreezeWhenInactive active={view === 'color'}>
              <div className="ts-cols">
                {/* Color dots + tone pill */}
                <section className="ts-panel">
                  <div className="ts-panel-head">
                    <div className="ts-panel-heading">
                      <span className="lenore-label">Color</span>
                    </div>
                  </div>
                  <div className="ts-panel-divider" />
                  <div className="ts-field-label">Accent swatches</div>
                  <AccentSwatches
                    wallpaperPalette={wallpaperPalette}
                    selectedId={theme.id}
                    onSelectWallpaper={handleSelectWallpaper}
                    onSelectPreset={handleSelectPreset}
                  />
                  <p className="ts-panel-note">
                    Wallpaper, curated accents, or colors extracted from your wallpaper — the live
                    preview follows instantly.
                  </p>
                  <button
                    type="button"
                    className="ts-link-btn"
                    onClick={() => {
                      // Expand first (state-only), then scroll once it has mounted at
                      // its expanded height. Runs even when already open.
                      setAdvancedPickerOpen(true)
                      requestAnimationFrame(() => {
                        const dial = document.querySelector('[data-advanced-dial]')
                        if (dial && typeof dial.scrollIntoView === 'function') {
                          dial.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }
                      })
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
                        Websites (web pages only)
                      </span>
                      <p className="ts-panel-sub">
                        Preferred appearance for web pages opened in this Space. This affects web
                        pages only — it does not change Lenore's own Light/Dark/Auto tone.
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
                  <button
                    type="button"
                    className="ts-adv-toggle"
                    onClick={() => setAdvancedPickerOpen((open) => !open)}
                    aria-expanded={advancedPickerOpen}
                    aria-controls="ts-advanced-picker-body"
                  >
                    <ChevronDown
                      className="ts-adv-toggle-chevron"
                      data-open={advancedPickerOpen ? 'true' : 'false'}
                      aria-hidden="true"
                    />
                    <span className="ts-panel-heading">
                      <span className="lenore-label">Advanced Color Picker</span>
                      <span className="ts-panel-sub">
                        Drag the color nodes across the chromatic field, add stops to blend a glass
                        tint, or jump straight to a color extracted from your wallpaper.
                      </span>
                    </span>
                  </button>
                  <span className="ts-adv-count" title="Selected color or extracted stop">
                    <span ref={countRef} data-dial-count>
                      {matchedStop >= 0 ? `${matchedStop + 1}/${stopCount}` : pickerHexUpper}
                    </span>
                  </span>
                </div>
                {advancedPickerOpen ? (
                <div className="ts-adv-layout" id="ts-advanced-picker-body">
                  <div
                    ref={pickerRootRef}
                    className="ts-picker"
                    data-picker
                    data-dragging={dragActive ? 'true' : 'false'}
                    data-polarity={pickerPolarity}
                    data-symmetry={pickerSymmetry}
                    data-picker-hex={pickerHex}
                    data-active-node={pickerState.activeId}
                    data-tint-source={pickerTintSource}
                    style={
                      {
                        '--pk-tint-source': pickerTintSource
                      } as React.CSSProperties
                    }
                  >
                    {/* Zen-style top bar: polarity + restrained actions. */}
                    <div className="ts-picker-top">
                      <span className="ts-picker-pol-label">Field &amp; Lenore tone</span>
                      <div className="ts-picker-pol" role="group" aria-label="Picker polarity and Lenore tone">
                        <button
                          type="button"
                          className="ts-picker-pol-btn"
                          data-picker-polarity="light"
                          aria-pressed={pickerPolarity === 'light'}
                          title="Light polarity: mist field and airy gradient. Also sets the Lenore tone to Light."
                          onClick={() => setTone('light')}
                        >
                          <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Light</span>
                        </button>
                        <button
                          type="button"
                          className="ts-picker-pol-btn"
                          data-picker-polarity="dark"
                          aria-pressed={pickerPolarity === 'dark'}
                          title="Dark polarity: charcoal field and deep gradient. Also sets the Lenore tone to Dark."
                          onClick={() => setTone('dark')}
                        >
                          <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Dark</span>
                        </button>
                      </div>
                      <div className="ts-picker-actions" role="group" aria-label="Picker actions">
                        <button
                          type="button"
                          className="ts-picker-act"
                          data-picker-undo
                          onClick={handlePickerUndo}
                          disabled={!pickerCanUndo}
                          title="Undo picker change"
                          aria-label="Undo picker change"
                        >
                          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Undo</span>
                        </button>
                        <button
                          type="button"
                          className="ts-picker-act"
                          data-picker-save
                          data-saved={pickerSaved ? 'true' : 'false'}
                          onClick={handlePickerSave}
                          title="Save Space theme"
                          aria-label="Save Space theme"
                        >
                          {pickerSaved ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Save className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>{pickerSaved ? 'Saved' : 'Save'}</span>
                        </button>
                        <button
                          type="button"
                          className="ts-picker-act"
                          data-picker-reset
                          onClick={handlePickerReset}
                          title="Reset picker color, nodes, Opacity and Grain (syncs Transparency and Grain intensity)"
                          aria-label="Reset picker and shared Opacity and Grain"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reset</span>
                        </button>
                      </div>
                    </div>

                    {/* Muted atmospheric field framed by a soft pastel rim: mesh,
                        grid + dot matrix, draggable nodes and Zen +/- controls. */}
                    <div className="ts-picker-stage" data-polarity={pickerPolarity}>
                      <div
                        ref={pickerFieldRef}
                        className="ts-picker-field"
                        data-picker-field
                        data-polarity={pickerPolarity}
                        role="slider"
                        tabIndex={0}
                        aria-label="Muted chromatic color field"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(pickerActive.x * 100)}
                        aria-valuetext={`${pickerHexUpper}, ${Math.round(pickerActive.x * 100)}% hue, ${Math.round(pickerActive.y * 100)}% depth`}
                        onPointerDown={handleFieldPointer}
                        onPointerUp={handleFieldPointer}
                        onPointerCancel={handleFieldPointer}
                        onKeyDown={handleFieldKey}
                      >
                        <span className="ts-picker-mesh" aria-hidden="true" />
                        <span className="ts-picker-grid" aria-hidden="true" />
                        <span className="ts-picker-dots" aria-hidden="true" />
                        {pickerState.nodes.map((node) => {
                          const nodeHex = colorForNode(node)
                          const active = node.id === pickerState.activeId
                          const primary = node.id === COLORED_PICKER_PRIMARY_ID
                          return (
                            <span
                              key={node.id}
                              className="ts-picker-node"
                              data-picker-node-id={node.id}
                              data-active={active ? 'true' : 'false'}
                              data-primary={primary ? 'true' : 'false'}
                              style={{ '--pk-node': nodeHex } as React.CSSProperties}
                            />
                          )
                        })}
                        <div
                          className="ts-picker-fieldctl"
                          role="group"
                          aria-label="Node controls"
                          onPointerDown={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="ts-picker-fieldbtn"
                            data-picker-remove-node={canRemovePickerNode ? pickerActive.id : undefined}
                            data-picker-node-remove={canRemovePickerNode ? pickerActive.id : undefined}
                            onClick={() => {
                              if (canRemovePickerNode) handleRemoveNode(pickerActive.id)
                            }}
                            disabled={!canRemovePickerNode}
                            title={
                              canRemovePickerNode
                                ? 'Remove selected node (Delete)'
                                : pickerSymmetry !== 'single'
                                  ? 'Switch to Single to remove nodes'
                                  : 'The primary node always stays'
                            }
                            aria-label="Remove selected node"
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="ts-picker-fieldbtn"
                            data-picker-add-node
                            onClick={handleAddNode}
                            disabled={!canAddPickerNode}
                            title={
                              pickerSymmetry !== 'single'
                                ? 'Switch to Single to add independent nodes'
                                : pickerState.nodes.length >= COLORED_PICKER_MAX_NODES
                                  ? `Up to ${COLORED_PICKER_MAX_NODES} nodes`
                                  : 'Add a color node'
                            }
                            aria-label="Add a color node"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="ts-picker-footer">
                      <div className="ts-picker-row ts-picker-row--main">
                        <PickerSymmetryRow
                          symmetry={pickerSymmetry}
                          onSelect={handleSymmetrySelect}
                        />

                        <div className="ts-picker-readout">
                          <span
                            ref={pickerChipRef}
                            className="ts-picker-chip"
                            data-picker-chip
                            aria-hidden="true"
                            style={{ '--pk-color': pickerHex } as React.CSSProperties}
                          />
                          <div
                            className="ts-picker-hex"
                            data-invalid={
                              hexDraft !== null && !normalizeHexColor(hexDraft) ? 'true' : 'false'
                            }
                          >
                            <input
                              ref={hexInputRef}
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
                                <Check className="h-[16px] w-[16px]" aria-hidden="true" />
                              ) : (
                                <Copy className="h-[16px] w-[16px]" aria-hidden="true" />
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
                            <Pipette className="h-[17px] w-[17px]" aria-hidden="true" />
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
                      </div>

                      <div className="ts-picker-row ts-picker-row--tune">
                        <label className="ts-picker-tune" title="Gradient opacity / droplet">
                          <Droplet className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="ts-picker-tune-label">Opacity</span>
                          <input
                            ref={pickerOpacityRangeRef}
                            type="range"
                            data-picker-opacity
                            aria-label="Gradient opacity"
                            min={0}
                            max={100}
                            step={1}
                            value={pickerOpacityPercent}
                            style={{ '--pk-color': pickerHex } as React.CSSProperties}
                            onChange={(e) => handlePickerTuning('opacity', Number(e.target.value))}
                            onPointerUp={flushAppearance}
                            onPointerCancel={flushAppearance}
                            onKeyUp={flushAppearance}
                            onBlur={flushAppearance}
                          />
                          <span className="ts-picker-tune-val">
                            {pickerOpacityPercent}%
                          </span>
                        </label>
                        <label className="ts-picker-tune" title="Grain / texture softness">
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                          <span className="ts-picker-tune-label">Grain</span>
                          <input
                            ref={pickerGrainRangeRef}
                            type="range"
                            data-picker-grain
                            aria-label="Grain softness"
                            min={0}
                            max={100}
                            step={1}
                            value={pickerGrainPercent}
                            style={{ '--pk-color': pickerHex } as React.CSSProperties}
                            onChange={(e) => handlePickerTuning('grain', Number(e.target.value))}
                            onPointerUp={flushAppearance}
                            onPointerCancel={flushAppearance}
                            onKeyUp={flushAppearance}
                            onBlur={flushAppearance}
                          />
                          <span className="ts-picker-tune-val">
                            {pickerGrainPercent}%
                          </span>
                        </label>
                      </div>

                      <PickerPresetsRow
                        selectedHex={pickerHex}
                        onPick={handlePickerPresetPick}
                      />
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
                        <ExtractedSwatches
                          stops={extractedStops}
                          selectedIndex={matchedStop}
                          onApply={handleExtractedApply}
                        />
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
                          {matchedStop >= 0 ? `${matchedStop + 1} / ${stopCount}` : '-'}
                        </span>
                      </div>
                      <div className="ts-fact">
                        <span className="ts-fact-label">Tint source</span>
                        <span className="ts-fact-value ts-fact-accent" data-picker-tint-source>
                          <span
                            className="ts-mini-dot"
                            aria-hidden="true"
                            style={{ background: pickerTintSource }}
                          />
                          {pickerTintSource.toUpperCase()}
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
                ) : null}
              </section>
                </FreezeWhenInactive>
              )}
            </section>

            {/* ============ 3. GLASS & SLIDERS ============ */}
            <section
              className="ts-view"
              data-view="glass"
              data-active={view === 'glass'}
              aria-hidden={view !== 'glass'}
            >
              {visitedViews.glass && (
                <FreezeWhenInactive active={view === 'glass'}>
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
                        {/* Bipolar Glass tint: left = lighter white glass, center =
                            transparent, right = darker black glass. */}
                        <div className="ts-slider-row" data-liquid-row="tint">
                          <span
                            className="ts-slider-label"
                            title="Negative lightens the glass, 0 is transparent, positive darkens it"
                          >
                            Glass tint
                          </span>
                          <input
                            type="range"
                            min={LIQUID_GLASS_RANGES.tint.min}
                            max={LIQUID_GLASS_RANGES.tint.max}
                            step={1}
                            value={lgShown.tint}
                            aria-label="Liquid Glass tint"
                            aria-valuetext={formatLiquidGlassTint(lgShown.tint)}
                            onChange={(e) =>
                              queueLiquidTuning({
                                ...lgShown,
                                tint: parseFloat(e.target.value)
                              })
                            }
                            onPointerUp={flushLiquidTuning}
                            onPointerCancel={flushLiquidTuning}
                            onKeyUp={flushLiquidTuning}
                            onBlur={flushLiquidTuning}
                            className="lenore-range min-w-0 flex-1"
                            style={{ '--lenore-range-thumb': theme.accent } as React.CSSProperties}
                          />
                          <span className="ts-slider-value">
                            {formatLiquidGlassTint(lgShown.tint)}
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
                              value={lgShown[s.key]}
                              aria-label={`Liquid Glass ${s.label}`}
                              onChange={(e) =>
                                queueLiquidTuning({
                                  ...lgShown,
                                  [s.key]: parseFloat(e.target.value)
                                })
                              }
                              onPointerUp={flushLiquidTuning}
                              onPointerCancel={flushLiquidTuning}
                              onKeyUp={flushLiquidTuning}
                              onBlur={flushLiquidTuning}
                              className="lenore-range min-w-0 flex-1"
                              style={
                                { '--lenore-range-thumb': theme.accent } as React.CSSProperties
                              }
                            />
                            <span className="ts-slider-value">{s.format(lgShown[s.key])}</span>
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
                            onPointerUp={flushThemeSave}
                            onPointerCancel={flushThemeSave}
                            onKeyUp={flushThemeSave}
                            onBlur={flushThemeSave}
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
                            onPointerUp={flushThemeSave}
                            onPointerCancel={flushThemeSave}
                            onKeyUp={flushThemeSave}
                            onBlur={flushThemeSave}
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
                            onPointerUp={flushThemeSave}
                            onPointerCancel={flushThemeSave}
                            onKeyUp={flushThemeSave}
                            onBlur={flushThemeSave}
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
                            onPointerUp={flushThemeSave}
                            onPointerCancel={flushThemeSave}
                            onKeyUp={flushThemeSave}
                            onBlur={flushThemeSave}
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
                      ? 'Liquid Glass refracts the page behind the floating sidebar. Tune the glass tint and the four refraction sliders to taste.'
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
                </FreezeWhenInactive>
              )}
            </section>
          </div>
        </section>
      </div>
    </Sheet>
  )
}
