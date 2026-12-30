/**
 * In-app auto-update status and payload validation.
 *
 * The main-process service uses electron-updater (GitHub Releases provider)
 * to check for, download and install updates. This module holds only pure
 * logic: version comparison, portable/development disable rules, status
 * construction, error/progress normalization and IPC payload validation.
 * Keeping it Electron-free makes every state transition unit-testable.
 */

export const UPDATE_OWNER = 'Hamter0130'
export const UPDATE_REPO = 'Lenore'
export const UPDATE_RELEASES_PAGE_URL = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases`
export const UPDATE_RELEASE_TAG_URL_PREFIX = `https://github.com/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tag/`

export type UpdateDisabledReason = 'development' | 'portable'

export type UpdateState =
  | 'idle'
  | 'disabled'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error'

export interface UpdateStatus {
  state: UpdateState
  currentVersion: string
  /** Always the public repository releases page (safe to show as a link). */
  releasePageUrl: string
  disabledReason?: UpdateDisabledReason
  latestVersion?: string
  releaseTag?: string
  releaseUrl?: string
  releaseName?: string
  checkedAt?: number
  /** Download progress, 0-100, while state is "downloading". */
  progress?: number
  message?: string
}

export interface ParsedVersion {
  major: number
  minor: number
  patch: number
  prerelease: (string | number)[]
}

const VERSION_RE = /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const RELEASE_TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/
const MAX_ERROR_MESSAGE_LENGTH = 400

/** Parse a semver-like release/version string (leading "v" allowed). */
export function parseVersion(raw: unknown): ParsedVersion | null {
  if (typeof raw !== 'string') return null
  const match = VERSION_RE.exec(raw.trim())
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return null
  }
  const prerelease: (string | number)[] = []
  if (match[4] !== undefined) {
    for (const id of match[4].split('.')) {
      if (!id) return null
      if (/^\d+$/.test(id)) {
        const n = Number(id)
        if (!Number.isSafeInteger(n)) return null
        prerelease.push(n)
      } else {
        prerelease.push(id)
      }
    }
  }
  return { major, minor, patch, prerelease }
}

function compareParsedVersions(a: ParsedVersion, b: ParsedVersion): number {
  if (a.major !== b.major) return a.major > b.major ? 1 : -1
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1
  const ap = a.prerelease
  const bp = b.prerelease
  if (ap.length === 0 && bp.length === 0) return 0
  // A release without a prerelease suffix outranks any prerelease of it.
  if (ap.length === 0) return 1
  if (bp.length === 0) return -1
  const len = Math.max(ap.length, bp.length)
  for (let i = 0; i < len; i++) {
    const x = ap[i]
    const y = bp[i]
    if (x === undefined && y === undefined) return 0
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (typeof x === 'number' && typeof y === 'number') {
      if (x !== y) return x > y ? 1 : -1
      continue
    }
    // Numeric identifiers always have lower precedence than alphanumeric ones.
    if (typeof x === 'number') return -1
    if (typeof y === 'number') return 1
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/** Compare two version strings. Returns -1, 0 or 1; null if either is invalid. */
export function compareVersions(a: unknown, b: unknown): number | null {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return null
  return compareParsedVersions(pa, pb)
}

/** True only when `latest` is a valid version strictly newer than `current`. */
export function isNewerVersion(latest: unknown, current: unknown): boolean {
  const comparison = compareVersions(latest, current)
  return comparison !== null && comparison > 0
}

/** Canonical display version (no leading "v", build metadata dropped). */
export function formatVersion(version: ParsedVersion): string {
  const base = `${version.major}.${version.minor}.${version.patch}`
  return version.prerelease.length
    ? `${base}-${version.prerelease.join('.')}`
    : base
}

/** Normalize an electron-updater version string, or null when malformed. */
export function normalizeUpdateVersion(raw: unknown): string | null {
  const parsed = parseVersion(raw)
  return parsed ? formatVersion(parsed) : null
}

/**
 * electron-builder's Windows portable target exports PORTABLE_EXECUTABLE_DIR
 * (and PORTABLE_EXECUTABLE_FILE) to the app at runtime. The NSIS-installed
 * build never sets them, so their presence is a reliable portable signal.
 */
export function isPortableBuild(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform
): boolean {
  if (platform !== 'win32') return false
  const dir = env.PORTABLE_EXECUTABLE_DIR
  const file = env.PORTABLE_EXECUTABLE_FILE
  return (
    (typeof dir === 'string' && dir.trim() !== '') ||
    (typeof file === 'string' && file.trim() !== '')
  )
}

export type UpdateSupport =
  | { enabled: true }
  | { enabled: false; reason: UpdateDisabledReason }

/**
 * In-app auto-updates are enabled only for packaged, non-portable builds.
 * Development runs and Windows portable builds are disabled cleanly (the
 * updater is never configured or called, so no network request is made).
 */
export function resolveUpdateSupport(options: {
  isPackaged: boolean
  platform?: string
  env?: Record<string, string | undefined>
}): UpdateSupport {
  if (!options.isPackaged) return { enabled: false, reason: 'development' }
  if (isPortableBuild(options.env ?? process.env, options.platform ?? process.platform)) {
    return { enabled: false, reason: 'portable' }
  }
  return { enabled: true }
}

/** Build and validate the canonical release-tag URL for one of our tags. */
export function releaseUrlForTag(rawTag: unknown): string | null {
  if (typeof rawTag !== 'string') return null
  const tag = rawTag.trim()
  if (!RELEASE_TAG_RE.test(tag)) return null
  return `${UPDATE_RELEASE_TAG_URL_PREFIX}${encodeURIComponent(tag)}`
}

/**
 * Accept only HTTPS links to Lenore's own GitHub release-tag pages. Returns
 * the canonical URL, or null for anything else (other hosts/repos, http,
 * credentials, query strings, fragments, crafted paths).
 */
export function normalizeUpdateReleaseUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return null
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'github.com' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return null
  }
  const prefix = `/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tag/`
  if (!parsed.pathname.startsWith(prefix)) return null
  const encodedTag = parsed.pathname.slice(prefix.length)
  if (!encodedTag || encodedTag.includes('/')) return null
  let tag: string
  try {
    tag = decodeURIComponent(encodedTag)
  } catch {
    return null
  }
  if (!RELEASE_TAG_RE.test(tag)) return null
  return releaseUrlForTag(tag)
}

