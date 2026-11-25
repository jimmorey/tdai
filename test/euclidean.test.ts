import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { InvalidPolygonError } from "../src/types.js";
import type { Vec2 } from "../src/types.js";

const G = new EuclideanGeometry();

const v = (x: number, y: number): Vec2 => ({ x, y });

/** Signed area via shoelace; negative => clockwise traversal (y up). */
function signedArea(verts: Vec2[]): number {
  let s = 0;
  const m = verts.length;
  for (let i = 0; i < m; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % m];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function expectClose(actual: Vec2, expected: Vec2, eps = 1e-9, msg = ""): void {
  assert.ok(
    Math.hypot(actual.x - expected.x, actual.y - expected.y) <= eps,
    `${msg} expected (${expected.x}, ${expected.y}) got (${actual.x}, ${actual.y})`,
  );
}

describe("vertex expansion", () => {
  it("square: a=(0,1) b=(1,1) n=4 yields the unit square clockwise", () => {
    const verts = G.vertices(v(0, 1), v(1, 1), 4);
    assert.equal(verts.length, 4);
    expectClose(verts[0], v(0, 1), 0, "v0 === a exactly");
    expectClose(verts[1], v(1, 1), 0, "v1 === b exactly");
    expectClose(verts[2], v(1, 0));
    expectClose(verts[3], v(0, 0));
    assert.ok(signedArea(verts) < 0, "traversal is clockwise");
  });

  it("triangle: a=(0,0) b=(1,0) n=3 lies below the edge (interior right)", () => {
    const verts = G.vertices(v(0, 0), v(1, 0), 3);
    assert.equal(verts.length, 3);
    expectClose(verts[2], v(0.5, -Math.sqrt(3) / 2));
    assert.ok(signedArea(verts) < 0);
    for (let i = 0; i < 3; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % 3];
      assert.ok(Math.abs(G.edgeLength(a, b) - 1) < 1e-9, "all sides equal 1");
    }
  });

  it("pentagon: vertices equidistant from circumcenter, equal sides", () => {
    const verts = G.vertices(v(0, 0), v(1, 0), 5);
    assert.equal(verts.length, 5);
    const c = G.circumcenter(v(0, 0), v(1, 0), 5);
    const R = G.circumradius(v(0, 0), v(1, 0), 5);
    for (const p of verts) {
      assert.ok(Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - R) < 1e-12);
    }
    for (let i = 0; i < 5; i++) {
      const s = G.edgeLength(verts[i], verts[(i + 1) % 5]);
      assert.ok(Math.abs(s - 1) < 1e-9);
    }
    assert.ok(signedArea(verts) < 0);
  });

  it("hexagon: circumradius equals side length", () => {
    const R = G.circumradius(v(2, 3), v(5, 1), 6);
    assert.ok(Math.abs(R - G.edgeLength(v(2, 3), v(5, 1))) < 1e-12);
  });

  it("out[0] and out[1] are exactly a and b", () => {
    const a = v(0.1, 0.2);
    const b = v(0.7, 0.3);
    const verts = G.vertices(a, b, 7);
    assert.deepEqual(verts[0], a);
    assert.deepEqual(verts[1], b);
  });
});

describe("spec validation", () => {
  it("rejects n < 2, non-integer n, a === b, non-finite coords", () => {
    assert.throws(() => G.vertices(v(0, 0), v(1, 0), 1), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0), v(1, 0), 2.5), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0), v(0, 0), 4), InvalidPolygonError);
    assert.throws(
      () => G.vertices(v(NaN, 0), v(1, 0), 4),
      InvalidPolygonError,
    );
    assert.throws(
      () => G.vertices(v(0, 0), v(Infinity, 0), 4),
      InvalidPolygonError,
    );
  });

  it("n === 2 is the empty polygon (line): vertices are exactly [a, b]", () => {
    const verts = G.vertices(v(-0.5, 0), v(0.5, 0), 2);
    assert.deepEqual(verts, [v(-0.5, 0), v(0.5, 0)]);
    assert.deepEqual(G.bbox(verts), { minX: -0.5, minY: 0, maxX: 0.5, maxY: 0 });
  });

  it("a line never overlaps anything (zero area)", () => {
    const crossingLine = G.vertices(v(-5, 0.5), v(5, 0.5), 2);
    const square = G.vertices(v(0, 1), v(1, 1), 4);
    assert.equal(G.overlap(crossingLine, square), false);
    assert.equal(G.overlap(square, crossingLine), false);
    const diagonal = G.vertices(v(0, 0), v(1, 1), 2);
    assert.equal(G.overlap(diagonal, square), false);
  });
});

