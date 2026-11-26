import { EuclideanGeometry } from "./euclidean.js";
import { COLOUR_BY_INSTRUCTION, TD_COLOURS } from "./colours.js";
import { PolygonSet } from "./polygonSet.js";
import { RegularPolygon, UNATTACHED_ID } from "./polygon.js";
import type { BBox, PolySpec, Vec2 } from "./types.js";

/** Error for malformed tileDrive scripts. */
export class TileDriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TileDriveError";
  }
}

/**
 * The bank: 26 program strings, one per letter A-Z (index 0 = "A").
 * "xL" stores the history of the current script into bank L (and erases
 * the set); "vL" executes bank L's contents inline.
 */
export const bank: string[] = new Array(26).fill("");

/** Clear all 26 bank slots. */
export function resetBank(): void {
  bank.fill("");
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
 * (0.5, 0) -> (-0.5, 0). Unattached (id === UNATTACHED_ID).
 */
export function defaultCurrent(
  geometry: EuclideanGeometry = new EuclideanGeometry(),
): RegularPolygon<Vec2> {
  return new RegularPolygon<Vec2>(
    UNATTACHED_ID,
    { a: { x: 0.5, y: 0 }, b: { x: -0.5, y: 0 }, n: 2 },
    geometry,
  );
}

/**
 * Persist `poly` into `set`: delete every stored polygon it overlaps
 * (deletions recorded first), then store a copy. Returns the stored
 * copy, which becomes the new current.
 */
function persist<P>(
  poly: RegularPolygon<P>,
  set: PolygonSet<P>,
  updates: Update<P>[],
): RegularPolygon<P> {
  for (const victim of set.findOverlapping(poly.spec)) {
    updates.push({ kind: "remove", polygon: victim });
    set.remove(victim.id);
  }
  const stored = set.addPolygon(poly);
  updates.push({ kind: "add", polygon: stored });
  return stored;
}

/**
 * Run a tileDrive script, mutating `set`, starting from `current`.
 *
 * Language (single characters):
 *  - "3".."9", "0", "1": create the regular polygon with 3..9, 10, 11
 *    sides on the current polygon's ACTIVE EDGE, traversed in reverse
 *    (so the new polygon grows outward across that edge), carrying the
 *    current colour and leaveTrail. Its active edge defaults to the one
 *    opposite the shared edge, so consecutive digits march outward. The
 *    new polygon becomes "current"; if leaveTrail is set it is also
 *    added to the set — after deleting any stored polygons it overlaps
 *    (deletions precede the addition in the update list). With
 *    leaveTrail cleared it only affects the current polygon.
 *  - "2": same, but creates the empty polygon (a line).
 *  - "<" / ">": rotate the current polygon's direction left
 *    (counter-clockwise) / right (clockwise) by one edge.
 *    "," and "." are accepted as aliases (unshifted keys).
 *    Adjacent opposite pairs "<>" and "><" cancel: they leave no
 *    trace in history, banks, or the update list.
 *  - "r","o","y","g","l","b","p","i","a","k": set the current colour
 *    index (red, orange, yellow, green, olive, blue, purple, pink,
 *    light-grey, dark-grey). If leaveTrail is set, the current polygon
 *    is also persisted: its old overlapping copy is deleted and the
 *    re-coloured version added (so a recolour of a stored polygon
 *    appears in the updates as remove-then-add).
 *  - "t": toggle the current polygon's leaveTrail (inherited by
 *    polygons grown from it). Default true.
 *  - "{": save the current polygon (position, direction, colour,
 *    trail) on a stack; "}": restore it. Growth inside the braces
 *    branches from the saved polygon and resumes from it afterwards;
 *    polygons created inside stay in the set.
 *  - "vA".."vZ": execute the stored program in that bank slot inline.
 *  - "xA".."xZ": erase the PolygonSet (every polygon recorded as a
 *    removal), store the history of the instructions that produced
 *    its current contents into that bank slot, and reset the current
 *    polygon to a fresh copy of the initial one (for defaultCurrent(),
 *    the empty polygon centered on (0,0)).
 *  - "[...]": an anonymous bank — the enclosed program is spliced in
 *    and executed once at that position.
 *  - "+NR": append bank R to the execution program N times, where N is
 *    a base-36 digit (0-9, then a=10 .. z=35). "+7A" runs bank A seven
 *    times; "+cB" runs bank B twelve. The target may instead be an
 *    anonymous block: "+5[4o5b]" splices "4o5b" five times.
 *
 * Splicing happens at the current position, so the captured history
 * (what "x" stores) reflects the instructions as they actually ran.
 *
 * Whitespace (space, tab, newline) between instructions is ignored.
 *
 * Every performed effect is recorded as a reversible Update and also
 * returned. Rotations of unattached polygons (e.g. the default current
 * before any digit) are not recorded: they have no effect on the set.
 */
/** Upper bound on total spliced instructions, guarding runaway recursion. */
const MAX_EXPANSION = 1_000_000;

/** Index of the ']' matching the '[' at `start` (depth-aware). */
function findBlockEnd(prog: string[], start: number): number {
  let d = 0;
  for (let j = start; j < prog.length; j++) {
    if (prog[j] === "[") d++;
    else if (prog[j] === "]") {
      d--;
      if (d === 0) return j;
    }
  }
  throw new TileDriveError("unmatched '['");
}

export function execute<P>(
  current: RegularPolygon<P>,
  script: string,
  set: PolygonSet<P>,
): TileResult<P> {
  // ',' and '.' are the unshifted forms of '<' and '>': accept them as
  // left/right rotation instructions.
  script = script.replace(/,/g, "<").replace(/\./g, ">");

  // Validate brace balance before mutating anything.
  let depth = 0;
  for (const ch of script) {
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) throw new TileDriveError("unmatched '}'");
    }
  }
  if (depth !== 0) throw new TileDriveError("unmatched '{'");

  interface Saved {
    poly: RegularPolygon<P>;
    direction: number;
    colour: number;
    leaveTrail: boolean;
  }
  const stack: Saved[] = [];
  const updates: Update<P>[] = [];
  let cur = current;
  let history = "";
  let spliced = 0;

  // A rotation's update is held pending until we know the next
  // instruction does not cancel it ("<>" / "><" are net-zero pairs).
  let pendingRotate: Extract<Update<P>, { kind: "rotate" }> | null = null;
  const flushRotate = (): void => {
    if (pendingRotate) {
      updates.push(pendingRotate);
      pendingRotate = null;
    }
  };

  // Snapshot of the initial current polygon: "x" resets the turtle to it.
  const initial = {
    spec: current.spec,
    geometry: current.geometry,
    direction: current.direction,
    colour: current.colour,
    leaveTrail: current.leaveTrail,
  };

  // The execution program is a mutable character array: v / + / [ ]
  // splice program text in at the current position, and the history
  // accumulates from the instructions as they actually run.
  const prog = script.split("");

  for (let i = 0; i < prog.length; i++) {
    const ch = prog[i];

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      continue;
    }

    if (ch === "{") {
      flushRotate();
      history += ch;
      stack.push({
        poly: cur,
        direction: cur.direction,
        colour: cur.colour,
        leaveTrail: cur.leaveTrail,
      });
      continue;
    }

    if (ch === "}") {
      flushRotate();
      history += ch;
      const s = stack.pop()!;
      s.poly.direction = s.direction;
      s.poly.colour = s.colour;
      s.poly.leaveTrail = s.leaveTrail;
      cur = s.poly;
      continue;
    }

    if (ch === "[") {
      // Anonymous bank: splice its contents in, executing them once.
      const end = findBlockEnd(prog, i);
      const content = prog.slice(i + 1, end);
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i, end - i + 1, ...content);
      i--; // reprocess this position, now holding the contents
      continue;
    }

    if (ch === "v") {
      const letter = prog[++i];
      if (letter === undefined || letter < "A" || letter > "Z") {
        throw new TileDriveError("'v' must be followed by a bank letter A-Z");
      }
      const content = bank[letter.charCodeAt(0) - 65].split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 1, 0, ...content);
      continue;
    }

    if (ch === "+") {
      const digitChar = prog[++i];
      const reps =
        digitChar !== undefined && /[0-9a-z]/i.test(digitChar)
          ? parseInt(digitChar, 36)
          : NaN;
      if (Number.isNaN(reps)) {
        throw new TileDriveError(
          "'+' must be followed by a base-36 repetition count (0-9, a-z)",
        );
      }
      const target = prog[++i];
      let content: string[];
      if (target === "[") {
        const end = findBlockEnd(prog, i);
        content = prog.slice(i + 1, end);
        prog.splice(i, end - i + 1); // drop the block token
        i--; // position now starts the spliced repetitions
      } else if (target !== undefined && target >= "A" && target <= "Z") {
        content = bank[target.charCodeAt(0) - 65].split("");
      } else {
        throw new TileDriveError(
          "'+N' must be followed by a bank letter A-Z or a [block]",
        );
      }
      spliced += content.length * reps;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      const copies: string[] = [];
      for (let r = 0; r < reps; r++) copies.push(...content);
      prog.splice(i + 1, 0, ...copies);
      continue;
    }

    if (ch === "x") {
      flushRotate();
      const letter = prog[++i];
      if (letter === undefined || letter < "A" || letter > "Z") {
        throw new TileDriveError("'x' must be followed by a bank letter A-Z");
      }
      bank[letter.charCodeAt(0) - 65] = history;
      for (const poly of set.list()) {
        updates.push({ kind: "remove", polygon: poly });
        set.remove(poly.id);
      }
      history = "";
      // Reset the turtle to the initial current polygon: a fresh,
      // unattached copy of it (for defaultCurrent(), the empty polygon
      // centered on (0,0)).
      cur = new RegularPolygon<P>(
        UNATTACHED_ID,
        initial.spec,
        initial.geometry,
        {
          direction: initial.direction,
          colour: initial.colour,
          leaveTrail: initial.leaveTrail,
        },
      );
      continue;
    }

    if (ch === "<" || ch === ">") {
      const prev = history[history.length - 1];
      if ((ch === ">" && prev === "<") || (ch === "<" && prev === ">")) {
        // Net-zero pair: undo the rotation on cur, drop the previous
        // rotation from history, and discard its pending update. The
        // pair leaves no trace in history, banks, or updates.
        if (ch === ">") cur.right();
        else cur.left();
        history = history.slice(0, -1);
        pendingRotate = null;
        continue;
      }
      flushRotate();
      const from = cur.direction;
      if (ch === "<") cur.left();
      else cur.right();
      const to = cur.direction;
      history += ch;
      pendingRotate =
        cur.id !== UNATTACHED_ID && from !== to
          ? { kind: "rotate", id: cur.id, from, to }
          : null;
      continue;
    }

    if (ch === "t") {
      flushRotate();
      history += ch;
      cur.leaveTrail = !cur.leaveTrail;
      continue;
    }

    const colourIndex = COLOUR_BY_INSTRUCTION[ch];
    if (colourIndex !== undefined) {
      flushRotate();
      history += ch;
      cur.changeColour(colourIndex);
      if (cur.leaveTrail) cur = persist(cur, set, updates);
      continue;
    }

    const ns = SIDES_BY_INSTRUCTION[ch];
    if (ns === undefined) {
      throw new TileDriveError(`unknown instruction '${ch}'`);
    }
    flushRotate();
    history += ch;

    // Grow on the active edge, traversed in reverse.
    const [from, to] = cur.edge();
    const spec: PolySpec<P> = { a: to, b: from, n: ns };
    const grown = new RegularPolygon<P>(UNATTACHED_ID, spec, cur.geometry, {
      colour: cur.colour,
      leaveTrail: cur.leaveTrail,
      // direction omitted: defaults to the edge opposite the shared one
    });

    if (grown.leaveTrail) cur = persist(grown, set, updates);
    else cur = grown;
  }

  flushRotate();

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

