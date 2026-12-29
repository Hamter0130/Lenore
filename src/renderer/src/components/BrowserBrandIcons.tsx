import React from 'react'

/**
 * Recognizable browser brand marks for the Import step. Inline SVG, no
 * external assets, sized by the caller through className.
 */
type IconProps = { className?: string }

const BASE = { viewBox: '0 0 24 24', 'aria-hidden': true as const, focusable: 'false' as const }

export const ChromeBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <circle cx="12" cy="12" r="10" fill="#EA4335" />
    <path d="M3.34 17A10 10 0 0 1 12 2a10 10 0 0 1 8.66 15L12 12 3.34 17Z" fill="#EA4335" />
    <path d="M3.34 17 12 12l8.66 5A10 10 0 0 1 12 22a10 10 0 0 1-8.66-5Z" fill="#FBBC04" />
    <path d="M12 12 20.66 17A10 10 0 0 1 12 22V12Z" fill="#34A853" />
    <circle cx="12" cy="12" r="5.1" fill="#fff" />
    <circle cx="12" cy="12" r="4" fill="#4285F4" />
  </svg>
)

export const BraveBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <path
      d="M4.6 3.2 7.2 4.9h2.3L12 3l2.5 1.9h2.3l2.6-1.7 1.7 4.4-1.3 2.4 1.4 4.7-2.3 2.8-1.1 3.3-2.8 2.2L12 21l-2.5 1.6-2.8-2.2-1.1-3.3-2.3-2.8L4.7 9.6 3.4 7.2l1.2-4Z"
      fill="#FB542B"
    />
    <path d="M6.7 6.1 9 6.7l1.4 1.6H6.2L5.1 7.7l1.6-1.6Zm10.6 0 2.3 1.6-1.1 1.3h-4.2L15.7 6.7l1.6-.6Z" fill="#fff" opacity="0.92" />
    <path d="m8.2 12.1 2.3.7.9 1.6-1.7 2.5-2-2.4.5-2.4Zm7.6 0 .5 2.4-2 2.4-1.7-2.5.9-1.6 2.3-.7Z" fill="#fff" opacity="0.92" />
    <path d="m10.4 12.8 1.6 1.1 1.6-1.1.6 2.7-2.2 2.3-2.2-2.3.6-2.7Z" fill="#FB542B" />
  </svg>
)

export const EdgeBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <defs>
      <linearGradient id="fr-edge-a" x1="2" y1="2" x2="21" y2="21" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0C59A4" />
        <stop offset="0.55" stopColor="#1B8DD9" />
        <stop offset="1" stopColor="#35D0C4" />
      </linearGradient>
      <linearGradient id="fr-edge-b" x1="3" y1="14" x2="18" y2="22" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#0F6CBD" />
        <stop offset="1" stopColor="#1DAE9C" />
      </linearGradient>
    </defs>
    <path
      d="M20.3 14.8c-.5 2.8-2.8 5-5.7 5.5-4.9.8-8.8-1.9-9.3-5.5-.4-2.8 1.8-5 4.7-5 2.2 0 4.1 1.2 4.7 3.2.4-1.2.3-2.5-.2-3.8C13.2 6.2 10.5 4.6 7.7 4.9 4.4 5.3 2 7.8 2 11.1c0 5.4 4.5 9.7 10.1 9.7 4.1 0 7.5-2.3 8.2-6Z"
      fill="url(#fr-edge-a)"
    />
    <path
      d="M3.4 11.7C4 8.3 6.7 5.9 10 5.7c-2 .8-3.5 2.4-4.2 4.5-.4 1.2-.4 2.4-.1 3.6-1.2-.4-2-.9-2.3-2.1Z"
      fill="url(#fr-edge-b)"
      opacity="0.9"
    />
    <path
      d="M8.1 19.2c2.5 1.2 5.5 1 7.7-.5 1.3-.9 2.2-2.2 2.6-3.6.9.5 1.5 1.4 1.6 2.4-1.3 2.6-4.2 4.4-7.7 4.4-1.5 0-2.9-.4-4.2-1.1v-1.6Z"
      fill="#35D0C4"
      opacity="0.85"
    />
  </svg>
)

