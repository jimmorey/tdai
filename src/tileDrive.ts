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

/**
 * A "+N" or "m" expansion captured for animation (see execute's opts).
 *
 * `program` is the executable program (after earlier expansions were
 * spliced in) with THIS expansion written out in full. Its text occupies
 * `[at, at + text.length)`. `width` is the length of the instruction as
 * written (e.g. 3 for "+4A") for reference.
 *
 * To show the animation at step k, replace `[at, at + text.length)` of
 * `program` with the first k + 1 `steps`' texts concatenated.
 */
export interface AnimExpansion {
  /** Start of this expansion's text in `program`. */
  at: number;
  /** Length of the instruction as written (3 for "+4A"). */
  width: number;
  /** The program the expansion splices in (all steps concatenated). */
  text: string;
  /** The executable program with this expansion written out. */
  program: string;
  /**
   * The script's characters split the way the executor consumed them
   * (whitespace dropped, a cancelled "<>" pair removed): one entry per
   * character that ran, so a UI can find this expansion in its own
   */
  /** The spliced program split into chunks, one chunk per animation step. */
  steps: AnimStep[];
}

export interface TileResult<P = Vec2> {
  /** The resulting "current" polygon. */
  current: RegularPolygon<P>;
  /** All updates performed, in order; deletions precede their additions. */
  updates: Update<P>[];
  /** The instruction history captured (what "x" would store). */
  history: string;
  /**
   * The "+N" / "m" expansions, in execution order, when execute() was
   * called with `opts.animate`; otherwise omitted.
   */
  animations?: AnimExpansion[];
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
 *    position. The mix starts with a chunk of the secondary and ends with
 *    a chunk of the primary: one S chunk, then an R chunk, alternating.
 *    A chunk begins at a polygon instruction and runs to the next polygon;
 *    colours, turns, trail toggles, braces and the rest ride on the
 *    current chunk. A ":" suppresses the chunk start of the polygon right
 *    after it, gluing the two into one chunk; a ":" not followed by a
 *    polygon is ignored. The secondary bank is cyclically replenished
 *    from its original contents whenever it runs out, so a primary of N
 *    chunks is paired with N secondary chunks (2N chunks in all). E.g.
 *    bank A="5p5p5p5p", bank B="4o", "mAB" -> "4o5p4o5p4o5p4o5p". Either
 *    operand may instead be an anonymous block: "m[...][...]".
 *
 *    A branch forks the secondary sequence: "{" saves the current
 *    secondary position so the branch's chunks pair from that same point,
 *    and "}" ends the branch and restores it, so the parent carries on
 *    where it forked. Neither brace starts a chunk. So with A="5p{6b}7o",
 *    B="4:4", "mAB" -> "4:45p{4:46b}4:47o" (6b pairs with 4:4, then 7o
 *    pairs afresh). A secondary chunk that opens a brace the primary does
 *    not close is repaired by closing it before the primary's own "}".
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
 *    branches are mirrored recursively, and turns in each polygon unit are
 *    gathered together so opposite pairs cancel. The result runs inline
 *    like "vR". Operand may be a [block]. E.g. bank A="46>46<", "|A" ->
 *    "46<46>"; A="454>5<" -> "45<4<5".
 *  - "/R": backup — execute the reverse of bank R (walk the path back to
 *    its start). The polygon units are emitted in reverse order with
 *    every "<"/">" swapped and a compensating "<" after each odd-sided
 *    digit; branches are reversed recursively and stay attached to their
 *    fork polygon, and turns in each unit are gathered so opposite pairs
 *    cancel. Operand may be a [block]. E.g. "/[44>44>4<46<4]" ->
 *    "46>44>4<44<4"; "/[5{:3}<:4:3]" -> "3<:4:5{:3<}"; "/A 2> vA 2>"
 *    returns the current to the origin line.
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
 *    suppresses the chunk start of the polygon right after it, merging
 *    that polygon into the chunk before (e.g. "4o<:5<<i:4r" is one chunk),
 *    altering the interleave. A ":" not followed by a polygon (as in
 *    "5:k>4" or "5p:{6b}") is meaningless and ignored.
 *
 * Splicing happens at the current position, so the captured history
 * (what "x" stores) reflects the instructions as they actually ran.
 *
 * Whitespace (space, tab, newline) between instructions is ignored.
 *
 * Every performed effect is recorded as a reversible Update and also
 * returned. Rotations of unattached polygons (e.g. the default current
 * before any digit) are not recorded: they have no effect on the set.
 *
 * Pass `{ animate: true }` to also collect an AnimExpansion for every
 * "+N" and "m" instruction (see expandForAnimation): each splits the
 * program it contributes into animation steps — "+5A" adds the whole of
 * A five times (one step per copy), and "mAB" one chunk of B then one of
 * A alternately (starting with B and ending with A) — so a UI can reveal
 * them one step at a time. It costs a little extra work and changes
 * nothing else.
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
 * new one (several chunks may be joined with repeated ":"). A "}": ends
 * a chunk too, as the end of the branch its "{" began, unless a ":" glued
 * it. An empty bank yields no chunks.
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
    if (SIDES_BY_INSTRUCTION[ch] !== undefined || ch === "}") {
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

interface MixChunk {
  /** The chunk's text. */
  text: string;
  /** Whether the chunk contains a polygon instruction. */
  hasPoly: boolean;
}

/**
 * Split a program into the chunks a "m" mix counts. A chunk begins at a
 * polygon instruction (a digit): colour changes, turns, trail toggles,
 * braces and the rest ride on the current chunk. A leading run before the
 * first polygon rides on that first chunk too, and a program with no polygon
 * at all is one chunk. A ":" suppresses the chunk start of the polygon
 * immediately after it (whitespace aside) — it glues that polygon to the
 * chunk before. A ":" not followed by a polygon (as in "5:k>4" or "5p:{6b}")
 * is meaningless and ignored, so the next polygon starts a new chunk as
 * usual. An empty program yields no chunks.
 *
 * A "+N<operand>" is one instruction: the count digit is not a polygon, and
 * a [block] operand contributes the chunks of the program it holds rather
 * than its brackets, so "+4[4p{<+3[4o]}]" gives the chunks of "4p{<+3[4o]}"
 * with the instruction's "[" on the first and its "]" on the last. A "+NB"
 * bank operand is kept as written; what the bank holds is chunked when the
 * bank is replayed.
 */
export function mixChunkList(s: string): string[] {
  return mixChunkInfos(s).map((c) => c.text);
}

function mixChunkInfos(s: string): MixChunk[] {
  const out: MixChunk[] = [];
  let cur = "";
  let hasPoly = false;
  // A ":" just seen suppresses the chunk start of an immediately following
  // polygon; any other instruction (whitespace aside) cancels it.
  let suppress = false;
  const flush = (): void => {
    if (cur !== "") out.push({ text: cur, hasPoly });
    cur = "";
    hasPoly = false;
  };
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === "+") {
      let j = k + 1;
      if (s[j] !== undefined && /[0-9a-z]/i.test(s[j])) j++;
      if (s[j] === "[") {
        const end = matchingBracket(s, j);
        if (end < 0) throw new TileDriveError("unmatched '[' in mix");
        const inner = mixChunkInfos(s.slice(j + 1, end));
        if (inner.length > 0) {
          cur += s.slice(k, j + 1) + inner[0].text;
          hasPoly = hasPoly || inner[0].hasPoly;
          suppress = false;
          for (let p = 1; p < inner.length; p++) {
            out.push({ text: cur, hasPoly });
            cur = inner[p].text;
            hasPoly = inner[p].hasPoly;
          }
          // The block's "]" closes the instruction: it rides on its last
          // chunk, the one running when "+N[F]" ends.
          cur += "]";
        } else {
          cur += s.slice(k, end + 1);
          suppress = false;
        }
        k = end;
        continue;
      }
      // A "+NB" bank operand is one character (a letter or a digit) and is
      // kept as written: consume it too so a digit operand ("+34") is not
      // re-read as a polygon.
      if (s[j] !== undefined && /[0-9a-z]/i.test(s[j])) j++;
      cur += s.slice(k, j);
      suppress = false;
      k = j - 1;
      continue;
    }
    if (ch === ":") {
      cur += ch;
      suppress = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      cur += ch;
      continue;
    }
    if (SIDES_BY_INSTRUCTION[ch] !== undefined) {
      if (!suppress && hasPoly) flush();
      cur += ch;
      hasPoly = true;
      suppress = false;
      continue;
    }
    // Every other instruction ({, }, colour, turn, trail, quote) rides on the
    // current chunk and cancels a pending ":".
    cur += ch;
    suppress = false;
  }
  flush();
  return out;
}

