import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet } from "../src/polygonSet.js";
import { RegularPolygon, UNATTACHED_ID } from "../src/polygon.js";
import { TD_COLOURS, TD_COLOUR_COUNT, COLOUR_BY_INSTRUCTION, wrapIndex } from "../src/colours.js";
import type { PolySpec, Vec2 } from "../src/types.js";

const G = new EuclideanGeometry();
const v = (x: number, y: number): Vec2 => ({ x, y });

/** CW spec for axis-aligned square [x0,x1] x [y0,y1]. */
const sq = (x0: number, y0: number, x1: number, y1: number): PolySpec<Vec2> => ({
  a: v(x0, y1),
  b: v(x1, y1),
  n: 4,
});

/** Fresh unit square [0,1]^2 as a standalone polygon. */
function unitSquare(attrs = {}): RegularPolygon<Vec2> {
  return new RegularPolygon(UNATTACHED_ID, sq(0, 0, 1, 1), G, attrs);
}

function bboxClose(
  actual: { minX: number; minY: number; maxX: number; maxY: number },
  expected: { minX: number; minY: number; maxX: number; maxY: number },
): void {
  for (const key of ["minX", "minY", "maxX", "maxY"] as const) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < 1e-9,
      `${key}: expected ~${expected[key]}, got ${actual[key]}`,
    );
  }
}

describe("TD_COLOURS", () => {
  it("has 10 valid RGB entries", () => {
    assert.equal(TD_COLOUR_COUNT, 10);
    assert.equal(TD_COLOURS.length, 10);
    for (const c of TD_COLOURS) {
      for (const ch of [c.r, c.g, c.b]) {
        assert.ok(Number.isInteger(ch) && ch >= 0 && ch <= 255);
      }
    }
  });

  it("matches the specified palette", () => {
    const expected: [number, number, number][] = [
      [255, 0, 0],
      [255, 170, 0],
      [255, 255, 0],
      [67, 204, 0],
      [141, 153, 38],
      [0, 0, 255],
      [153, 0, 153],
      [255, 165, 250],
      [220, 220, 220],
      [40, 40, 40],
    ];
    expected.forEach(([r, g, b], i) => {
      assert.deepEqual([TD_COLOURS[i].r, TD_COLOURS[i].g, TD_COLOURS[i].b], [r, g, b]);
    });
  });

  it("colour instruction chars map to palette indices in order", () => {
    const chars = "royglbpiak";
    for (let i = 0; i < chars.length; i++) {
      assert.equal(COLOUR_BY_INSTRUCTION[chars[i]], i);
    }
    assert.equal(Object.keys(COLOUR_BY_INSTRUCTION).length, 10);
  });

  it("wrapIndex normalizes any integer into [0, m)", () => {
    assert.equal(wrapIndex(0, 10), 0);
    assert.equal(wrapIndex(12, 10), 2);
    assert.equal(wrapIndex(-1, 10), 9);
    assert.equal(wrapIndex(-10, 10), 0);
    assert.throws(() => wrapIndex(1.5, 10), RangeError);
  });
});

