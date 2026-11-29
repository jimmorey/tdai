import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet } from "../src/polygonSet.js";
import { InvalidPolygonError } from "../src/types.js";
import type { PolySpec, Vec2 } from "../src/types.js";

const v = (x: number, y: number): Vec2 => ({ x, y });

/** Assert bbox fields match within a small tolerance. */
function assertBBox(
  actual: { minX: number; minY: number; maxX: number; maxY: number },
  expected: { minX: number; minY: number; maxX: number; maxY: number },
  eps = 1e-9,
): void {
  for (const key of ["minX", "minY", "maxX", "maxY"] as const) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < eps,
      `${key}: expected ~${expected[key]}, got ${actual[key]}`,
    );
  }
}

/** CW directed-edge spec for axis-aligned square [x0,x1] x [y0,y1]. */
const sq = (x0: number, y0: number, x1: number, y1: number): PolySpec<Vec2> => ({
  a: v(x0, y1),
  b: v(x1, y1),
  n: 4,
});

describe("PolygonSet lifecycle", () => {
  it("add / size / has / get / remove / clear", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    const p1 = set.add(sq(0, 0, 1, 1));
    const p2 = set.add(sq(2, 2, 3, 3));

    assert.equal(set.size, 2);
    assert.equal(set.has(p1.id), true);
    assert.equal(set.get(p2.id)?.spec, p2.spec);
    assert.equal(p1.vertices.length, 4);
    assertBBox(p1.bbox, { minX: 0, minY: 0, maxX: 1, maxY: 1 });

    assert.equal(set.remove(p1.id), true);
    assert.equal(set.remove(p1.id), false);
    assert.equal(set.has(p1.id), false);
    assert.equal(set.size, 1);

    set.clear();
    assert.equal(set.size, 0);
    assert.equal(set.overlapsAny(sq(2, 2, 3, 3)), false);
  });

  it("ids increase and iteration follows insertion order", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    const a = set.add(sq(0, 0, 1, 1));
    const b = set.add(sq(5, 5, 6, 6));
    const c = set.add(sq(10, 10, 11, 11));
    assert.deepEqual([a.id, b.id, c.id], [1, 2, 3]);
    assert.deepEqual(
      [...set].map((p) => p.id),
      [1, 2, 3],
    );
    assert.deepEqual(
      set.list().map((p) => p.id),
      [1, 2, 3],
    );
  });

  it("addMany and toSpecs round-trip", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    const specs = [sq(0, 0, 1, 1), sq(3, 3, 4, 4)];
    set.addMany(specs);
    assert.equal(set.size, 2);
    assert.deepEqual(set.toSpecs(), specs);
  });

  it("invalid specs are rejected at add time", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    assert.throws(() => set.add({ a: v(0, 0), b: v(1, 0), n: 1 }), InvalidPolygonError);
    assert.throws(() => set.add({ a: v(0, 0), b: v(0, 0), n: 4 }), InvalidPolygonError);
    assert.equal(set.size, 0);
  });
});

describe("overlap queries", () => {
  // P1: [0,1]^2, P2: [1,2]x[0,1] (touches P1 along x=1), P3: [0.5,1.5]^2
  // (overlaps both P1 and P2 with positive area).
  function build(): { set: PolygonSet; p1: number; p2: number; p3: number } {
    const set = new PolygonSet(new EuclideanGeometry());
    const p1 = set.add(sq(0, 0, 1, 1)).id;
    const p2 = set.add(sq(1, 0, 2, 1)).id;
    const p3 = set.add(sq(0.5, 0.5, 1.5, 1.5)).id;
    return { set, p1, p2, p3 };
  }

  it("overlapsAny finds overlapping new polygons", () => {
    const { set } = build();
    assert.equal(set.overlapsAny(sq(0.5, 0.5, 1.5, 1.5)), true); // like P3
    assert.equal(set.overlapsAny(sq(2, 0, 3, 1)), false); // touches P2 only, not stored
    assert.equal(set.overlapsAny(sq(50, 50, 51, 51)), false);
  });

  it("findOverlapping returns exactly the overlapping polygons", () => {
    const { set, p1, p2 } = build();
    // New square overlapping both P1 and P2 (lower strip), avoiding P3.
    const query = sq(0.6, 0, 1.4, 0.4);
    const hits = set.findOverlapping(query);
    assert.deepEqual(hits.map((p) => p.id).sort((a, b) => a - b), [p1, p2]);
    assert.deepEqual(
      set.findOverlappingIds(query).sort((a, b) => a - b),
      [p1, p2],
    );
  });

  it("touching-only query polygon yields no results", () => {
    const { set } = build();
    assert.deepEqual(set.findOverlapping(sq(2, 0, 3, 1)), []); // touches P2 at x=2
  });

  it("allOverlappingPairs enumerates unordered pairs once", () => {
    const { set, p1, p2, p3 } = build();
    const pairs = set.allOverlappingPairs().map(([a, b]) => [a.id, b.id]);
    pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    assert.deepEqual(pairs, [
      [p1, p3],
      [p2, p3],
    ]);
  });

  it("queries reflect removals", () => {
    const { set, p1, p2, p3 } = build();
    set.remove(p2);
    // Query spec is identical to P3, so P3 itself is a legitimate hit.
    const hits = set.findOverlapping(sq(0.5, 0.5, 1.5, 1.5));
    assert.deepEqual(hits.map((p) => p.id).sort((a, b) => a - b), [p1, p3]);
    assert.equal(set.has(p2), false);
  });

  it("triangle query overlapping a square", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    set.add(sq(0, 0, 2, 2));
    const tri: PolySpec<Vec2> = { a: v(1, 3), b: v(3, 3), n: 3 }; // points down into square
    assert.equal(set.overlapsAny(tri), true);
    const far: PolySpec<Vec2> = { a: v(10, 11), b: v(12, 11), n: 3 };
    assert.equal(set.overlapsAny(far), false);
  });
});