/* ------------------------------------------------------------------ */
/* Display                                                             */
/* ------------------------------------------------------------------ */

/**
 * Minimal structural type for a 2D drawing context: satisfied by the
 * browser's CanvasRenderingContext2D / OffscreenCanvasRenderingContext2D
 * and by node-canvas, without pulling in DOM typings.
 */
export interface Canvas2DLike {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillRect?(x: number, y: number, w: number, h: number): void;
  setLineDash?(segments: number[]): void;
}

export interface DisplayOptions {
  /** Pixels per world unit. Default 100. */
  scale?: number;
  /** Viewport size in px; defaults to fit the content plus padding. */
  width?: number;
  height?: number;
  /** Padding around content in px. Default 8. */
  padding?: number;
  /** Background colour. Default "#ffffff". */
  background?: string;
  /** Flip the y axis so world +y points up on screen. Default true. */
  flipY?: boolean;
  /** Per-tile outline colour. Default "rgba(0,0,0,0.25)". */
  tileStroke?: string;
  tileLineWidth?: number;
  /** Outline of the current polygon. Default "#111111". */
  currentStroke?: string;
  currentLineWidth?: number;
  /** Highlight of the current polygon's active edge. Default "#e11d48". */
  activeEdgeStroke?: string;
  activeEdgeLineWidth?: number;
  /** Draw the current polygon's active edge. Default true. */
  showActiveEdge?: boolean;
  /**
   * The initial current polygon (e.g. defaultCurrent()) drawn as a
   * bold dashed outline on top of everything, marking where the
   * script (re)starts after each x reset.
   */
  seed?: RegularPolygon<Vec2>;
  /** Seed outline colour. Default "#000000". */
  seedStroke?: string;
  seedLineWidth?: number;
  /** Dash pattern for the seed outline. Default [8, 5]. */
  seedDash?: number[];
}