describe("direction property", () => {
  it("defaults to the opposite edge (n/2 even, floor(n/2)+1 odd)", () => {
    assert.equal(unitSquare().direction, 2); // n=4 -> 2
    const tri = new RegularPolygon(UNATTACHED_ID, { a: v(0, 0), b: v(1, 0), n: 3 }, G);
    assert.equal(tri.direction, 2); // floor(3/2)+1
    const pent = new RegularPolygon(UNATTACHED_ID, { a: v(0, 0), b: v(1, 0), n: 5 }, G);
    assert.equal(pent.direction, 3); // floor(5/2)+1
    const hex = new RegularPolygon(UNATTACHED_ID, { a: v(0, 0), b: v(1, 0), n: 6 }, G);
    assert.equal(hex.direction, 3); // 6/2
    // explicit direction still honored
    assert.equal(unitSquare({ direction: 0 }).direction, 0);
  });

  it("direction 0 is the encoding edge", () => {
    const p = unitSquare({ direction: 0 });
    const [from, to] = p.edge();
    assert.deepEqual(from, p.vertices[0]);
    assert.deepEqual(to, p.vertices[1]);
  });

  it("right()/left() step clockwise/counter-clockwise with wrap", () => {
    const p = unitSquare({ direction: 0 });
    const seen: number[] = [];
    for (let k = 0; k < 5; k++) {
      seen.push(p.direction);
      p.right();
    }
    assert.deepEqual(seen, [0, 1, 2, 3, 0]); // 4 steps == full loop
    // direction is 1 now (one right past the last push)
    p.left(); // 1 -> 0
    assert.equal(p.direction, 0);
    p.left(); // 0 -> wraps to n-1
    assert.equal(p.direction, 3);
    p.left();
    assert.equal(p.direction, 2);
  });

  it("edge(d) is the d-th clockwise edge", () => {
    const p = unitSquare();
    // square vertices CW: (0,1) (1,1) (1,0) (0,0) [derived ones carry fp noise]
    const close = (q: Vec2, x: number, y: number) =>
      assert.ok(Math.hypot(q.x - x, q.y - y) < 1e-9, `expected ~(${x},${y}) got (${q.x},${q.y})`);
    p.direction = 1;
    let [from, to] = p.edge();
    close(from, 1, 1);
    close(to, 1, 0);

    p.direction = 3;
    [from, to] = p.edge();
    close(from, 0, 0);
    close(to, 0, 1);
  });

  it("setter wraps: n equals 0, negatives wrap around", () => {
    const p = unitSquare();
    p.direction = 4; // number of edges -> equivalent to 0
    assert.equal(p.direction, 0);
    p.direction = 5;
    assert.equal(p.direction, 1);
    p.direction = -1;
    assert.equal(p.direction, 3);
    assert.throws(() => {
      p.direction = 1.5;
    }, RangeError);
  });

  it("initial attrs are honored and normalized", () => {
    const p = unitSquare({ direction: 6, colour: -3 });
    assert.equal(p.direction, 2);
    assert.equal(p.colour, wrapIndex(-3, TD_COLOUR_COUNT));
  });
});

describe("colour property", () => {
  it("defaults to 0, setter and changeColour wrap mod 10", () => {
    const p = unitSquare();
    assert.equal(p.colour, 0);
    p.changeColour(7);
    assert.equal(p.colour, 7);
    p.changeColour(12);
    assert.equal(p.colour, 2);
    p.changeColour(-1);
    assert.equal(p.colour, 9);
    p.colour = 15;
    assert.equal(p.colour, 5);
    assert.throws(() => {
      p.colour = 2.5;
    }, RangeError);
  });

  it("upColour/downColour step with wrap", () => {
    const p = unitSquare({ colour: 9 });
    p.upColour();
    assert.equal(p.colour, 0);
    p.downColour();
    assert.equal(p.colour, 9);
    p.downColour();
    assert.equal(p.colour, 8);
    p.upColour();
    p.upColour();
    assert.equal(p.colour, 0);
  });
});

describe("RegularPolygon.create", () => {
  it("grows a new square outward across the active edge", () => {
    const rp = unitSquare({ direction: 0 }); // edge 0: top edge (0,1) -> (1,1)
    const created = RegularPolygon.create(rp, 4);
    assert.equal(created.id, UNATTACHED_ID);
    assert.equal(created.colour, rp.colour);
    assert.equal(created.direction, 0);
    // reversed edge (1,1) -> (0,1): new square sits ABOVE the original
    bboxClose(created.bbox, { minX: 0, minY: 1, maxX: 1, maxY: 2 });
    assert.equal(created.n, 4);
  });

  it("uses the edge given by rp's direction", () => {
    const rp = unitSquare({ direction: 0 });
    rp.right(); // direction 1: right edge (1,1) -> (1,0)
    const created = RegularPolygon.create(rp, 4);
    // reversed edge (1,0) -> (1,1): new square grows to the RIGHT
    bboxClose(created.bbox, { minX: 1, minY: 0, maxX: 2, maxY: 1 });
  });

  it("supports a different side count and carries the colour", () => {
    const rp = unitSquare({ direction: 0, colour: 3 });
    const tri = RegularPolygon.create(rp, 3);
    assert.equal(tri.n, 3);
    assert.equal(tri.colour, 3);
    // apex points away from rp: triangle lies above y = 1
    for (const p of tri.vertices) {
      assert.ok(p.y > 1 - 1e-9);
    }
    // outward polygons only touch rp: no positive-area overlap
    assert.equal(G.overlap(rp.vertices, tri.vertices), false);
  });

  it("chains into a strip via PolygonSet.addPolygon", () => {
    const set = new PolygonSet(G);
    const base = set.add(sq(0, 0, 1, 1), { colour: 1, direction: 0 });
    let prev = base;
    for (let k = 0; k < 4; k++) {
      // create() grows from prev's ACTIVE edge; the new polygon's edge 0
      // is the shared edge, so step to the opposite edge (2) to keep the
      // strip growing outward instead of oscillating.
      const next = RegularPolygon.create(prev, 4);
      prev = set.addPolygon(next);
      prev.changeColour(2);
      prev.direction = 2;
    }
    assert.equal(set.size, 5);
    assert.deepEqual([...set].map((p) => p.id), [1, 2, 3, 4, 5]);
    assert.equal(set.get(2)!.colour, 2);
    // strip squares touch edge-to-edge only
    assert.equal(set.allOverlappingPairs().length, 0);
    // a big square covering the whole strip overlaps all five
    const span: PolySpec<Vec2> = { a: v(-2, 5.5), b: v(3, 5.5), n: 4 }; // [-2,3] x [0.5,5.5]
    assert.equal(set.overlapsAny(span), true);
    assert.equal(set.findOverlappingIds(span).length, 5);
  });

  it("rejects invalid side counts", () => {
    const rp = unitSquare({ direction: 0 });
    assert.throws(() => RegularPolygon.create(rp, 1), /integer >= 2/);
  });
});

