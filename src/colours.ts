/** An 8-bit RGB colour. */
export interface Colour {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * The static palette referenced by a polygon's `colour` index.
 * Exactly 10 entries; indices wrap modulo TD_COLOUR_COUNT.
 */
export const TD_COLOURS: readonly Colour[] = [
  { r: 255, g: 0, b: 0 }, // 0 red
  { r: 255, g: 170, b: 0 }, // 1 orange
  { r: 255, g: 255, b: 0 }, // 2 yellow
  { r: 67, g: 204, b: 0 }, // 3 green
  { r: 141, g: 153, b: 38 }, // 4 olive
  { r: 0, g: 0, b: 255 }, // 5 blue
  { r: 153, g: 0, b: 153 }, // 6 purple
  { r: 255, g: 165, b: 250 }, // 7 pink
  { r: 220, g: 220, b: 220 }, // 8 light grey
  { r: 40, g: 40, b: 40 }, // 9 dark grey
];

/** Number of colours in TD_COLOURS. */
export const TD_COLOUR_COUNT = TD_COLOURS.length;

/**
 * tileDrive colour instructions: each character sets the colour index
 * into TD_COLOURS (aligned with the palette order above).
 */
export const COLOUR_BY_INSTRUCTION: Readonly<Record<string, number>> = {
  r: 0, // red
  o: 1, // orange
  y: 2, // yellow
  g: 3, // green
  l: 4, // olive
  b: 5, // blue
  p: 6, // purple
  i: 7, // pink
  a: 8, // light grey
  k: 9, // dark grey
};

/**
 * tileDrive colour-step instructions. The `"` character steps the current
 * colour index through the permutation (01234567)(89) — the six rainbow
 * hues plus grey cycle forward, while the two greys swap — and `'` steps
 * it through the inverse permutation (07654321)(89). Indexed by the
 * current colour; the value is the next colour.
 */
export const COLOUR_STEP_UP: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 0, 9, 8];
export const COLOUR_STEP_DOWN: readonly number[] = [7, 0, 1, 2, 3, 4, 5, 6, 9, 8];

/** Wrap an arbitrary integer into [0, m). */
export function wrapIndex(x: number, m: number): number {
  if (!Number.isInteger(x)) {
    throw new RangeError(`index must be an integer, got ${x}`);
  }
  return ((x % m) + m) % m;
}
