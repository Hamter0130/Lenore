import { createContext, useContext } from 'react'
import type { PlatformStyleId } from '../../shared/platformStyle'
import { normalizePlatformStyle } from '../../shared/platformStyle'

/**
 * Current OS style from settings, provided once by the shell root so hint labels
 * can format shortcuts without prop-drilling through every chrome component.
 */
export const PlatformStyleContext = createContext<PlatformStyleId>('windows')

export function usePlatformStyle(): PlatformStyleId {
  return useContext(PlatformStyleContext)
}

export function usePlatformStyleDisplay(): PlatformStyleId {
  return normalizePlatformStyle(useContext(PlatformStyleContext))
}
