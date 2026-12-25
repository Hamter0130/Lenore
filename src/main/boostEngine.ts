import type { WebContents } from 'electron'
import type { BoostRule } from '../shared/types'

export function matchHost(domainPattern: string, hostname: string): boolean {
  const cleanHost = hostname.toLowerCase()
  const cleanPattern = domainPattern.trim().toLowerCase()
  if (!cleanPattern) return false
  if (cleanPattern === '*') return true
  if (cleanPattern === cleanHost) return true
  if (cleanPattern.startsWith('*.')) {
    const suffix = cleanPattern.slice(2)
    return cleanHost === suffix || cleanHost.endsWith('.' + suffix)
  }
  return cleanHost === cleanPattern || cleanHost.endsWith('.' + cleanPattern)
}

export function buildBoostCss(boosts: BoostRule[], urlStr: string): string {
  let hostname = ''
  try {
    hostname = new URL(urlStr).hostname
  } catch {
    return ''
  }
  if (!hostname) return ''

  const active = boosts.filter((b) => b.enabled && matchHost(b.domain, hostname))
  if (active.length === 0) return ''

  const chunks: string[] = []
  for (const rule of active) {
    if (rule.bgOverride || rule.textOverride) {
      chunks.push(`
        html, body {
          ${rule.bgOverride ? `background-color: ${rule.bgOverride} !important;` : ''}
          ${rule.textOverride ? `color: ${rule.textOverride} !important;` : ''}
        }
      `)
    }
    if (rule.accentOverride) {
      chunks.push(`
        a, a:visited { color: ${rule.accentOverride} !important; }
      `)
    }
    if (rule.fontFamily && rule.fontFamily !== 'default') {
      chunks.push(`
        html, body, p, span, div, h1, h2, h3, h4, li, a, input, button {
          font-family: ${rule.fontFamily} !important;
        }
      `)
    }
    if (rule.invertMode) {
      chunks.push(`
        html { filter: invert(0.92) hue-rotate(180deg) !important; }
        img, video, picture, canvas { filter: invert(1) hue-rotate(180deg) !important; }
      `)
    }
    if (rule.zappedSelectors.length > 0) {
      const sel = rule.zappedSelectors.join(', ')
      chunks.push(`${sel} { display: none !important; visibility: hidden !important; }`)
    }
    if (rule.customCss.trim()) {
      chunks.push(rule.customCss)
    }
  }
  return chunks.join('\n')
}

export function getMatchingBoostZoom(boosts: BoostRule[], urlStr: string): number | null {
  let hostname = ''
  try {
    hostname = new URL(urlStr).hostname
  } catch {
    return null
  }
  const active = boosts.filter((b) => b.enabled && b.zoom && matchHost(b.domain, hostname))
  if (active.length === 0) return null
  return active[active.length - 1].zoom ?? null
}

const cssKeysByWc = new WeakMap<WebContents, string>()

export async function applyBoostsToWebContents(wc: WebContents, boosts: BoostRule[]): Promise<void> {
  if (wc.isDestroyed()) return
  const prevKey = cssKeysByWc.get(wc)
  if (prevKey) {
    try {
      await wc.removeInsertedCSS(prevKey)
    } catch {
      // ignore if frame navigated
    }
    cssKeysByWc.delete(wc)
  }

  const urlStr = wc.getURL()
  const css = buildBoostCss(boosts, urlStr)
  if (css.trim()) {
    try {
      const key = await wc.insertCSS(css)
      cssKeysByWc.set(wc, key)
    } catch {
      // ignore
    }
  }

  const zoom = getMatchingBoostZoom(boosts, urlStr)
  if (zoom && zoom > 0.3 && zoom < 3) {
    wc.setZoomFactor(zoom)
  }
}

export const ZAP_MODE_SCRIPT = `
(() => {
  if (window.__lenoreZapActive) {
    window.__lenoreZapCleanup?.();
    return;
  }
  window.__lenoreZapActive = true;

  const overlay = document.createElement('div');
  overlay.id = '__lenore-zap-overlay';
  overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #f43f5e;background:rgba(244,63,94,0.16);border-radius:6px;transition:all 60ms ease;display:none;';
  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#18181b;color:#fff;font:11px/1.3 system-ui,sans-serif;padding:4px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);box-shadow:0 6px 20px rgba(0,0,0,0.45);display:none;';
  document.documentElement.appendChild(overlay);
  document.documentElement.appendChild(badge);

  function computeSelector(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (el.id) return '#' + CSS.escape(el.id);
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && depth < 4) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift('#' + CSS.escape(cur.id));
        break;
      }
      const cls = Array.from(cur.classList || []).filter(c => c && !c.startsWith('__lenore')).slice(0, 2);
      if (cls.length) {
        part += '.' + cls.map(c => CSS.escape(c)).join('.');
      } else if (cur.parentElement) {
        const siblings = Array.from(cur.parentElement.children).filter(s => s.tagName === cur.tagName);
        if (siblings.length > 1) {
          part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        }
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(' > ');
  }

  let currentTarget = null;
  function onMove(e) {
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || target === overlay || target === badge || target === document.body || target === document.documentElement) {
      overlay.style.display = 'none';
      badge.style.display = 'none';
      currentTarget = null;
      return;
    }
    currentTarget = target;
    const rect = target.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = rect.left + 'px';
    overlay.style.top = rect.top + 'px';
    overlay.style.width = rect.width + 'px';
    overlay.style.height = rect.height + 'px';
    const sel = computeSelector(target) || target.tagName.toLowerCase();
    badge.textContent = '⚡ Zap: ' + sel + ' (Esc to exit)';
    badge.style.display = 'block';
    badge.style.left = Math.min(window.innerWidth - 260, Math.max(8, e.clientX + 12)) + 'px';
    badge.style.top = Math.min(window.innerHeight - 36, Math.max(8, e.clientY + 14)) + 'px';
  }

  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    if (currentTarget) {
      const sel = computeSelector(currentTarget);
      if (sel) {
        currentTarget.style.setProperty('display', 'none', 'important');
        console.debug('__LENORE_ZAP__:' + sel);
      }
    }
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      cleanup();
      console.debug('__LENORE_ZAP_EXIT__');
    }
  }

  function cleanup() {
    window.__lenoreZapActive = false;
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    badge.remove();
    delete window.__lenoreZapCleanup;
  }

  window.__lenoreZapCleanup = cleanup;
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
})();
`
