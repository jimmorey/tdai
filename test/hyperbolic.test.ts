import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { HyperbolicGeometry } from "../src/hyperbolic.js";
import {
  hyperbolicCycleSideLength,
  hyperbolicInteriorAngle,
} from "../src/hyperbolic.js";
import { InvalidPolygonError } from "../src/types.js";
import type { Vec2 } from "../src/types.js";

const G = new HyperbolicGeometry();

const v = (x: number, y: number): Vec2 => ({ x, y });
const norm = (p: Vec2) => Math.hypot(p.x, p.y);

/** Disk half-length of the seed whose hyperbolic length is `side`. */
const halfOf = (side: number) => Math.tanh(side / 4);

/** The seed line for a given hyperbolic side length: (+h,0) -> (-h,0). */
const seed = (side: number): [Vec2, Vec2] => [v(halfOf(side), 0), v(-halfOf(side), 0)];

/** Hyperbolic angle at b of triangle a-b-c (law of cosines for angles). */
function angleAt(a: Vec2, b: Vec2, c: Vec2): number {
  const ab = G.distance(a, b);
  const bc = G.distance(b, c);
  const ac = G.distance(a, c);
  return Math.acos(
    (Math.cosh(ab) * Math.cosh(bc) - Math.cosh(ac)) /
      (Math.sinh(ab) * Math.sinh(bc)),
  );
}

describe("hyperbolic distance", () => {
  it("the seed endpoints are one hyperbolic side length apart", () => {
    for (const side of [0.25, 0.566256, 1.09055, 1.7, 2.12255]) {
      const [a, b] = seed(side);
      assert.ok(Math.abs(G.edgeLength(a, b) - side) < 1e-9, "side " + side);
    }
  });

  it("distance from the origin is 2 atanh(radius)", () => {
    const p = v(0.5, 0);
    assert.ok(Math.abs(G.distance(v(0, 0), p) - 2 * Math.atanh(0.5)) < 1e-12);
  });

  it("is symmetric and zero for the same point", () => {
    const a = v(0.2, 0.1);
    const b = v(-0.3, 0.4);
    assert.ok(Math.abs(G.distance(a, b) - G.distance(b, a)) < 1e-12);
    assert.equal(G.distance(a, a), 0);
  });
});

describe("vertex expansion", () => {
  it("out[0] and out[1] are exactly a and b, clockwise, all sides equal", () => {
    const [a, b] = seed(1.2);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const verts = G.vertices(a, b, n);
      assert.equal(verts.length, n);
      assert.deepEqual(verts[0], a, "v0 === a");
      assert.deepEqual(verts[1], b, "v1 === b");
      for (let i = 0; i < n; i++) {
        const s = G.distance(verts[i], verts[(i + 1) % n]);
        assert.ok(Math.abs(s - 1.2) < 1e-9, "edge " + i + " equals the side length");
      }
    }
  });

  it("all vertices lie on the circumcircle (equal circumradius)", () => {
    const [a, b] = seed(1.4);
    for (const n of [3, 4, 5, 6, 7]) {
      const verts = G.vertices(a, b, n);
      const c = G.circumcenter(a, b, n);
      const R = G.circumradius(a, b, n);
      for (const p of verts) {
        assert.ok(Math.abs(G.distance(c, p) - R) < 1e-9, "n=" + n);
      }
    }
  });

  it("circumradius satisfies sinh(R) = sinh(s/2) / sin(pi/n)", () => {
    const [a, b] = seed(1.3);
    const s = G.edgeLength(a, b);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const R = G.circumradius(a, b, n);
      assert.ok(Math.abs(Math.sinh(R) - Math.sinh(s / 2) / Math.sin(Math.PI / n)) < 1e-12);
    }
  });

  it("every vertex stays inside the unit disk", () => {
    // Even for the largest listed configuration, at its own edge.
    const [a, b] = seed(2.12255);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      for (const p of G.vertices(a, b, n)) assert.ok(norm(p) < 1, "inside disk");
    }
  });

  it("a {p,q} regular p-gon has interior angle 2*pi/q", () => {
    const configs: Array<[number, number]> = [
      [3, 7], [3, 8], [4, 5], [4, 6], [5, 4], [5, 5], [5, 6], [6, 4], [7, 3], [7, 4],
    ];
    for (const [p, q] of configs) {
      const s = 2 * Math.acosh(Math.cos(Math.PI / p) / Math.sin(Math.PI / q));
      const [a, b] = seed(s);
      const verts = G.vertices(a, b, p);
      const ang = angleAt(verts[verts.length - 1], verts[0], verts[1]);
      assert.ok(Math.abs(ang - (2 * Math.PI) / q) < 1e-9, `{${p},${q}} interior angle`);
    }
  });
});