describe("larger sets", () => {
  it("grid of squares: neighbors overlap, isolated cells do not", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    // 20x20 grid of unit squares at even coords: no two overlap.
    const ids: number[] = [];
    for (let i = 0; i < 20; i++) {
      for (let j = 0; j < 20; j++) {
        ids.push(set.add(sq(2 * i, 2 * j, 2 * i + 1, 2 * j + 1)).id);
      }
    }
    assert.equal(set.size, 400);
    assert.equal(set.allOverlappingPairs().length, 0);

    // A query square spanning four cells overlaps exactly those four.
    const hits = set.findOverlapping(sq(8.5, 8.5, 10.5, 10.5));
    assert.equal(hits.length, 4);

    // Add a polygon overlapping two cells in row 0.
    const bridge = set.add(sq(0.5, 0, 2.5, 1));
    assert.equal(bridge.vertices.length, 4);
    const pairCount = set.allOverlappingPairs().length;
    assert.equal(pairCount, 2);
  });

  it("1000 random polygons: queries stay consistent with brute force", () => {
    const geom = new EuclideanGeometry();
    const set = new PolygonSet(geom);
    let seed = 42;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const specs: PolySpec<Vec2>[] = [];
    for (let k = 0; k < 1000; k++) {
      const x = rnd() * 1000;
      const y = rnd() * 1000;
      const s = 0.5 + rnd() * 4;
      const n = 3 + (k % 8);
      specs.push({ a: v(x, y + s), b: v(x + s, y + s), n });
      set.add(specs[specs.length - 1]);
    }

    // Brute-force check on a sample of queries.
    for (let q = 0; q < 50; q++) {
      const spec = specs[Math.floor(rnd() * specs.length)];
      const verts = geom.vertices(spec.a, spec.b, spec.n);
      const expected: number[] = [];
      for (const p of set) {
        if (geom.overlap(verts, p.vertices)) expected.push(p.id);
      }
      const got = set.findOverlappingIds(spec).sort((a, b) => a - b);
      assert.deepEqual(got, expected.sort((a, b) => a - b));
    }
  });
});

describe("empty polygons (n === 2)", () => {
  const line = (x0: number, y0: number, x1: number, y1: number): PolySpec<Vec2> => ({
    a: v(x0, y0),
    b: v(x1, y1),
    n: 2,
  });

  it("are not stored by add / addPolygon / addMany", async () => {
    const { UNATTACHED_ID } = await import("../src/polygon.js");
    const set = new PolygonSet(new EuclideanGeometry());
    const p = set.add(line(0, 0, 1, 0));
    assert.equal(p.id, UNATTACHED_ID);
    assert.equal(set.size, 0);
    set.addMany([line(0, 0, 1, 0), sq(0, 0, 1, 1), line(2, 2, 3, 3)]);
    assert.equal(set.size, 1); // only the square
  });

  it("are ignored by overlap queries on the query side", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    set.add(sq(0, 0, 2, 2));
    assert.equal(set.overlapsAny(line(0, 0, 2, 2)), false); // line through the square
    assert.deepEqual(set.findOverlapping(line(0, 0, 2, 2)), []);
    assert.deepEqual(set.findOverlappingIds(line(0, 0, 2, 2)), []);
  });

  it("round-trip through records drops empties", () => {
    const set = new PolygonSet(new EuclideanGeometry());
    set.add(sq(0, 0, 1, 1));
    set.add(line(0, 0, 1, 1));
    const records = set.toRecords();
    assert.equal(records.length, 1);
    const restored = new PolygonSet(new EuclideanGeometry());
    restored.loadRecords(records);
    assert.equal(restored.size, 1);
  });
});