export const FirefoxBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <defs>
      <linearGradient id="fr-ff-globe" x1="5" y1="4" x2="19" y2="20" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FFEA00" />
        <stop offset="0.55" stopColor="#FF9B00" />
        <stop offset="1" stopColor="#FF4F00" />
      </linearGradient>
      <linearGradient id="fr-ff-tail" x1="4" y1="4" x2="20" y2="19" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FF9640" />
        <stop offset="0.55" stopColor="#FF4F00" />
        <stop offset="1" stopColor="#E31587" />
      </linearGradient>
    </defs>
    <circle cx="12" cy="12" r="8.6" fill="url(#fr-ff-globe)" />
    <path
      d="M21.4 8.1c-1.4-3.5-4.8-5.9-8.9-5.9-2.1 0-4 .6-5.6 1.7 1.2-.1 2.4.2 3.4.9-2.9.5-5.4 2.3-6.5 4.9 1-1 2.3-1.6 3.8-1.7-2.6 1.7-4.3 4.6-4.3 7.8 0 4.8 3.7 8.6 8.5 8.8-2.8-.8-4.9-3.4-4.9-6.4 0-2.8 1.9-5 4.3-5 2 0 3.5 1.3 4.1 3.1 1.4-2.9 1.4-6.2.1-8.2Z"
      fill="url(#fr-ff-tail)"
    />
    <path
      d="M3.6 12.3c-.4 1-.6 2-.6 3 0 4.5 3.8 8.1 8.5 8.1 2 0 3.8-.6 5.3-1.7-4.7 1.1-9-1.6-9.7-5.5-.3-1.4 0-2.8.7-4-1.6.1-3 .7-4.2 1.6.6-1.4 1.6-2.6 2.9-3.4-1.1.3-2.1.9-2.9 1.9Z"
      fill="#9059FF"
      opacity="0.92"
    />
    <circle cx="12" cy="12" r="8.6" fill="none" stroke="#fff" strokeOpacity="0.22" strokeWidth="0.7" />
  </svg>
)

export const ZenBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <defs>
      <linearGradient id="fr-zen-bg" x1="3" y1="2" x2="21" y2="22" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#4FD1C5" />
        <stop offset="0.5" stopColor="#6C8CFF" />
        <stop offset="1" stopColor="#A78BFA" />
      </linearGradient>
    </defs>
    <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="6.2" fill="url(#fr-zen-bg)" />
    <path
      d="M7.2 7.6h9.6v2.8l-6.2 5.9h6.2v2.9H7.1v-2.7l6.2-6H7.2V7.6Z"
      fill="#fff"
    />
    <circle cx="17.8" cy="6.4" r="1.2" fill="#fff" opacity="0.8" />
  </svg>
)

export const ArcBrandIcon: React.FC<IconProps> = ({ className }) => (
  <svg {...BASE} className={className}>
    <defs>
      <linearGradient id="fr-arc-arch" x1="5" y1="20" x2="19" y2="5" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#FF5C69" />
        <stop offset="0.38" stopColor="#FF3D8B" />
        <stop offset="0.7" stopColor="#8B5CF6" />
        <stop offset="1" stopColor="#38BDF8" />
      </linearGradient>
    </defs>
    <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="6.4" fill="#fff" fillOpacity="0.94" />
    <path
      d="M5.7 18.8c0-6.9 2.8-12.7 6.3-12.7s6.3 5.8 6.3 12.7"
      fill="none"
      stroke="url(#fr-arc-arch)"
      strokeWidth="3.9"
      strokeLinecap="round"
    />
    <path d="M12 18.8v-4.2" stroke="url(#fr-arc-arch)" strokeWidth="3.4" strokeLinecap="round" opacity="0.85" />
  </svg>
)

export const BROWSER_BRAND_ICONS = {
  chrome: ChromeBrandIcon,
  brave: BraveBrandIcon,
  edge: EdgeBrandIcon,
  firefox: FirefoxBrandIcon,
  zen: ZenBrandIcon,
  arc: ArcBrandIcon
} as const