interface View {
  minX: number;
  maxY: number;
  minY: number;
  scale: number;
  width: number;
  height: number;
  padding: number;
  flipY: boolean;
}

function cssColour(index: number): string {
  const c = TD_COLOURS[((index % 10) + 10) % 10];
  return `rgb(${c.r},${c.g},${c.b})`;
}

function unionBox(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  let b: BBox = { ...boxes[0] };
  for (const x of boxes.slice(1)) {
    b = {
      minX: Math.min(b.minX, x.minX),
      minY: Math.min(b.minY, x.minY),
      maxX: Math.max(b.maxX, x.maxX),
      maxY: Math.max(b.maxY, x.maxY),
    };
  }
  return b;
}

function makeView(
  set: PolygonSet<Vec2>,
  current: RegularPolygon<Vec2> | undefined,
  opts: DisplayOptions,
): View {
  const scale = opts.scale ?? 100;
  const padding = opts.padding ?? 8;
  const boxes = set.list().map((p) => p.bbox);
  if (current) boxes.push(current.bbox);
  if (opts.seed) boxes.push(opts.seed.bbox);
  const content = unionBox(boxes) ?? { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 };
  const w = opts.width ?? Math.round((content.maxX - content.minX) * scale) + 2 * padding;
  const h = opts.height ?? Math.round((content.maxY - content.minY) * scale) + 2 * padding;
  return {
    minX: content.minX,
    minY: content.minY,
    maxY: content.maxY,
    scale,
    width: w,
    height: h,
    padding,
    flipY: opts.flipY ?? true,
  };
}