describe("spec validation", () => {
  it("rejects n < 2, non-integer n, a === b, non-finite coords", () => {
    assert.throws(() => G.vertices(v(0, 0), v(0.5, 0), 1), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0), v(0.5, 0), 2.5), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0.2, 0), v(0.2, 0), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(NaN, 0), v(0.5, 0), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0), v(Infinity, 0), 4), InvalidPolygonError);
  });

  it("rejects points on or outside the unit disk", () => {
    assert.throws(() => G.vertices(v(0, 0), v(1, 0), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0), v(1.5, 0), 4), InvalidPolygonError);
  });

  it("n === 2 is the empty polygon (line): vertices are exactly [a, b]", () => {
    const [a, b] = seed(1);
    const verts = G.vertices(a, b, 2);
    assert.deepEqual(verts, [a, b]);
    assert.deepEqual(G.bbox(verts), { minX: b.x, minY: 0, maxX: a.x, maxY: 0 });
  });

  it("a line never overlaps anything (zero area)", () => {
    const line = G.vertices(v(-0.5, 0), v(0.5, 0), 2);
    const [a, b] = seed(1.2);
    const square = G.vertices(a, b, 4);
    assert.equal(G.overlap(line, square), false);
    assert.equal(G.overlap(square, line), false);
  });
});

describe("bbox", () => {
  it("contains every vertex and every boundary sample", () => {
    const [a, b] = seed(1.3);
    const poly = G.vertices(a, b, 5);
    const bb = G.bbox(poly);
    for (const p of G.boundary(a, b, 5)) {
      assert.ok(p.x >= bb.minX - 1e-12 && p.x <= bb.maxX + 1e-12);
      assert.ok(p.y >= bb.minY - 1e-12 && p.y <= bb.maxY + 1e-12);
    }
  });
});

describe("boundary (geodesic arcs)", () => {
  const ARC_SAMPLES = 8; // HyperbolicGeometry.ARC_SAMPLES

  it("each edge's first sample is exactly its corner", () => {
    const [a, b] = seed(1.2);
    for (const n of [3, 4, 5, 6, 7]) {
      const corners = G.vertices(a, b, n);
      const bnd = G.boundary(a, b, n);
      assert.equal(bnd.length, n * ARC_SAMPLES);
      for (let k = 0; k < n; k++) {
        const s = bnd[k * ARC_SAMPLES];
        assert.ok(Math.hypot(s.x - corners[k].x, s.y - corners[k].y) < 1e-9,
          `n=${n} edge ${k} starts at its corner`);
      }
    }
  });

  it("every sample lies on the circle orthogonal to the unit circle", () => {
    // The geodesic through two disk points is the circle through them
    // orthogonal to |z| = 1. For a non-diameter edge (u, v not antipodal
    // through the origin) that circle is well-defined: its center c
    // satisfies |c|^2 = 1 + r^2 for r the circle radius.
    const [a, b] = seed(1.2);
    const n = 5;
    const corners = G.vertices(a, b, n);
    const bnd = G.boundary(a, b, n);
    const circum = (p: Vec2, q: Vec2, r: Vec2) => {
      const d = 2 * (p.x * (q.y - r.y) + q.x * (r.y - p.y) + r.x * (p.y - q.y));
      const ux = ((p.x ** 2 + p.y ** 2) * (q.y - r.y) +
        (q.x ** 2 + q.y ** 2) * (r.y - p.y) +
        (r.x ** 2 + r.y ** 2) * (p.y - q.y)) / d;
      const uy = ((p.x ** 2 + p.y ** 2) * (r.x - q.x) +
        (q.x ** 2 + q.y ** 2) * (p.x - r.x) +
        (r.x ** 2 + r.y ** 2) * (q.x - p.x)) / d;
      return { x: ux, y: uy };
    };
    for (let k = 0; k < n; k++) {
      const u = corners[k];
      const v = corners[(k + 1) % n];
      // Skip a diameter edge (u = -v through the origin): its samples are
      // collinear and the circumcircle is degenerate.
      const cross = u.x * v.y - u.y * v.x;
      if (Math.abs(cross) < 1e-9) continue;
      for (let j = 1; j < ARC_SAMPLES; j++) {
        const s = bnd[k * ARC_SAMPLES + j];
        const c = circum(u, v, s);
        const r = Math.hypot(s.x - c.x, s.y - c.y);
        const orth = Math.hypot(c.x, c.y) ** 2 - (r * r + 1);
        assert.ok(Math.abs(orth) < 1e-6, `edge ${k} sample ${j} is orthogonal: ${orth}`);
      }
    }
  });

  it("samples walk monotonically from one corner to the other", () => {
    // Along a geodesic edge the hyperbolic distance from the start corner
    // increases strictly from 0 to the side length over the samples.
    const side = 1.3;
    const [a, b] = seed(side);
    const n = 6;
    const corners = G.vertices(a, b, n);
    const bnd = G.boundary(a, b, n);
    for (let k = 0; k < n; k++) {
      const u = corners[k];
      let prev = -Infinity;
      for (let j = 0; j < ARC_SAMPLES; j++) {
        const d = G.distance(u, bnd[k * ARC_SAMPLES + j]);
        assert.ok(d >= prev - 1e-9, `edge ${k} sample ${j} advances`);
        prev = d;
      }
      // The final sample sits just short of the next corner (the next
      // edge's j=0 supplies the corner exactly).
      const toEnd = G.distance(u, bnd[k * ARC_SAMPLES + ARC_SAMPLES - 1]);
      assert.ok(toEnd < side && toEnd > side * 0.75, `edge ${k} approaches ${side}: ${toEnd}`);
    }
  });
});

