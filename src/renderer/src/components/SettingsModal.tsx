import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  Bookmark as BookmarkIcon,
  Check,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  History as HistoryIcon,
  Info,
  Keyboard,
  KeyRound,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Music,
  GalleryHorizontal,
  GalleryHorizontalEnd,
  Palette,
  PanelLeft,
  PanelTop,
  Pause,
  Pencil,
  Play,
  Plus,
  Puzzle,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  Star,
  Trash2,
  TriangleAlert,
  X
} from 'lucide-react'
import {
  buildThemeGradient,
  normalizeGlassStyle,
  themeWithWallpaper
} from '../../../shared/themes'
import { formatMemoryMb, normalizeMemoryBadgeThreshold } from '../../../shared/memoryFormat'
import { SEARCH_ENGINE_PRESETS } from '../../../shared/searchEngines'
import { handedOffEngineLabel, handedOffLabel } from '../../../shared/downloads'
import { describeUpdateStatus, type UpdateStatus } from '../../../shared/updates'
import {
  GRAIN_INTENSITY_MAX,
  GRAIN_INTENSITY_MIN,
  TRANSPARENCY_MAX,
  TRANSPARENCY_MIN,
  normalizeGrainIntensity,
  normalizeTransparency
} from '../../../shared/appearance'
import {
  CORNER_RADIUS_MAX,
  CORNER_RADIUS_MIN,
  formatLiquidGlassTint,
  normalizeCornerRadius,
  normalizeLiquidGlassTuning,
  normalizeSidebarStyle
} from '../../../shared/sidebarStyle'
import {
  TAB_SLEEP_OPTIONS,
  normalizeMaxAwakeTabs,
  normalizeTabSleepSeconds
} from '../../../shared/tabSleep'
import { useMemorySnapshot } from '../useMemorySnapshot'
import { PasswordsSheet } from './PasswordsSheet'
import { getThemeAccent } from '../themeAccent'
import { themeBackdropFor } from '../themeBackdrop'
import type {
  AppInfo,
  AppViewSnapshot,
  Bookmark,
  BrowserSettings,
  BrowserTab,
  DetectedStream,
  DownloadEntry,
  EdgeToEdgeMode,
  ExternalMediaTools,
  FingerprintProtectionMode,
  HistoryEntry,
  JournalStickers,
  LiquidGlassTuning,
  MediaToolName,
  MediaToolsState,
  MediaToolStatus,
  SettingsTab,
  Space
} from '../../../shared/types'
import { normalizeEdgeToEdge } from '../../../shared/edgeToEdge'
import {
  DEFAULT_LINK_MODIFIERS,
  DEFAULT_SHORTCUT_PRESET,
  LINK_MODIFIER_ACTION_DEFS,
  LINK_MODIFIER_OPTIONS,
  SHORTCUT_ACTIONS,
  SHORTCUT_CATEGORIES,
  SHORTCUT_PRESETS,
  comboFromInput,
  effectiveLinkModifiers,
  findAllConflicts,
  findConflictForCombo,
  formatShortcutHint,
  getAltGrWarnings,
  getEffectiveCombos,
  hasOverride,
  isAltGrSensitiveCombo,
  isRecordableCombo,
  linkModifierConflict,
  normalizeShortcutOverrides,
  normalizeShortcutPreset,
  presetPatch,
  type ConflictInfo,
  type LinkClickModifier,
  type ShortcutActionDef,
  type ShortcutPresetId
} from '../../../shared/shortcutRegistry'
import { ExtensionsPanel } from './ExtensionsPanel'
import watermarkUrl from '../assets/lenore-watermark.png'

/** Strict value for the journal sticker picker (unknown -> 'auto'). */
function normalizeJournalStickers(value: unknown): JournalStickers {
  return value === 'spring' ||
    value === 'summer' ||
    value === 'autumn' ||
    value === 'winter'
    ? value
    : 'auto'
}

/** Collapses the managed-tool state into the availability flags media jobs use. */
function mediaToolsFromState(state: MediaToolsState | null | undefined): ExternalMediaTools | null {
  if (!state) return null
  return {
    ytDlp: state.ytDlp.path,
    ffmpeg: state.ffmpeg.path,
    ytDlpSource: state.ytDlp.source,
    ffmpegSource: state.ffmpeg.source
  }
}

interface SettingsModalProps {
  snapshot: AppViewSnapshot
  initialTab?: SettingsTab
  onClose: () => void
  onOpenThemeStudio?: () => void
  onToast?: (text: string, kind?: 'ok' | 'error') => void
  /** Resets firstRunCompleted so the shell reopens the first-run wizard. */
  onReplaySetup?: () => void
}

interface NavItem {
  id: SettingsTab
  label: string
  icon: React.ReactNode
  count?: number
}

const INPUT_CLASS =
  'w-full bg-black/30 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-400/60 text-white placeholder:text-zinc-500'

const SHORTCUT_LABELS = new Map(SHORTCUT_ACTIONS.map((action) => [action.id, action.label]))

/** Transient recorder flag: honored by main, stripped before persistence. */
function setShortcutRecordingFlag(armed: boolean): void {
  window.lenore.updateSettings({
    shortcutRecording: armed
  } as unknown as Partial<BrowserSettings>)
}

function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

/** Frosted glass card from the Theme Studio visual language (.st-card). */
const Card: React.FC<
  { children: React.ReactNode; className?: string } & React.HTMLAttributes<HTMLDivElement>
> = ({ children, className = '', ...rest }) => (
  <div className={`st-card ${className}`} {...rest}>
    {children}
  </div>
)

const SectionHeading: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <div className="st-section-head">
    <div className="st-section-title">{title}</div>
    {subtitle && <div className="st-section-sub">{subtitle}</div>}
  </div>
)

const Toggle: React.FC<{
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  label?: string
}> = ({ checked, onChange, disabled, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`relative w-9 h-5 rounded-full shrink-0 transition-colors duration-150 border disabled:opacity-40 ${
      checked
        ? 'bg-emerald-500/80 border-emerald-300/50'
        : 'bg-black/40 border-white/15 hover:bg-black/55'
    }`}
  >
    <span
      className={`absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-white shadow transition-transform duration-150 ${
        checked ? 'translate-x-4' : ''
      }`}
    />
  </button>
)

const Row: React.FC<{
  title: string
  description?: React.ReactNode
  children?: React.ReactNode
}> = ({ title, description, children }) => (
  <div className="flex items-center justify-between gap-4 px-4 py-3.5">
    <div className="min-w-0">
      <div className="text-xs font-semibold text-zinc-100">{title}</div>
      {description && (
        <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed break-words">
          {description}
        </div>
      )}
    </div>
    {children && <div className="shrink-0">{children}</div>}
  </div>
)

const Segmented = <T extends string>({
  value,
  options,
  onChange
}: {
  value: T
  options: { value: T; label: string; icon?: React.ReactNode }[]
  onChange: (next: T) => void
}) => (
  <div className="flex items-center gap-0.5 rounded-lg bg-black/30 border border-white/10 p-0.5">
    {options.map((opt) => (
      <button
        key={opt.value}
        type="button"
        onClick={() => onChange(opt.value)}
        className={`px-2.5 py-1 rounded-md text-[11px] flex items-center gap-1 transition whitespace-nowrap ${
          value === opt.value
            ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/30'
            : 'text-zinc-300 hover:bg-white/10 border border-transparent'
        }`}
      >
        {opt.icon}
        {opt.label}
      </button>
    ))}
  </div>
)

const RangeRow: React.FC<{
  title: string
  valueLabel: string
  min: number
  max: number
  step: number
  value: number
  onChange: (value: number) => void
  hint?: string
}> = ({ title, valueLabel, min, max, step, value, onChange, hint }) => (
  <div className="px-4 py-3.5 space-y-1.5">
    <div className="flex justify-between text-xs">
      <span className="font-semibold text-zinc-100">{title}</span>
      <span className="font-mono text-zinc-300">{valueLabel}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full accent-emerald-400"
    />
    {hint && <div className="text-[11px] text-zinc-400">{hint}</div>}
  </div>
)

/**
 * Liquid Glass tuning: rendered ONLY while the active Space's Glass mode is
 * Liquid Glass. Every change is persisted through the settings store (main
 * clamps the values), and the floating sidebar re-generates its refraction
 * filter live from the snapshot.
 */
const LiquidGlassTuningRows: React.FC<{ tuning: LiquidGlassTuning | undefined }> = ({
  tuning
}) => {
  const lg = normalizeLiquidGlassTuning(tuning)
  const patch = (next: Partial<LiquidGlassTuning>): void =>
    window.lenore.updateSettings({ liquidGlass: { ...lg, ...next } })
  return (
    <div data-liquid-tuning>
      <div className="px-4 pt-3 pb-0 text-[11px] text-zinc-400">
        Liquid Glass tuning applies to the floating sidebar. In Docked placement the sidebar keeps
        the Classic look.
      </div>
      <div data-liquid-row="depth">
        <RangeRow
          title="Refraction depth"
          valueLabel={`${lg.depth}px`}
          min={0}
          max={40}
          step={1}
          value={lg.depth}
          onChange={(v) => patch({ depth: v })}
          hint="How far the glass bends the page at its rounded rim."
        />
      </div>
      <div data-liquid-row="strength">
        <RangeRow
          title="Refraction strength"
          valueLabel={`${Math.round(lg.strength)}`}
          min={0}
          max={200}
          step={1}
          value={lg.strength}
          onChange={(v) => patch({ strength: v })}
          hint="Overall displacement of the refracted image."
        />
      </div>
      <div data-liquid-row="chromaticAberration">
        <RangeRow
          title="Chromatic aberration"
          valueLabel={`${Math.round(lg.chromaticAberration)}`}
          min={0}
          max={40}
          step={1}
          value={lg.chromaticAberration}
          onChange={(v) => patch({ chromaticAberration: v })}
          hint="Colour fringe spread between the red and blue displacement passes."
        />
      </div>
      <div data-liquid-row="blur">
        <RangeRow
          title="Glass blur"
          valueLabel={`${lg.blur}px`}
          min={0}
          max={20}
          step={0.5}
          value={lg.blur}
          onChange={(v) => patch({ blur: v })}
          hint="Softens the refracted page behind the glass."
        />
      </div>
      <div data-liquid-row="tint">
        <RangeRow
          title="Glass tint"
          valueLabel={formatLiquidGlassTint(lg.tint)}
          min={-100}
          max={100}
          step={1}
          value={lg.tint}
          onChange={(v) => patch({ tint: v })}
          hint="Slide left for lighter white glass, center for fully transparent, or right for darker black glass."
        />
      </div>
    </div>
  )
}

const Favicon: React.FC<{ favicon?: string; className?: string }> = ({
  favicon,
  className = 'w-4 h-4'
}) => {
  const [failed, setFailed] = useState(false)
  if (!favicon || failed) {
    return <Globe className={`${className} text-zinc-500 shrink-0`} />
  }
  return (
    <img
      src={favicon}
      alt=""
      onError={() => setFailed(true)}
      className={`${className} rounded-sm shrink-0 object-contain`}
    />
  )
}

const EmptyState: React.FC<{ icon: React.ReactNode; title: string; hint?: string }> = ({
  icon,
  title,
  hint
}) => (
  <div className="rounded-2xl border border-white/10 bg-white/[0.03] py-12 px-6 text-center space-y-1.5">
    <div className="flex justify-center text-zinc-500">{icon}</div>
    <div className="text-xs font-medium text-zinc-200">{title}</div>
    {hint && <div className="text-[11px] text-zinc-400 max-w-sm mx-auto">{hint}</div>}
  </div>
)

// ---------------------------------------------------------------------------
// Appearance
// ---------------------------------------------------------------------------