/** Index of the "]" matching the "[" at `start`, or -1 (depth-aware). */
function matchingBracket(s: string, start: number): number {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "[") depth++;
    else if (s[i] === "]" && --depth === 0) return i;
  }
  return -1;
}

/** Throws unless every brace in a mix operand finds its partner. */
function checkBraceBalance(parts: string[]): void {
  let depth = 0;
  for (const ch of parts.join("")) {
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) throw new TileDriveError("unmatched '}' in mix");
  }
  if (depth !== 0) throw new TileDriveError("unmatched '{' in mix");
}

/** The net "{" a text opens (a stray "}" makes it negative). */
function braceDelta(text: string): number {
  let depth = 0;
  for (const ch of text) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
  }
  return depth;
}

interface MixPart {
  /** The secondary chunk spliced before `chunk`; "" when there is none. */
  sec: string;
  /** The primary chunk (with its braces) after that secondary chunk. */
  chunk: string;
}

/**
 * The mix plan for two operand texts: one secondary chunk before each
 * primary chunk, N primary chunks taking N secondary chunks (2N in all),
 * the secondary repeating as it runs out.
 *
 * Braces fork the secondary sequence: "{" saves the current secondary
 * position, so the branch's chunks pair from the same point, and "}" ends
 * the branch and restores it, so the parent carries on where it forked.
 * Both braces ride on the chunk that holds them (see mixChunkList).
 *
 * The plan is flat and in splice order: an optional secondary, then primary
 * text. Concatenating it gives exactly what the mix splices.
 */