export function idleUpdateStatus(currentVersion: string): UpdateStatus {
  return {
    state: 'idle',
    currentVersion,
    releasePageUrl: UPDATE_RELEASES_PAGE_URL
  }
}

export function disabledUpdateStatus(
  currentVersion: string,
  reason: UpdateDisabledReason
): UpdateStatus {
  return {
    state: 'disabled',
    currentVersion,
    releasePageUrl: UPDATE_RELEASES_PAGE_URL,
    disabledReason: reason
  }
}

/** Clamp electron-updater's download percentage to a clean 0-100 integer. */
export function normalizeUpdateProgress(percent: unknown): number {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return 0
  return Math.min(100, Math.max(0, Math.round(percent)))
}

/**
 * Preserve the real updater error text for Settings and debugging instead of
 * masking every failure as a generic connection error.
 */
export function normalizeUpdateErrorMessage(error: unknown): string {
  let raw = ''
  if (error instanceof Error) {
    raw = error.message
    const code = (error as Error & { code?: unknown }).code
    if (!raw.trim() && typeof code === 'string') raw = code
  } else if (typeof error === 'string') {
    raw = error
  } else if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown }
    if (typeof candidate.message === 'string') raw = candidate.message
    else if (typeof candidate.code === 'string') raw = candidate.code
    else {
      try {
        raw = JSON.stringify(error)
      } catch {
        raw = ''
      }
    }
  }
  const cleaned = raw.replace(/\s+/g, ' ').trim()
  if (!cleaned) return 'Unknown update error.'
  if (cleaned.length > MAX_ERROR_MESSAGE_LENGTH) {
    return `${cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH - 3)}...`
  }
  return cleaned
}

function releaseStatus(
  currentVersion: string,
  state: 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready',
  input: {
    version?: unknown
    releaseName?: unknown
    progress?: unknown
    checkedAt?: number
  } = {}
): UpdateStatus {
  const status: UpdateStatus = {
    state,
    currentVersion,
    releasePageUrl: UPDATE_RELEASES_PAGE_URL
  }
  const version = normalizeUpdateVersion(input.version)
  if (version) {
    status.latestVersion = version
    if (state !== 'up-to-date') {
      const tag = `v${version}`
      status.releaseTag = tag
      const releaseUrl = releaseUrlForTag(tag)
      if (releaseUrl) status.releaseUrl = releaseUrl
    }
  }
  if (typeof input.releaseName === 'string') {
    const name = input.releaseName.trim().slice(0, 120)
    if (name) status.releaseName = name
  }
  if (typeof input.checkedAt === 'number' && Number.isFinite(input.checkedAt)) {
    status.checkedAt = input.checkedAt
  }
  if (state === 'downloading') {
    status.progress = normalizeUpdateProgress(input.progress)
  }
  return status
}

