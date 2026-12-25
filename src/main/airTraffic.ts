import type { AirTrafficRule } from '../shared/types'

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp('^' + escaped + '$', 'i')
}

export function matchAirTrafficRule(
  rule: AirTrafficRule,
  url: string,
  sourceApp = '*'
): boolean {
  if (!rule.enabled) return false
  if (
    rule.sourceApp &&
    rule.sourceApp !== '*' &&
    sourceApp !== '*' &&
    rule.sourceApp.toLowerCase() !== sourceApp.toLowerCase()
  ) {
    return false
  }

  const patterns = rule.pattern
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean)

  for (const pat of patterns) {
    try {
      if (rule.isRegex) {
        if (new RegExp(pat, 'i').test(url)) return true
      } else {
        if (wildcardToRegex(pat).test(url)) return true
        // Also allow simple substring matching when no wildcard is specified
        if (!pat.includes('*') && url.toLowerCase().includes(pat.toLowerCase())) return true
      }
    } catch {
      // ignore invalid regex
    }
  }
  return false
}

export function resolveAirTrafficRoute(
  rules: AirTrafficRule[],
  url: string,
  fallbackSpaceId: string,
  sourceApp = '*',
  defaultLenoreMini = true
): { spaceId: string; openInLenoreMini: boolean; matchedRule?: AirTrafficRule } {
  for (const rule of rules) {
    if (matchAirTrafficRule(rule, url, sourceApp)) {
      return {
        spaceId: rule.targetSpaceId,
        openInLenoreMini: Boolean(rule.openInLenoreMini),
        matchedRule: rule
      }
    }
  }
  return {
    spaceId: fallbackSpaceId,
    openInLenoreMini: defaultLenoreMini
  }
}
