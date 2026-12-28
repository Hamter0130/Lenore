/**
 * Launch hardening for packaged builds. Dev and test builds keep debugging
 * switches; a packaged production build must refuse them before any window is
 * created or any vault can be unlocked.
 *
 * NODE_OPTIONS is not refused on a normal packaged launch: the
 * EnableNodeOptionsEnvironmentVariable fuse strips it before main JS runs.
 * The NODE_OPTIONS token check below is defense-in-depth only.
 */

export interface LaunchGuardOptions {
  isPackaged: boolean
  isTestBuild: boolean
}

const FORBIDDEN_ARG_PREFIXES = [
  '--remote-debugging-port',
  '--remote-debugging-pipe',
  '--inspect',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader'
] as const

// Defense-in-depth only: packaged Electron strips NODE_OPTIONS via the disabled
// EnableNodeOptionsEnvironmentVariable fuse before this code runs.
const FORBIDDEN_NODE_OPTIONS = [
  '--inspect',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader'
] as const

function matchesAny(value: string, prefixes: readonly string[]): string | null {
  const lower = value.toLowerCase()
  for (const prefix of prefixes) {
    // Exact switch or switch with a value glued via '='. Inspect variants such
    // as --inspect-brk / --inspect-port / --inspect-brk-node share the prefix.
    if (lower === prefix || lower.startsWith(prefix + '=') || lower.startsWith(prefix + '-')) {
      return prefix
    }
  }
  return null
}

export function findForbiddenDebugLaunch(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  options: LaunchGuardOptions
): string | null {
  // Debugging is explicitly available in dev (unpackaged) and test builds.
  if (!options.isPackaged || options.isTestBuild) return null

  for (const raw of argv) {
    if (typeof raw !== 'string') continue
    const arg = raw.trim()
    if (!arg) continue
    const match = matchesAny(arg, FORBIDDEN_ARG_PREFIXES)
    if (match) {
      return `forbidden debug launch switch "${arg}"`
    }
    // V8 flags could smuggle an inspector or code-loader switch.
    if (arg.toLowerCase().startsWith('--js-flags=')) {
      const jsFlags = arg.slice('--js-flags='.length)
      if (/--(inspect|require|import|loader)\b/i.test(jsFlags)) {
        return `forbidden debug flags in --js-flags "${jsFlags}"`
      }
    }
  }

  const nodeOptions = env && typeof env.NODE_OPTIONS === 'string' ? env.NODE_OPTIONS : ''
  if (nodeOptions.trim()) {
    const tokens = nodeOptions
      .split(/\s+/)
      .map((t) => t.replace(/^["']|["']$/g, ''))
      .filter(Boolean)
    for (const token of tokens) {
      const match = matchesAny(token, FORBIDDEN_NODE_OPTIONS)
      if (match) {
        return `forbidden NODE_OPTIONS switch "${token}"`
      }
    }
  }

  return null
}