function tx(view: View, x: number): number {
  return (x - view.minX) * view.scale + view.padding;
}

function ty(view: View, y: number): number {
  const s = view.flipY ? view.maxY - y : y - view.minY;
  return s * view.scale + view.padding;
}

const fmt = (n: number): string => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};

/**
 * Render a PolygonSet (and optionally its current polygon) onto a
 * canvas-like 2D context. Tiles are filled from TD_COLOURS; the current
 * polygon is outlined and its active edge highlighted. A seed polygon
 * (e.g. the initial current from defaultCurrent()) is drawn last, as a
 * bold dashed outline on top of everything, when provided via opts.seed.
 */
export function drawToCanvas(
  ctx: Canvas2DLike,
  set: PolygonSet<Vec2>,
  current?: RegularPolygon<Vec2>,
  opts: DisplayOptions = {},
): void {
  const view = makeView(set, current, opts);
  if (ctx.fillRect) {
    ctx.fillStyle = opts.background ?? "#ffffff";
    ctx.fillRect(0, 0, view.width, view.height);
  }

  const tracePolygon = (poly: RegularPolygon<Vec2>) => {
    ctx.beginPath();
    const vs = poly.vertices;
    ctx.moveTo(tx(view, vs[0].x), ty(view, vs[0].y));
    for (let i = 1; i < vs.length; i++) {
      ctx.lineTo(tx(view, vs[i].x), ty(view, vs[i].y));
    }
    if (poly.n > 2) ctx.closePath();
  };

  for (const poly of set) {
    tracePolygon(poly);
    if (poly.n === 2) {
      ctx.strokeStyle = cssColour(poly.colour);
      ctx.lineWidth = opts.tileLineWidth ?? 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = cssColour(poly.colour);
      ctx.fill();
      ctx.strokeStyle = opts.tileStroke ?? "rgba(0,0,0,0.25)";
      ctx.lineWidth = opts.tileLineWidth ?? 2;
      ctx.stroke();
    }
  }

  if (current) {
    tracePolygon(current);
    ctx.strokeStyle = opts.currentStroke ?? "#111111";
    ctx.lineWidth = opts.currentLineWidth ?? 3;
    ctx.stroke();
    if (opts.showActiveEdge ?? true) {
      const [from, to] = current.edge();
      ctx.beginPath();
      ctx.moveTo(tx(view, from.x), ty(view, from.y));
      ctx.lineTo(tx(view, to.x), ty(view, to.y));
      ctx.strokeStyle = opts.activeEdgeStroke ?? "#e11d48";
      ctx.lineWidth = opts.activeEdgeLineWidth ?? 4;
      ctx.stroke();
    }
  }

  if (opts.seed) {
    tracePolygon(opts.seed);
    if (ctx.setLineDash) ctx.setLineDash(opts.seedDash ?? [8, 5]);
    ctx.strokeStyle = opts.seedStroke ?? "#000000";
    ctx.lineWidth = opts.seedLineWidth ?? 3;
    ctx.stroke();
    if (ctx.setLineDash) ctx.setLineDash([]);
  }
}