function mixPlan(primaryText: string, secondaryText: string): MixPart[] {
  const secs = mixChunkList(secondaryText);
  checkBraceBalance(secs);
  let cursor = 0;
  const take = () =>
    secs.length === 0 ? "" : secs[cursor++ % secs.length];
  const stack: number[] = [];
  const plan: MixPart[] = [];
  for (const chunk of mixChunkList(primaryText)) {
    const sec = take();
    for (const ch of chunk) {
      if (ch === "{") stack.push(cursor);
      else if (ch === "}") {
        if (stack.length === 0) throw new TileDriveError("unmatched '}' in mix");
        cursor = stack.pop()!;
      }
    }
    plan.push({ sec, chunk });
  }
  if (stack.length > 0) throw new TileDriveError("unmatched '{' in mix");
  return plan;
}

/**
 * Interleave the primary bank's chunks with the secondary bank's chunks:
 * one secondary chunk before each primary chunk, so N primary chunks give
 * 2N chunks with the secondary repeating. With braces the mix forks (see
 * mixPlan): a branch's chunks pair from the parent's point and the parent
 * resumes from it afterwards. Unbalanced operands throw.
 *
 * A secondary chunk may itself open a branch (a "{" without its "}"): the
 * primary's environment is what finally pops, so the mix closes whatever the
 * secondary left open wherever the primary closes a branch (and again at the
 * very end of the mix). The repair keeps the runtime's single brace stack
 * aligned with the primary's saved frame.
 */
export function mixChunks(primary: string[], secondary: string[]): string {
  checkBraceBalance(primary);
  checkBraceBalance(secondary);
  if (primary.length === 0) return secondary.length === 0 ? "" : secondary[0];
  return mixParts(primary.join(""), secondary.join(""))
    .map((p) => p.sec + p.chunk)
    .join("");
}

interface MixRun {
  /** The secondary chunk spliced at this point; "" when there is none. */
  sec: string;
  /** The primary text that follows, with secondary brace repairs applied. */
  chunk: string;
}