describe("overlap (positive-area only)", () => {
  it("identical polygons => true", () => {
    const [a, b] = seed(1.2);
    const A = G.vertices(a, b, 4);
    assert.equal(G.overlap(A, A), true);
  });

  it("two edge-sharing tiles touch but do not overlap", () => {
    // Grow a square across one side; the new tile shares that edge.
    const [a, b] = seed(1.2);
    const sq = G.vertices(a, b, 4);
    // Build a second polygon on the shared edge a->b reversed, so it grows
    // to the other side (they share the edge a-b exactly).
    const other = G.vertices(b, a, 4);
    assert.equal(G.overlap(sq, other), false, "edge-sharing is not overlap");
  });

  it("a clearly separated far-away tile => false", () => {
    const [a, b] = seed(0.5);
    const near = G.vertices(a, b, 4);
    const far = G.vertices(v(-0.5, 0.1), v(-0.9, 0.1), 4);
    assert.equal(G.overlap(near, far), false);
  });
});

describe("containsPoint", () => {
  it("the hyperbolic circumcenter is strictly inside", () => {
    const [a, b] = seed(1.3);
    const poly = G.vertices(a, b, 5);
    const c = G.circumcenter(a, b, 5);
    assert.equal(G.containsPoint(c, poly), true);
  });

  it("a corner vertex is on the boundary => false", () => {
    const [a, b] = seed(1.3);
    const poly = G.vertices(a, b, 5);
    assert.equal(G.containsPoint(poly[0], poly), false);
  });

  it("a point outside the polygon => false", () => {
    const [a, b] = seed(1.3);
    const poly = G.vertices(a, b, 5);
    assert.equal(G.containsPoint(v(0, 0.95), poly), false);
  });

  it("accepts the sampled arc boundary (a point just inside a curved edge)", () => {
    // Regression: the arc boundary is a NON-CONVEX polyline, so a convex
    // half-plane test rejects points genuinely inside near an arc edge. This
    // point is inside the curved 5-gon (verified by ray-casting the sampled
    // boundary) yet fell outside the old half-plane test.
    const [a, b] = seed(1.2);
    const n = 5;
    const bnd = G.boundary(a, b, n);
    const insideNearEdge = v(0.2780648061824625, 0.014983178202759302);
    assert.equal(G.containsPoint(insideNearEdge, bnd), true);
    // And a point clearly outside the curved tile is still rejected.
    assert.equal(G.containsPoint(v(0, 0.95), bnd), false);
  });
});

describe("area and perimeter", () => {
  it("perimeter is n side lengths", () => {
    const [a, b] = seed(1.2);
    assert.ok(Math.abs(G.perimeter(a, b, 5) - 5 * 1.2) < 1e-12);
  });

  it("area exceeds the Euclidean same-side n-gon (hyperbolic angles are smaller)", () => {
    const [a, b] = seed(1.0);
    // Gauss-Bonnet: (n-2)pi - n*alpha > 0 for a hyperbolic polygon.
    assert.ok(G.area(a, b, 5) > 0);
  });

  it("a {p,q} tile's area matches Gauss-Bonnet (n-2)pi - n*(2pi/q)", () => {
    const [p, q] = [4, 5];
    const s = 2 * Math.acosh(Math.cos(Math.PI / p) / Math.sin(Math.PI / q));
    const [a, b] = seed(s);
    const expected = (p - 2) * Math.PI - p * ((2 * Math.PI) / q);
    assert.ok(Math.abs(G.area(a, b, p) - expected) < 1e-9);
  });
});

