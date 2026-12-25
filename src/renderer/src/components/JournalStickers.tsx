import React from 'react'

/**
 * Notebook / Field Journal UI (experimental): seasonal sticker overlays.
 *
 * Artwork: free stickers from Flaticon (https://www.flaticon.com/free-stickers/season),
 * bundled locally under src/renderer/src/assets/stickers (see CREDITS.md there
 * for per-file authors, packs and source links). Nothing is fetched at runtime.
 *
 * Purely decorative. Every wrapper is `pointer-events: none` and positioned in
 * the blank page margins / corners (see `.jn-sheet-decor` in index.css), so
 * stickers never cover text, inputs or click targets. The active pack is chosen
 * by the root `data-journal-season` attribute written by uiSkin.ts (Settings >
 * Appearance > Experimental > Seasonal stickers: Auto / Spring / Summer /
 * Autumn / Winter).
 */

import autumnA from '../assets/stickers/autumn-a-pumpkin.png'
import autumnB from '../assets/stickers/autumn-b-ghost.png'
import autumnC from '../assets/stickers/autumn-c-acorn.png'
import autumnD from '../assets/stickers/autumn-d-ghost-treat.png'
import autumnE from '../assets/stickers/autumn-e-pumpkin-kawaii.png'
import autumnF from '../assets/stickers/autumn-f-acorn-retro.png'
import autumnLeaf from '../assets/stickers/autumn-drift-leaf.png'

import springA from '../assets/stickers/spring-a-spring-badge.png'
import springB from '../assets/stickers/spring-b-flowers-cart.png'
import springC from '../assets/stickers/spring-c-ladybug.png'
import springD from '../assets/stickers/spring-d-butterfly.png'
import springE from '../assets/stickers/spring-e-flower.png'
import springF from '../assets/stickers/spring-f-flower-pot.png'
import springButterfly from '../assets/stickers/spring-drift-butterfly.png'
import springBee from '../assets/stickers/spring-drift-bee.png'

import summerA from '../assets/stickers/summer-a-summer-badge.png'
import summerB from '../assets/stickers/summer-b-sun.png'
import summerC from '../assets/stickers/summer-c-watermelon.png'
import summerD from '../assets/stickers/summer-d-turtle.png'
import summerE from '../assets/stickers/summer-e-flip-flops.png'
import summerF from '../assets/stickers/summer-f-starfish.png'
import summerPineapple from '../assets/stickers/summer-drift-pineapple.png'

import winterA from '../assets/stickers/winter-a-winter-badge.png'
import winterB from '../assets/stickers/winter-b-snowman.png'
import winterC from '../assets/stickers/winter-c-snowflake.png'
import winterD from '../assets/stickers/winter-d-cocoa.png'
import winterE from '../assets/stickers/winter-e-mittens.png'
import winterF from '../assets/stickers/winter-f-tree.png'
import winterSnowflake2 from '../assets/stickers/winter-drift-snowflake-2.png'

type StickerProps = {
  className: string
  src: string
}

const Sticker: React.FC<StickerProps> = ({ className, src }) => (
  <span className={`jn-sticker ${className}`}>
    <img src={src} alt="" draggable={false} decoding="async" />
  </span>
)

type DriftProps = {
  x: string
  s: string
  d: string
  delay: string
  fall: string
  src: string
  flip?: boolean
}

const Drift: React.FC<DriftProps> = ({ x, s, d, delay, fall, src, flip }) => (
  <span
    className="jn-drift"
    style={
      {
        '--x': x,
        '--s': s,
        '--d': d,
        '--delay': delay,
        '--fall': fall
      } as React.CSSProperties
    }
  >
    <img
      src={src}
      alt=""
      draggable={false}
      decoding="async"
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
    />
  </span>
)

const AutumnPack: React.FC = () => (
  <div className="jn-pack jn-pack--autumn">
    <Sticker className="jn-pos-a" src={autumnA} />
    <Sticker className="jn-pos-b" src={autumnB} />
    <Sticker className="jn-pos-c" src={autumnC} />
    <Sticker className="jn-pos-d" src={autumnD} />
    <Sticker className="jn-pos-e" src={autumnE} />
    <Sticker className="jn-pos-f" src={autumnF} />
    <span className="jn-fallzone">
      <Drift x="8px" s="23px" d="13s" delay="0s" fall="850px" src={autumnLeaf} />
      <Drift x="36px" s="17px" d="17s" delay="4.5s" fall="850px" src={autumnF} flip />
      <Drift x="18px" s="19px" d="15s" delay="8.5s" fall="850px" src={autumnLeaf} flip />
    </span>
  </div>
)

const SpringPack: React.FC = () => (
  <div className="jn-pack jn-pack--spring">
    <Sticker className="jn-pos-a" src={springA} />
    <Sticker className="jn-pos-b" src={springB} />
    <Sticker className="jn-pos-c" src={springC} />
    <Sticker className="jn-pos-d" src={springD} />
    <Sticker className="jn-pos-e" src={springE} />
    <Sticker className="jn-pos-f" src={springF} />
    <span className="jn-fallzone">
      <Drift x="10px" s="18px" d="14s" delay="0s" fall="850px" src={springButterfly} />
      <Drift x="36px" s="15px" d="18s" delay="5s" fall="850px" src={springBee} flip />
      <Drift x="18px" s="16px" d="16s" delay="9s" fall="850px" src={springButterfly} flip />
    </span>
  </div>
)

const SummerPack: React.FC = () => (
  <div className="jn-pack jn-pack--summer">
    <Sticker className="jn-pos-a" src={summerA} />
    <Sticker className="jn-pos-b" src={summerB} />
    <Sticker className="jn-pos-c" src={summerC} />
    <Sticker className="jn-pos-d" src={summerD} />
    <Sticker className="jn-pos-e" src={summerE} />
    <Sticker className="jn-pos-f" src={summerF} />
    <span className="jn-fallzone">
      <Drift x="10px" s="20px" d="16s" delay="0s" fall="850px" src={summerF} />
      <Drift x="36px" s="15px" d="20s" delay="6s" fall="850px" src={summerPineapple} />
      <Drift x="18px" s="16px" d="18s" delay="11s" fall="850px" src={summerF} flip />
    </span>
  </div>
)

const WinterPack: React.FC = () => (
  <div className="jn-pack jn-pack--winter">
    <Sticker className="jn-pos-a" src={winterA} />
    <Sticker className="jn-pos-b" src={winterB} />
    <Sticker className="jn-pos-c" src={winterC} />
    <Sticker className="jn-pos-d" src={winterD} />
    <Sticker className="jn-pos-e" src={winterE} />
    <Sticker className="jn-pos-f" src={winterF} />
    <span className="jn-fallzone">
      <Drift x="8px" s="20px" d="15s" delay="0s" fall="850px" src={winterC} />
      <Drift x="36px" s="15px" d="19s" delay="5s" fall="850px" src={winterSnowflake2} />
      <Drift x="18px" s="17px" d="17s" delay="9.5s" fall="850px" src={winterC} flip />
    </span>
  </div>
)

/**
 * Sheet-level seasonal decor. Mount inside the shell viewport only while the
 * built-in home canvas is showing; CSS shows just the pack matching
 * `data-journal-season` on <html>.
 */
export const JournalSheetDecor: React.FC = () => (
  <div className="jn-sheet-decor" aria-hidden="true">
    <SpringPack />
    <SummerPack />
    <AutumnPack />
    <WinterPack />
  </div>
)

export default JournalSheetDecor
