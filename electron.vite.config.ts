import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()]
  },
  preload: {
    build: {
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
          extensionPopupPreload: resolve(__dirname, 'src/preload/extensionPopupPreload.ts'),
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
            return html.replace('__LENORE_CONNECT_SRC__', connect)
          }
        }
      }
    ]
  }
})