export function checkingUpdateStatus(currentVersion: string): UpdateStatus {
  return releaseStatus(currentVersion, 'checking')
}

export function upToDateUpdateStatus(
  currentVersion: string,
  latestVersion?: unknown,
  checkedAt: number = Date.now()
): UpdateStatus {
  return releaseStatus(currentVersion, 'up-to-date', { version: latestVersion, checkedAt })
}

export function availableUpdateStatus(
  currentVersion: string,
  latestVersion: unknown,
  releaseName?: unknown,
  checkedAt: number = Date.now()
): UpdateStatus {
  return releaseStatus(currentVersion, 'available', {
    version: latestVersion,
    releaseName,
    checkedAt
  })
}

export function downloadingUpdateStatus(
  currentVersion: string,
  latestVersion: unknown,
  progress: unknown,
  releaseName?: unknown,
  checkedAt?: number
): UpdateStatus {
  return releaseStatus(currentVersion, 'downloading', {
    version: latestVersion,
    releaseName,
    progress,
    checkedAt
  })
}

export function readyUpdateStatus(
  currentVersion: string,
  latestVersion: unknown,
  releaseName?: unknown,
  checkedAt: number = Date.now()
): UpdateStatus {
  return releaseStatus(currentVersion, 'ready', {
    version: latestVersion,
    releaseName,
    checkedAt
  })
}

export function errorUpdateStatus(
  currentVersion: string,
  error: unknown,
  checkedAt: number = Date.now()
): UpdateStatus {
  return {
    state: 'error',
    currentVersion,
    releasePageUrl: UPDATE_RELEASES_PAGE_URL,
    checkedAt,
    message: normalizeUpdateErrorMessage(error)
  }
}

/**
 * Validate a manual-check IPC payload: exactly `{ manual: boolean }`.
 */
export function parseUpdateCheckRequest(raw: unknown): { manual: boolean } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const keys = Object.keys(raw as Record<string, unknown>)
  if (keys.length !== 1 || keys[0] !== 'manual') return null
  const manual = (raw as { manual?: unknown }).manual
  if (typeof manual !== 'boolean') return null
  return { manual }
}

/** Download/install IPC channels take no payload at all. */
export function parseUpdateEmptyRequest(raw: unknown): true | null {
  return raw === undefined ? true : null
}

/**
 * Validate the "open release page" IPC payload: exactly `{ url: <allowlisted> }`.
 */
export function parseUpdateOpenReleaseRequest(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const keys = Object.keys(raw as Record<string, unknown>)
  if (keys.length !== 1 || keys[0] !== 'url') return null
  return normalizeUpdateReleaseUrl((raw as { url?: unknown }).url)
}

/** Human-readable status text shared by the Settings UI and tests. */
export function describeUpdateStatus(status: UpdateStatus | null | undefined): string {
  if (!status) return 'Not checked yet.'
  switch (status.state) {
    case 'idle':
      return 'Not checked yet.'
    case 'disabled':
      return status.disabledReason === 'portable'
        ? 'Updates are disabled for portable builds. Install Lenore to receive in-app updates.'
        : 'Updates are disabled in development builds.'
    case 'checking':
      return 'Checking...'
    case 'up-to-date':
      return `You're up to date on v${status.currentVersion}.`
    case 'available':
      return `Lenore ${status.latestVersion ?? 'update'} is available. You're on v${status.currentVersion}.`
    case 'downloading': {
      const percent = normalizeUpdateProgress(status.progress)
      const label = status.latestVersion ? `Lenore ${status.latestVersion}` : 'the update'
      return `Downloading ${label}... ${percent}%`
    }
    case 'ready': {
      const label = status.latestVersion ? `Lenore ${status.latestVersion}` : 'The update'
      return `${label} is ready. Restart to update.`
    }
    case 'error':
      return status.message || 'Update failed.'
    default:
      return 'Not checked yet.'
  }
}