/**
 * The mix as an ordered list of splice runs: an optional secondary chunk,
 * then primary text, with the secondary-side brace repairs already applied.
 * A secondary brace still open where the primary closes a branch is closed
 * first (just ahead of the primary's "}"), so the primary's "}" pops the
 * primary's saved frame; any left open at the very end are closed there.
 * The animation and the splice both walk this list, so what the animation
 * reveals is exactly what mixChunks splices.
 */
function mixParts(primaryText: string, secondaryText: string): MixRun[] {
  const parts = mixPlan(primaryText, secondaryText);
  // Brace depth contributed by the secondary alone since the last primary
  // "}" reset it. If it is still open when the primary closes its branch,
  // the secondary's frame is on top of the primary's: close it first so the
  // primary's "}" pops the primary's saved state.
  let secDepth = 0;
  const runs: MixRun[] = [];
  for (const part of parts) {
    secDepth += braceDelta(part.sec);
    if (secDepth < 0) throw new TileDriveError("unmatched '}' in mix");
    let chunk = "";
    for (const ch of part.chunk) {
      if (ch === "}") {
        if (secDepth > 0) {
          chunk += "}".repeat(secDepth);
          secDepth = 0;
        }
      }
      chunk += ch;
    }
    runs.push({ sec: part.sec, chunk });
  }
  // A secondary branch left open at the very end of the mix.
  while (secDepth > 0) {
    runs.push({ sec: "", chunk: "}" });
    secDepth--;
  }
  return runs;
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
 * A piece of an instruction text split at braces: a single character or a
 * nested { ... } branch. Colons stay as characters; the scope transform
 * handles them at the depth they appear.
 */
type TextItem =
  | { kind: "ch"; ch: string }
  | { kind: "branch"; items: TextItem[] };

/** Parse a text into characters and nested brace branches. */
function parseTextItems(s: string): TextItem[] {
  let i = 0;
  const parseScope = (inBrace: boolean): TextItem[] => {
    const items: TextItem[] = [];
    while (i < s.length) {
      const ch = s[i++];
      if (ch === "{") {
        items.push({ kind: "branch", items: parseScope(true) });
      } else if (ch === "}") {
        if (!inBrace) throw new TileDriveError("unmatched '}'");
        return items;
      } else {
        items.push({ kind: "ch", ch });
      }
    }
    if (inBrace) throw new TileDriveError("unmatched '{'");
    return items;
  };
  return parseScope(false);
}

/** One output item while a unit is being backed up or mirrored. */
type OutItem =
  | { kind: "ch"; ch: string; turn: boolean; origTurn: boolean }
  | { kind: "branch"; text: string };

function isTurnOut(it: OutItem): boolean {
  return it.kind === "ch" && it.turn;
}

/**
 * Gather all turns in one region of a unit at the position of the first
 * turn that was written in the source (or at the start when the only turns
 * are compensating ones), cancelling opposite pairs. Turns commute with
 * colour changes and trail toggles on the current polygon, so moving them
 * together does not change the drawing; it removes "<>" pairs that would
 * otherwise only cancel later during execution.
 */
function groupTurns(items: OutItem[]): OutItem[] {
  let firstOrig = -1;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "ch" && it.origTurn) {
      firstOrig = i;
      break;
    }
  }
  let insertAt = 0;
  if (firstOrig >= 0) {
    for (let i = 0; i < firstOrig; i++) {
      if (!isTurnOut(items[i])) insertAt++;
    }
  }
  let net = 0;
  const rest: OutItem[] = [];
  for (const it of items) {
    if (isTurnOut(it) && it.kind === "ch") {
      net += it.ch === "<" ? 1 : -1;
    } else {
      rest.push(it);
    }
  }
  if (net !== 0) {
    const ch = net > 0 ? "<" : ">";
    const turns: OutItem[] = [];
    for (let k = 0; k < Math.abs(net); k++) {
      turns.push({ kind: "ch", ch, turn: true, origTurn: false });
    }
    rest.splice(insertAt, 0, ...turns);
  }
  return rest;
}

function renderOut(items: OutItem[]): string {
  let out = "";
  for (const it of items) out += it.kind === "branch" ? it.text : it.ch;
  return out;
}

