/**
 * Bundled Case Files sticker artwork (noir / detective props).
 *
 * Artwork: free stickers from Flaticon (https://www.flaticon.com/stickers),
 * bundled locally under src/renderer/src/assets/case-stickers (see CREDITS.md
 * there for per-file authors, packs and source links). Nothing is fetched at
 * runtime; Vite fingerprints the PNGs into the renderer bundle.
 *
 * The shared CASE_STICKERS registry (src/shared/caseFiles.ts) is the single
 * source of truth for accepted ids and labels; this module only maps those
 * ids to the imported asset URLs.
 */
import { CASE_STICKERS } from '../../shared/caseFiles'

import detectiveA from './assets/case-stickers/detective-a.png'
import detectiveB from './assets/case-stickers/detective-b.png'
import detectiveC from './assets/case-stickers/detective-c.png'
import detectiveD from './assets/case-stickers/detective-d.png'
import detectiveE from './assets/case-stickers/detective-e.png'
import detectiveF from './assets/case-stickers/detective-f.png'
import magnifierA from './assets/case-stickers/magnifier-a.png'
import magnifierB from './assets/case-stickers/magnifier-b.png'
import magnifierC from './assets/case-stickers/magnifier-c.png'
import cameraA from './assets/case-stickers/camera-a.png'
import cameraB from './assets/case-stickers/camera-b.png'
import cameraC from './assets/case-stickers/camera-c.png'
import typewriterA from './assets/case-stickers/typewriter-a.png'
import typewriterB from './assets/case-stickers/typewriter-b.png'
import pocketWatch from './assets/case-stickers/pocket-watch.png'
import candleA from './assets/case-stickers/candle-a.png'
import candleB from './assets/case-stickers/candle-b.png'
import quill from './assets/case-stickers/quill.png'
import inkBottle from './assets/case-stickers/ink-bottle.png'
import coffeeCup from './assets/case-stickers/coffee-cup.png'
import flashlight from './assets/case-stickers/flashlight.png'
import compass from './assets/case-stickers/compass.png'
import mapBoard from './assets/case-stickers/map-board.png'
import mapPointer from './assets/case-stickers/map-pointer.png'
import handcuffs from './assets/case-stickers/handcuffs.png'
import padlockA from './assets/case-stickers/padlock-a.png'
import padlockB from './assets/case-stickers/padlock-b.png'
import policeBadge from './assets/case-stickers/police-badge.png'
import policeHat from './assets/case-stickers/police-hat.png'
import idCard from './assets/case-stickers/id-card.png'
import envelope from './assets/case-stickers/envelope.png'
import kiss from './assets/case-stickers/kiss.png'
import lipstick from './assets/case-stickers/lipstick.png'
import rubberStamp from './assets/case-stickers/rubber-stamp.png'
import stamp from './assets/case-stickers/stamp.png'
import skull from './assets/case-stickers/skull.png'

const STICKER_URLS: Record<string, string> = {
  'detective-a': detectiveA,
  'detective-b': detectiveB,
  'detective-c': detectiveC,
  'detective-d': detectiveD,
  'detective-e': detectiveE,
  'detective-f': detectiveF,
  'magnifier-a': magnifierA,
  'magnifier-b': magnifierB,
  'magnifier-c': magnifierC,
  'camera-a': cameraA,
  'camera-b': cameraB,
  'camera-c': cameraC,
  'typewriter-a': typewriterA,
  'typewriter-b': typewriterB,
  'pocket-watch': pocketWatch,
  'candle-a': candleA,
  'candle-b': candleB,
  quill,
  'ink-bottle': inkBottle,
  'coffee-cup': coffeeCup,
  flashlight,
  compass,
  'map-board': mapBoard,
  'map-pointer': mapPointer,
  handcuffs,
  'padlock-a': padlockA,
  'padlock-b': padlockB,
  'police-badge': policeBadge,
  'police-hat': policeHat,
  'id-card': idCard,
  envelope,
  kiss,
  lipstick,
  'rubber-stamp': rubberStamp,
  stamp,
  skull
}

export interface CaseStickerArt {
  id: string
  label: string
  url: string
}

/** Resolved URL of a bundled sticker, or undefined for unknown ids. */
export function caseStickerUrl(id: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(STICKER_URLS, id) ? STICKER_URLS[id] : undefined
}

/** Registry order + labels from shared, artwork URLs from the bundle. */
export const CASE_STICKER_ART: CaseStickerArt[] = CASE_STICKERS.map((def) => ({
  id: def.id,
  label: def.label,
  url: STICKER_URLS[def.id]
})).filter((art) => Boolean(art.url))
