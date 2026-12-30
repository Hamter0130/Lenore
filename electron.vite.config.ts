import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { vaultAuthCsp } from './src/shared/vaultAuthCsp'
import { vaultOverlayCsp } from './src/shared/vaultOverlayCsp'

// Phase-7 real-app tests need hooks and fake-HTTPS certificate handling. They
// are a separate module selected HERE, at build time: a normal build resolves
// the production stub, so test hooks never exist in production output (and no
// runtime environment variable can turn them on). `scripts/check-production-build.mjs`
// scans `out/` for the test module's markers and fails `npm run build` if found.
const testBuild = process.env.LENORE_TEST_BUILD === '1'
// Real-app E2E builds write to their own ignored directory so production `out/`
// (and the production build-exclusion scan) is never clobbered.
const e2eOutDir = process.env.LENORE_E2E_OUT === '1' ? '.e2e-out' : 'out'
const buildOutDir = (part: 'main' | 'preload' | 'renderer'): string =>
  resolve(__dirname, e2eOutDir, part)

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { outDir: buildOutDir('main') },
    resolve: {
      alias: {
        '@lenore/test-support': resolve(
          __dirname,
          testBuild ? 'src/main/testSupport.test.ts' : 'src/main/testSupport.prod.ts'
        ),
        '@lenore/vault-kdf-smoke': resolve(
          __dirname,
          testBuild
            ? 'src/main/vault/kdfSmoke.test.ts'
            : 'src/main/vault/kdfSmoke.prod.ts'
        )
      }
    }
  },
  preload: {
    build: {
      outDir: buildOutDir('preload'),
      // Sandboxed preloads can only `require('electron')` and a few built-ins —
      // they cannot load relative chunks. Bundle every entry separately with
      // its dependencies inlined (no shared ./chunks/*.js requires) and skip
      // dependency externalization, which electron-vite requires for this mode.
      isolatedEntries: true,
      externalizeDeps: false,
      rollupOptions: {
        input: {
          // SEC-01 Phase 2: role-scoped bridges. `index` is the full shell
          // bridge; overlays and popups load their own narrowed entry points.
          index: resolve(__dirname, 'src/preload/index.ts'),
          overlayPreload: resolve(__dirname, 'src/preload/overlayPreload.ts'),
          popupPreload: resolve(__dirname, 'src/preload/popupPreload.ts'),
          webViewPreload: resolve(__dirname, 'src/preload/webViewPreload.ts'),
          // Minimal preload for hidden popup windows: syncs navigator.userAgentData
          // on Google sign-in/OAuth pages with the header rewrite.
          googleSignInPreload: resolve(__dirname, 'src/preload/googleSignInPreload.ts'),
          extensionPopupPreload: resolve(__dirname, 'src/preload/extensionPopupPreload.ts'),
          // Dedicated minimal bridge for the password-manager auth window only.
          vaultAuthPreload: resolve(__dirname, 'src/preload/vaultAuthPreload.ts'),
          // Isolated, expose-nothing preload for the autofill overlay window.
          vaultOverlayPreload: resolve(__dirname, 'src/preload/vaultOverlayPreload.ts'),
          // Minimal dedicated preload for the Widevine opt-in card view only.
          drmOptInPreload: resolve(__dirname, 'src/preload/drmOptInPreload.ts'),
          // MV3 service-worker shim (registered per session via
          // registerPreloadScript type:'service-worker'); never a webContents preload.
          extensionServiceWorkerPreload: resolve(
            __dirname,
            'src/preload/extensionServiceWorkerPreload.ts'
          )
        }
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    build: {
      outDir: buildOutDir('renderer'),
      rollupOptions: {
        input: {
          // Main shell document + the separate password-manager auth window.
          index: resolve(__dirname, 'src/renderer/index.html'),
          vaultAuth: resolve(__dirname, 'src/renderer/vault-auth.html'),
          vaultOverlay: resolve(__dirname, 'src/renderer/vault-overlay.html')
        }
      }
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        // Production shell CSP: no outbound connections at all (favicons and
        // artwork come from the main process over lenore-asset://). Dev keeps
        // ws/http so the Vite HMR client can reach the dev server.
        name: 'lenore-csp-connect-src',
        transformIndexHtml: {
          order: 'pre',
          handler(html, ctx) {
            const connect = ctx.server ? "'self' ws: wss: http: https:" : "'self'"
            return html
              .replace('__LENORE_CONNECT_SRC__', connect)
              .replace('__LENORE_VAULT_AUTH_CSP__', vaultAuthCsp(Boolean(ctx.server)))
              .replace('__LENORE_VAULT_OVERLAY_CSP__', vaultOverlayCsp(Boolean(ctx.server)))
          }
        }
      }
    ]
  }
})