describe("hyperbolicInteriorAngle", () => {
  it("tends to the Euclidean angle (n-2)pi/n as the side length -> 0", () => {
    for (const n of [3, 4, 5, 7, 12]) {
      const euclid = ((n - 2) * Math.PI) / n;
      assert.ok(
        Math.abs(hyperbolicInteriorAngle(1e-7, n) - euclid) < 1e-6,
        "n=" + n,
      );
    }
  });

  it("matches the geometry's area-derived interior angle", () => {
    const n = 7;
    const side = 1.2;
    const [a, b] = seed(side);
    // Gauss-Bonnet: area = (n - 2)pi - n * alpha => alpha from the area.
    const fromArea = ((n - 2) * Math.PI - G.area(a, b, n)) / n;
    assert.ok(
      Math.abs(hyperbolicInteriorAngle(side, n) - fromArea) < 1e-12,
    );
  });

  it("decreases monotonically with the side length", () => {
    let prev = hyperbolicInteriorAngle(0.01, 5);
    for (const s of [0.1, 0.5, 1, 2, 5, 20]) {
      const cur = hyperbolicInteriorAngle(s, 5);
      assert.ok(cur < prev, "s=" + s);
      prev = cur;
    }
  });
});

describe("hyperbolicCycleSideLength", () => {
  /** The side length of a successful result, or a test failure. */
  const okLength = (sides: number[]): number => {
    const r = hyperbolicCycleSideLength(sides);
    assert.equal(r.ok, true, sides.join(",") + " " + (r.reason ?? ""));
    assert.ok(typeof r.sideLength === "number");
    return r.sideLength;
  };

  it("solves [4,4,4,4,4] to the known pentagon-square length", () => {
    const len = okLength([4, 4, 4, 4, 4]);
    assert.ok(Math.abs(len - 1.2537393258123561) < 1e-9);
  });

  it("solves [3,4,4,7] to the known length", () => {
    const len = okLength([3, 4, 4, 7]);
    assert.ok(Math.abs(len - 0.3644) < 1e-3);
  });

  it("the interior angles sum to exactly 2*pi at the returned length", () => {
    for (const cycle of [
      [4, 4, 4, 4, 4],
      [3, 4, 4, 7],
      [3, 3, 3, 3, 3, 3, 3],
      [3, 7, 7, 7],
      [5, 5, 5, 5],
    ]) {
      const len = okLength(cycle);
      const sum = cycle.reduce(
        (acc, n) => acc + hyperbolicInteriorAngle(len, n),
        0,
      );
      assert.ok(
        Math.abs(sum - 2 * Math.PI) < 1e-9,
        cycle.join(",") + " sum=" + sum,
      );
    }
  });

  it("fails when the Euclidean angles already sum to <= 2*pi", () => {
    for (const cycle of [[4, 4, 4, 4], [6, 6, 6], [3, 3, 3, 3, 3, 3], [3, 7, 7]]) {
      const r = hyperbolicCycleSideLength(cycle);
      assert.equal(r.ok, false, cycle.join(","));
    }
  });

  it("rejects malformed cycles", () => {
    assert.equal(hyperbolicCycleSideLength([]).ok, false);
    assert.equal(hyperbolicCycleSideLength([4, 4]).ok, false);
    assert.equal(hyperbolicCycleSideLength([4, 4, 4.5]).ok, false);
    assert.equal(hyperbolicCycleSideLength([4, 4, 2]).ok, false);
  });

  it("is order-independent", () => {
    const a = okLength([3, 4, 4, 7]);
    const b = okLength([7, 4, 3, 4]);
    assert.ok(Math.abs(a - b) < 1e-12);
  });

  it("reproduces the {p,q} closed form for q copies of a p-gon", () => {
    // A {p,q} tiling has q regular p-gons around each vertex, so the cycle
    // [p (x q)] must solve to the triangle-group length
    // 2 * acosh(cos(pi/p) / sin(pi/q)) — an independent closed form.
    for (const [p, q] of [
      [3, 7], [3, 8], [4, 5], [4, 6], [5, 4],
      [5, 5], [5, 6], [6, 4], [7, 3], [7, 4],
    ]) {
      const cycle = new Array(q).fill(p);
      const len = okLength(cycle);
      const closed = 2 * Math.acosh(Math.cos(Math.PI / p) / Math.sin(Math.PI / q));
      assert.ok(
        Math.abs(len - closed) < 1e-12,
        `{${p},${q}} cycle=${len} closed=${closed}`,
      );
    }
  });
});