describe("PolygonSet attribute plumbing", () => {
  it("add(spec, attrs) stores direction and colour", () => {
    const set = new PolygonSet(G);
    const p = set.add(sq(0, 0, 1, 1), { direction: 2, colour: 8 });
    assert.equal(p.direction, 2);
    assert.equal(p.colour, 8);
    const got = set.get(p.id)!;
    assert.equal(got, p); // same live object: mutations visible through the set
    got.right();
    got.upColour();
    assert.equal(set.get(p.id)!.direction, 3);
    assert.equal(set.get(p.id)!.colour, 9);
  });

  it("addPolygon copies a created polygon with a fresh id", () => {
    const set = new PolygonSet(G);
    const rp = set.add(sq(0, 0, 1, 1), { colour: 5 });
    const created = RegularPolygon.create(rp, 6);
    const attached = set.addPolygon(created);
    assert.notEqual(attached.id, created.id);
    assert.equal(attached.id, 2);
    assert.equal(attached.n, 6);
    assert.equal(attached.colour, 5);
    assert.equal(attached.direction, 0);
    assert.equal(set.size, 2);
    assert.equal(set.allOverlappingPairs().length, 0); // outward hexagon only touches
  });
});

describe("PolygonRecord round-trip", () => {
  it("toRecords / loadRecords preserve spec, direction, colour", () => {
    const set = new PolygonSet(G);
    set.add(sq(0, 0, 1, 1), { direction: 1, colour: 3 });
    const p2 = set.add(sq(0.5, 0.5, 1.5, 1.5), { colour: 9 });
    p2.downColour(); // 9 -> 8
    const doomed = set.add(sq(10, 10, 11, 11), { direction: 2, colour: 5 });
    set.remove(doomed.id);

    const records = set.toRecords();
    assert.equal(records.length, 2);

    const restored = new PolygonSet(G);
    restored.loadRecords(records);
    assert.deepEqual(restored.toRecords(), records);
    assert.deepEqual(
      restored.list().map((p) => [p.direction, p.colour]),
      [[1, 3], [2, 8]],
    );
    // queries work correctly on restored data
    assert.deepEqual(restored.findOverlappingIds(sq(1.1, 1.1, 1.9, 1.9)), [2]);
  });

  it("records survive JSON serialization", () => {
    const set = new PolygonSet(G);
    set.add(sq(0, 0, 1, 1), { direction: 2, colour: 7 });
    const json = JSON.stringify(set.toRecords());
    const restored = new PolygonSet(G);
    restored.loadRecords(JSON.parse(json));
    assert.deepEqual(restored.toRecords(), set.toRecords());
  });

  it("loadRecords replaces existing contents and validates before clearing", () => {
    const set = new PolygonSet(G);
    set.add(sq(0, 0, 1, 1));
    const fresh = [{ spec: sq(5, 5, 6, 6), direction: 0, colour: 4 }];
    set.loadRecords(fresh);
    assert.equal(set.size, 1);
    assert.deepEqual(set.toRecords(), fresh);

    const before = set.toRecords();
    assert.throws(
      () =>
        set.loadRecords([
          { spec: { a: v(0, 0), b: v(1, 0), n: 1 }, direction: 0, colour: 0 },
        ]),
      /integer >= 2/,
    );
    assert.deepEqual(set.toRecords(), before); // untouched
  });
});
