import type { vaultAuthApi } from './vaultAuthPreload'

declare global {
  interface Window {
    vaultAuth: typeof vaultAuthApi
  }
}

export {}