/**
 * Transform one unit (one top-level polygon plus the modifiers and branches
 * that follow it, or a polygon-less run). Turns are swapped, branches are
 * transformed recursively, an odd-sided polygon gets its compensating "<",
 * and the turns of each side of the polygon are gathered so opposite pairs
 * cancel.
 */
function transformUnit(items: TextItem[], reverse: boolean): string {
  const out: OutItem[] = [];
  let polyIdx = -1;
  for (const it of items) {
    if (it.kind === "branch") {
      out.push({
        kind: "branch",
        text: "{" + transformScope(it.items, { reverse, keepLeadingColon: true }) + "}",
      });
      continue;
    }
    const ch = it.ch;
    const ns = SIDES_BY_INSTRUCTION[ch];
    const turn = ch === "<" || ch === ">";
    const mirrored = ch === "<" ? ">" : ch === ">" ? "<" : ch;
    out.push({ kind: "ch", ch: mirrored, turn, origTurn: turn });
    if (ns !== undefined && polyIdx < 0) {
      polyIdx = out.length - 1;
      // Odd-sided polygons need the turn; a 2 (a line) has no inside to
      // lean, so it gets none. Every side count is odd except the line's 2,
      // so "ns > 2" simply excludes the line.
      if (ns > 2 && ns % 2 === 1) {
        out.push({ kind: "ch", ch: "<", turn: true, origTurn: false });
      }
    }
  }
  if (polyIdx < 0) return renderOut(groupTurns(out));
  const prefix = groupTurns(out.slice(0, polyIdx));
  const digit = out[polyIdx];
  const trailing = groupTurns(out.slice(polyIdx + 1));
  return renderOut([...prefix, digit, ...trailing]);
}

/**
 * Transform one colon-free run of a scope: split it into polygon units,
 * transform each, and reverse their order when backing up.
 */
function transformSegment(items: TextItem[], reverse: boolean): string {
  const units: TextItem[][] = [];
  let cur: TextItem[] = [];
  let hasPoly = false;
  for (const it of items) {
    const isPoly = it.kind === "ch" && SIDES_BY_INSTRUCTION[it.ch] !== undefined;
    if (isPoly && hasPoly) {
      units.push(cur);
      cur = [];
      hasPoly = false;
    }
    cur.push(it);
    if (isPoly) hasPoly = true;
  }
  units.push(cur);
  const texts = units.map((u) => transformUnit(u, reverse));
  if (reverse) texts.reverse();
  return texts.join("");
}

/**
 * Transform a whole brace scope. Top-level colons separate segments; their
 * order reverses when backing up, so the colons stay between the same
 * polygons' reversed slots. A leading colon is kept inside a branch (it
 * glues the branch's first polygon to its parent's chunk) but dropped at
 * the top level, where it would glue to nothing.
 */
function transformScope(
  items: TextItem[],
  opts: { reverse: boolean; keepLeadingColon: boolean },
): string {
  let start = 0;
  let leading = "";
  while (start < items.length) {
    const it = items[start];
    if (it.kind !== "ch" || it.ch !== ":") break;
    leading += ":";
    start++;
  }
  const rest = items.slice(start);
  const segments: TextItem[][] = [];
  let cur: TextItem[] = [];
  for (const it of rest) {
    if (it.kind === "ch" && it.ch === ":") {
      segments.push(cur);
      cur = [];
    } else {
      cur.push(it);
    }
  }
  segments.push(cur);
  const texts = segments.map((seg) => transformSegment(seg, opts.reverse));
  if (opts.reverse) texts.reverse();
  let body = texts.join(":");
  if (leading && opts.keepLeadingColon) body = leading + body;
  return body;
}

/**
 * Mirror a bank's instruction text: swap every "<"/">" and append a
 * compensating "<" after each odd-sided digit. The extra turn corrects
 * the language's right-leaning default direction for odd polygons, so the
 * mirrored program traces the counter-clockwise path. Branches are
 * transformed recursively. Turns in each polygon unit are gathered together
 * so opposite pairs cancel textually rather than only during execution.
 */