describe("bbox", () => {
  it("unit square bbox", () => {
    const verts = G.vertices(v(0, 1), v(1, 1), 4);
    const bb = G.bbox(verts);
    for (const [key, want] of Object.entries({ minX: 0, minY: 0, maxX: 1, maxY: 1 })) {
      assert.ok(
        Math.abs(bb[key as keyof typeof bb] - want) < 1e-9,
        `${key}: expected ~${want}, got ${bb[key as keyof typeof bb]}`,
      );
    }
  });

  it("triangle bbox", () => {
    const verts = G.vertices(v(0, 0), v(1, 0), 3);
    const bb = G.bbox(verts);
    assert.ok(Math.abs(bb.minX - 0) < 1e-12);
    assert.ok(Math.abs(bb.maxX - 1) < 1e-12);
    assert.ok(Math.abs(bb.minY + Math.sqrt(3) / 2) < 1e-9);
    assert.ok(Math.abs(bb.maxY - 0) < 1e-12);
  });
});

describe("overlap (positive-area only)", () => {
  const sq = (x0: number, y0: number, x1: number, y1: number): Vec2[] =>
    // unit-ish axis-aligned square [x0,x1] x [y0,y1], clockwise
    G.vertices(v(x0, y1), v(x1, y1), 4);

  it("partial overlap => true", () => {
    assert.equal(G.overlap(sq(0, 0, 1, 1), sq(0.5, 0.5, 1.5, 1.5)), true);
  });

  it("edge-to-edge touching => false", () => {
    assert.equal(G.overlap(sq(0, 0, 1, 1), sq(1, 0, 2, 1)), false);
  });

  it("vertex-to-vertex touching => false", () => {
    const A = sq(0, 0, 1, 1);
    // square with corner exactly at (1,1), rotated 45deg about that corner
    const B = G.vertices(v(1, 1), v(2, 2), 4);
    assert.equal(G.overlap(A, B), false);
  });

  it("full containment => true", () => {
    assert.equal(G.overlap(sq(0, 0, 4, 4), sq(1, 1, 2, 2)), true);
  });

  it("identical polygons => true", () => {
    const A = sq(0, 0, 1, 1);
    assert.equal(G.overlap(A, A), true);
  });

  it("disjoint far apart => false", () => {
    assert.equal(G.overlap(sq(0, 0, 1, 1), sq(10, 10, 11, 11)), false);
  });

  it("crossing at 45 degrees => true", () => {
    const A = sq(0, 0, 1, 1);
    // square centered (0.5,0.5) rotated 45deg: edge top -> right (clockwise)
    const r = Math.SQRT1_2;
    const B = G.vertices(v(0.5, 0.5 + r), v(0.5 + r, 0.5), 4);
    assert.equal(G.overlap(A, B), true);
  });

  it("triangle vs square crossing => true", () => {
    const T = G.vertices(v(0, 0), v(1, 0), 3); // below x-axis
    const S = sq(0.2, -0.5, 1.2, 0.5);
    assert.equal(G.overlap(T, S), true);
  });

  it("triangle vs touching square (edge along base) => false", () => {
    const T = G.vertices(v(0, 0), v(1, 0), 3);
    const S = sq(0, 0, 1, 1); // shares the base edge only
    assert.equal(G.overlap(T, S), false);
  });

  it("near-touching within eps is treated as non-overlap", () => {
    const A = sq(0, 0, 1, 1);
    const B = sq(1 - 1e-12, 0, 2 - 1e-12, 1);
    assert.equal(G.overlap(A, B), false);
  });
});

describe("containsPoint", () => {
  const A = G.vertices(v(0, 1), v(1, 1), 4);

  it("strictly interior point => true", () => {
    assert.equal(G.containsPoint(v(0.5, 0.5), A), true);
  });

  it("boundary point => false", () => {
    assert.equal(G.containsPoint(v(1, 1), A), false);
    assert.equal(G.containsPoint(v(0.5, 1), A), false);
  });

  it("exterior point => false", () => {
    assert.equal(G.containsPoint(v(2, 3), A), false);
    assert.equal(G.containsPoint(v(-0.5, 0.5), A), false);
  });
});

describe("area and perimeter", () => {
  it("unit square", () => {
    assert.ok(Math.abs(G.area(v(0, 1), v(1, 1), 4) - 1) < 1e-12);
    assert.ok(Math.abs(G.perimeter(v(0, 1), v(1, 1), 4) - 4) < 1e-12);
  });

  it("equilateral triangle side 1", () => {
    assert.ok(Math.abs(G.area(v(0, 0), v(1, 0), 3) - Math.sqrt(3) / 4) < 1e-9);
    assert.ok(Math.abs(G.perimeter(v(0, 0), v(1, 0), 3) - 3) < 1e-12);
  });
});
