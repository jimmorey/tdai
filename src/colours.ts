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
  { r: 0, g: 255, b: 0 }, // 1 green
  { r: 0, g: 0, b: 255 }, // 2 blue
  { r: 255, g: 255, b: 0 }, // 3 yellow
  { r: 0, g: 255, b: 255 }, // 4 cyan
  { r: 255, g: 0, b: 255 }, // 5 magenta
  { r: 255, g: 255, b: 255 }, // 6 white
  { r: 0, g: 0, b: 0 }, // 7 black
  { r: 255, g: 128, b: 0 }, // 8 orange
  { r: 128, g: 0, b: 255 }, // 9 purple
];

/** Number of colours in TD_COLOURS. */
export const TD_COLOUR_COUNT = TD_COLOURS.length;

/** Wrap an arbitrary integer into [0, m). */
export function wrapIndex(x: number, m: number): number {
  if (!Number.isInteger(x)) {
    throw new RangeError(`index must be an integer, got ${x}`);
  }
  return ((x % m) + m) % m;
}