export function mirrorText(s: string): string {
  return transformScope(parseTextItems(s), { reverse: false, keepLeadingColon: true });
}

/**
 * Back up a bank's instruction text: reverse the order of its polygon
 * units and swap every "<"/">" within them, appending a compensating "<"
 * after each odd-sided digit (the same right-leaning-default correction
 * the mirror needs). The result walks the path back to where it started,
 * so "/A 2> vA 2>" always returns the current polygon to the origin line.
 *
 * ":" glue is honoured: a colon-joined run stays glued and its polygons are
 * backed up within it, so "3i:4" becomes "4:3<i" (4 first) rather than
 * "43i<". A leading colon inside a branch is kept because it glues the
 * branch's polygon to its parent's chunk; a leading colon at the top level
 * glued to nothing and is dropped.
 *
 * Branches are reversed recursively and stay attached to their fork
 * polygon. The fork polygon moves with its unit when the main path is
 * reversed, so its branch appears after it in the backed-up text (e.g.
 * "5{:3}<:4:3" -> "3<:4:5{:3<}"). Nested branches work the same way, and
 * turns inside a branch are grouped independently of the enclosing unit.
 */
export function backupText(s: string): string {
  return transformScope(parseTextItems(s), { reverse: true, keepLeadingColon: false });
}

/** One intermediate state produced by expandForAnimation. */
export interface AnimStep {
  /** The program text spliced in by this step (e.g. "4o", "5p"). */
  text: string;
  /** Which bank the step's chunk came from ("A".."Z"), or "" if none. */
  from: string;
}

/**
 * Expand a "+N" or "m" instruction into the sequence of programs that it
 * contributes, one step per animation frame. Nothing is executed and the
 * banks are only read; concatenating the steps' text yields exactly the
 * program that the instruction would splice in.
 *
 *  - "+N<W>": one step per copy — W's whole program, N times. Repetition
 *    is deliberately NOT chunked: "+5A" with A="4o5b" is five steps of
 *    "4o5b", and "+4A" with A="4" is four steps of "4". A count of 0 (or
 *    an unreadable one) yields one empty step.
 *  - "m<W1><W2>": one step per splice run of the mix (see mixParts): a chunk
 *    of W2, then one of W1, and so on. A chunk begins at a polygon and
 *    carries its braces, so a fork and its closing "}" ride on the chunks
 *    that hold them; the steps join back to exactly what mixChunks splices.
 *
 * `start` is the "+" count's base-36 value (ignored for "m"); `end` is the
 * index of the first operand and `readOperand(j)` returns the operand at j
 * (its text, its final token index, and its bank letter if it names one).
 */
export function expandForAnimation(
  cmd: string,
  start: number,
  end: number,
  readOperand: (j: number) => { text: string; end: number; letter: string },
): AnimStep[] {
  const op1 = readOperand(end);
  if (cmd === "+") {
    // Repetition is not chunked: each step is one whole copy of the
    // operand's program, so "+5A" is five steps however many polygons A
    // holds.
    const from = op1.letter;
    if (Number.isNaN(start) || start <= 0) return [{ text: "", from: "" }];
    const out: AnimStep[] = [];
    for (let n = 0; n < start; n++) out.push({ text: op1.text, from });
    return out;
  }
  // "m": one step per splice run of the mix (see mixParts): a secondary
  // chunk before each primary chunk. A chunk begins at a polygon and carries
  // its braces, so a branch's "{" and "}" ride on the chunks that hold them;
  // a step can still end inside an open branch, and whatever draws a partial
  // mix closes those for the frame.
  const op2 = readOperand(op1.end + 1);
  if (op1.text === "" && op2.text === "") return [{ text: "", from: "" }];
  const plan = mixParts(op1.text, op2.text);
  const out: AnimStep[] = [];
  for (const part of plan) {
    if (part.sec !== "") out.push({ text: part.sec, from: op2.letter });
    if (part.chunk !== "") out.push({ text: part.chunk, from: op1.letter });
  }
  return out.length === 0 ? [{ text: "", from: "" }] : out;
}

