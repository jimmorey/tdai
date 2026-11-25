import { EuclideanGeometry } from "./euclidean.js";
import { PolygonSet } from "./polygonSet.js";
import { RegularPolygon, UNATTACHED_ID } from "./polygon.js";
import type { PolySpec, Vec2 } from "./types.js";

/** Error for malformed tileDrive scripts. */
export class TileDriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TileDriveError";
  }
}

/**
 * Core instruction table: each digit character maps to the side count
 * of the polygon it creates. "2" creates the empty polygon (a line).
 */
export const SIDES_BY_INSTRUCTION: Readonly<Record<string, number>> = {
  "2": 2, // line / empty polygon
  "3": 3, // triangle
  "4": 4, // square
  "5": 5, // pentagon
  "6": 6, // hexagon
  "7": 7, // heptagon
  "8": 8, // octagon
  "9": 9, // nonagon
  "0": 10, // decagon
  "1": 11, // hendecagon
};

/** A reversible effect on a PolygonSet, already applied by execute(). */
export type Update<P = Vec2> =
  | { kind: "add"; polygon: RegularPolygon<P> }
  | { kind: "remove"; polygon: RegularPolygon<P> }
  | { kind: "rotate"; id: number; from: number; to: number };

export interface TileResult<P = Vec2> {
  /** The resulting "current" polygon. */
  current: RegularPolygon<P>;
  /** All updates performed, in order; deletions precede their additions. */
  updates: Update<P>[];
}

/**
 * The default "current": the empty polygon (n = 2) spanning the line
 * (-0.5, 0) -> (0.5, 0). Unattached (id === UNATTACHED_ID).
 */
export function defaultCurrent(
  geometry: EuclideanGeometry = new EuclideanGeometry(),
): RegularPolygon<Vec2> {
  return new RegularPolygon<Vec2>(
    UNATTACHED_ID,
    { a: { x: -0.5, y: 0 }, b: { x: 0.5, y: 0 }, n: 2 },
    geometry,
  );
}

/**
 * Run a tileDrive script, mutating `set`, starting from `current`.
 *
 * Language (single characters):
 *  - "3".."9", "0", "1": create the regular polygon with 3..9, 10, 11
 *    sides on the current polygon's ACTIVE EDGE, traversed in reverse
 *    (so the new polygon grows outward across that edge), carrying the
 *    current colour. Its active edge defaults to the one opposite the
 *    shared edge, so consecutive digits march outward. The new polygon
 *    becomes "current" and is added to the set — but first, any
 *    polygons already in the set that OVERLAP it (positive area) are
 *    deleted. Deletion updates precede the addition update.
 *  - "2": same, but creates the empty polygon (a line). Lines are added
 *    to the set but, having zero area, never trigger deletions.
 *  - "<" / ">": rotate the current polygon's direction left
 *    (counter-clockwise) / right (clockwise) by one edge.
 *
 * Every performed effect is recorded as a reversible Update and also
 * returned. Rotations of unattached polygons (e.g. the default current
 * before any digit) are not recorded: they have no effect on the set.
 */
export function execute<P>(
  current: RegularPolygon<P>,
  script: string,
  set: PolygonSet<P>,
): TileResult<P> {
  const updates: Update<P>[] = [];
  let cur = current;

  for (const ch of script) {
    if (ch === "<" || ch === ">") {
      const from = cur.direction;
      if (ch === "<") cur.left();
      else cur.right();
      const to = cur.direction;
      if (cur.id !== UNATTACHED_ID && from !== to) {
        updates.push({ kind: "rotate", id: cur.id, from, to });
      }
      continue;
    }

    const ns = SIDES_BY_INSTRUCTION[ch];
    if (ns === undefined) {
      throw new TileDriveError(`unknown instruction '${ch}'`);
    }

    // Grow on the active edge, traversed in reverse.
    const [from, to] = cur.edge();
    const spec: PolySpec<P> = { a: to, b: from, n: ns };
    const grown = new RegularPolygon<P>(UNATTACHED_ID, spec, cur.geometry, {
      colour: cur.colour,
      // direction omitted: defaults to the edge opposite the shared one
    });

    // Deletions: drop every stored polygon the new one overlaps.
    for (const victim of set.findOverlapping(grown.spec)) {
      updates.push({ kind: "remove", polygon: victim });
      set.remove(victim.id);
    }

    const stored = set.addPolygon(grown);
    updates.push({ kind: "add", polygon: stored });
    cur = stored;
  }

  return { current: cur, updates };
}

/**
 * Reverse a list of updates from execute(), restoring the set's prior
 * state (applied in reverse order). Note: the caller's "current"
 * variable still points at whatever execute() left; polygons removed
 * and restored keep their original ids and attributes.
 */
export function undo<P>(set: PolygonSet<P>, updates: Update<P>[]): void {
  for (let i = updates.length - 1; i >= 0; i--) {
    const u = updates[i];
    switch (u.kind) {
      case "add":
        set.remove(u.polygon.id);
        break;
      case "remove":
        set.restore(u.polygon);
        break;
      case "rotate": {
        const poly = set.get(u.id);
        if (poly) poly.direction = u.from;
        break;
      }
    }
  }
}

/** Convenience: execute starting from defaultCurrent() on a Euclidean set. */
export function run(
  script: string,
  set: PolygonSet<Vec2>,
  current: RegularPolygon<Vec2> = defaultCurrent(),
): TileResult<Vec2> {
  return execute(current, script, set);
}