/**
 * Render a PolygonSet (and optionally its current polygon) as a
 * standalone SVG document string. Same visual conventions as
 * drawToCanvas (including the opts.seed dashed outline); returns the
 * markup, touching no DOM.
 */
export function toSVG(
  set: PolygonSet<Vec2>,
  current?: RegularPolygon<Vec2>,
  opts: DisplayOptions = {},
): string {
  const view = makeView(set, current, opts);
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${view.width}" height="${view.height}" viewBox="0 0 ${view.width} ${view.height}">`,
  );
  parts.push(
    `<rect width="100%" height="100%" fill="${opts.background ?? "#ffffff"}"/>`,
  );

  for (const poly of set) {
    const pts = poly.vertices
      .map((p) => `${fmt(tx(view, p.x))},${fmt(ty(view, p.y))}`)
      .join(" ");
    const colour = cssColour(poly.colour);
    if (poly.n === 2) {
      parts.push(
        `<polyline points="${pts}" fill="none" stroke="${colour}" stroke-width="${opts.tileLineWidth ?? 2}"/>`,
      );
    } else {
      parts.push(
        `<polygon points="${pts}" fill="${colour}" stroke="${opts.tileStroke ?? "rgba(0,0,0,0.25)"}" stroke-width="${opts.tileLineWidth ?? 2}"/>`,
      );
    }
  }

  if (current) {
    const pts = current.vertices
      .map((p) => `${fmt(tx(view, p.x))},${fmt(ty(view, p.y))}`)
      .join(" ");
    parts.push(
      `<polygon points="${pts}" fill="none" stroke="${opts.currentStroke ?? "#111111"}" stroke-width="${opts.currentLineWidth ?? 3}"/>`,
    );
    if (opts.showActiveEdge ?? true) {
      const [from, to] = current.edge();
      parts.push(
        `<line x1="${fmt(tx(view, from.x))}" y1="${fmt(ty(view, from.y))}" x2="${fmt(tx(view, to.x))}" y2="${fmt(ty(view, to.y))}" stroke="${opts.activeEdgeStroke ?? "#e11d48"}" stroke-width="${opts.activeEdgeLineWidth ?? 4}"/>`,
      );
    }
  }

  if (opts.seed) {
    const pts = opts.seed.vertices
      .map((p) => `${fmt(tx(view, p.x))},${fmt(ty(view, p.y))}`)
      .join(" ");
    const tag = opts.seed.n === 2 ? "polyline" : "polygon";
    parts.push(
      `<${tag} points="${pts}" fill="none" stroke="${opts.seedStroke ?? "#000000"}" stroke-width="${opts.seedLineWidth ?? 3}" stroke-dasharray="${(opts.seedDash ?? [8, 5]).join(",")}" stroke-linecap="round"/>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}