/**
 * The bank slot a bank operand names, or -1 if `tok` is not an operand. A
 * slot is one character: a letter, read case-insensitively (a lower-case "a"
 * names bank 10, A — the letter-number rule the base-36 "+" count uses), or a
 * digit naming a bank by its number in an operand slot, where a digit can
 * only be a bank number ("m45" mixes banks 4 and 5, "+40" repeats bank 0).
 */
function bankSlot(tok: string | undefined): number {
  if (tok === undefined || tok.length !== 1) return -1;
  if (tok >= "A" && tok <= "Z") return tok.charCodeAt(0) - 65;
  if (tok >= "a" && tok <= "z") return tok.toUpperCase().charCodeAt(0) - 65;
  if (tok >= "0" && tok <= "9") return tok.charCodeAt(0) - 48;
  return -1;
}

/**
 * Read one `m`/`f`/`|`/`/` operand at `prog[j]`: a bank operand (one
 * character — see bankSlot), or an anonymous [block] which is expanded to its
 * instruction history on a throwaway set (resolving nested +, v, m, f and
 * <> cancellations). Returns the operand text, the index of its final
 * token, and the bank letter it names ("" for a [block]).
 */
function readOperand<P>(
  prog: string[],
  j: number,
  seed: RegularPolygon<P>,
  cmd: string,
): { text: string; end: number; letter: string } {
  const t = prog[j];
  if (t === "[") {
    const end = findBlockEnd(prog, j);
    const inner = prog.slice(j + 1, end).join("");
    const expanded = execute(seed, inner, new PolygonSet<P>(seed.geometry));
    return { text: expanded.history, end, letter: "" };
  }
  const slot = bankSlot(t);
  if (slot >= 0) {
    return { text: bank[slot], end: j, letter: String.fromCharCode(65 + slot) };
  }
  throw new TileDriveError(
    `'${cmd}' operands must be a bank (a letter or a digit) or a [block]`,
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
  opts: { animate?: boolean } = {},
): TileResult<P> {
  const anim: AnimExpansion[] | null = opts.animate ? [] : null;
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

  // Animation descriptors report the "+N" / "m" expansion in ORIGINAL-script
  // coordinates, so the loop index is mapped back through `offset`: the net
  // growth of every splice so far. Every splicing instruction ([ ], v, +, m,
  // f, |, /, ?) adds its delta here, not only the two that are animated.
  let offset = 0;
  function originalIndex(liveIndex: number): number {
    return liveIndex - offset;
  }
  function captureAnim(
    at: number,
    width: number,
    content: string[],
    steps: AnimStep[],
  ): void {
    if (!anim) return;
    anim.push({
      at: originalIndex(at),
      width,
      text: content.join(""),
      steps,
      program: "", // the caller fills in the original script
    });
  }

  // Same shape as the "m" seed below: a copy of the initial current
  // polygon for expanding [block] operands on a throwaway set.
  function animSeed(): RegularPolygon<P> {
    return new RegularPolygon<P>(
      UNATTACHED_ID,
      initial.spec,
      initial.geometry,
      {
        direction: initial.direction,
        colour: initial.colour,
        leaveTrail: initial.leaveTrail,
      },
    );
  }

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
      offset += content.length - (end - i + 1);
      i--; // reprocess this position, now holding the contents
      continue;
    }

    if (ch === "v") {
      const slot = bankSlot(prog[i + 1]);
      if (slot < 0) {
        throw new TileDriveError("'v' must be followed by a bank (a letter or a digit)");
      }
      const content = bank[slot].split("");
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      prog.splice(i + 2, 0, ...content);
      offset += content.length;
      i++; // continue at the end of the operand
      continue;
    }

    if (ch === "+") {
      const plusAt = i;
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
      const opStart = i;
      const slot = bankSlot(target);
      // Width of the instruction text: "+", the count, and the operand (a
      // bank operand, or the whole [block]).
      const opEnd = target === "[" ? findBlockEnd(prog, i) : i;
      const width = opEnd - plusAt + 1;
      // The animation reads the operand once, before the program is spliced
      // (afterwards the operand tokens are overwritten).
      const plusOp = anim ? readOperand(prog, opStart, animSeed(), "+") : null;
      const plusSteps = plusOp
        ? expandForAnimation("+", reps, opStart, () => plusOp)
        : [];
      let content: string[];
      if (target === "[") {
        content = prog.slice(opStart + 1, opEnd);
      } else if (slot >= 0) {
        content = bank[slot].split("");
      } else {
        throw new TileDriveError(
          "'+N' must be followed by a bank letter or digit, or a [block]",
        );
      }
      spliced += content.length * reps;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      const copies: string[] = [];
      for (let r = 0; r < reps; r++) copies.push(...content);
      // `offset` maps a live index back to the original script (see
      // originalIndex). A [block] operand's "[" and "]" are spliced away
      // here, and a bank operand's copies are inserted after it; either way
      // only this step's own change to the live array belongs here, so
      // measure it: a fixed formula for the nested case is easy to get wrong
      // (see the repeated-block test).
      const before = prog.length;
      if (anim) captureAnim(plusAt, width, copies, plusSteps);
      if (target === "[") {
        prog.splice(opStart, opEnd - opStart + 1, ...copies);
        i = opStart - 1; // continue just before the copies
      } else {
        prog.splice(opEnd + 1, 0, ...copies);
      }
      offset += prog.length - before;
      continue;
    }

    if (ch === "m") {
      // Mix: interleave the chunks of two banks. The first operand names
      // the primary source, the second the secondary source; the mix
      // starts with a secondary chunk and ends with a primary chunk. Each
      // operand is a bank letter A-Z or an anonymous [block] (like "+N").
      const seed = animSeed();
      const o1 = readOperand(prog, i + 1, seed, "m");
      const o2 = readOperand(prog, o1.end + 1, seed, "m");
      const mixed = mixChunks(mixChunkList(o1.text), mixChunkList(o2.text));
      const content = mixed.split("");
      // The steps come from the operands already read above (a [block] is
      // not re-expanded a second time).
      const mixSteps = anim
        ? expandForAnimation("m", 0, i + 1, (j) =>
            j === i + 1 ? o1 : j === o1.end + 1 ? o2 : readOperand(prog, j, animSeed(), "m"),
          )
        : [];
      spliced += content.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      // The mixed program replaces the "m" and all of its operand tokens
      // (which the loop then runs).
      if (anim) captureAnim(i, o2.end - i + 1, content, mixSteps);
      prog.splice(i + 1, o2.end - i, ...content);
      offset += content.length + 1 - (o2.end - i + 1);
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
      offset += content.length + 1 - (o2.end - i + 1);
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
      offset += content.length + 1 - (o.end - i + 1);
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
      offset += content.length + 1 - (o.end - i + 1);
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
        // A bank operand: a letter in either case or a digit (see bankSlot).
        const slot = bankSlot(t);
        if (slot >= 0) {
          return { chars: bank[slot].split(""), end: j };
        }
        throw new TileDriveError(
          "'?' must be followed by two banks (letters, digits or [blocks])",
        );
      };
      const o1 = readBank(i + 1);
      const o2 = readBank(o1.end + 1);
      const chosen = cond ? o1.chars : o2.chars;
      spliced += chosen.length;
      if (spliced > MAX_EXPANSION) {
        throw new TileDriveError("expansion limit exceeded");
      }
      // The chosen bank replaces the "?" and ALL of its operand tokens. (The
      // second bank is one token wide or a [block]; consuming it whole keeps
      // a mixed-width pair from leaving a stray bank to run.)
      prog.splice(i + 1, o2.end - i, ...chosen);
      offset += chosen.length + 1 - (o2.end - i + 1);
      continue;
    }

    if (ch === "x") {
      flushRotate();
      const slot = bankSlot(prog[i + 1]);
      if (slot < 0) {
        throw new TileDriveError("'x' must be followed by a bank (a letter or a digit)");
      }
      i++;
      bank[slot] = history;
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

  if (!anim) return { current: cur, updates, history };
  // Every descriptor's `program` is the original script; `at`/`text` locate
  // the expansion within it (normalised: "," and "." became "<", ">").
  for (const a of anim) a.program = script;
  return { current: cur, updates, history, animations: anim };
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
