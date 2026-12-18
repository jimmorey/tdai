# tdai

A TypeScript library for handling and storing **sets of regular polygons**, with
fast overlap queries and a pluggable geometry layer (Euclidean today; spherical,
hyperbolic, and quotient spaces such as the Mobius strip by implementing one
interface).

## The encoding

A regular polygon is fully described by **two points and a side count**:

```ts
type PolySpec = { a: Vec2; b: Vec2; n: number }  // a -> b is one edge, clockwise
```

- The directed edge `a -> b` is traversed in **clockwise** order.
- The polygon's interior therefore lies to the **RIGHT** of `a -> b`
  (standard math orientation, y up).
- All other vertices are derived: the circumcenter is
  `midpoint(a,b) + rightNormal(a->b) * (s/2)·cot(pi/n)` and the remaining
  vertices are rotations of `a` about it in steps of `-2pi/n`.

```
        a ●───────►● b          interior is below the arrow
          ┌─────────┐
          │         │
          └─────────┘
```

## Install

```sh
npm install tdai
```

Requires Node >= 20. (On Termux, install with `npm install --no-bin-links`;
see [Termux notes](#termux-notes).)

## Usage

```ts
import { EuclideanGeometry, PolygonSet } from "tdai";

const set = new PolygonSet(new EuclideanGeometry());

// A unit square [0,1]^2: top edge traversed left->right (clockwise).
set.add({ a: { x: 0, y: 1 }, b: { x: 1, y: 1 }, n: 4 });
// A square [1,2]x[0,1] touching the first along x = 1.
set.add({ a: { x: 1, y: 1 }, b: { x: 2, y: 1 }, n: 4 });
// A pentagon.
set.add({ a: { x: 5, y: 5 }, b: { x: 6, y: 5 }, n: 5 });

// Does a NEW polygon overlap anything stored? (positive-area only;
// mere touching does NOT count)
set.overlapsAny({ a: { x: 0.5, y: 1.5 }, b: { x: 1.5, y: 1.5 }, n: 4 }); // true

// Which polygons overlap it?
const hits = set.findOverlapping({ a: { x: 0.5, y: 1.5 }, b: { x: 1.5, y: 1.5 }, n: 4 });
hits.map((p) => p.id); // ids of overlapping stored polygons

// Self-query: every overlapping pair in the set
set.allOverlappingPairs(); // [[polyA, polyB], ...] unordered, each pair once

// Lifecycle
const p = set.add({ a: { x: 10, y: 11 }, b: { x: 11, y: 11 }, n: 3 });
p.vertices; // all 3 vertices, clockwise, derived from the encoding
p.bbox;     // axis-aligned bounding box
set.remove(p.id);
set.size;
[...set];   // iterate stored polygons in insertion order
set.toSpecs(); // export encodings for serialization
```

### API

**`PolygonSet`** — the store (generic over the point type `P`):

| Method | Description |
|---|---|
| `add(spec, attrs?)` / `addMany(specs)` | expand encoding, index, and store; optional initial `{ direction, colour }`; throws `InvalidPolygonError` for `n < 2`, non-integer `n`, `a === b`, or non-finite coordinates. Empty polygons (`n === 2`) are not stored — an unattached copy is returned |
| `addPolygon(poly)` | attach an externally created polygon (e.g. from `RegularPolygon.create`) under a fresh id, preserving its attributes; empty polygons are not stored (input returned as-is) |
| `remove(id)` / `has(id)` / `get(id)` / `clear()` | lifecycle |
| `size` / `list()` / iteration | access |
| `overlapsAny(spec)` | fast "does this new polygon hit anything?" |
| `findOverlapping(spec)` / `findOverlappingIds(spec)` | all stored polygons overlapping the encoding |
| `allOverlappingPairs()` | every overlapping pair among stored polygons |
| `toSpecs()` | export geometric encodings only (round-trips with `addMany`) |
| `toRecords()` / `loadRecords(records)` | export/import `PolygonRecord { spec, direction, colour }` snapshots; `loadRecords` replaces the set (JSON-safe, validated before clearing) |

**`EuclideanGeometry`** — helpers beyond the `Geometry` interface:
`circumcenter`, `circumradius`, `inradius`, `edgeLength`, `area`,
`perimeter`, `containsPoint` (strict interior), `validate`.

**`HyperbolicGeometry`** — the same surface on the hyperbolic plane in the
Poincaré-disk model (points live in the open unit disk; the unit circle is
the ideal boundary). Edges are geodesic arcs, so `edgeLength` is the
hyperbolic side length `d(a, b) = 2·atanh(|b − a| / |1 − conj(a)b|)` and
`vertices` places the corners on the hyperbolic circumcircle
(`sinh R = sinh(s/2) / sin(π/n)`); `boundary(a, b, n)` returns a dense
polyline of the curved edges for rendering and the curved-shape tests.
`add`/`defaultCurrent` accept a `halfLength` so the seed line can span any
hyperbolic side length (`defaultCurrent(geom, tanh(side / 4))`).

`hyperbolicInteriorAngle(s, n)` is the interior angle of a regular `n`-gon
of side `s`; it decreases from the Euclidean `(n − 2)π/n` at `s → 0` toward
`0` as `s` grows. `hyperbolicCycleSideLength(sides)` inverts it: given the
side counts of the polygons meeting around a vertex (e.g. `[4, 4, 4, 4, 4]`),
it returns the common side length for which their interior angles sum to
exactly `2π` — the length of the corresponding regular tiling. It returns
`{ ok: false, reason }` when no such length exists, i.e. when the Euclidean
angle sum is already `≤ 2π` (the cycle tiles or overlaps the Euclidean
plane, e.g. `[4, 4, 4, 4]`).

## Polygon attributes: `direction` and `colour`

Each `RegularPolygon` carries two mutable integer indices:

- **`direction`** — the *active edge*. `0` is the encoding edge
  (`vertices[0] -> vertices[1]`); `+1` steps to the next clockwise edge, and
  the index wraps modulo `n` (so `n` is equivalent to `0`).
  Defaults to `n / 2` for even `n` and `Math.floor(n / 2) + 1` for odd `n`
  — the edge opposite the encoding edge — unless overridden via
  `add(spec, { direction })`. `right()` / `left()` step it by ±1; `edge()`
  returns the active directed edge `[from, to]`.
- **`colour`** — an index into the static 10-entry palette `TD_COLOURS`
  (`{ r, g, b }` 8-bit): red, orange, yellow, green, olive, blue, purple,
  pink, light-grey, dark-grey. It wraps modulo 10: `changeColour(i)` sets
  it, `upColour()` / `downColour()` step ±1 with wrap. The tileDrive
  language reaches the same palette through the characters
  `r o y g l b p i a k` (`COLOUR_BY_INSTRUCTION`).
- **`leaveTrail`** — boolean (default `true`): whether tileDrive digit and
  colour instructions persist the polygon into the `PolygonSet`. Grown
  children inherit it from their parent.

**`RegularPolygon.create(rp, ns)`** builds a new polygon of `ns` sides on
`rp`'s active edge, traversed **in reverse** — so the new polygon grows
outward across that edge — carrying the same `colour`, starting at
`direction` 0, with `id === UNATTACHED_ID` (-1). Store it with
`PolygonSet.addPolygon()`:

```ts
import { RegularPolygon, PolygonSet, EuclideanGeometry } from "tdai";

const set = new PolygonSet(new EuclideanGeometry());
const base = set.add({ a: { x: 0, y: 1 }, b: { x: 1, y: 1 }, n: 4 }, { colour: 1 });

// Grow a strip of squares upward: create() uses the ACTIVE edge, and the
// created square's edge 0 is the shared one, so step to the opposite edge.
let prev = base;
for (let k = 0; k < 4; k++) {
  prev = set.addPolygon(RegularPolygon.create(prev, 4));
  prev.direction = 2; // opposite edge -> the strip keeps growing outward
}

prev.right();          // step active edge clockwise
prev.upColour();       // colour index +1, wrapping at 10
prev.changeColour(7);  // set directly (wraps mod 10)
```

Since outward-grown polygons only *touch* their parent, the strip above has
zero overlapping pairs — `set.allOverlappingPairs()` returns `[]`.

### How queries stay fast

1. Each polygon's bbox goes into an **R-tree** ([rbush](https://github.com/mourner/rbush)).
2. A query expands the encoding to vertices + bbox, fetches bbox candidates
   from the tree — O(log n)-ish.
3. Candidates are tested precisely with the **Separating Axis Theorem**
   (regular polygons are convex, so SAT is necessary and sufficient).
   Projection overlap must exceed `eps` (default `1e-9`) on every axis, so
   touching polygons — sharing an edge or a vertex — are correctly reported
   as **not** overlapping (see
   [Known open issue: exact-fit hyperbolic tilings](#known-open-issue-exact-fit-hyperbolic-tilings-unresolved)
   for where that judgement gets delicate).

### Known open issue: exact-fit hyperbolic tilings (unresolved)

A side length taken from `hyperbolicCycleSideLength` makes the polygons around a vertex
sum to exactly `2π`, so the contacts the resulting tiling makes are *tangencies* — clearance
exactly 0 — and "touching" versus "overlapping" becomes a floating-point judgement. Census of
`sA[?4[4][4']?5[5.][,,t5.t]]5+3[+uA]` at the `(4,4,5,6)` length (90 `?4` + 90 `?5` probes; 162
tiles stored = 90 squares + 72 pentagons; 91 pentagons grown, 19 of them as trail-off hops; no
`?4` collision reported). For each `?4` probe, consider its best signed SAT overlap against the tiles
it shares no edge with — the quantity that gets compared to `eps`:

- **no probe comes near `eps`**: over all 90 probes the largest reading is 7.1e-11 — **1/14 of
  `eps` (`1e-9`)** — while most probes read `0` or a bare 1e-16, and none shows a real gap;
- the *number* of exact zeros is definition-dependent (treating vertices as shared when they are
  bit-identical → 74; within 1e-12 → 86; within `eps` → 88), so counts are not quoted. What survives
  every rule is the bound: the closest non-adjacent contact never exceeds 1/14 of `eps`.

There is effectively no margin anywhere in the run. Two numerical facts say why:

- the walk climbs out to `|z| = 0.99796`. There a tile edge has `|b − a| = 1.8e-3` against
  `|1 − conj(a)b| = 4.5e-3` in `d(a,b) = 2·atanh(|b − a| / |1 − conj(a)b|)` — both terms are small
  differences of numbers near 1, and the construction is correspondingly ill-conditioned: edge
  lengths *inside a single stored polygon* deviate from the nominal side length by 3e-12 (up to
  7e-12 across the sweep below) — roughly 10⁴ times one coordinate rounding — so the tiles the probes
  are measured against are only that geometrically faithful;
- `sat` compares the axis overlap with an **absolute** `eps` in Poincaré-disk coordinates, while a
  tile shrinks 180× (measured) from its first position to that radius, so one absolute `eps` is not
  the same physical tolerance anywhere — and it is the same value used in the Euclidean plane.

So the verdict follows the last bits of the input. Over `side = solved + du·2⁻⁵³` for du from -600
to +600, the reported `?4` collisions wander **non-monotonically** — clean at du = -600, -180, -60,
-24, -3, 0, +8, +24, +600; one at du = -12, +3, +60, +180; two at du = +4, +12 — and each such
collision is 1.16e-9 … 2.95e-9 deep, a mere 1–3 × `eps`, always one of the last probes of the run
landing on an early tile: #13 (a square) or #14 (a pentagon). The collisions this script actually
*intends* (the 19 `?5` hops over the empty hexagons) are 7.8e-2 … 5.5e-1 deep, seven to nine orders
larger. The solver's final double is itself engine-dependent: V8 here yields `0.8722684129508649`,
while the run that printed the marker had `0.8722684129508644` — 4 ulp apart, the same scale as the
flip window, which is why the same script and the same cycle read differently on two machines.

What is **not** settled: whether at the exact root the flagged site is a true tangency or a real
overlap of a few parts in 10⁹. That needs the recorded walk replayed in ~60-digit arithmetic with
identical inputs; not done, so the question stays open (all measurements above are doubles only,
taken from the built library under Node v26/V8 by driving `execute()` with `findOverlapping` wrapped
to log each probe's signed SAT margin — not committed as tests).

Left unfixed deliberately for now: scaling `eps` by the local conformal factor, or requiring the
penetration to exceed a fraction of the polygon's own size, would silence this false marker at the cost
of ignoring microscopic real overlaps — exactly what a `?N` probe is for — and nothing recovers accuracy
at a configuration that is degenerate by construction. Until then, read an isolated `?N` hit at the end
of a long cycle-solved walk as a boundary case, not as a layout error.

## The tileDrive text language

`tileDrive.ts` defines a tiny one-character instruction language that grows
coloured, directioned polygons into a `PolygonSet`. `execute(current, script,
set)` runs the script and returns the resulting `current` plus a list of
**reversible updates** it performed on the set; `undo(set, updates)` rewinds
them exactly (ids, directions and colours included).

| Char | Instruction |
|---|---|
| `3`–`9` | create the regular 3..9-gon on the current polygon's **active edge**, traversed in reverse (grows outward across that edge), carrying the current colour and trail flag; becomes the new current |
| `0` / `1` | create a decagon / hendecagon (same rules) |
| `2` | create the **empty polygon** — a line (n = 2); with zero area it never overlaps anything and is never stored in the set |
| `<` / `>` | rotate the current polygon's direction left (CCW) / right (CW) by one edge; `,` and `.` are accepted aliases. Adjacent opposite pairs `<>` and `><` cancel out and leave no trace in history, banks, or updates |
| `r` `o` `y` `g` `l` `b` `p` `i` `a` `k` | set the current colour to red, orange, yellow, green, olive, blue, purple, pink, light-grey, dark-grey |
| `"` / `'` | step the current colour forward through the permutation `(01234567)(89)` / back through `(07654321)(89)` (the inverse); persists like a colour letter when the trail is on |
| `t` | toggle the current polygon's `leaveTrail` (inherited by everything grown from it; default **on**) |
| `{` / `}` | save / restore the current polygon (position, direction, colour, trail): growth branches inside the braces and resumes from the saved polygon afterwards; polygons made inside stay in the set |
| `vA`–`vZ` | execute the program stored in bank slot A–Z inline. Any bank operand below is one character: a letter (either case — `a` is bank A) or a digit naming the bank by number (`v1`, `m45`; in an operand slot a digit can only be a bank) |
| `xA`–`xZ` | erase the PolygonSet (as reversible removals), store the instruction history that produced its contents into bank slot A–Z, and reset the current polygon to a fresh copy of the initial one (the empty polygon centered on (0,0)) |
| `[...]` | anonymous bank: the enclosed program is spliced in and executed once |
| `+`N + target | repeat-target: `N` is a base-36 count (`0`–`9`, `a`=10 .. `z`=35); the target is a bank operand or a `[block]`. `+7A` appends bank A seven times; `+5[4o5b]` splices `4o5b` five times. A branch inside a repeated `[block]` is balanced per copy, whether the block is written out (`+4[6{>444}]`) or replayed from a bank (`sA[+4[6{>444}]] vA`): both give `6{>444}6{>444}6{>444}6{>444}`. With `{ animate: true }` it reveals one whole copy per step (repetition is not chunked) (see [Animating `+` and `m`](#animating--and-m)) |
| `mRS` | mix: interleave the **chunks** of bank R (primary) with those of bank S (secondary), splicing the result in at the current position. The mix **starts with a chunk of S and ends with a chunk of R**: one S chunk, then an R chunk, alternating. A chunk begins at a polygon instruction and runs to the next polygon: colours, turns, trail, braces and the rest ride on the current chunk (a leading run rides on the first chunk, and a `+`N`[block]` contributes the chunks of the program it holds — its count is not a polygon, and its `[` and `]` ride on the first and last of those chunks). A `:` suppresses the chunk start of the polygon right after it, gluing the two into one chunk; a `:` not followed by a polygon (as in `5:k>4` or `5p:{6b}`) is ignored. The secondary bank is cyclically replenished when it runs out, so R's N chunks give exactly 2N chunks (N S chunks and N R chunks). Either operand may be a `[block]`. E.g. `A="5p5p5p5p"`, `B="4o"`, `mAB` → `4o5p4o5p4o5p4o5p`. **Braces fork the secondary:** `{` forks the current sequence of secondary chunks so the branch's chunks pair from the same point, and `}` ends the branch, discarding the branch's copy so the parent continues where it forked — with `A="5p{6b}7o"`, `B="4:4"`, `mAB` → `4:45p{4:46b}4:47o`. A branch may run across chunks (`5p{6b7o}8i` against `4:4` gives `4:45p{4:46b4:47o}4:48i`), and neither brace starts a new chunk. A secondary chunk that opens a brace the primary does not close is repaired by closing it first, so the primary's own `}` still pops its frame. With `{ animate: true }` the chunks alternate B, A, B, A, ... one per step, ending on A |
| `fRS` | format: re-chunk bank R (primary) using the colon pattern of bank S (the format). The primary's `:` markers are stripped and each of its chunks supplies one polygon slot; bank S is split into format units (honouring its colons) which cycle to set how many slots each group holds and where `:` goes. The primary dictates the output length; the format repeats when it runs out. Operands may be `[blocks]`. E.g. `f[+a[5]][3:3]` → `5:55:55:55:55:5` |
| `\|R` | mirror: execute the mirror of bank R (clockwise ↔ counter-clockwise), like `vR` but reflected. Every `<`/`>` is swapped and each odd-sided digit gains a compensating `<` (correcting the right-leaning default direction); branches are mirrored recursively, and turns in each polygon unit are gathered together so opposite pairs cancel. Operand may be a `[block]`. E.g. `A="46>46<"`, `\|A` → `46<46>`; `A="454>5<"` → `45<4<5` |
| `/R` | backup: execute the reverse of bank R (walk the path back to its start). The polygon units are emitted in reverse order with every `<`/`>` swapped and a compensating `<` after each odd-sided digit; branches are reversed recursively and stay attached to their fork polygon, and turns in each unit are gathered so opposite pairs cancel. A `:`-joined run stays glued and its polygons are backed up within it (`3i:4` → `4:3<i`). Operand may be a `[block]`. E.g. `/[44>44>4<46<4]` → `46>44>4<44<4`; `/[5{:3}<:4:3]` → `3<:4:5{:3<}`; `/A 2> vA 2>` always returns the current to the origin line |
| `:` | chunk glue: no drawing effect (inert like whitespace) but kept in the history, so a later `m` suppresses the chunk start of the polygon right after it and merges that polygon into the chunk before (several may be joined, e.g. `4o<:5<<i:4r` is one chunk), altering the interleave. E.g. `m[5>r:5p5i<:5r][4o]` → `4o5>r:5p4o5i<:5r`. A `:` not followed by a polygon (e.g. `5:k>4` or `5p:{6b}`) is meaningless and ignored |
| `sL[TEXT]` | store: write `TEXT` verbatim into bank slot L (replacing it) without running anything — the current polygon, the set and the history are untouched. The text is the raw contents of the following `[...]` block, which must have balanced `[]` and `{}`. E.g. `sA[+5[5<5>i]]` sets bank A to `+5[5<5>i]` |
| `?TEST B1 B2` | conditional: evaluate `TEST` against the current state, then splice in bank `B1` (true) or `B2` (false); each bank is a letter `A-Z` or a `[block]`. `TEST` is a digit (not `2`) → true when that many-gon grown on the active edge would **not** collide with the set; `t` → true when the current polygon is leaving a trail; a colour → true when some **other** polygon of that colour overlaps the current polygon (the empty polygon is never true). The test runs nothing. E.g. `?3[3p][y<3r]` |

Whitespace between instructions is ignored; unmatched braces throw
`TileDriveError` before anything is mutated. On the hyperbolic plane, a digit test at a
cycle-solved side length probes a contact whose exact clearance is 0 — see
[Known open issue: exact-fit hyperbolic tilings](#known-open-issue-exact-fit-hyperbolic-tilings-unresolved)
for why such a hit can be a rounding boundary rather than a blocked tile.

### The bank

`bank` is an array of 26 strings (index 0 = `"A"`). `execute` tracks the
instructions it has run since the start or the last `x`; `xL` saves that
history into bank `L`, empties the set, and rewinds the turtle to the
initial current polygon (a fresh copy — for `defaultCurrent()`, the
empty polygon centered on (0,0)). `vL`, `[...]` and `+N...` splice
program text into the execution at the current position, so a later `x`
captures the *expanded* history. Banks persist across calls
(`resetBank()` clears them).

```
"55xA77vAvA"
  55      two pentagons
  xA      bank A = "55", set erased
  77      two heptagons
  vA vA   four pentagons (bank A replayed twice)
→ set: 2 heptagons + 4 pentagons, bank A = "55"
```

Because splicing happens live, banks can grow themselves:

```
"xA xB +4[vB 4r> vA xB vA 4o xA] vB"
→ bank B ends up "4r>4r>4o4r>4o4o4r>4o4o4o" (each pass captures a longer program)
```

Digits **and** colour instructions persist their result to the set only
while `leaveTrail` is set; with the trail off they just move the current
polygon around invisibly — `"4t44"` lays one square then skips two.
A colour change on a *stored* polygon appears in the update list as
**remove-then-add** (the old-coloured copy overlaps the new one, so the
deletion rule prunes it): `"55g5"` → `add, add, remove, add, add`,
ending with one red and two green pentagons. With the trail, gaps are
easy: `"5t55tg"` gives a red pentagon, the gap of the missing pentagon,
and a green pentagon.

The default `current` is `defaultCurrent()`: the empty polygon with points
`(-0.5, 0)` and `(0.5, 0)` (trail on, colour red).

**Deletion rule:** before a new polygon is added, every stored polygon it
*overlaps* (positive area) is removed — and in the returned update list all
deletions precede the addition.

New polygons start with the direction opposite the shared edge (the library's
default), so consecutive digits **march outward**: `"444"` lays a strip of
three touching squares. Rotating (`"44<<4"`) can point growth back over
existing tiles, triggering deletions.

```ts
import { PolygonSet, EuclideanGeometry } from "tdai";
import { defaultCurrent, execute, undo } from "tdai";

const set = new PolygonSet(new EuclideanGeometry());
const { current, updates } = execute(defaultCurrent(), "444<0", set);
// current: a decagon; set: a square strip + decagon
undo(set, updates); // exact rewind: set empty again
```

Unknown characters throw `TileDriveError`.

### Animating `+` and `m`

`execute` accepts an `opts` argument; passing `{ animate: true }` returns,
in `animations`, one descriptor per `+N` / `m` instruction. Each splits
the program the instruction contributes into animation steps:
- `+N` (repeat) is **not** chunked: each step is one whole copy of the
  operand's program. `+5A` is five steps whatever A contains, e.g. with
  A stored by `+a[4o5b] > xA` each step is the full ten-copy program.
- `m` (mix) is chunked: one step per chunk of the interleaved output,
  `B`'s first chunk, `A`'s first chunk, `B`'s next, ... until the mix is
  finished — it starts with a chunk of the second operand `B` and ends
  with a chunk of `A`. A chunk begins at a polygon and carries its
  colour/turn/trail/brace instructions up to the next polygon, and a `:`
  suppresses the next polygon's chunk start — so a bank like
  `4r:6{4o5b:3:3}` mixes as three chunks. With D = the ten squares from
  `+a[5] > xD` (ten chunks) and C = one colon-joined run such as
  `4':4{,:4:4:6}:3:3 > xC` (one chunk), `mDC` is 20 steps: ten D chunks
  and ten C chunks. Braces ride on their chunks and fork the mix: with
  `5p{6b7o}8i` against `4:4` the steps are `4:4`, `5p{`, `4:4`, `6b`,
  `4:4`, `7o}`, `4:4`, `8i`. A step can end inside an open branch (the
  closing `}` comes with a later chunk); a player drawing a partial mix
  draws it with those branches closed (TilePaint does), so the figure
  grows step by step instead of appearing only at the end.

Nothing about the executed result changes.

```ts
const { animations } = execute(defaultCurrent(), "+4A", set, { animate: true });
animations![0].steps.map((s) => s.text); // ["4", "4", "4", "4"]
```

A descriptor's `program` is the executed script and `at`/`text.length`
locate the expansion in it, so a UI can show the script at step k by
replacing that span with the first k + 1 steps concatenated (see
`expandForAnimation` for the chunking rules).

### Display

Two renderers draw a `PolygonSet` plus its current polygon — tiles filled
from `TD_COLOURS`, the current polygon outlined, and its **active edge**
highlighted:

```ts
import { drawToCanvas, toSVG } from "tdai";

// Canvas: any 2D-context-like object (browser, OffscreenCanvas, node-canvas)
drawToCanvas(ctx, set, current, { scale: 40, seed: defaultCurrent() });

// SVG: standalone markup string, no DOM required
const svg = toSVG(set, current, { background: "#222", seed: defaultCurrent() });
```

`DisplayOptions`: `scale` (px per unit, default 100), `width`/`height`/
`padding` (auto-fit by default), `background`, `flipY` (default true —
world +y points up), `tileStroke`/`tileLineWidth`, `currentStroke`/
`currentLineWidth`, `activeEdgeStroke`/`activeEdgeLineWidth`,
`showActiveEdge`, and `seed` — the initial current polygon, drawn last as a
bold dashed outline on top of everything (`seedStroke`/`seedLineWidth`/
`seedDash`, defaults `#000000`/3/`[8,5]`) marking where the script
(re)starts after each `x` reset.
Empty (`n = 2`) polygons are never stored in a set, so a set contains no
line tiles; the seed and current polygons, when empty, are stroked (never
filled).
`Canvas2DLike` is a minimal structural type, so no DOM typings are needed.

## Pluggable geometries

Everything geometry-specific lives behind one interface:

```ts
interface Geometry<P = Vec2> {
  readonly name: string;
  vertices(a: P, b: P, n: number): P[]; // clockwise expansion
  bbox(verts: P[]): BBox;               // in the geometry's model coords
  overlap(vertsA: P[], vertsB: P[]): boolean; // positive-area only
  containsPoint?(p: P, verts: P[]): boolean;
}
```

`PolygonSet` never inspects coordinates itself — it only asks the geometry for
vertices, bboxes, and the overlap verdict. Swap in a new implementation and all
queries keep working (see `test/pluggable.test.ts` for two custom geometries).

Extension recipes:

- **Spherical** — points as unit vectors; the circumcenter formula becomes a
  rotation of `a` about the great-circle pole of the plane `(a, b, normal)`;
  edges are geodesic arcs; intersect via half-plane tests on the arcs' planes.
- **Hyperbolic** (Poincare disk) — vertices via Mobius transformations that
  rotate about the polygon's hyperbolic circumcenter; edge geodesics are arcs
  orthogonal to the unit circle.
- **Mobius strip / torus** (flat quotient manifolds) — the encoding is still a
  directed edge + `n`; expand in a local chart, then handle wrap-around either
  by **tile-lifting** (test the polygon against all copies of each stored
  polygon in the universal cover) or by a wrap-aware `SpatialIndex` (inject one
  via `new PolygonSet(geom, { index })`).

The `SpatialIndex` interface (`insert / remove / search / load / clear`) is
pluggable too, so geometries whose bboxes wrap around seams can replace the
default R-tree with a periodic-boundary-aware structure.

## Termux notes

This project lives on `/storage` (shared Android storage), which is mounted
`noexec` and does not support symlinks. Consequently:

- install with `npm install --no-bin-links`;
- npm scripts invoke `node ./node_modules/typescript/bin/tsc` directly;
- tests run on the compiled output with `node --test dist/test/*.test.js`
  (directory-form `node --test dist/test/` is broken on this Node build).

## Development

```sh
npm install --no-bin-links
npm run typecheck   # tsc --noEmit
npm test            # build + node:test (334 tests)
npm run build       # emit dist/
npm run simple      # regenerate SimpleTests.html (20 scripted scenes)
npm run tester      # regenerate TDTest.html (interactive language tester)
npm run tilepaint   # regenerate TilePaint.html (drag editor, animated bank cmds)
```

## TDTest — interactive tester

`TDTest.html` is a fully self-contained page (no server, no modules — it
works straight from `file://`): type a tileDrive script into the textarea,
press **Run** (or Ctrl+Enter), and the resulting `PolygonSet` renders as an
SVG that fills the rest of the window, with the current polygon outlined,
its active edge in red, and the seed line as a bold dashed overlay. A stats
bar reports tiles, adds/deletes/rotates, the current polygon's attributes,
and which banks were filled; language errors surface inline. The page is
regenerated from the built library with `npm run tester`.

## TilePaint — drag to grow, with animated bank commands

`TilePaint.html` is a self-contained click-and-drag editor: drag from a tile
to paint a branch, drag empty space to start, and click a tile to jump to the
instruction that created it. The code panel lists the executed instructions,
including the `:` chunk glue — type `:` or use its button in the **commands**
group of the toolbox (it sits after `{`); it draws nothing but stays in the
code, and a bank stored with `x` keeps its `:`, so a later `m` sees it.

The bank commands **`+` (repeat) and `m` (mix)** are animated: the program
they contribute is added to the code one step at a time — a whole copy of
the bank per step for `+5A` (so `+5A` always has five steps, however many
polygons `A` holds), and one chunk from B then one from A, alternating
from B and ending on A, for `mAB` (a `:` suppresses the chunk start of the
polygon after it, and a `{` forks the mix at that branch) — with each new
step drawn on the canvas as it appears. A branch revealed so far is closed
for the drawing only (its `}` comes with a later step), so a mix that forks
grows frame by frame instead of showing only at the end; a frame that is
already balanced (the first, the plain `6i`, is the only one in a mix that
forks) is drawn exactly as written, and the code panel still shows exactly
the steps revealed.
Press **Space** to jump straight to the end of a running animation
(any other key also ends it). The **speed slider** at the bottom of the
"code" panel sets how long each step lasts (2 s down
to 1 ms) and takes effect immediately, even mid-animation. The same animation
runs when a bank command is entered with the keyboard, from the pending-bank
prompt, or via the expert `run` box. The example gallery on the right-hand
side of the toolbar previews a saved example in a minicanvas, with `-` / `n`
to step through examples, `h` to overlay the current example on the main
canvas as white 0.6-opacity polygons with a thick black border until the next
keystroke or action, and
a quiet count of its instructions. The gallery persists in `localStorage` and
can be replaced with a `?gallery=...` link (newline-separated examples,
URL-encoded like `?code=...` and removed from the address bar after loading).
Regenerate the page with `npm run tilepaint`.

## Roadmap

- [ ] Spherical geometry (`SphericalGeometry`)
- [x] Hyperbolic geometry, Poincare disk (`HyperbolicGeometry`)
- [ ] Quotient geometries: torus, Mobius strip (wrap-aware index + tile lifting)
- [x] `PolygonSet` serialization: `toRecords()` / `loadRecords()`
- [ ] R-tree bulk packing on load (currently sequential inserts)
- [ ] Scale-aware overlap tolerance on the hyperbolic plane (open issue — see
      [Known open issue: exact-fit hyperbolic tilings](#known-open-issue-exact-fit-hyperbolic-tilings-unresolved))

## License

MIT
