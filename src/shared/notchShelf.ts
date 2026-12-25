/**
 * Geometry shared by the Horizontal Compact strip and the hover notch it
 * hangs from the bottom of the bar.
 *
 * The notch is attached, not floating: its top edge meets the bar's bottom
 * edge exactly (no gap, no top border, no top radius). Both the bar and the
 * notch are painted from the same `--surface-tabstrip` CSS token (a shade of
 * the active Space's accent), so the two read as one surface. Each top corner
 * is joined to the bar by a small concave
 * fillet — a 10px square outside the corner with an inverted (cut-out) quarter
 * circle, drawn as a CSS radial gradient — so the shoulder curves inward from
 * the bar's bottom edge into the notch's side. The bottom corners are a plain
 * 12px border radius, and a soft ambient glow tinted from the active Space's
 * `--accent` sits inside the box (clipped by it) behind the row.
 */
export const NOTCH_BAR_H = 36
/** Maximum width of the notch body. */
export const NOTCH_SHELF_W = 264
/** Height of the single-row notch body. */
export const NOTCH_SHELF_H = 34
/** Gap between the bar's bottom edge and the notch's top edge. */
export const NOTCH_SHELF_GAP = 0
/** Side of each concave top fillet (px): the square hanging outside the corner. */
export const NOTCH_FILLET = 10
/**
 * How far each fillet reaches inward over the body's side (px). The fillets sit
 * at `-(NOTCH_FILLET - NOTCH_FILLET_OVERLAP)` so they overlap the body by 1px;
 * even if the shelf's position lands on a fractional device pixel at some DPI
 * scale, no hairline gap can open between the box and the curves.
 */
export const NOTCH_FILLET_OVERLAP = 1
/** Offset of each fillet square from the body's side: `left`/`right: -9px`. */
export const NOTCH_FILLET_OFFSET = NOTCH_FILLET - NOTCH_FILLET_OVERLAP
/** Corner radius of the notch's hanging bottom corners. */
export const NOTCH_SHELF_RADIUS = 12
/** Minimum horizontal inset of the notch body from the bar's edges (fillet + air). */
export const NOTCH_SHELF_MARGIN = NOTCH_FILLET + 4
