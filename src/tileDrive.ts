import { EuclideanGeometry } from "./euclidean.js";
import {
  COLOUR_BY_INSTRUCTION,
  COLOUR_STEP_UP,
  COLOUR_STEP_DOWN,
  TD_COLOURS,
} from "./colours.js";
import { PolygonSet } from "./polygonSet.js";
import { RegularPolygon, UNATTACHED_ID } from "./polygon.js";
import type { BBox, Geometry, PolySpec, Vec2 } from "./types.js";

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
  /** The instruction history captured (what "x" would store). */
  history: string;
}

/**
 * The default "current": the empty polygon (n = 2) spanning the line
 * (halfLength, 0) -> (-halfLength, 0) in the geometry's own model
 * coordinates. Unattached (id === UNATTACHED_ID).
 *
 * halfLength defaults to 0.5 — the classic unit-length Euclidean seed. A
 * hyperbolic caller passes the disk half-length whose hyperbolic distance
 * between the endpoints equals the desired side length: the endpoints sit
 * at disk coordinates +/- tanh(sideLength / 4), so their hyperbolic
 * separation is exactly sideLength.
 */
export function defaultCurrent(
  geometry: Geometry<Vec2> = new EuclideanGeometry(),
  halfLength = 0.5,
): RegularPolygon<Vec2> {
  return new RegularPolygon<Vec2>(
    UNATTACHED_ID,
    { a: { x: halfLength, y: 0 }, b: { x: -halfLength, y: 0 }, n: 2 },
    geometry,
  );
}

/**
 * Persist `poly` into `set`: delete every stored polygon it overlaps
 * (deletions recorded first), then store a copy. Returns the stored
 * copy, which becomes the new current. Empty polygons (n === 2) are
 * never stored: they are returned unchanged with no updates recorded.
 */
