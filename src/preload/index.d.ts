import type { lenoreApi } from './index'

declare global {
  interface Window {
    lenore: typeof lenoreApi
  }
}

export {}