const AppearanceSection: React.FC<{
  snapshot: AppViewSnapshot
  activeSpace: Space
  settings: BrowserSettings
  onOpenThemeStudio?: () => void
}> = ({ activeSpace, settings, onOpenThemeStudio }) => {
  const themeBackground = useMemo(
    () => buildThemeGradient(activeSpace.theme),
    [
      activeSpace.theme.colors[0],
      activeSpace.theme.colors[1],
      activeSpace.theme.colors[2],
      activeSpace.theme.angle,
      activeSpace.theme.vibrancy
    ]
  )

  return (
    <div className="space-y-5">
      <div>
        <SectionHeading title="Theme" subtitle={`Space: ${activeSpace.emoji} ${activeSpace.name}`} />
        <Card className="overflow-hidden">
          <div
            className="relative h-28 flex items-end justify-between p-4"
            style={{ background: themeBackground }}
          >
            <div className="flex items-center gap-2">
              <span className="text-base">{activeSpace.emoji}</span>
              <div>
                <div className="text-sm font-semibold text-white drop-shadow">{activeSpace.name}</div>
                <div className="text-[11px] text-white/85 drop-shadow">{activeSpace.theme.name}</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              {activeSpace.theme.colors.map((c, i) => (
                <span
                  key={i}
                  className="w-4 h-4 rounded-full border border-white/50 shadow"
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="text-[11px] text-zinc-400">
              Themes are per Space. Pick a color, tone, glass depth, and website appearance in the
              Theme Studio.
            </div>
            {onOpenThemeStudio && (
              <button
                onClick={onOpenThemeStudio}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/30 text-xs font-medium text-emerald-100 transition shrink-0"
              >
                <Palette className="w-3.5 h-3.5" /> Open Theme Studio
              </button>
            )}
          </div>
        </Card>
      </div>

      <div>
        <SectionHeading title="Tabs & Sidebar" />
        <Card className="divide-y divide-white/[0.07]">
          <div className="px-4 py-3.5 space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-zinc-100">Tab layout</div>
              <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                All three layouts share the same Spaces and tabs. Vertical Sidebar keeps tabs and
                folders in a rail. Horizontal Classic shows the original full-width tabs with title
                and close button. Horizontal Compact shows a favicon-only strip along the top bar
                with an attached notch that drops from the bar on hover (title, Pin, Split, Close).
                Switch anytime with Ctrl+Shift+S.
              </div>
            </div>
            <div className="flex">
              <Segmented
                value={
                  settings.tabLayout === 'topbar'
                    ? 'topbar'
                    : settings.tabLayout === 'notch'
                      ? 'notch'
                      : 'sidebar'
                }
                onChange={(next) => window.lenore.updateSettings({ tabLayout: next })}
                options={[
                  {
                    value: 'sidebar',
                    label: 'Vertical Sidebar',
                    icon: <PanelLeft className="w-3 h-3" />
                  },
                  {
                    value: 'topbar',
                    label: 'Horizontal Classic',
                    icon: <GalleryHorizontal className="w-3 h-3" />
                  },
                  {
                    value: 'notch',
                    label: 'Horizontal Compact',
                    icon: <GalleryHorizontalEnd className="w-3 h-3" />
                  }
                ]}
              />
            </div>
          </div>
          <Row
            title="Sidebar style"
            description="Classic keeps the original sidebar. Futuristic is a floating HUD rail: a 56px icon pill with hover tooltips, a live memory ring gauge and segmented meter, expandable folder groups, and a footer Space popover. Glass material (Solid, Acrylic, Frosted or Liquid Glass) is chosen in the Theme Studio. Applies to every Space. Sidebar layout only."
          >
            <Segmented
              value={normalizeSidebarStyle(settings.sidebarStyle)}
              onChange={(next) => window.lenore.updateSettings({ sidebarStyle: next })}
              options={[
                { value: 'classic', label: 'Classic' },
                { value: 'futuristic', label: 'Futuristic', icon: <Sparkles className="w-3 h-3" /> }
              ]}
            />
          </Row>
          {activeSpace && normalizeGlassStyle(activeSpace.theme.glassStyle) === 'liquid-glass' && (
            <LiquidGlassTuningRows tuning={settings.liquidGlass} />
          )}
          <Row
            title="Sidebar placement"
            description={
              settings.sidebarMode === 'floating'
                ? 'Floating glass: the sidebar hovers over the page as frosted glass - nothing behind it moves, and the blurred page shows through. Sidebar layout only.'
                : 'Docked: the sidebar sits beside the page and the page reflows around it. Sidebar layout only.'
            }
          >
            <Segmented
              value={settings.sidebarMode === 'floating' ? 'floating' : 'docked'}
              onChange={(next) => window.lenore.updateSettings({ sidebarMode: next })}
              options={[
                { value: 'docked', label: 'Docked', icon: <PanelLeft className="w-3 h-3" /> },
                {
                  value: 'floating',
                  label: 'Floating Glass',
                  icon: <Sparkles className="w-3 h-3" />
                }
              ]}
            />
          </Row>
          <Row
            title="Auto-hide sidebar"
            description="Hide the sidebar while browsing; slide it back in by touching the left edge of the window. Sidebar layout only."
          >
            <Toggle
              label="Auto-hide sidebar"
              checked={settings.sidebarAutoHide}
              onChange={(v) => window.lenore.updateSettings({ sidebarAutoHide: v })}
            />
          </Row>
          <div data-edge-to-edge-row className="px-4 py-3.5 space-y-2.5">
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                Edge-to-Edge / Compact Mode
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                Zen-style full-window canvas: removes the outer chrome gap so the page reaches every
                window edge, and hides browser chrome behind hover reveals. Off keeps the current
                layout. Hide sidebar slides the sidebar in from the left edge. Hide toolbar drops
                the top bar (and tab strip) in from the top edge. Hide both combines the two.
                Sidebar hiding applies to the Vertical Sidebar layout; the toolbar reveal works in
                every layout.
              </div>
            </div>
            <div className="flex">
              <Segmented<EdgeToEdgeMode>
                value={normalizeEdgeToEdge(settings.edgeToEdge)}
                onChange={(next) => window.lenore.updateSettings({ edgeToEdge: next })}
                options={[
                  { value: 'off', label: 'Off' },
                  { value: 'hide-sidebar', label: 'Hide sidebar' },
                  { value: 'hide-toolbar', label: 'Hide toolbar' },
                  { value: 'hide-both', label: 'Hide both' }
                ]}
              />
            </div>
          </div>
          <RangeRow
            title="Sidebar width"
            valueLabel={`${settings.sidebarWidth}px`}
            min={200}
            max={360}
            step={4}
            value={settings.sidebarWidth}
            onChange={(v) => window.lenore.updateSettings({ sidebarWidth: v })}
            hint="Width of the expanded Classic sidebar in both Docked and Floating Glass placement. Futuristic uses its own fixed 260px panel."
          />
          <Row
            title="Peek link previews"
            description="Hold the Peek click modifier (Shift+Click by default) on a link in a page to preview it in the Peek overlay without leaving the current tab. Turn this off to disable the Peek click action; assign click modifiers in Keyboard Shortcuts."
          >
            <Toggle
              label="Peek link previews"
              checked={settings.linkPeekEnabled !== false}
              onChange={(v) => window.lenore.updateSettings({ linkPeekEnabled: v })}
            />
          </Row>
        </Card>
      </div>

      <div>
        <SectionHeading title="Corner radius" />
        <Card>
          <div data-corner-radius-row>
            <RangeRow
              title="Corner radius"
              valueLabel={`${normalizeCornerRadius(settings.cornerRadius)}px`}
              min={CORNER_RADIUS_MIN}
              max={CORNER_RADIUS_MAX}
              step={1}
              value={normalizeCornerRadius(settings.cornerRadius)}
              onChange={(v) => window.lenore.updateSettings({ cornerRadius: v })}
              hint="Global roundness of every browser surface: sidebars, the main frame, the address bar, tab pills, pop-up menus, the command bar, overlays and Liquid Glass panels."
            />
          </div>
        </Card>
      </div>

      <div>
        <SectionHeading title="Glass & Grain" />
        <Card className="divide-y divide-white/[0.07]">
          <div data-grain-intensity-row>
            <RangeRow
              title="Grain intensity"
              valueLabel={`${normalizeGrainIntensity(settings.grainIntensity)}%`}
              min={GRAIN_INTENSITY_MIN}
              max={GRAIN_INTENSITY_MAX}
              step={1}
              value={normalizeGrainIntensity(settings.grainIntensity)}
              onChange={(v) => window.lenore.updateSettings({ grainIntensity: v })}
              hint="Micro-grain noise over the homepage, outer window frame/borders and a docked sidebar. 0% turns grain off. Pure Black keeps its clean canvas, and the floating sidebar is not affected."
            />
          </div>
          <div data-transparency-row>
            <RangeRow
              title="Transparency"
              valueLabel={`${normalizeTransparency(settings.transparency)}%`}
              min={TRANSPARENCY_MIN}
              max={TRANSPARENCY_MAX}
              step={1}
              value={normalizeTransparency(settings.transparency)}
              onChange={(v) => window.lenore.updateSettings({ transparency: v })}
              hint="Glass translucency of the homepage, outer window frame/borders and a docked sidebar over the desktop backdrop. 0% is opaque, 100% fully clear. The floating sidebar keeps its own Blur, Tint and Darken controls."
            />
          </div>
          <div data-reduced-transparency-row>
            <Row
              title="Reduced Transparency"
              description="Replaces glass blur with crisp solid, high-contrast surfaces across the shell, sidebar, menus, Settings and Theme Studio. Your system's reduced-transparency preference is always respected automatically; turn this on to force it."
            >
              <Toggle
                label="Reduced Transparency"
                checked={settings.reducedTransparency === true}
                onChange={(v) => window.lenore.updateSettings({ reducedTransparency: v })}
              />
            </Row>
          </div>
        </Card>
      </div>

      <div>
        <SectionHeading
          title="Experimental"
          subtitle="Opt-in visual skins. Purely presentational."
        />
        <Card className="divide-y divide-white/[0.07]">
          <Row
            title="Notebook / Field Journal UI (Experimental)"
            description="Skins the browser chrome as a colorful cozy field journal: warm parchment pages, ruled margins, ink text, hand-lettered headings and colored notebook tabs. Strictly visual: tabs, Spaces, downloads, extensions and shortcuts behave exactly the same. Turn off at any time to return to the standard Lenore UI."
          >
            <div data-journal-ui-row>
              <Toggle
                label="Notebook / Field Journal UI (Experimental)"
                checked={settings.experimentalJournalUi === true}
                onChange={(v) => window.lenore.updateSettings({ experimentalJournalUi: v })}
              />
            </div>
          </Row>
          <Row
            title="Seasonal stickers"
            description="Seasonal stickers (pumpkins and ghosts in autumn, blossoms and bees in spring, sun and seaside in summer, snowmen and cocoa in winter) tucked into the page corners and margins, with a few drifting accents. Strictly decorative and never over text or buttons; Auto follows the current month. Only applies while the journal UI is on."
          >
            <div data-journal-stickers-row>
              <select
                aria-label="Seasonal stickers"
                value={normalizeJournalStickers(settings.journalStickers)}
                disabled={settings.experimentalJournalUi !== true}
                onChange={(e) =>
                  window.lenore.updateSettings({
                    journalStickers: e.target.value as JournalStickers
                  })
                }
                className="bg-zinc-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-400/60 disabled:opacity-40 min-w-[180px]"
              >
                <option value="auto">Auto (by season)</option>
                <option value="spring">Spring: flowers &amp; butterflies</option>
                <option value="summer">Summer: sun, fruit &amp; seaside</option>
                <option value="autumn">Autumn: pumpkins, ghosts &amp; acorns</option>
                <option value="winter">Winter: snow, mittens &amp; cocoa</option>
              </select>
            </div>
          </Row>
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// General (Search & Startup)
// ---------------------------------------------------------------------------

const GeneralSection: React.FC<{ settings: BrowserSettings; activeTab: BrowserTab | null }> = ({
  settings,
  activeTab
}) => {
  const presetMatch = SEARCH_ENGINE_PRESETS.find((e) => e.url === settings.searchEngineUrl)
  const selectValue = presetMatch ? presetMatch.url : 'custom'

  const [customSearch, setCustomSearch] = useState(settings.searchEngineUrl)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [arcImporting, setArcImporting] = useState(false)
  const [arcNotice, setArcNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const handleArcImport = async (): Promise<void> => {
    if (arcImporting) return
    setArcImporting(true)
    setArcNotice(null)
    try {
      const result = await window.lenore.importArcFromFile()
      setArcNotice({ ok: result.ok, text: result.message })
    } catch (err) {
      setArcNotice({ ok: false, text: err instanceof Error ? err.message : 'Import failed.' })
    } finally {
      setArcImporting(false)
    }
  }
  useEffect(() => {
    setCustomSearch(settings.searchEngineUrl)
    setSearchError(null)
  }, [settings.searchEngineUrl])

  const commitCustomSearch = (): void => {
    const next = customSearch.trim()
    if (!next || next === settings.searchEngineUrl) return
    if (!next.includes('%s')) {
      setSearchError('The URL template must contain %s where the search terms go.')
      return
    }
    setSearchError(null)
    window.lenore.updateSettings({ searchEngineUrl: next })
  }

  const [startupText, setStartupText] = useState(settings.startupUrls.join('\n'))
  const [startupSaved, setStartupSaved] = useState(false)
  useEffect(() => {
    setStartupText(settings.startupUrls.join('\n'))
  }, [settings.startupUrls.join('\n')])

  const commitStartupUrls = (): void => {
    const urls = startupText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    window.lenore.updateSettings({ startupUrls: urls })
    setStartupSaved(true)
    window.setTimeout(() => setStartupSaved(false), 1800)
  }

  return (
    <div className="space-y-5">
      <div>
        <SectionHeading title="Search" />
        <Card className="divide-y divide-white/[0.07]">
          <Row
            title="Search engine"
            description="Used for address-bar searches and Command Bar queries that are not URLs."
          >
            <select
              value={selectValue}
              onChange={(e) => {
                const v = e.target.value
                if (v === 'custom') return
                setCustomSearch(v)
                window.lenore.updateSettings({ searchEngineUrl: v })
              }}
              className="bg-zinc-900 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-emerald-400/60 min-w-[180px]"
            >
              {SEARCH_ENGINE_PRESETS.map((engine) => (
                <option key={engine.url} value={engine.url}>
                  {engine.name}
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>
          </Row>
          <div className="px-4 py-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-zinc-100">Search URL template</div>
              {selectValue === 'custom' && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/15 text-amber-200 border border-amber-300/25">
                  Custom
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <input
                value={customSearch}
                onChange={(e) => setCustomSearch(e.target.value)}
                onBlur={commitCustomSearch}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitCustomSearch()
                }}
                placeholder="https://example.com/search?q=%s"
                spellCheck={false}
                className={INPUT_CLASS}
              />
              <button
                onClick={commitCustomSearch}
                className="px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/30 text-xs font-medium text-emerald-100 transition shrink-0"
              >
                Save
              </button>
            </div>
            {searchError ? (
              <div className="text-[11px] text-rose-300">{searchError}</div>
            ) : (
              <div className="text-[11px] text-zinc-500">
                Use %s as the placeholder for the search query. Press Enter or click Save to apply.
              </div>
            )}
          </div>
        </Card>
      </div>

      <div>
        <SectionHeading title="On startup" />
        <Card className="divide-y divide-white/[0.07]">
          <div className="p-4 space-y-2">
            {(
              [
                {
                  value: 'continue',
                  title: 'Continue where you left off',
                  hint: 'Restore your Spaces, pinned tabs and the tab you had open.'
                },
                {
                  value: 'newtab',
                  title: 'Open the New Tab page',
                  hint: 'Start on the Space ready screen instead of waking your previous tab.'
                },
                {
                  value: 'urls',
                  title: 'Open specific pages',
                  hint: 'Launch a set of pages as Today Tabs on every start.'
                }
              ] as const
            ).map((opt) => {
              const selected = (settings.startupBehavior ?? 'continue') === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => window.lenore.updateSettings({ startupBehavior: opt.value })}
                  className={`w-full flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                    selected
                      ? 'border-emerald-400/40 bg-emerald-500/10'
                      : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.06]'
                  }`}
                >
                  <span
                    className={`mt-0.5 w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
                      selected ? 'border-emerald-400' : 'border-white/30'
                    }`}
                  >
                    {selected && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-zinc-100">{opt.title}</span>
                    <span className="block text-[11px] text-zinc-400 mt-0.5">{opt.hint}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {settings.startupBehavior === 'urls' && (
            <div className="px-4 py-3.5 space-y-2">
              <div className="text-xs font-semibold text-zinc-100">Pages to open</div>
              <textarea
                value={startupText}
                onChange={(e) => setStartupText(e.target.value)}
                onBlur={commitStartupUrls}
                rows={4}
                spellCheck={false}
                placeholder={'https://news.ycombinator.com/\nhttps://github.com/'}
                className={`${INPUT_CLASS} font-mono resize-y min-h-[84px]`}
              />
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] text-zinc-500">One URL per line.</div>
                <div className="flex items-center gap-2">
                  {startupSaved && (
                    <span className="flex items-center gap-1 text-[11px] text-emerald-300">
                      <Check className="w-3 h-3" /> Saved
                    </span>
                  )}
                  {activeTab && /^https?:\/\//i.test(activeTab.url) && (
                    <button
                      type="button"
                      onClick={() =>
                        setStartupText((prev) =>
                          prev.includes(activeTab.url)
                            ? prev
                            : `${prev.trim() ? `${prev.trim()}\n` : ''}${activeTab.url}`
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] transition"
                    >
                      Add current page
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={commitStartupUrls}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/30 text-[11px] font-medium text-emerald-100 transition"
                  >
                    Save pages
                  </button>
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>

      <div>
        <SectionHeading title="Links from other apps" />
        <Card>
          <Row
            title="Open external links in Lemini"
            description="Links sent from Slack, Mail or other apps open in a Lemini window instead of taking over a tab, unless an Air Traffic Control rule routes them to a Space."
          >
            <Toggle
              label="Open external links in Lemini"
              checked={settings.defaultLenoreMiniForExternal}
              onChange={(v) => window.lenore.updateSettings({ defaultLenoreMiniForExternal: v })}
            />
          </Row>
        </Card>
      </div>

      <div>
        <SectionHeading title="Import from Arc" />
        <Card>
          <Row
            title="Bring your Arc Spaces into Lenore"
            description={
              <>
                Reads Arc's StorableSidebar.json (on Windows:{' '}
                {'%LOCALAPPDATA%\\Packages\\TheBrowserCompany.Arc*\\LocalCache\\Local\\Arc\\StorableSidebar.json'
                  .split('\\')
                  .map((part, i) => (
                    <React.Fragment key={i}>
                      {i > 0 && '\\'}
                      {i > 0 && <wbr />}
                      {part}
                    </React.Fragment>
                  ))}
                ). Each Arc Space becomes a new Lenore Space: nested pinned folders stay nested,
                Pinned tabs become Persistent tabs, unpinned Today tabs stay Temporary, and top apps
                become Favorites. Existing Spaces are not changed.
              </>
            }
          >
            <button
              type="button"
              data-arc-import
              disabled={arcImporting}
              onClick={() => void handleArcImport()}
              className="px-2.5 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 disabled:opacity-50 border border-emerald-400/30 text-[11px] font-medium text-emerald-100 transition shrink-0"
            >
              {arcImporting ? 'Importing…' : 'Choose StorableSidebar.json…'}
            </button>
          </Row>
          {arcNotice && (
            <div
              data-arc-import-notice
              className={`px-4 py-2.5 text-[11px] border-t border-white/[0.07] ${
                arcNotice.ok ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {arcNotice.text}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Privacy & security
// ---------------------------------------------------------------------------

const PrivacySection: React.FC<{
  snapshot: AppViewSnapshot
  onClose: () => void
}> = ({ snapshot, onClose }) => {
  const { settings, stats } = snapshot
  const [clearHistory, setClearHistory] = useState(true)
  const [clearCookies, setClearCookies] = useState(false)
  const [clearCache, setClearCache] = useState(false)
  const [clearDownloads, setClearDownloads] = useState(false)
  const [range, setRange] = useState<'hour' | 'day' | 'week' | 'all'>('all')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleClear = async (): Promise<void> => {
    if (busy) return
    if (!clearHistory && !clearCookies && !clearCache && !clearDownloads) {
      setError('Choose at least one type of data to clear.')
      return
    }
    const parts: string[] = []
    if (clearHistory) {
      parts.push(
        range === 'all' ? 'all browsing history' : 'browsing history from the selected time range'
      )
    }
    if (clearCookies) parts.push('cookies and site data (signs you out of sites in every Space)')
    if (clearCache) parts.push('cached files')
    if (clearDownloads) parts.push('the download list (files already saved are kept)')
    if (!window.confirm(`Clear ${parts.join(', ')}?`)) return

    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const now = Date.now()
      const span =
        range === 'hour' ? 3_600_000 : range === 'day' ? 86_400_000 : range === 'week' ? 604_800_000 : 0
      await window.lenore.clearBrowsingData({
        history: clearHistory,
        cookies: clearCookies,
        cache: clearCache,
        downloads: clearDownloads,
        since: range === 'all' ? undefined : now - span
      })
      setNotice('Browsing data cleared.')
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setBusy(false)
    }
  }

  const update = (patch: Partial<BrowserSettings>): void => window.lenore.updateSettings(patch)
  const siteRuleCount = Object.keys(settings.shieldSiteRules || {}).length
  const cookiesRestart =
    (settings.shieldsBlockThirdPartyCookies !== false) !== stats.thirdPartyCookiesBlocked

  return (
    <div className="space-y-5" data-privacy-section>
      <div>
        <SectionHeading
          title="Lenore Shields"
          subtitle="Brave-style privacy defaults for every site and every Space. Per-site overrides live in the Shields button in the toolbar."
        />
        <Card className="divide-y divide-white/[0.07]">
          <Row
            title="Lenore Shields"
            description="Master switch for ad & tracker blocking, HTTPS upgrades, fingerprinting protection and script blocking. Turning it off disables Shields everywhere."
          >
            <Toggle
              label="Lenore Shields"
              checked={settings.shieldsEnabled !== false}
              onChange={(v) => update({ shieldsEnabled: v })}
            />
          </Row>
          <Row
            title="Always use secure connections (HTTPS upgrades)"
            description="Rewrites insecure http:// navigations and link clicks to https://. Falls back to http:// automatically when a site has no HTTPS. Local and IP addresses are left alone."
          >
            <Toggle
              label="HTTPS upgrades"
              checked={settings.shieldsHttpsUpgrade !== false}
              onChange={(v) => update({ shieldsHttpsUpgrade: v })}
            />
          </Row>
          <Row
            title="Block fingerprinting"
            description={
              <>
                Standard fuzzes canvas readback (toDataURL, toBlob, getImageData) with
                session-stable noise, masks WebGL vendor/renderer strings and readPixels, caps
                hardware concurrency / device memory, trims the plugin list and masks patched
                APIs as native code. AudioContext, screen, timezone and fonts are left untouched.
                Mode changes apply on the next reload or navigation.
                {settings.shieldsFingerprintMode === 'extreme' && (
                  <>
                    {' '}
                    <span data-fingerprint-extreme-warning className="text-amber-300">
                      Extreme mode can break web apps: audio/video players, CAPTCHAs, date/time
                      pickers, layout/text rendering and anti-bot checks on login pages may stop
                      working. Switch back to Standard at any time; the change takes effect on
                      the next reload or navigation.
                    </span>
                  </>
                )}
              </>
            }
          >
            <div className="flex items-center gap-2" data-fingerprint-mode-controls>
              <Segmented<FingerprintProtectionMode>
                value={settings.shieldsFingerprintMode === 'extreme' ? 'extreme' : 'standard'}
                options={[
                  { value: 'standard', label: 'Standard' },
                  { value: 'extreme', label: 'Extreme' }
                ]}
                onChange={(v) => update({ shieldsFingerprintMode: v })}
              />
              <Toggle
                label="Fingerprint protection"
                checked={settings.shieldsBlockFingerprinting !== false}
                onChange={(v) => update({ shieldsBlockFingerprinting: v })}
              />
            </div>
          </Row>
          <Row
            title="Block third-party cookies"
            description={
              <>
                Stops sites from reading cookies set by other sites (Chromium third-party cookie
                phase-out). Applies to new windows after restarting Lenore.
                {cookiesRestart && (
                  <>
                    {' '}
                    <span className="text-amber-300">Restart required to apply.</span>{' '}
                    <button
                      type="button"
                      data-shields-relaunch
                      onClick={() => void window.lenore.relaunchApp()}
                      className="text-emerald-300 hover:text-emerald-200 underline underline-offset-2"
                    >
                      Restart Lenore now
                    </button>
                  </>
                )}
              </>
            }
          >
            <Toggle
              label="Block third-party cookies"
              checked={settings.shieldsBlockThirdPartyCookies !== false}
              onChange={(v) => update({ shieldsBlockThirdPartyCookies: v })}
            />
          </Row>
          <Row
            title="Block scripts by default"
            description={
              <>
                Blocks page and third-party JavaScript with uBlock Origin's no-scripting switch.
                Most sites need scripts to work — override this per site from the Shields panel.
                {settings.enableUblockOrigin === false && (
                  <>
                    {' '}
                    <span data-scripts-requires-ublock className="text-amber-300">
                      Requires uBlock Origin — currently off, so scripts are not blocked on any
                      site until it is turned back on.
                    </span>
                  </>
                )}
              </>
            }
          >
            <Toggle
              label="Block scripts by default"
              checked={settings.shieldsBlockScripts === true}
              onChange={(v) => update({ shieldsBlockScripts: v })}
            />
          </Row>
          <Row
            title="Forget me when I close a site"
            description="Clears cookies, local storage, IndexedDB, service workers and cache for marked sites once the last tab for that site closes or Lenore quits."
          >
            <Toggle
              label="Forget sites on close"
              checked={settings.shieldsForgetOnClose === true}
              onChange={(v) => update({ shieldsForgetOnClose: v })}
            />
          </Row>
          <Row
            title="Per-site overrides"
            description={
              siteRuleCount === 0
                ? 'No overrides yet. Open the Shields panel on a site to set its own rules.'
                : `${siteRuleCount} site${siteRuleCount === 1 ? '' : 's'} with custom Shields. Resetting restores the global defaults above.`
            }
          >
            <button
              type="button"
              data-shields-reset-all
              disabled={siteRuleCount === 0}
              onClick={() => {
                if (!window.confirm('Reset Shields for every site back to the global defaults?')) return
                update({ shieldSiteRules: {} })
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed text-xs transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset all
            </button>
          </Row>
          <div className="px-4 py-3 text-[11px] text-zinc-400 leading-relaxed flex items-start gap-2">
            <Shield className="w-3.5 h-3.5 text-emerald-300 mt-0.5 shrink-0" />
            <span>
              Global Privacy Control is built into Chromium: <code className="text-zinc-300">Sec-GPC: 1</code>{' '}
              is sent on every request and <code className="text-zinc-300">navigator.globalPrivacyControl</code>{' '}
              is <code className="text-zinc-300">true</code> on every site, even while uBlock Origin is active.
              Do Not Track and X-Client-Data stripping follow Lenore Privacy Hardening: the host header hook
              applies them while uBlock Origin is off, and uBlock Origin’s own background header rule applies
              them while it is active.
            </span>
          </div>
        </Card>
      </div>

      <div>
        <SectionHeading title="uBlock Origin & tracking protection" />
        <Card className="divide-y divide-white/[0.07]">
          <div className="rounded-t-2xl border-b border-red-400/15 bg-red-500/[0.08] p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-red-400" />
                uBlock Origin 1.77.4 (Full Chromium Edition)
              </div>
              <div className="text-[11px] text-zinc-300 mt-0.5">
                Status:{' '}
                {stats.ublockLoaded ? (
                  <span className="text-emerald-300 font-medium">Loaded & Protecting</span>
                ) : (
                  <span className="text-amber-300">Fallback Native Blocker Active</span>
                )}{' '}
                · {stats.blockedRequests} requests blocked
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => {
                  onClose()
                  void window.lenore.openUblockPopup()
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
              >
                Popup
              </button>
              <button
                onClick={() => {
                  onClose()
                  void window.lenore.openUblockDashboard()
                }}
                className="px-2.5 py-1.5 rounded-lg bg-red-500/30 hover:bg-red-500/45 text-xs font-medium transition"
              >
                Dashboard
              </button>
            </div>
          </div>
          <Row
            title="uBlock Origin"
            description="Full extension with its own filter lists and dynamic rules. Takes priority over the native blocker and the host DNT / X-Client-Data header hook; while active, its own background header rule applies DNT and X-Client-Data stripping."
          >
            <Toggle
              label="uBlock Origin"
              checked={settings.enableUblockOrigin}
              onChange={(v) => window.lenore.updateSettings({ enableUblockOrigin: v })}
            />
          </Row>
          <Row
            title="Native tracker & telemetry blocker"
            description="Lenore's network blocker that runs while uBlock Origin is switched off."
          >
            <Toggle
              label="Native blocker"
              checked={settings.enableNativeBlocker}
              onChange={(v) => window.lenore.updateSettings({ enableNativeBlocker: v })}
            />
          </Row>
          <Row
            title="Lenore Privacy Hardening"
            description="Denies notifications, sensors, MIDI, USB / serial / Bluetooth and background sync. It also sends Do Not Track and strips X-Client-Data — through the host header hook while uBlock Origin is off, or through uBlock Origin’s own background header rule while it is active. Global Privacy Control is always sent by Lenore Shields."
          >
            <Toggle
              label="Lenore Privacy Hardening"
              checked={settings.lenorePrivacyHardening}
              onChange={(v) => window.lenore.updateSettings({ lenorePrivacyHardening: v })}
            />
          </Row>
        </Card>
      </div>

      <div>
        <SectionHeading
          title="Clear browsing data"
          subtitle="History can be limited to a time range; cookies, cache and the download list are cleared in full."
        />
        <Card className="p-4 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                {
                  checked: clearHistory,
                  set: setClearHistory,
                  label: 'Browsing history',
                  hint: 'Visited pages in every Space'
                },
                {
                  checked: clearCookies,
                  set: setClearCookies,
                  label: 'Cookies & site data',
                  hint: 'Signs you out of sites'
                },
                {
                  checked: clearCache,
                  set: setClearCache,
                  label: 'Cached files',
                  hint: 'Images and files stored by sites'
                },
                {
                  checked: clearDownloads,
                  set: setClearDownloads,
                  label: 'Download history',
                  hint: 'Clears the list, keeps the files'
                }
              ] as const
            ).map((opt) => (
              <label
                key={opt.label}
                className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 cursor-pointer hover:bg-white/[0.05] transition"
              >
                <input
                  type="checkbox"
                  checked={opt.checked}
                  onChange={(e) => opt.set(e.target.checked)}
                  className="mt-0.5 accent-emerald-400"
                />
                <span>
                  <span className="block text-xs font-medium text-zinc-100">{opt.label}</span>
                  <span className="block text-[11px] text-zinc-400">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-zinc-400">Time range for history</span>
              <select
                value={range}
                onChange={(e) => setRange(e.target.value as typeof range)}
                className="bg-zinc-900 border border-white/15 rounded-lg px-2 py-1 text-xs outline-none focus:border-emerald-400/60"
              >
                <option value="hour">Last hour</option>
                <option value="day">Last 24 hours</option>
                <option value="week">Last 7 days</option>
                <option value="all">All time</option>
              </select>
            </div>
            <button
              onClick={() => void handleClear()}
              disabled={busy}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/25 hover:bg-rose-500/40 disabled:opacity-50 border border-rose-400/30 text-xs font-medium text-rose-100 transition"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {busy ? 'Clearing…' : 'Clear data'}
            </button>
          </div>
          {error && (
            <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11.5px] text-emerald-200">
              {notice}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Performance (processes)
// ---------------------------------------------------------------------------

const PerformanceSection: React.FC<{ snapshot: AppViewSnapshot }> = ({ snapshot }) => {
  const { settings, stats } = snapshot
  // Live sample while this settings view is open (on-demand + 4 s push while
  // the sidebar is on screen); falls back to the snapshot's process stats.
  const memory = useMemorySnapshot()
  const awakeTabs = memory ? memory.awakeTabs : stats.awakeTabs
  const sleepingTabs = memory ? memory.sleepingTabs : stats.sleepingTabs
  const totalMemoryMb = memory ? memory.totalMemoryMb : stats.totalMemoryMb
  const badgeThresholdMb = normalizeMemoryBadgeThreshold(settings.memoryBadgeThresholdMb)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Awake Tabs', value: awakeTabs, color: 'text-emerald-300' },
          { label: 'Sleeping Tabs', value: sleepingTabs, color: 'text-sky-300' },
          { label: 'Tab Renderers', value: stats.rendererProcesses, color: 'text-purple-300' },
          { label: 'Total RAM', value: formatMemoryMb(totalMemoryMb), color: 'text-amber-300' }
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-white/10 bg-white/[0.045] p-3.5 text-center">
            <div className={`text-lg font-bold font-mono ${card.color}`}>{card.value}</div>
            <div className="text-[11px] text-zinc-400 mt-0.5">{card.label}</div>
          </div>
        ))}
      </div>

      <Card>
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-xs font-semibold">Zero Idle Tab Processes</div>
            <div className="text-[11px] text-zinc-400 mt-0.5 max-w-md">
              Immediately close all background tab renderer processes while keeping URLs and titles
              ready in your sidebar.
            </div>
          </div>
          <button
            onClick={() => void window.lenore.hibernateInactiveTabs()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/30 text-xs font-medium text-emerald-200 transition shrink-0"
          >
            <Moon className="w-3.5 h-3.5" /> Hibernate Inactive
          </button>
        </div>
      </Card>

      <div>
        <SectionHeading title="Memory & archiving limits" />
        <Card className="divide-y divide-white/[0.07]">
          <div data-tab-sleep-row>
            <Row
              title="Sleep idle tabs after"
              description="Sleeping discards a background tab's page process (0 renderer processes) while keeping its URL, title, favicon and Space in the sidebar. The active tab, pinned tabs, tabs playing audio and Split View panes never sleep; click a sleeping tab to reload it."
            >
              <Segmented
                value={String(normalizeTabSleepSeconds(settings.sleepAfterSeconds))}
                options={TAB_SLEEP_OPTIONS.map((option) => ({
                  value: String(option.value),
                  label: option.label
                }))}
                onChange={(value) =>
                  window.lenore.updateSettings({ sleepAfterSeconds: Number(value) })
                }
              />
            </Row>
          </div>
          <RangeRow
            title="Max Awake Tabs Cap"
            valueLabel={String(normalizeMaxAwakeTabs(settings.maxAwakeTabs))}
            min={1}
            max={10}
            step={1}
            value={normalizeMaxAwakeTabs(settings.maxAwakeTabs)}
            onChange={(v) => window.lenore.updateSettings({ maxAwakeTabs: v })}
            hint="Oldest unpinned background tabs sleep when more live views are open. Active, pinned, audio-playing and Split View tabs always stay awake."
          />
          <RangeRow
            title="Today Tabs Auto-Archive"
            valueLabel={`${settings.autoArchiveHours}h`}
            min={1}
            max={48}
            step={1}
            value={settings.autoArchiveHours}
            onChange={(v) => window.lenore.updateSettings({ autoArchiveHours: v })}
            hint="Today Tabs older than this move to the Archive automatically."
          />
          <RangeRow
            title="Heavy Tab RAM Badge Threshold"
            valueLabel={`${badgeThresholdMb} MB`}
            min={100}
            max={2000}
            step={50}
            value={badgeThresholdMb}
            onChange={(v) => window.lenore.updateSettings({ memoryBadgeThresholdMb: v })}
            hint="Tabs using at least this much RAM keep their per-tab badge visible in the sidebar; lighter tabs show it on hover. Right-click any tab to Sleep or Wake it."
          />
        </Card>
      </div>

      {memory && memory.tabs.length > 0 && (
        <div>
          <SectionHeading title="Awake tabs by RAM" />
          <Card className="divide-y divide-white/[0.07]">
            {memory.tabs.slice(0, 8).map((sample) => {
              const tab = snapshot.tabs.find((t) => t.id === sample.tabId)
              if (!tab) return null
              const heavy = sample.memoryMb >= badgeThresholdMb
              return (
                <div key={sample.tabId} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs text-zinc-200 truncate">
                      {tab.customTitle || tab.title || tab.url}
                    </div>
                    <div className="text-[10.5px] text-zinc-500 truncate">{tab.url}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        heavy ? 'text-amber-300' : 'text-zinc-300'
                      }`}
                    >
                      {sample.memoryMb} MB
                    </span>
                    <button
                      onClick={() => void window.lenore.sleepTab(tab.id)}
                      className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] border border-white/10 bg-white/[0.05] hover:bg-sky-500/25 hover:border-sky-400/30 text-zinc-200 transition"
                      title="Sleep this tab (keeps its URL, title, favicon and Space)"
                    >
                      <Moon className="w-3 h-3" /> Sleep
                    </button>
                  </div>
                </div>
              )
            })}
          </Card>
          <div className="text-[11px] text-zinc-500 mt-1.5 px-1">
            RAM is sampled every 4 seconds only while the expanded sidebar is on screen (opening
            this page takes a fresh on-demand sample). Sleeping a tab discards its renderer
            process; clicking the tab later reloads the same URL.
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function startOfDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function dayLabel(ts: number): string {
  const today = startOfDay(Date.now())
  const day = startOfDay(ts)
  const diff = Math.round((today - day) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  const d = new Date(ts)
  return d.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric'
  })
}

const HistorySection: React.FC<{
  snapshot: AppViewSnapshot
  onClose: () => void
}> = ({ snapshot, onClose }) => {
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const spaceMap = useMemo(() => {
    const map = new Map<string, Space>()
    for (const s of snapshot.spaces) map.set(s.id, s)
    return map
  }, [snapshot.spaces])

  const q = query.trim().toLowerCase()
  const groups = useMemo(() => {
    const filtered = q
      ? snapshot.history.filter(
          (h) =>
            (h.title || '').toLowerCase().includes(q) ||
            h.url.toLowerCase().includes(q) ||
            (spaceMap.get(h.spaceId)?.name || '').toLowerCase().includes(q)
        )
      : snapshot.history
    const out: { key: string; label: string; items: HistoryEntry[] }[] = []
    for (const h of filtered) {
      const key = String(startOfDay(h.visitedAt))
      const last = out[out.length - 1]
      if (last && last.key === key) last.items.push(h)
      else out.push({ key, label: dayLabel(h.visitedAt), items: [h] })
    }
    return out
  }, [snapshot.history, q, spaceMap])

  const openEntry = (entry: HistoryEntry): void => {
    onClose()
    void window.lenore.createTab({
      url: entry.url,
      title: entry.title,
      tier: 'today',
      activate: true
    })
  }

  const removeEntry = async (id: string): Promise<void> => {
    try {
      await window.lenore.deleteHistoryEntry(id)
      setError(null)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const clearAll = async (): Promise<void> => {
    try {
      await window.lenore.clearHistory()
      setConfirming(false)
      setError(null)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search history"
            spellCheck={false}
            className={`${INPUT_CLASS} pl-8`}
          />
        </div>
        {confirming ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-300">
              Delete all {snapshot.history.length} history entries?
            </span>
            <button
              onClick={() => void clearAll()}
              className="px-2.5 py-1.5 rounded-lg bg-rose-500/30 hover:bg-rose-500/45 border border-rose-400/30 text-xs font-medium text-rose-100 transition"
            >
              Delete all
            </button>
            <button
              onClick={() => setConfirming(false)}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirming(true)}
            disabled={snapshot.history.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 disabled:opacity-40 border border-rose-400/25 text-xs font-medium text-rose-100 transition shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" /> Clear all history
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
          {error}
        </div>
      )}

      {snapshot.history.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon className="w-7 h-7" />}
          title="No browsing history yet"
          hint="Pages you visit in any Space show up here, grouped by day. You can delete single entries or clear everything."
        />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={<Search className="w-7 h-7" />}
          title="No history matches your search"
          hint={`Nothing found for “${query.trim()}”.`}
        />
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="flex items-center gap-2 px-1 mb-1">
                <span className="text-[11px] font-semibold text-zinc-300">{group.label}</span>
                <span className="text-[10px] text-zinc-500">
                  {group.items.length} {group.items.length === 1 ? 'page' : 'pages'}
                </span>
              </div>
              <Card className="p-1">
                {group.items.map((h) => {
                  const space = spaceMap.get(h.spaceId)
                  return (
                    <div
                      key={h.id}
                      className="group flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-white/[0.06] transition"
                    >
                      <Favicon favicon={h.favicon} />
                      <button
                        onClick={() => openEntry(h)}
                        className="min-w-0 flex-1 text-left"
                        title="Open in a new tab"
                      >
                        <div className="text-xs font-medium text-zinc-100 truncate">
                          {h.title || h.url}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">{h.url}</div>
                      </button>
                      {h.visitCount > 1 && (
                        <span
                          className="text-[10px] text-zinc-500 font-mono shrink-0"
                          title={`Visited ${h.visitCount} times`}
                        >
                          ×{h.visitCount}
                        </span>
                      )}
                      <span
                        className="text-[10px] text-zinc-500 shrink-0 tabular-nums w-11 text-right"
                        title={new Date(h.visitedAt).toLocaleString()}
                      >
                        {new Date(h.visitedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </span>
                      {space && (
                        <span className="text-xs shrink-0" title={space.name}>
                          {space.emoji}
                        </span>
                      )}
                      <button
                        onClick={() => void removeEntry(h.id)}
                        title="Remove from history"
                        aria-label="Remove from history"
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 opacity-0 group-hover:opacity-100 focus:opacity-100 transition shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )
                })}
              </Card>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Bookmarks
// ---------------------------------------------------------------------------

const BookmarksSection: React.FC<{
  snapshot: AppViewSnapshot
  activeTab: BrowserTab | null
  onClose: () => void
}> = ({ snapshot, activeTab, onClose }) => {
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editUrl, setEditUrl] = useState('')

  const spaceMap = useMemo(() => {
    const map = new Map<string, Space>()
    for (const s of snapshot.spaces) map.set(s.id, s)
    return map
  }, [snapshot.spaces])

  const flash = (text: string): void => {
    setNotice(text)
    window.setTimeout(() => setNotice((curr) => (curr === text ? null : curr)), 2200)
  }

  const addBookmark = async (input: {
    url: string
    title?: string
    favicon?: string
    spaceId?: string
  }): Promise<void> => {
    if (!input.url.trim()) return
    setError(null)
    try {
      const bm = await window.lenore.addBookmark(input)
      setTitle('')
      setUrl('')
      flash(`Bookmarked “${bm.title}”`)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const onAddSubmit = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!url.trim()) {
      setError('Enter a URL to bookmark.')
      return
    }
    void addBookmark({ url, title: title.trim() || undefined })
  }

  const addCurrentPage = (): void => {
    if (!activeTab || !/^https?:\/\//i.test(activeTab.url)) return
    void addBookmark({
      url: activeTab.url,
      title: activeTab.title,
      favicon: activeTab.favicon,
      spaceId: activeTab.spaceId
    })
  }

  const startEdit = (bm: Bookmark): void => {
    setEditId(bm.id)
    setEditTitle(bm.title)
    setEditUrl(bm.url)
    setError(null)
  }

  const saveEdit = async (bm: Bookmark): Promise<void> => {
    if (!editUrl.trim()) {
      setError('A bookmark needs a URL.')
      return
    }
    try {
      await window.lenore.updateBookmark(bm.id, {
        title: editTitle.trim() || bm.title,
        url: editUrl.trim()
      })
      setEditId(null)
      setError(null)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const removeBookmark = async (bm: Bookmark): Promise<void> => {
    try {
      await window.lenore.removeBookmark(bm.id)
      if (editId === bm.id) setEditId(null)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const openBookmark = (bm: Bookmark): void => {
    onClose()
    void window.lenore.createTab({ url: bm.url, title: bm.title, tier: 'today', activate: true })
  }

  return (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <form onSubmit={onAddSubmit} className="flex flex-wrap items-center gap-2">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Name (optional)"
            className={`${INPUT_CLASS} flex-1 min-w-[140px]`}
          />
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/page"
            spellCheck={false}
            className={`${INPUT_CLASS} flex-[2] min-w-[200px]`}
          />
          <button
            type="submit"
            disabled={!url.trim()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 disabled:opacity-40 border border-emerald-400/30 text-xs font-medium text-emerald-100 transition shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Add bookmark
          </button>
        </form>
        <div className="flex items-center justify-between gap-3">
          <div className="text-[11px] text-zinc-500">
            Tip: click the star next to the address bar on any page to bookmark it instantly.
          </div>
          {activeTab && /^https?:\/\//i.test(activeTab.url) && (
            <button
              onClick={addCurrentPage}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] transition shrink-0 max-w-[260px]"
              title={activeTab.url}
            >
              <Star className="w-3 h-3 text-amber-300" />
              <span className="truncate">
                Add current page: {activeTab.customTitle || activeTab.title}
              </span>
            </button>
          )}
        </div>
        {error && (
          <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[11.5px] text-emerald-200">
            {notice}
          </div>
        )}
      </Card>

      {snapshot.bookmarks.length === 0 ? (
        <EmptyState
          icon={<BookmarkIcon className="w-7 h-7" />}
          title="No bookmarks yet"
          hint="Add a page above, or press the star in the toolbar while browsing. Bookmarks are available from the Command Bar too."
        />
      ) : (
        <Card className="p-1">
          {snapshot.bookmarks.map((bm) => {
            const editing = editId === bm.id
            const space = spaceMap.get(bm.spaceId)
            return (
              <div key={bm.id} className="rounded-xl px-2.5 py-2 hover:bg-white/[0.05] transition">
                {editing ? (
                  <div className="flex flex-wrap items-center gap-2 py-1">
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Name"
                      className={`${INPUT_CLASS} flex-1 min-w-[140px]`}
                    />
                    <input
                      value={editUrl}
                      onChange={(e) => setEditUrl(e.target.value)}
                      placeholder="https://…"
                      spellCheck={false}
                      className={`${INPUT_CLASS} flex-[2] min-w-[200px]`}
                    />
                    <button
                      onClick={() => void saveEdit(bm)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/30 text-xs text-emerald-100 transition"
                    >
                      <Check className="w-3.5 h-3.5" /> Save
                    </button>
                    <button
                      onClick={() => setEditId(null)}
                      className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="group flex items-center gap-3">
                    <Favicon favicon={bm.favicon} />
                    <button
                      onClick={() => openBookmark(bm)}
                      className="min-w-0 flex-1 text-left"
                      title="Open bookmark"
                    >
                      <div className="text-xs font-medium text-zinc-100 truncate">{bm.title}</div>
                      <div className="text-[11px] text-zinc-500 truncate">{bm.url}</div>
                    </button>
                    {space && (
                      <span className="text-xs shrink-0" title={space.name}>
                        {space.emoji}
                      </span>
                    )}
                    <span className="text-[10px] text-zinc-500 shrink-0 hidden sm:inline">
                      {new Date(bm.createdAt).toLocaleDateString()}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={() => openBookmark(bm)}
                        title="Open bookmark"
                        aria-label="Open bookmark"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => startEdit(bm)}
                        title="Edit bookmark"
                        aria-label="Edit bookmark"
                        className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => void removeBookmark(bm)}
                        title="Delete bookmark"
                        aria-label="Delete bookmark"
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------

function downloadStateLabel(entry: DownloadEntry): string {
  const handedOff = handedOffLabel(entry)
  if (handedOff) return handedOff
  if (entry.state === 'completed') return 'Completed'
  if (entry.state === 'cancelled') return 'Cancelled'
  if (entry.state === 'interrupted') return 'Failed'
  if (entry.state === 'paused') return 'Paused'
  const pct = entry.totalBytes > 0 ? Math.round((entry.receivedBytes / entry.totalBytes) * 100) : 0
  return entry.totalBytes > 0 ? `Downloading ${pct}%` : 'Downloading…'
}

function downloadEngineLabel(entry: DownloadEntry): string {
  const handedOff = handedOffEngineLabel(entry)
  if (handedOff) return handedOff
  if (entry.engine === 'segmented') {
    const total = entry.segments && entry.segments > 0 ? entry.segments : 1
    const active =
      entry.state === 'progressing' && typeof entry.activeSegments === 'number'
        ? Math.max(0, Math.min(total, entry.activeSegments))
        : 0
    if (total <= 1) return 'Segmented engine · 1 stream'
    return `Segmented engine · ${total} segments${entry.state === 'progressing' ? ` (${active} active)` : ''}`
  }
  if (entry.engine === 'yt-dlp') return 'External · yt-dlp'
  if (entry.engine === 'ffmpeg') return 'External · ffmpeg'
  return 'Browser download'
}

function streamKindLabel(kind: DetectedStream['kind']): string {
  switch (kind) {
    case 'hls':
      return 'HLS'
    case 'dash':
      return 'DASH'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Audio'
  }
}

function streamDisplayName(stream: DetectedStream): string {
  try {
    const u = new URL(stream.url)
    const last = u.pathname.split('/').filter(Boolean).pop()
    if (last) {
      try {
        return decodeURIComponent(last)
      } catch {
        return last
      }
    }
    return u.hostname
  } catch {
    return stream.url
  }
}

const DownloadsSection: React.FC<{ snapshot: AppViewSnapshot }> = ({ snapshot }) => {
  const { settings, downloads } = snapshot
  const mediaStreams = snapshot.mediaStreams || []
  const [error, setError] = useState<string | null>(null)
  const [tools, setTools] = useState<ExternalMediaTools | null>(null)
  const [toolState, setToolState] = useState<MediaToolsState | null>(snapshot.mediaTools || null)
  const [toolAction, setToolAction] = useState<{
    tool: MediaToolName
    kind: 'install' | 'remove' | 'choose' | 'clear'
  } | null>(null)
  const [ytdlpUrl, setYtdlpUrl] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const dirLabel = settings.downloadDirectory?.trim() || 'System Downloads folder'
  const concurrency = Math.max(1, Math.min(8, Math.round(Number(settings.downloadConcurrency) || 8)))
  const toolProgress = snapshot.mediaToolProgress || []

  // Snapshots are the live source of truth for the managed tools (they carry
  // install progress and refresh the moment an install, update, removal or
  // custom override finishes); mirror them locally so a fresh status fetch can
  // show newer versions right away.
  useEffect(() => {
    if (snapshot.mediaTools) {
      setToolState(snapshot.mediaTools)
      setTools(mediaToolsFromState(snapshot.mediaTools))
    }
  }, [snapshot.mediaTools])

  useEffect(() => {
    let cancelled = false
    window.lenore
      .getMediaToolsState(false)
      .then((res) => {
        if (cancelled) return
        setToolState(res)
        setTools(mediaToolsFromState(res))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const refreshTools = (): void => {
    void run(async () => {
      const state = await window.lenore.getMediaToolsState(true)
      setToolState(state)
      setTools(mediaToolsFromState(state))
    })
  }

  const runToolAction = async (
    tool: MediaToolName,
    kind: 'install' | 'remove' | 'choose' | 'clear',
    task: () => Promise<MediaToolsState | null>
  ): Promise<void> => {
    if (toolAction) return
    setToolAction({ tool, kind })
    try {
      const state = await task()
      if (state) {
        setToolState(state)
        setTools(mediaToolsFromState(state))
      }
      setError(null)
    } catch (err) {
      // The engine already raised the shell toast; keep the inline error too.
      setError(cleanError(err))
    } finally {
      setToolAction(null)
    }
  }

  const copyStreamUrl = async (stream: DetectedStream): Promise<void> => {
    try {
      await window.lenore.copyText(stream.url)
      setCopiedId(stream.id)
      window.setTimeout(() => setCopiedId((cur) => (cur === stream.id ? null : cur)), 1600)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const run = async (task: () => Promise<unknown>): Promise<void> => {
    try {
      await task()
      setError(null)
    } catch (err) {
      setError(cleanError(err))
    }
  }

  const engineOptions = Array.from(new Set([4, 6, 8, concurrency])).sort((a, b) => a - b)

  const renderToolBlock = (status: MediaToolStatus): React.ReactNode => {
    const name = status.name
    const progress = toolProgress.find((p) => p.tool === name) || null
    const local = toolAction?.tool === name ? toolAction.kind : null
    const progressBusy = Boolean(progress && progress.phase !== 'done' && progress.phase !== 'error')
    const installing = local === 'install' || progressBusy
    const installed = Boolean(status.path)
    const sourceLabel =
      status.source === 'managed'
        ? 'Lenore-managed copy'
        : status.source === 'custom'
          ? 'custom path'
          : status.source === 'path'
            ? 'system PATH'
            : null
    const installLabel = status.managed.installed ? 'Update' : 'Install'
    const pct = progress && progress.percent >= 0 ? Math.max(0, Math.min(100, progress.percent)) : null
    const sizeLine = progress
      ? progress.totalBytes > 0
        ? `${formatBytes(progress.receivedBytes)} of ${formatBytes(progress.totalBytes)}`
        : progress.receivedBytes > 0
          ? formatBytes(progress.receivedBytes)
          : ''
      : ''
    return (
      <div
        key={name}
        data-settings-tool={name}
        data-settings-tool-status={installed ? 'installed' : 'missing'}
        data-settings-tool-source={status.source || 'none'}
        className="px-4 py-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-zinc-100">{name}</span>
              <span
                data-settings-tool-badge={installed ? 'installed' : 'missing'}
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide border ${
                  installed
                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                    : 'bg-white/5 border-white/10 text-zinc-400'
                }`}
              >
                {installed ? 'Installed' : 'Not installed'}
              </span>
              {installed && status.version && (
                <span
                  data-settings-tool-version
                  className="text-[10.5px] font-mono text-zinc-300"
                >
                  v{status.version}
                </span>
              )}
              {installed && sourceLabel && (
                <span className="text-[10.5px] text-zinc-500">via {sourceLabel}</span>
              )}
            </div>
            <div className="mt-1 space-y-0.5 text-[11px] text-zinc-400 leading-relaxed">
              {installed && status.path && (
                <div
                  data-settings-tool-path
                  className="font-mono text-[10.5px] break-all text-zinc-300"
                >
                  {status.path}
                </div>
              )}
              <div data-settings-tool-managed={status.managed.installed ? 'installed' : 'missing'}>
                Lenore-managed copy:{' '}
                {status.managed.installed ? (
                  <>
                    {status.managed.version ? `v${status.managed.version} · ` : ''}
                    {formatBytes(status.managed.sizeBytes)} ·{' '}
                    <span className="font-mono break-all">{status.managed.path}</span>
                  </>
                ) : (
                  'not installed'
                )}
              </div>
              {status.custom.path && (
                <div data-settings-tool-custom={status.custom.valid ? 'valid' : 'invalid'}>
                  Custom override:{' '}
                  <span className="font-mono break-all">{status.custom.path}</span>
                  {status.custom.valid ? '' : ' (not found, ignored)'}
                </div>
              )}
              {status.system.path && status.source !== 'path' && (
                <div>
                  System PATH fallback: <span className="font-mono break-all">{status.system.path}</span>
                </div>
              )}
              {!status.managed.installed && !status.custom.path && !status.system.path && (
                <div>
                  {name === 'ffmpeg'
                    ? 'Needed to merge separate video and audio formats and remux HLS/DASH streams.'
                    : 'Used for YouTube and other sites that need a dedicated downloader.'}{' '}
                  Install it here - no admin rights or PATH changes needed.
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-settings-tool-action="install"
              disabled={Boolean(toolAction) || progressBusy}
              onClick={() =>
                void runToolAction(name, 'install', () => window.lenore.installMediaTool(name))
              }
              title={
                status.managed.installed
                  ? `Download the latest ${name} build into Lenore`
                  : `Download ${name} into Lenore's data folder`
              }
              className={`h-7 px-2.5 rounded-lg flex items-center gap-1.5 text-[11px] font-medium transition disabled:opacity-50 disabled:cursor-not-allowed ${
                status.managed.installed
                  ? 'bg-white/10 hover:bg-white/20 text-zinc-100'
                  : 'bg-emerald-500/85 hover:bg-emerald-500 text-white'
              }`}
            >
              {installing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {installing
                ? status.managed.installed
                  ? 'Updating…'
                  : 'Installing…'
                : installLabel}
            </button>
            {status.managed.installed && (
              <button
                type="button"
                data-settings-tool-action="remove"
                disabled={Boolean(toolAction) || progressBusy}
                onClick={() =>
                  void runToolAction(name, 'remove', () => window.lenore.removeMediaTool(name))
                }
                title={`Delete Lenore's managed copy of ${name}`}
                className="h-7 px-2 rounded-lg flex items-center gap-1 text-[11px] text-zinc-300 bg-white/5 hover:bg-rose-500/20 hover:text-rose-200 transition disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            data-settings-tool-action="choose"
            disabled={Boolean(toolAction) || progressBusy}
            onClick={() =>
              void runToolAction(name, 'choose', () => window.lenore.chooseCustomMediaTool(name))
            }
            title={`Pick your own ${name} executable to override the managed copy and PATH`}
            className="h-6 px-2 rounded-md flex items-center gap-1 text-[10.5px] text-zinc-300 bg-white/5 hover:bg-white/15 transition disabled:opacity-50"
          >
            <FolderOpen className="w-3 h-3" />
            Choose custom executable…
          </button>
          {status.custom.path && (
            <button
              type="button"
              data-settings-tool-action="clear-custom"
              disabled={Boolean(toolAction) || progressBusy}
              onClick={() =>
                void runToolAction(name, 'clear', () => window.lenore.clearCustomMediaTool(name))
              }
              title="Drop the custom override and use the managed copy, then PATH"
              className="h-6 px-2 rounded-md text-[10.5px] text-zinc-400 hover:text-white hover:bg-white/10 transition disabled:opacity-50"
            >
              Clear override
            </button>
          )}
        </div>
        {progress && (
          <div
            data-settings-tool-progress={progress.phase}
            data-progress-percent={pct !== null ? String(Math.round(pct)) : ''}
            className="mt-2"
          >
            <div className="flex items-center justify-between gap-2 text-[10.5px] leading-4">
              <span
                className={`truncate ${
                  progress.phase === 'error' ? 'text-rose-300' : 'text-zinc-300'
                }`}
                title={progress.error || progress.message}
              >
                {progress.phase === 'error' && progress.error ? progress.error : progress.message}
              </span>
              {pct !== null && progress.phase === 'downloading' && (
                <span className="shrink-0 font-mono tabular-nums text-zinc-400">
                  {Math.round(pct)}%{sizeLine ? ` · ${sizeLine}` : ''}
                </span>
              )}
            </div>
            {progress.phase !== 'done' && progress.phase !== 'error' && (
              <div className="mt-0.5 h-1 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-400/85 transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: pct !== null ? `${pct}%` : '35%' }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <div>
        <SectionHeading title="Location" />
        <Card className="divide-y divide-white/[0.07]">
          <Row
            title="Download folder"
            description={
              <span className="font-mono text-[10.5px] break-all text-zinc-300">{dirLabel}</span>
            }
          >
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void run(() => window.lenore.chooseDownloadDirectory())}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
              >
                <FolderOpen className="w-3.5 h-3.5" /> Change…
              </button>
              {settings.downloadDirectory?.trim() && (
                <button
                  onClick={() => window.lenore.updateSettings({ downloadDirectory: '' })}
                  className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-[11px] text-zinc-300 transition"
                  title="Use the system Downloads folder"
                >
                  Reset
                </button>
              )}
            </div>
          </Row>
          <Row
            title="Ask where to save each file"
            description="Show the native Save dialog before every download starts."
          >
            <Toggle
              label="Ask where to save each file"
              checked={settings.askWhereToSave}
              onChange={(v) => window.lenore.updateSettings({ askWhereToSave: v })}
            />
          </Row>
          <Row
            title="Segmented accelerator"
            description="Parallel byte-range downloads for servers that support Range requests. Others fall back to the normal browser download automatically."
          >
            <div className="flex items-center gap-2">
              <select
                aria-label="Parallel connections"
                value={String(concurrency)}
                onChange={(e) =>
                  window.lenore.updateSettings({ downloadConcurrency: Number(e.target.value) })
                }
                className={`${INPUT_CLASS} w-24`}
              >
                {engineOptions.map((n) => (
                  <option key={n} value={String(n)}>
                    {n} connections
                  </option>
                ))}
              </select>
            </div>
          </Row>
        </Card>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2 px-0.5">
          <SectionHeading
            title="Media tools (yt-dlp & ffmpeg)"
            subtitle="Installed into Lenore's own data folder. They only run when you click Download."
          />
          <button
            onClick={refreshTools}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
            title="Re-check installed tools, overrides and PATH"
            aria-label="Re-check media tools"
            data-settings-tool-action="refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
        <Card className="divide-y divide-white/[0.07]">
          {(toolState ? [toolState.ytDlp, toolState.ffmpeg] : []).map((status) =>
            renderToolBlock(status)
          )}
          <div className="px-3 py-2.5">
            <div className="text-xs font-medium text-zinc-200 mb-1.5">Download a page with yt-dlp</div>
            <div className="flex items-center gap-1.5">
              <input
                value={ytdlpUrl}
                onChange={(e) => setYtdlpUrl(e.target.value)}
                placeholder="https://…"
                className={INPUT_CLASS}
                aria-label="Page URL for yt-dlp"
              />
              <button
                disabled={!tools?.ytDlp || !ytdlpUrl.trim()}
                onClick={() =>
                  void run(async () => {
                    await window.lenore.downloadWithYtDlp(ytdlpUrl.trim())
                    setYtdlpUrl('')
                  })
                }
                className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-500/80 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-white transition"
                title={
                  tools?.ytDlp
                    ? 'Start yt-dlp for this URL'
                    : "Install yt-dlp above first"
                }
              >
                Download
              </button>
            </div>
          </div>
        </Card>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2 px-0.5">
          <SectionHeading title={`Downloads (${downloads.length})`} />
          {downloads.length > 0 && (
            <button
              onClick={() => void run(() => window.lenore.clearDownloads())}
              className="text-[11px] text-zinc-400 hover:text-rose-300 transition"
              title="Clear the download list; files already downloaded stay on disk"
            >
              Clear list
            </button>
          )}
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-200">
            {error}
          </div>
        )}

        {downloads.length === 0 ? (
          <EmptyState
            icon={<Download className="w-7 h-7" />}
            title="No downloads yet"
            hint="Files you download from pages in any Space appear here with live progress. Click a finished file to open it."
          />
        ) : (
          <Card className="p-1">
            {downloads.map((d) => {
              const pct =
                d.totalBytes > 0 ? Math.min(100, Math.round((d.receivedBytes / d.totalBytes) * 100)) : 0
              const isExternal = d.engine === 'yt-dlp' || d.engine === 'ffmpeg'
              const canPause = d.state === 'progressing' && !isExternal
              const canResume = d.state === 'paused' && !isExternal
              const canRetry =
                d.state === 'interrupted' &&
                (!isExternal || d.engine === 'yt-dlp' || d.engine === 'ffmpeg')
              const handedOff = d.state === 'handed-off'
              const metaParts: string[] = [downloadStateLabel(d)]
              if (handedOff) {
                // External manager owns the transfer; byte counts are not meaningful here.
              } else if (d.state === 'progressing' && d.totalBytes > 0) {
                metaParts.push(`${formatBytes(d.receivedBytes)} of ${formatBytes(d.totalBytes)}`)
              } else if (d.state === 'progressing' || d.state === 'paused') {
                metaParts.push(formatBytes(d.receivedBytes))
              } else {
                metaParts.push(formatBytes(d.totalBytes || d.receivedBytes))
              }
              if (d.state === 'progressing' && d.speedBps && d.speedBps > 0) {
                metaParts.push(`${formatBytes(d.speedBps)}/s`)
              }
              if (d.engine === 'segmented' || d.engine === 'browser' || !d.engine) {
                if (d.engine === 'segmented') {
                  const total = d.segments && d.segments > 0 ? d.segments : 1
                  if (total > 1) {
                    const active =
                      d.state === 'progressing' && typeof d.activeSegments === 'number'
                        ? Math.max(0, Math.min(total, d.activeSegments))
                        : 0
                    metaParts.push(
                      d.state === 'progressing'
                        ? `${active}/${total} segments`
                        : `${total} segments`
                    )
                  }
                }
              }
              return (
                <div key={d.id} className="rounded-xl px-2.5 py-2.5 hover:bg-white/[0.05] transition">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                        d.state === 'completed'
                          ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                          : d.state === 'progressing'
                            ? 'bg-sky-500/15 border-sky-400/25 text-sky-300'
                            : d.state === 'paused'
                              ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                              : handedOff
                                ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                                : 'bg-white/5 border-white/10 text-zinc-400'
                      }`}
                    >
                      {d.state === 'progressing' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : d.state === 'paused' ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                    </div>
                    <button
                      onClick={() => {
                        if (!handedOff) void run(() => window.lenore.openDownload(d.id))
                      }}
                      disabled={handedOff}
                      className={`min-w-0 flex-1 text-left ${handedOff ? 'cursor-default' : ''}`}
                      title={handedOff ? d.filename : d.path || d.filename}
                    >
                      <div className="text-xs font-medium text-zinc-100 truncate">{d.filename}</div>
                      <div className="text-[11px] text-zinc-500 truncate">
                        {metaParts.join(' · ')}
                        {d.state !== 'progressing' && d.state !== 'paused' && (
                          <>
                            {' '}
                            ·{' '}
                            {new Date(d.startedAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </>
                        )}
                      </div>
                      <div className="text-[10.5px] text-zinc-600 truncate" data-download-engine={d.engine || 'browser'}>
                        {downloadEngineLabel(d)}
                      </div>
                      {d.state === 'interrupted' && d.error && (
                        <div className="text-[10.5px] text-rose-300/90 truncate" title={d.error}>
                          {d.error}
                        </div>
                      )}
                      {d.state === 'interrupted' && (d.ytDlpVersion || d.failedFormat) && (
                        <div
                          className="text-[10px] text-zinc-500 truncate"
                          data-download-diagnostics={d.id}
                        >
                          {[
                            d.ytDlpVersion
                              ? `yt-dlp --version ${d.ytDlpVersion}`
                              : 'yt-dlp --version unknown',
                            d.failedFormat ? `failed format: ${d.failedFormat}` : ''
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      {canPause && (
                        <button
                          onClick={() => void run(() => window.lenore.pauseDownload(d.id))}
                          title="Pause"
                          aria-label={`Pause ${d.filename}`}
                          data-download-action="pause"
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
                        >
                          <Pause className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canResume && (
                        <button
                          onClick={() => void run(() => window.lenore.resumeDownload(d.id))}
                          title="Resume"
                          aria-label={`Resume ${d.filename}`}
                          data-download-action="resume"
                          className="p-1.5 rounded-lg text-emerald-300 hover:text-emerald-200 hover:bg-emerald-500/15 transition"
                        >
                          <Play className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canRetry && (
                        <button
                          onClick={() => void run(() => window.lenore.retryDownload(d.id))}
                          title="Retry"
                          aria-label={`Retry ${d.filename}`}
                          data-download-action="retry"
                          className="p-1.5 rounded-lg text-amber-300 hover:text-amber-200 hover:bg-amber-500/15 transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {d.state === 'completed' && (
                        <button
                          onClick={() => void run(() => window.lenore.showDownloadInFolder(d.id))}
                          title="Show in folder"
                          aria-label="Show in folder"
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {handedOff && (
                        <button
                          onClick={() =>
                            void run(() => window.lenore.downloadInLenoreInstead(d.id))
                          }
                          title="Download this file in Lenore instead of the external download manager"
                          data-download-action="download-in-lenore"
                          data-download-id={d.id}
                          className="px-2 py-1 rounded-lg text-[10.5px] font-medium bg-white/[0.06] text-amber-200 hover:bg-amber-500/15 hover:text-amber-100 border border-amber-400/20 transition whitespace-nowrap"
                        >
                          Download in Lenore instead
                        </button>
                      )}
                      <button
                        onClick={() => void run(() => window.lenore.removeDownload(d.id))}
                        title="Remove from list"
                        aria-label="Remove from list"
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-300 hover:bg-rose-500/15 transition"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {(d.state === 'progressing' || d.state === 'paused') && (
                    <div className="mt-2 ml-11 h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-200 ${
                          d.state === 'paused' ? 'bg-amber-400/70' : 'bg-emerald-400/80'
                        }`}
                        style={{ width: d.totalBytes > 0 ? `${pct}%` : '35%' }}
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </Card>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between mb-2 px-0.5">
          <SectionHeading
            title={`Detected media (${mediaStreams.length})`}
            subtitle="HLS, DASH and direct video/audio responses seen in the active Space. Nothing is decrypted; DRM-protected streams are not supported."
          />
          {mediaStreams.length > 0 && (
            <button
              onClick={() => void run(() => window.lenore.clearMediaStreams())}
              className="text-[11px] text-zinc-400 hover:text-rose-300 transition shrink-0"
              title="Clear detected streams for the active Space"
            >
              Clear
            </button>
          )}
        </div>

        {mediaStreams.length === 0 ? (
          <Card className="px-3 py-3 text-[11.5px] text-zinc-500">
            No media streams detected yet. Play a video or open a stream page in the active Space and
            HLS playlists, DASH manifests and direct video/audio files will show up here.
          </Card>
        ) : (
          <Card className="p-1" data-media-streams={mediaStreams.length}>
            {mediaStreams.map((s) => (
              <div
                key={s.id}
                className="rounded-xl px-2.5 py-2 hover:bg-white/[0.05] transition"
                data-media-stream-kind={s.kind}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                      s.kind === 'audio'
                        ? 'bg-violet-500/15 border-violet-400/25 text-violet-300'
                        : s.kind === 'video'
                          ? 'bg-sky-500/15 border-sky-400/25 text-sky-300'
                          : 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                    }`}
                  >
                    {s.kind === 'audio' ? (
                      <Music className="w-4 h-4" />
                    ) : s.kind === 'video' ? (
                      <Film className="w-4 h-4" />
                    ) : (
                      <Radio className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[9.5px] font-semibold uppercase tracking-wide text-zinc-300 shrink-0">
                        {streamKindLabel(s.kind)}
                      </span>
                      <span className="text-xs font-medium text-zinc-100 truncate" title={s.url}>
                        {streamDisplayName(s)}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 truncate">
                      {s.pageTitle || s.pageUrl || 'Unknown page'}
                      {s.totalBytes > 0 ? ` · ${formatBytes(s.totalBytes)}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => void copyStreamUrl(s)}
                      title="Copy URL"
                      aria-label={`Copy URL for ${streamDisplayName(s)}`}
                      data-media-action="copy"
                      className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-zinc-300 hover:text-white hover:bg-white/10 transition"
                    >
                      {copiedId === s.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === s.id ? 'Copied' : 'Copy URL'}
                    </button>
                    <button
                      onClick={() => void run(() => window.lenore.downloadMediaStream(s.id))}
                      title={
                        s.kind === 'hls' || s.kind === 'dash'
                          ? tools?.ytDlp
                            ? 'Download with yt-dlp'
                            : tools?.ffmpeg
                              ? 'Remux with ffmpeg'
                              : 'Save the playlist/manifest file'
                          : 'Download'
                      }
                      aria-label={`Download ${streamDisplayName(s)}`}
                      data-media-action="download"
                      className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] text-emerald-200 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/20 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </Card>
        )}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Archive
// ---------------------------------------------------------------------------

const ArchiveSection: React.FC<{ snapshot: AppViewSnapshot }> = ({ snapshot }) => {
  const { archivedTabs, settings } = snapshot
  const [confirmingClear, setConfirmingClear] = useState(false)
  if (archivedTabs.length === 0) {
    return (
      <EmptyState
        icon={<Archive className="w-7 h-7" />}
        title="No archived tabs yet"
        hint={`Today Tabs automatically archive here after ${settings.autoArchiveHours} hours. Restore any of them to bring it back as a Today Tab.`}
      />
    )
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-zinc-400">
          {archivedTabs.length} archived {archivedTabs.length === 1 ? 'tab' : 'tabs'}
        </span>
        {confirmingClear ? (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-300">
              Delete all {archivedTabs.length} archived tabs?
            </span>
            <button
              onClick={() => {
                setConfirmingClear(false)
                void window.lenore.clearArchivedTabs()
              }}
              className="px-2.5 py-1.5 rounded-lg bg-rose-500/30 hover:bg-rose-500/45 border border-rose-400/30 text-xs font-medium text-rose-100 transition"
            >
              Delete all
            </button>
            <button
              onClick={() => setConfirmingClear(false)}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            onClick={() => setConfirmingClear(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/25 text-xs font-medium text-rose-100 transition shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" /> Delete all
          </button>
        )}
      </div>
      <div className="space-y-2">
        {archivedTabs.map((item) => (
          <Card key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <Favicon favicon={item.favicon} />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium truncate">{item.title}</div>
              <div className="text-[11px] text-zinc-400 truncate">{item.url}</div>
            </div>
            <span className="text-[10px] text-zinc-500 shrink-0 hidden sm:inline">
              {new Date(item.archivedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
            </span>
            <button
              onClick={() => void window.lenore.restoreArchivedTab(item.id)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-xs transition shrink-0"
            >
              <RotateCcw className="w-3 h-3" /> Restore
            </button>
            <button
              onClick={() => void window.lenore.deleteArchivedTab(item.id)}
              title="Delete archived tab"
              aria-label={`Delete ${item.title || item.url}`}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/20 text-xs text-rose-100 transition shrink-0"
            >
              <Trash2 className="w-3 h-3" /> Delete
            </button>
          </Card>
        ))}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

const AboutSection: React.FC<{
  snapshot: AppViewSnapshot
  settings: BrowserSettings
  onReplaySetup?: () => void
}> = ({ snapshot, settings, onReplaySetup }) => {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [pendingUpdateAction, setPendingUpdateAction] = useState<'download' | 'install' | null>(null)
  const [updateError, setUpdateError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    window.lenore
      .getAppInfo()
      .then((i) => {
        if (!cancelled) setInfo(i)
      })
      .catch(() => {
        // ignore; rows simply stay blank
      })
    return () => {
      cancelled = true
    }
  }, [])
  useEffect(() => {
    let cancelled = false
    window.lenore
      .getUpdateStatus()
      .then((status) => {
        if (!cancelled) setUpdateStatus(status)
      })
      .catch(() => {
        // Updates section simply stays in its initial state.
      })
    const unsubscribe = window.lenore.onUpdateStatus((status) => {
      if (cancelled) return
      setUpdateStatus(status)
      setUpdateError(null)
      if (status.state !== 'checking') setCheckingUpdate(false)
      if (status.state !== 'checking' && status.state !== 'available') {
        setPendingUpdateAction(null)
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])
  const updateFailureMessage = (error: unknown, fallback: string): string => {
    const message =
      error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: unknown }).message ?? '').trim()
        : ''
    return message || fallback
  }
  const checkForUpdates = (): void => {
    setUpdateError(null)
    setCheckingUpdate(true)
    window.lenore
      .checkForUpdates()
      .then((status) => {
        setUpdateStatus(status)
        setCheckingUpdate(false)
      })
      .catch((error) => {
        setCheckingUpdate(false)
        setUpdateError(updateFailureMessage(error, 'Could not check for updates.'))
      })
  }
  const downloadUpdate = (): void => {
    setUpdateError(null)
    setPendingUpdateAction('download')
    window.lenore
      .downloadUpdate()
      .then((status) => {
        setUpdateStatus(status)
        setPendingUpdateAction(null)
      })
      .catch((error) => {
        setPendingUpdateAction(null)
        setUpdateError(updateFailureMessage(error, 'Could not download the update.'))
      })
  }
  const installUpdate = (): void => {
    setUpdateError(null)
    setPendingUpdateAction('install')
    window.lenore
      .installUpdate()
      .then((status) => {
        setUpdateStatus(status)
        setPendingUpdateAction(null)
      })
      .catch((error) => {
        setPendingUpdateAction(null)
        setUpdateError(updateFailureMessage(error, 'Could not start the installer.'))
      })
  }
  const openRelease = (url: string): void => {
    setUpdateError(null)
    window.lenore.openUpdateRelease(url).catch((error) => {
      setUpdateError(updateFailureMessage(error, 'Could not open the release page.'))
    })
  }
  const updateState = updateStatus?.state
  const isChecking = checkingUpdate || updateState === 'checking'
  const isDownloading = updateState === 'downloading'
  const isAvailable = updateState === 'available'
  const isReady = updateState === 'ready'
  const checkDisabled =
    isChecking || isDownloading || isReady || updateState === 'disabled' || pendingUpdateAction !== null

  const rows: { label: string; value: string; tag?: boolean }[] = info
    ? [
        { label: 'Lenore Browser', value: `v${info.version}` },
        { label: 'Electron', value: info.electron },
        { label: 'Chromium', value: info.chrome },
        { label: 'Node.js', value: info.node },
        { label: 'Build', value: info.isPackaged ? 'Installed build' : 'Development build' },
        { label: 'Default browser', value: info.isDefaultBrowser ? 'Yes' : 'No', tag: true },
        { label: 'Spaces', value: String(snapshot.spaces.length) }
      ]
    : []

  return (
    <div className="st-about" data-about-page>
      {/* Branded hero card: glowing gradient icon, title + copy, faint flame
          watermark bleeding off the top-right corner (clipped by the card). */}
      <section className="st-hero" aria-label="Lenore Browser">
        <img
          className="st-hero-watermark"
          src={watermarkUrl}
          alt=""
          aria-hidden="true"
          draggable={false}
        />
        <span className="st-hero-icon" aria-hidden="true">
          <img src={watermarkUrl} alt="" draggable={false} />
        </span>
        <div className="st-hero-text">
          <div className="st-hero-title">Lenore Browser</div>
          <p className="st-hero-desc">Surf in Style</p>
        </div>
      </section>

      <section className="st-section" data-about-section="version">
        <SectionHeading title="Version" />
        <Card className="st-list">
          {rows.length === 0 ? (
            <div className="st-row st-row--empty">Reading app info…</div>
          ) : (
            rows.map((row) => (
              <div key={row.label} className="st-row">
                <span className="st-row-label">{row.label}</span>
                {row.tag ? (
                  <span className="st-value-tag">{row.value}</span>
                ) : (
                  <span className="st-row-value">{row.value}</span>
                )}
              </div>
            ))
          )}
        </Card>
      </section>

      <section className="st-section" data-about-section="updates">
        <SectionHeading title="Updates" />
        <Card className="st-list">
          <div className="st-row st-row--setup">
            <span className="st-row-label st-row-label--setup">
              <span className="st-row-title">Automatic update checks</span>
              <span className="st-row-hint">
                Lenore checks GitHub Releases for new versions and lets you download them in-app,
                then restart to install. Updates never install without your action. Portable builds
                skip update checks.
              </span>
            </span>
            <Toggle
              checked={settings.updateChecksEnabled !== false}
              onChange={(v) => window.lenore.updateSettings({ updateChecksEnabled: v })}
              label="Automatically check for updates"
            />
          </div>
          <div className="st-row st-row--setup">
            <span className="st-row-label st-row-label--setup">
              <span className="st-row-title">Status</span>
              <span className="st-row-hint" data-update-status>
                {updateError || describeUpdateStatus(updateStatus)}
              </span>
            </span>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {isAvailable && updateStatus?.releaseUrl && (
                <button
                  type="button"
                  className="st-action-btn"
                  data-open-update-release
                  onClick={() => openRelease(updateStatus.releaseUrl as string)}
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  View release
                </button>
              )}
              {isAvailable && (
                <button
                  type="button"
                  className="st-action-btn"
                  data-download-update
                  disabled={pendingUpdateAction === 'download'}
                  onClick={downloadUpdate}
                >
                  {pendingUpdateAction === 'download' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Download
                </button>
              )}
              {isReady && (
                <button
                  type="button"
                  className="st-action-btn"
                  data-install-update
                  disabled={pendingUpdateAction === 'install'}
                  onClick={installUpdate}
                >
                  {pendingUpdateAction === 'install' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  {'Restart & Install'}
                </button>
              )}
              <button
                type="button"
                className="st-action-btn"
                data-check-updates
                disabled={checkDisabled}
                onClick={checkForUpdates}
              >
                {isChecking ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {isChecking ? 'Checking...' : 'Check for updates'}
              </button>
            </div>
          </div>
        </Card>
      </section>

      <section className="st-section" data-about-section="setup">
        <SectionHeading title="Setup" />
        <Card className="st-list">
          <div className="st-row st-row--setup">
            <span className="st-row-label st-row-label--setup">
              <span className="st-row-title">First-run setup wizard</span>
              <span className="st-row-hint">
                Replay the welcome, browser import, Shields/DRM defaults and theme quick-pick. Your
                bookmarks, Spaces and other settings are kept.
              </span>
            </span>
            <button
              type="button"
              className="st-action-btn"
              data-replay-onboarding
              disabled={!onReplaySetup}
              onClick={() => onReplaySetup?.()}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Replay setup wizard
            </button>
          </div>
        </Card>
      </section>

      <figure className="st-card st-quote" data-about-quote>
        <blockquote className="st-quote-text">
          <p>“...the rare and radiant maiden whom the angels name Lenore.”</p>
        </blockquote>
        <figcaption className="st-quote-cite">
          — <cite>Edgar Allan Poe</cite>
        </figcaption>
      </figure>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Keyboard Shortcuts (shared registry in shared/shortcutRegistry.ts)
// ---------------------------------------------------------------------------

const KeyboardShortcutsSection: React.FC<{ settings: BrowserSettings }> = ({ settings }) => {
  const preset = normalizeShortcutPreset(settings.shortcutPreset)
  const overrides = useMemo(
    () => normalizeShortcutOverrides(settings.shortcutOverrides),
    [settings.shortcutOverrides]
  )
  const linkModifiers = effectiveLinkModifiers(settings)
  const sharedLinkModifier = linkModifierConflict(settings)
  const [query, setQuery] = useState('')
  const [recordingId, setRecordingId] = useState<string | null>(null)
  const [recordingHint, setRecordingHint] = useState<string | null>(null)
  const [pendingConflict, setPendingConflict] = useState<{
    actionId: string
    combo: string
    conflict: ConflictInfo
  } | null>(null)

  const conflicts = useMemo(() => findAllConflicts(preset, overrides), [preset, overrides])
  const altGrWarnings = useMemo(() => getAltGrWarnings(preset, overrides), [preset, overrides])
  const activePreset = SHORTCUT_PRESETS.find((item) => item.id === preset) ?? SHORTCUT_PRESETS[0]

  // Arm / disarm the shell shortcut pass-through while the recorder is open so
  // the chord reaches this renderer instead of firing a browser action. The
  // flag itself is transient in main and never persisted or broadcast.
  useEffect(() => {
    setShortcutRecordingFlag(recordingId !== null)
  }, [recordingId])
  useEffect(
    () => () => {
      setShortcutRecordingFlag(false)
    },
    []
  )

  useEffect(() => {
    if (!recordingId) return
    const activeRecorder = recordingId
    const cancel = (): void => {
      setRecordingId(null)
      setRecordingHint(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      const key = event.key || ''
      const noModifiers = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
      if (key === 'Escape' && noModifiers) {
        cancel()
        return
      }
      if ((key === 'Backspace' || key === 'Delete') && noModifiers) {
        setPendingConflict(null)
        setRecordingHint(null)
        setRecordingId(null)
        window.lenore.updateSettings({
          shortcutOverrides: { ...overrides, [activeRecorder]: [] }
        })
        return
      }
      const combo = comboFromInput({
        key,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        alt: event.altKey,
        shift: event.shiftKey
      })
      // Modifier-only presses: keep listening without complaining.
      if (!combo) return
      if (!isRecordableCombo(combo)) {
        setRecordingHint(
          'Add Ctrl or Alt (or use a function key) so the shortcut does not steal normal typing.'
        )
        return
      }
      const conflict = findConflictForCombo(combo, activeRecorder, preset, overrides)
      if (conflict) {
        setPendingConflict({ actionId: activeRecorder, combo, conflict })
        setRecordingId(null)
        setRecordingHint(null)
        return
      }
      setPendingConflict(null)
      setRecordingHint(null)
      setRecordingId(null)
      window.lenore.updateSettings({
        shortcutOverrides: { ...overrides, [activeRecorder]: [combo] }
      })
    }
    // Clicking anywhere else (search box, preset, select, another row) stops
    // recording first so typing or native controls work normally.
    const onMouseDown = (event: MouseEvent): void => {
      const target = event.target as Element | null
      const recorder = target?.closest?.('[data-shortcut-recorder]')
      if (recorder?.getAttribute('data-shortcut-recorder') === activeRecorder) return
      cancel()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseDown, true)
    }
  }, [recordingId, preset, overrides])

  const startRecording = (action: ShortcutActionDef): void => {
    if (!action.supported) return
    setPendingConflict(null)
    setRecordingHint(null)
    setRecordingId((prev) => (prev === action.id ? null : action.id))
  }

  const resetAction = (actionId: string): void => {
    const next = { ...overrides }
    delete next[actionId]
    window.lenore.updateSettings({ shortcutOverrides: next })
    if (recordingId === actionId) setRecordingId(null)
    setRecordingHint(null)
    setPendingConflict(null)
  }

  const swapConflict = (): void => {
    if (!pendingConflict) return
    const { actionId, combo, conflict } = pendingConflict
    const previous = getEffectiveCombos(actionId, preset, overrides)
    window.lenore.updateSettings({
      shortcutOverrides: {
        ...overrides,
        [actionId]: [combo],
        [conflict.actionId]: previous
      }
    })
    setPendingConflict(null)
    setRecordingHint(null)
  }

  const applyPreset = (next: ShortcutPresetId): void => {
    setRecordingId(null)
    setRecordingHint(null)
    setPendingConflict(null)
    window.lenore.updateSettings(presetPatch(next))
  }

  const resetAll = (): void => {
    setRecordingId(null)
    setRecordingHint(null)
    setPendingConflict(null)
    window.lenore.updateSettings({
      ...presetPatch(DEFAULT_SHORTCUT_PRESET),
      linkPeekModifier: DEFAULT_LINK_MODIFIERS.peek,
      linkSplitModifier: DEFAULT_LINK_MODIFIERS.split,
      linkPeekEnabled: true
    })
  }

  const trimmedQuery = query.trim().toLowerCase()
  const matchesQuery = (...parts: (string | undefined | null)[]): boolean =>
    !trimmedQuery || parts.some((part) => (part || '').toLowerCase().includes(trimmedQuery))

  const visibleCategories = SHORTCUT_CATEGORIES.filter((category) => category.id !== 'mouse')
    .map((category) => ({
      category,
      actions: SHORTCUT_ACTIONS.filter((action) => {
        if (action.category !== category.id) return false
        const combos = getEffectiveCombos(action.id, preset, overrides)
        return matchesQuery(
          action.label,
          action.description,
          action.id,
          category.label,
          combos.join(' ')
        )
      })
    }))
    .filter((entry) => entry.actions.length > 0)

  const showMouseCard = matchesQuery(
    'Link Click Modifiers',
    'mouse',
    'link',
    'click',
    ...LINK_MODIFIER_ACTION_DEFS.flatMap((def) => [def.label, def.description, def.id]),
    linkModifiers.peek,
    linkModifiers.split
  )

  const conflictingIds = new Set<string>()
  for (const conflict of conflicts) {
    for (const actionId of conflict.actionIds) conflictingIds.add(actionId)
  }

  return (
    <div className="st-shortcuts" data-shortcuts-page>
      <div className="st-shortcut-toolbar">
        <div className="st-shortcut-search">
          <Search className="st-shortcut-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search shortcuts…"
            aria-label="Search shortcuts"
            className="st-shortcut-search-input"
            data-shortcut-search
          />
          {query && (
            <button
              type="button"
              className="st-shortcut-search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              title="Clear search"
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>
        <button
          type="button"
          className="st-shortcut-btn"
          onClick={resetAll}
          data-shortcut-reset-all
        >
          <RotateCcw aria-hidden="true" />
          Reset All to Default
        </button>
      </div>

      <section className="st-section st-shortcut-preset-section">
        <SectionHeading title="Preset" subtitle={activePreset.description} />
        <div className="st-shortcut-preset-row" role="group" aria-label="Shortcut preset">
          {SHORTCUT_PRESETS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`st-shortcut-preset${
                item.id === preset ? ' st-shortcut-preset--active' : ''
              }`}
              aria-pressed={item.id === preset}
              onClick={() => applyPreset(item.id)}
              data-shortcut-preset={item.id}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

      <Card
        className={`st-shortcut-note${
          altGrWarnings.length > 0 ? ' st-shortcut-note--warn' : ''
        }`}
        data-shortcut-altgr-note
      >
        <TriangleAlert className="st-shortcut-note-icon" aria-hidden="true" />
        <div className="st-shortcut-note-body">
          <div className="st-shortcut-note-title">AltGr safety note</div>
          <div className="st-shortcut-note-text">
            On many keyboard layouts AltGr is reported as Ctrl+Alt, so{' '}
            <code>Ctrl+Alt+&lt;letter&gt;</code> shortcuts can fire while you type special
            characters.{' '}
            {altGrWarnings.length > 0
              ? `Active on ${altGrWarnings.length} shortcut${
                  altGrWarnings.length === 1 ? '' : 's'
                } (${altGrWarnings
                  .slice(0, 3)
                  .map((warning) => formatShortcutHint(warning.combo))
                  .join(', ')}${altGrWarnings.length > 3 ? ', …' : ''}). Remap or clear them below if that happens on your layout.`
              : 'None of your active shortcuts currently use Ctrl+Alt+<letter>.'}
          </div>
        </div>
      </Card>

      {pendingConflict && (
        <Card className="st-shortcut-alert" role="alert" data-shortcut-conflict-pending>
          <div className="st-shortcut-alert-main">
            <TriangleAlert className="st-shortcut-alert-icon" aria-hidden="true" />
            <div>
              <div className="st-shortcut-alert-title">
                <kbd className="st-kbd">
                  {formatShortcutHint(pendingConflict.combo)}
                </kbd>{' '}
                is already used by{' '}
                {pendingConflict.conflict.label}
              </div>
              <div className="st-shortcut-alert-text">
                Swap the two shortcuts, or cancel to keep the current binding.
              </div>
            </div>
          </div>
          <div className="st-shortcut-alert-actions">
            <button
              type="button"
              className="st-shortcut-btn st-shortcut-btn--primary"
              onClick={swapConflict}
              data-shortcut-conflict-swap
            >
              Swap
            </button>
            <button
              type="button"
              className="st-shortcut-btn"
              onClick={() => setPendingConflict(null)}
              data-shortcut-conflict-cancel
            >
              Cancel
            </button>
          </div>
        </Card>
      )}

      {conflicts.length > 0 && (
        <Card className="st-shortcut-alert" role="alert" data-shortcut-conflicts>
          <div className="st-shortcut-alert-main">
            <TriangleAlert className="st-shortcut-alert-icon" aria-hidden="true" />
            <div>
              <div className="st-shortcut-alert-title">Conflicting shortcuts</div>
              <div className="st-shortcut-alert-text">
                {conflicts.map((conflict) => (
                  <div key={conflict.combo}>
                    <kbd className="st-kbd">
                      {formatShortcutHint(conflict.combo)}
                    </kbd>{' '}
                    {conflict.actionIds.map((id) => SHORTCUT_LABELS.get(id) || id).join(' · ')}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      )}

      {visibleCategories.map(({ category, actions }) => (
        <section key={category.id} className="st-section" data-shortcut-category={category.id}>
          <SectionHeading title={category.label} />
          <Card className="st-list">
            {actions.map((action) => {
              const combos = getEffectiveCombos(action.id, preset, overrides)
              const overridden = hasOverride(overrides, action.id)
              const recording = recordingId === action.id
              const altGr = combos.some((combo) => isAltGrSensitiveCombo(combo))
              const conflicting = conflictingIds.has(action.id)
              return (
                <div
                  key={action.id}
                  className={`st-row st-shortcut-row${
                    recording ? ' st-shortcut-row--recording' : ''
                  }${action.supported ? '' : ' st-shortcut-row--unsupported'}`}
                  data-shortcut-action={action.id}
                >
                  <div className="st-shortcut-info">
                    <div className="st-shortcut-label-line">
                      <span className="st-row-label st-row-label--strong">{action.label}</span>
                      {!action.supported && (
                        <span className="st-shortcut-tag">Not available</span>
                      )}
                      {action.supported && overridden && (
                        <span className="st-shortcut-tag">Custom</span>
                      )}
                      {altGr && action.supported && (
                        <span
                          className="st-shortcut-tag st-shortcut-tag--warn"
                          title="On many layouts AltGr sends Ctrl+Alt, so this shortcut can fire while typing symbols."
                        >
                          <TriangleAlert aria-hidden="true" />
                          AltGr
                        </span>
                      )}
                      {conflicting && action.supported && (
                        <span className="st-shortcut-tag st-shortcut-tag--danger">Conflict</span>
                      )}
                    </div>
                    {action.description && (
                      <div className="st-shortcut-desc">{action.description}</div>
                    )}
                    {recording && (
                      <div
                        className={`st-shortcut-recording-hint${
                          recordingHint ? ' st-shortcut-recording-hint--error' : ''
                        }`}
                        aria-live="polite"
                      >
                        {recordingHint ||
                          'Press a shortcut. It saves automatically; Esc cancels, Backspace clears.'}
                      </div>
                    )}
                  </div>
                  <div className="st-shortcut-controls">
                    <button
                      type="button"
                      className={`st-shortcut-recorder${
                        recording ? ' st-shortcut-recorder--recording' : ''
                      }`}
                      onClick={() => startRecording(action)}
                      disabled={!action.supported}
                      aria-label={
                        action.supported
                          ? `Edit shortcut for ${action.label}`
                          : `${action.label} is not available in this build`
                      }
                      data-shortcut-recorder={action.id}
                    >
                      {recording ? (
                        <span className="st-shortcut-recorder-prompt">Press keys…</span>
                      ) : combos.length > 0 ? (
                        combos.map((combo) => (
                          <kbd key={combo} className="st-kbd">
                            {formatShortcutHint(combo)}
                          </kbd>
                        ))
                      ) : (
                        <span className="st-shortcut-unbound">
                          {action.supported ? 'Not assigned' : 'Not available'}
                        </span>
                      )}
                    </button>
                    {action.supported && overridden && (
                      <button
                        type="button"
                        className="st-shortcut-row-reset"
                        onClick={() => resetAction(action.id)}
                        title={`Reset ${action.label} to preset default`}
                        aria-label={`Reset ${action.label} to default`}
                        data-shortcut-reset={action.id}
                      >
                        <RotateCcw aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </Card>
        </section>
      ))}

      {showMouseCard && (
        <section className="st-section" data-shortcut-category="mouse">
          <SectionHeading
            title="Link Click Modifiers"
            subtitle="Hold a modifier while clicking a link in a page."
          />
          <Card className="st-list">
            {LINK_MODIFIER_ACTION_DEFS.map((def) => {
              const current = linkModifiers[def.id]
              return (
                <div key={def.id} className="st-row st-shortcut-row" data-link-modifier={def.id}>
                  <div className="st-shortcut-info">
                    <div className="st-shortcut-label-line">
                      <span className="st-row-label st-row-label--strong">{def.label}</span>
                      {sharedLinkModifier && current === sharedLinkModifier && (
                        <span className="st-shortcut-tag st-shortcut-tag--warn">
                          <TriangleAlert aria-hidden="true" />
                          Shared
                        </span>
                      )}
                    </div>
                    <div className="st-shortcut-desc">{def.description}</div>
                  </div>
                  <div className="st-shortcut-controls">
                    <select
                      aria-label={def.label}
                      value={current}
                      onChange={(event) =>
                        window.lenore.updateSettings({
                          [def.settingKey]: event.target.value as LinkClickModifier
                        })
                      }
                      className="st-shortcut-select"
                      data-link-modifier-select={def.id}
                    >
                      {LINK_MODIFIER_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )
            })}
            {sharedLinkModifier && (
              <div className="st-shortcut-inline-warning" role="alert" data-link-modifier-conflict>
                <TriangleAlert aria-hidden="true" />
                <span>
                  <strong>{sharedLinkModifier}</strong> is assigned to both{' '}
                  {LINK_MODIFIER_ACTION_DEFS.map((def) => def.label).join(' and ')}. Peek takes
                  priority until you pick a different modifier for one of them.
                </span>
              </div>
            )}
          </Card>
        </section>
      )}

      {visibleCategories.length === 0 && !showMouseCard && (
        <div className="st-shortcut-empty">No shortcuts match “{query.trim()}”.</div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Settings shell
// ---------------------------------------------------------------------------
// The shell backdrop (obsidian base + theme-hued glows) lives in
// `themeBackdrop.ts` and is shared with the Theme Studio, so both full-screen
// menus keep the exact same shade depth for every theme.

export const SettingsModal: React.FC<SettingsModalProps> = ({
  snapshot,
  initialTab = 'general',
  onClose,
  onOpenThemeStudio,
  onToast,
  onReplaySetup
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const { settings, stats } = snapshot

  const rawActiveSpace = useMemo(
    () => snapshot.spaces.find((s) => s.id === snapshot.activeSpaceId) || snapshot.spaces[0],
    [snapshot.spaces, snapshot.activeSpaceId]
  )
  // The drawn theme follows the homepage wallpaper palette when one is set
  // (unless manually overridden), so Settings shows the same colors as chrome.
  const activeSpace = useMemo(() => {
    if (!rawActiveSpace) return rawActiveSpace
    const drawn = themeWithWallpaper(rawActiveSpace.theme, snapshot.settings.homeWallpaper ?? null)
    return drawn === rawActiveSpace.theme ? rawActiveSpace : { ...rawActiveSpace, theme: drawn }
  }, [rawActiveSpace, snapshot.settings.homeWallpaper])
  const activeTab = useMemo(
    () => snapshot.tabs.find((t) => t.id === snapshot.activeTabId) || null,
    [snapshot.tabs, snapshot.activeTabId]
  )
  // Accent chrome (selected nav, buttons, toggles, focus rings) follows the
  // active space's drawn theme instead of a fixed emerald.
  const accent = useMemo(
    () => getThemeAccent(activeSpace?.theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSpace?.theme?.accent, activeSpace?.theme?.colors?.join('|')]
  )
  // Dark obsidian settings backdrop with its two glow families re-hued from
  // the active theme (same geometry, alphas and shade depth as the original).
  const settingsBackdrop = useMemo(() => themeBackdropFor(activeSpace?.theme), [activeSpace?.theme])

  const navGroups: { label: string; items: NavItem[] }[] = [
    {
      label: 'Browser',
      items: [
        {
          id: 'appearance',
          label: 'Appearance',
          icon: <Palette className="w-4 h-4" />
        },
        {
          id: 'general',
          label: 'Search & startup',
          icon: <Search className="w-4 h-4" />
        },
        {
          id: 'shortcuts',
          label: 'Keyboard Shortcuts',
          icon: <Keyboard className="w-4 h-4" />
        },
        {
          id: 'privacy',
          label: 'Privacy & security',
          icon: <Shield className="w-4 h-4" />
        },
        {
          id: 'passwords',
          label: 'Passwords & autofill',
          icon: <KeyRound className="w-4 h-4" />
        },
        {
          id: 'processes',
          label: 'Performance',
          icon: <Cpu className="w-4 h-4" />
        },
        {
          id: 'downloads',
          label: 'Downloads',
          icon: <Download className="w-4 h-4" />,
          count: snapshot.downloads.length
        }
      ]
    },
    {
      label: 'Content',
      items: [
        {
          id: 'extensions',
          label: 'Extensions',
          icon: <Puzzle className="w-4 h-4" />
        },
        {
          id: 'history',
          label: 'History',
          icon: <HistoryIcon className="w-4 h-4" />,
          count: snapshot.history.length
        },
        {
          id: 'bookmarks',
          label: 'Bookmarks',
          icon: <BookmarkIcon className="w-4 h-4" />,
          count: snapshot.bookmarks.length
        },
        {
          id: 'archive',
          label: 'Archive',
          icon: <Archive className="w-4 h-4" />,
          count: snapshot.archivedTabs.length
        }
      ]
    },
    {
      label: 'System',
      items: [{ id: 'about', label: 'About', icon: <Info className="w-4 h-4" /> }]
    }
  ]

  const META: Record<SettingsTab, { title: string; subtitle: string }> = {
    appearance: {
      title: 'Appearance',
      subtitle: 'Theme, tabs and sidebar for this Space'
    },
    general: {
      title: 'Search & startup',
      subtitle: 'Search engine, what opens on launch, and external links'
    },
    shortcuts: {
      title: 'Keyboard Shortcuts',
      subtitle: 'Presets, per-action remapping and link-click modifiers'
    },
    privacy: {
      title: 'Privacy & security',
      subtitle: 'uBlock Origin, tracking protection and browsing data'
    },
    passwords: {
      title: 'Passwords & autofill',
      subtitle: 'Local vault, saved logins, autofill never-save sites and CSV cleanup'
    },
    processes: {
      title: 'Performance',
      subtitle: 'Hibernate background tabs and keep memory low'
    },
    downloads: {
      title: 'Downloads',
      subtitle: 'Where files are saved and your download history'
    },
    extensions: {
      title: 'Extensions',
      subtitle: 'Chrome Web Store, Developer mode and installed extensions'
    },
    history: {
      title: 'History',
      subtitle: 'Pages you have visited, grouped by day'
    },
    bookmarks: {
      title: 'Bookmarks',
      subtitle: 'Save, edit and open pages you want to keep'
    },
    archive: {
      title: 'Archive',
      subtitle: `Today Tabs auto-archived after ${settings.autoArchiveHours} hours`
    },
    about: {
      title: 'About Lenore',
      subtitle: 'Version, engine and build info'
    }
  }

  const meta = META[tab]

  return (
    <div
      data-settings-accent={accent.accent}
      style={{ ...(accent.cssVars as React.CSSProperties), background: settingsBackdrop }}
      className="st-shell"
      data-settings-shell
    >
      {/* Left category sidebar */}
      <aside className="st-side">
        <div className="st-side-head drag-region">
          <span className="st-brand-badge no-drag" aria-hidden="true">
            <img src={watermarkUrl} alt="" draggable={false} />
          </span>
          <div className="st-side-title">
            <div className="st-side-name">Settings / Personal</div>
            <div className="st-side-sub">Lenore Settings</div>
          </div>
        </div>

        <nav className="st-nav" aria-label="Settings categories">
          {navGroups.map((group) => (
            <div key={group.label} className="st-nav-group">
              <div className="st-nav-heading">{group.label}</div>
              {group.items.map((item) => {
                const active = tab === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    aria-current={active ? 'page' : undefined}
                    data-settings-tab={item.id}
                    className="st-nav-item"
                  >
                    <span className="st-nav-icon">{item.icon}</span>
                    <span className="st-nav-label">{item.label}</span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="st-nav-badge">{item.count}</span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>

        <div className="st-side-foot" data-settings-footer>
          <span>Lenore Browser</span>
          <span className="st-side-foot-dot" aria-hidden="true">
            ·
          </span>
          <span>{stats.blockedRequests} blocked</span>
        </div>
      </aside>

      {/* Content */}
      <main className="st-main">
        <header className="st-head drag-region">
          <div className="st-head-text">
            <h1 className="st-head-title">{meta.title}</h1>
            <p className="st-head-sub">{meta.subtitle}</p>
          </div>
          <div className="st-head-actions no-drag">
            <button
              type="button"
              onClick={onClose}
              data-settings-close
              className="st-back"
              title="Back to browsing (Esc)"
            >
              <ArrowLeft aria-hidden="true" />
              <span>Back to browser</span>
            </button>
            <span className="st-head-sep" aria-hidden="true" />
            <button
              type="button"
              onClick={() => window.lenore.windowAction('minimize')}
              data-settings-win="minimize"
              className="st-winbtn"
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minimize2 aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => window.lenore.windowAction('maximize')}
              data-settings-win="maximize"
              className="st-winbtn"
              title="Maximize / restore"
              aria-label="Maximize or restore window"
            >
              <Maximize2 aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => window.lenore.windowAction('close')}
              data-settings-win="close"
              className="st-winbtn st-winbtn--close"
              title="Close window"
              aria-label="Close window"
            >
              <X aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="st-body" data-settings-content>
          <div className="st-content">
            {tab === 'appearance' && activeSpace && (
              <AppearanceSection
                snapshot={snapshot}
                activeSpace={activeSpace}
                settings={settings}
                onOpenThemeStudio={onOpenThemeStudio}
              />
            )}
            {tab === 'general' && <GeneralSection settings={settings} activeTab={activeTab} />}
            {tab === 'shortcuts' && <KeyboardShortcutsSection settings={settings} />}
            {tab === 'privacy' && <PrivacySection snapshot={snapshot} onClose={onClose} />}
            {tab === 'passwords' && (
              <div className="space-y-3" data-settings-passwords>
                <Card className="overflow-hidden">
                  <PasswordsSheet embedded onClose={onClose} onToast={onToast} />
                </Card>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Autofill offers saved logins on HTTPS sign-in fields while the vault is unlocked.
                  Sites you chose &quot;Never&quot; for appear in the never-save list above so you can
                  allow them again. Logins are only entered on the exact saved HTTPS site.
                </p>
              </div>
            )}
            {tab === 'processes' && <PerformanceSection snapshot={snapshot} />}
            {tab === 'downloads' && <DownloadsSection snapshot={snapshot} />}
            {tab === 'extensions' && (
              <ExtensionsPanel
                developerMode={Boolean(settings.developerMode)}
                spaceId={activeSpace?.id || snapshot.activeSpaceId}
                spaceName={activeSpace?.name || 'this Space'}
                pinnedExtensions={activeSpace?.pinnedExtensionIds || []}
                onCloseModal={onClose}
              />
            )}
            {tab === 'history' && <HistorySection snapshot={snapshot} onClose={onClose} />}
            {tab === 'bookmarks' && (
              <BookmarksSection snapshot={snapshot} activeTab={activeTab} onClose={onClose} />
            )}
            {tab === 'archive' && <ArchiveSection snapshot={snapshot} />}
            {tab === 'about' && (
              <AboutSection
                snapshot={snapshot}
                settings={settings}
                onReplaySetup={onReplaySetup}
              />
            )}
          </div>
        </div>
      </main>
    </div>
  )
}