function persist<P>(
  poly: RegularPolygon<P>,
  set: PolygonSet<P>,
  updates: Update<P>[],
): RegularPolygon<P> {
  if (poly.spec.n === 2) return poly;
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
 *  - "2": same, but creates the empty polygon (a line). Empty polygons
 *    are never added to the set (and never collide), so "2" only moves
 *    the current polygon.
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
 *  - '"': step the current colour forward through the permutation
 *    (01234567)(89); "'": step it back through (07654321)(89). Like the
 *    colour letters, each persists the current polygon when leaveTrail is
 *    set. (The forward cycle runs red->orange->...->pink->red and swaps
 *    the two greys; the back step is its inverse.)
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
 *  - "mRS": mix — interleave the chunks of bank R (primary) with the
 *    chunks of bank S (secondary), splicing the result in at the current
 *    position. A chunk is one polygon instruction together with the
 *    colour/turn/trail/brace instructions that follow it up to the next
 *    polygon; a new chunk begins whenever a new polygon is introduced.
 *    The secondary bank is cyclically replenished from its original
 *    contents whenever it runs out; when the primary bank runs out,
 *    exactly one more secondary chunk is appended and the mix ends.
 *    Either operand may instead be an anonymous block: "m[...][...]".
 *    E.g. bank A="5p5p5p5p", bank B="4o", "mAB" -> "5p4o5p4o5p4o5p4o".
 *  - "fRS": format — re-chunk bank R (primary) using the colon pattern of
 *    bank S (the format). The primary's own ":" markers are stripped and
 *    each of its chunks supplies one polygon slot; bank S is split into
 *    format units (honouring its colons) which cycle to decide how many
 *    primary slots each group holds and where ":" is inserted. The primary
 *    dictates the output length and the format repeats when it runs out.
 *    Operands may be [blocks]: "f[+a[5]][3:3]" -> "5:55:55:55:55:5".
 *  - "|R": mirror — execute the mirror of bank R (clockwise <-> counter-
 *    clockwise). Every "<"/">" is swapped and an odd-sided digit gains a
 *    compensating "<" (correcting the right-leaning default direction);
 *    the result runs inline like "vR". Operand may be a [block].
 *    E.g. bank A="46>46<", "|A" -> "46<46>"; A="454>5<" -> "45<4<5".
 *  - "/R": backup — execute the reverse of bank R (walk the path back to
 *    its start). The polygon chunks are emitted in reverse order with
 *    every "<"/">" swapped and a compensating "<" after each odd-sided
 *    digit. Operand may be a [block]. E.g. "/[44>44>4<46<4]" ->
 *    "46>44>4<44<4"; "/A 2> vA 2>" returns the current to the origin line.
 *  - "sL[TEXT]": store — write TEXT verbatim into bank slot L, replacing
 *    its contents. Unlike "x" it runs nothing and leaves the current
 *    polygon, the set and the history untouched. The text is the raw
 *    contents of the following [...] block (which must have balanced []
 *    and {}); e.g. "sA[+5[5<5>i]]" sets bank A to "+5[5<5>i]".
 *  - "?TESTB1B2": conditional — evaluate TEST against the current state,
 *    then splice in bank B1 (true) or B2 (false); each bank is a letter
 *    A-Z or an anonymous [block]. TEST is: a digit (not 2) -> true when a
 *    polygon of that many sides grown on the active edge would NOT
 *    collide with the set; "t" -> true when the current polygon is
 *    leaving a trail; a colour -> true when some OTHER polygon of that
 *    colour overlaps the current polygon (the empty polygon is never
 *    true). The test runs nothing; e.g. "?3[3p][y<3r]".
 *  - ":": chunk glue. It has no drawing effect (inert like whitespace) but
 *    is kept in the history, so when a bank is mixed with "m" the ":"
 *    merges the chunk before it with the chunk after it into a single
 *    chunk (e.g. "4o<:5<<i:4r" is one chunk), altering the interleave.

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

/**
 * Split a bank's instruction text into chunks. A chunk begins whenever a
 * new polygon is introduced (a digit instruction); colour changes, turns,
 * trail toggles and braces that follow belong to the current chunk. A
 * leading run of non-digit instructions is attached to the first chunk.
 * A ":" glues the chunk before it to the chunk after it, so the digit
 * that follows a ":" continues the current chunk instead of starting a
 * new one (several chunks may be joined with repeated ":"). An empty bank
 * yields no chunks.
 */
export function splitChunks(s: string): string[] {
  const out: string[] = [];
  let cur: string | null = null;
  let glue = false;
  for (const ch of s) {
    if (ch === ":") {
      if (cur === null) cur = "";
      cur += ch;
      glue = true;
      continue;
    }
    if (SIDES_BY_INSTRUCTION[ch] !== undefined) {
      if (cur !== null && !glue) {
        out.push(cur);
        cur = null;
      }
      cur = (cur === null ? "" : cur) + ch;
      glue = false;
    } else {
      if (cur === null) cur = "";
      cur += ch;
    }
  }
  if (cur !== null) out.push(cur);
  return out;
}

/**
 * Interleave the primary bank's chunks with the secondary bank's chunks,
 * starting with the primary. The secondary bank is cyclically replenished
 * from its original contents whenever it runs out. When the primary bank
 * runs out of chunks, exactly one more chunk from the secondary source is
 * appended and the mix ends.
 */
export function mixChunks(primary: string[], secondary: string[]): string {
  if (primary.length === 0) return "";
  if (secondary.length === 0) return primary.join("");
  let out = "";
  let ia = 0;
  let ib = 0;
  while (ia < primary.length) {
    out += primary[ia];
    ia++;
    // After the last primary chunk this is the single "one more"
    // secondary chunk; otherwise it is the interleaved pairing chunk.
    out += secondary[ib % secondary.length];
    ib++;
    if (ia >= primary.length) break;
  }
  return out;
}

/**
 * Describe a format chunk as a count of polygon slots plus, for each gap
 * between consecutive polygons, whether a ":" glued them. Only the digit
 * and colon characters matter; everything else is ignored.
 */
function unitPattern(unit: string): { count: number; gaps: boolean[] } {
  const gaps: boolean[] = [];
  let seen = false;
  let colon = false;
  for (const c of unit) {
    if (c === ":") {
      if (seen) colon = true;
    } else if (SIDES_BY_INSTRUCTION[c] !== undefined) {
      if (seen) gaps.push(colon);
      seen = true;
      colon = false;
    }
  }
  return { count: gaps.length + (seen ? 1 : 0), gaps };
}

/**
 * Re-chunk the primary bank's chunks using the colon pattern of the
 * secondary (format) bank. The primary's own ":" markers are stripped and
 * each of its chunks supplies one polygon slot; the secondary is split
 * into format units (honouring its colons) which are cycled to decide how
 * many primary slots each group holds and where colons are inserted. The
 * primary dictates the output length; the format repeats when it runs out.
 */
export function formatChunks(primaryText: string, secondaryText: string): string {
  const prim = splitChunks(primaryText.replace(/:/g, ""));
  if (prim.length === 0) return "";
  const units = splitChunks(secondaryText).map(unitPattern);
  if (units.length === 0) return prim.join("");
  let out = "";
  let ip = 0;
  let iu = 0;
  while (ip < prim.length) {
    const { count, gaps } = units[iu % units.length];
    iu++;
    if (count <= 0) continue;
    const take = Math.min(count, prim.length - ip);
    for (let g = 0; g < take; g++) {
      if (g > 0 && gaps[g - 1]) out += ":";
      out += prim[ip + g];
    }
    ip += take;
  }
  return out;
}

/**
 * Mirror a bank's instruction text: swap every "<"/">" and append a
 * compensating "<" after each odd-sided digit. The extra turn corrects
 * the language's right-leaning default direction for odd polygons, so the
 * mirrored program traces the counter-clockwise path. Adjacent "<>" pairs
 * cancel during execution, as usual.
 */
export function mirrorText(s: string): string {
  let out = "";
  for (const c of s) {
    if (c === "<") out += ">";
    else if (c === ">") out += "<";
    else {
      out += c;
      const ns = SIDES_BY_INSTRUCTION[c];
      if (ns !== undefined && ns % 2 === 1) out += "<";
    }
  }
  return out;
}

/**
 * Back up a bank's instruction text: reverse the order of its polygon
 * chunks and swap every "<"/">" within them, appending a compensating "<"
 * after each odd-sided digit (the same right-leaning-default correction
 * the mirror needs). The result walks the path back to where it started,
 * so "/A 2> vA 2>" always returns the current polygon to the origin line.
 */
export function backupText(s: string): string {
  const chunks = splitChunks(s.replace(/:/g, ""));
  const flipped = chunks.map((c) => {
    let out = c.replace(/</g, "\u0001").replace(/>/g, "<").replace(/\u0001/g, ">");
    for (const ch of c) {
      const ns = SIDES_BY_INSTRUCTION[ch];
      if (ns !== undefined) {
        if (ns % 2 === 1) out += "<";
        break;
      }
    }
    return out;
  });
  return flipped.reverse().join("");
}

/**
 * Read one `m`/`f`/`|`/`/` operand at `prog[j]`: a bank letter A-Z, or an
 * anonymous [block] which is expanded to its instruction history on a
 * throwaway set (resolving nested +, v, m, f and <> cancellations).
 * Returns the operand text and the index of its final token.
 */
function readOperand<P>(
  prog: string[],
  j: number,
  seed: RegularPolygon<P>,
  cmd: string,
): { text: string; end: number } {
  const t = prog[j];
  if (t === "[") {
    const end = findBlockEnd(prog, j);
    const inner = prog.slice(j + 1, end).join("");
    const expanded = execute(seed, inner, new PolygonSet<P>(seed.geometry));
    return { text: expanded.history, end };
  }
  if (t !== undefined && t >= "A" && t <= "Z") {
    return { text: bank[t.charCodeAt(0) - 65], end: j };
  }
  throw new TileDriveError(
    `'${cmd}' operands must be bank letters A-Z or [blocks]`,
  );
}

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

    if (ch === ":") {
      // Chunk glue: inert for drawing (like whitespace), but preserved in
      // history so a later "m" can merge the surrounding chunks.
      history += ":";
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

    if (ch === "m") {
      // Mix: interleave the chunks of two banks. The first operand names
      // the primary source, the second the secondary source. Each operand
      // is a bank letter A-Z or an anonymous [block] (like "+N").
      const seed = new RegularPolygon<P>(
        UNATTACHED_ID,
        initial.spec,
        initial.geometry,
        {
          direction: initial.direction,
          colour: initial.colour,
          leaveTrail: initial.leaveTrail,
        },
      );
      const o1 = readOperand(prog, i + 1, seed, "m");
      const o2 = readOperand(prog, o1.end + 1, seed, "m");
      const mixed = mixChunks(splitChunks(o1.text), splitChunks(o2.text));
      const content = mixed.split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      // Drop the two operand tokens and splice the mixed program in
      // right after the 'm' (which stays in place and is skipped).
      prog.splice(i + 1, o2.end - i, ...content);
      continue;
    }

    if (ch === "f") {
      // Format: re-chunk the primary bank using the colon pattern of the
      // secondary (format) bank. The primary's own ":" markers are dropped
      // and the secondary cycles; the primary dictates the output length.
      const seed = new RegularPolygon<P>(
        UNATTACHED_ID,
        initial.spec,
        initial.geometry,
        {
          direction: initial.direction,
          colour: initial.colour,
          leaveTrail: initial.leaveTrail,
        },
      );
      const o1 = readOperand(prog, i + 1, seed, "f");
      const o2 = readOperand(prog, o1.end + 1, seed, "f");
      const formatted = formatChunks(o1.text, o2.text);
      const content = formatted.split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 1, o2.end - i, ...content);
      continue;
    }

    if (ch === "|") {
      // Mirror: execute the mirror of one bank (clockwise <-> counter-
      // clockwise). Operand is a bank letter A-Z or an anonymous [block].
      const seed = new RegularPolygon<P>(
        UNATTACHED_ID,
        initial.spec,
        initial.geometry,
        {
          direction: initial.direction,
          colour: initial.colour,
          leaveTrail: initial.leaveTrail,
        },
      );
      const o = readOperand(prog, i + 1, seed, "|");
      const content = mirrorText(o.text).split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 1, o.end - i, ...content);
      continue;
    }

    if (ch === "/") {
      // Backup: execute the reverse path of one bank (clockwise <->
      // counter-clockwise walk-back). Operand is a bank letter A-Z or a
      // [block]. "/A 2> vA 2>" returns the current to the origin line.
      const seed = new RegularPolygon<P>(
        UNATTACHED_ID,
        initial.spec,
        initial.geometry,
        {
          direction: initial.direction,
          colour: initial.colour,
          leaveTrail: initial.leaveTrail,
        },
      );
      const o = readOperand(prog, i + 1, seed, "/");
      const content = backupText(o.text).split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 1, o.end - i, ...content);
      continue;
    }

    if (ch === "s") {
      // Store: dump literal text into a bank slot verbatim, without
      // touching the current polygon, the set, or the history. The text
      // is the contents of a [...] block following the bank letter and
      // must have balanced [] and {}.
      const letter = prog[++i];
      if (letter === undefined || letter < "A" || letter > "Z") {
        throw new TileDriveError("'s' must be followed by a bank letter A-Z");
      }
      if (prog[i + 1] !== "[") {
        throw new TileDriveError("'sL' must be followed by a [text] block");
      }
      const end = findBlockEnd(prog, i + 1);
      const text = prog.slice(i + 2, end).join("");
      let square = 0;
      let brace = 0;
      for (const c of text) {
        if (c === "[") square++;
        else if (c === "]") {
          if (--square < 0) {
            throw new TileDriveError("unbalanced '[' in stored text");
          }
        } else if (c === "{") brace++;
        else if (c === "}") {
          if (--brace < 0) {
            throw new TileDriveError("unbalanced '{' in stored text");
          }
        }
      }
      if (square !== 0 || brace !== 0) {
        throw new TileDriveError("unbalanced brackets in stored text");
      }
      bank[letter.charCodeAt(0) - 65] = text;
      i = end; // skip the whole block; nothing is executed
      continue;
    }

    if (ch === "?") {
      // Conditional: probe the state, then splice in one of two banks.
      // Test kinds: a digit (not 2) -> grow that polygon on the active
      // edge and run the first bank if it would NOT collide (else the
      // second); "t" -> run the first bank if the current polygon is
      // leaving a trail; a colour -> run the first bank if any OTHER
      // polygon of that colour overlaps the current polygon (the empty
      // polygon never matches). The test itself runs nothing.
      const test = prog[++i];
      if (test === undefined) {
        throw new TileDriveError("'?' must be followed by a test");
      }
      let cond: boolean;
      if (test === "t") {
        cond = cur.leaveTrail;
      } else if (test === "2") {
        throw new TileDriveError("'?' test digit cannot be 2");
      } else if (SIDES_BY_INSTRUCTION[test] !== undefined) {
        const [from, to] = cur.edge();
        const probe: PolySpec<P> = {
          a: to,
          b: from,
          n: SIDES_BY_INSTRUCTION[test],
        };
        cond = set.findOverlapping(probe).length === 0;
      } else if (COLOUR_BY_INSTRUCTION[test] !== undefined) {
        const want = COLOUR_BY_INSTRUCTION[test];
        cond = set
          .findOverlapping(cur.spec)
          .some((p) => p.id !== cur.id && p.colour === want);
      } else {
        throw new TileDriveError(
          "'?' must be followed by a digit (not 2), 't', or a colour",
        );
      }
      const readBank = (j: number): { chars: string[]; end: number } => {
        const t = prog[j];
        if (t === "[") {
          const end = findBlockEnd(prog, j);
          return { chars: prog.slice(j + 1, end), end };
        }
        if (t !== undefined && t >= "A" && t <= "Z") {
          return { chars: bank[t.charCodeAt(0) - 65].split(""), end: j };
        }
        throw new TileDriveError(
          "'?' must be followed by two banks (A-Z or [blocks])",
        );
      };
      const o1 = readBank(i + 1);
      const o2 = readBank(o1.end + 1);
      const chosen = cond ? o1.chars : o2.chars;
      spliced += chosen.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 1, o2.end - i, ...chosen);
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

    if (ch === '"' || ch === "'") {
      flushRotate();
      history += ch;
      const step =
        ch === '"' ? COLOUR_STEP_UP : COLOUR_STEP_DOWN;
      cur.changeColour(step[cur.colour]);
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

  return { current: cur, updates, history };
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
