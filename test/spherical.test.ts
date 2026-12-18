import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  SphericalGeometry,
  sphericalCycleSideLength,
  sphericalInteriorAngle,
} from "../src/spherical.js";
import { InvalidPolygonError } from "../src/types.js";
import type { Vec3 } from "../src/types.js";

const G = new SphericalGeometry();

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const norm = (p: Vec3) => Math.hypot(p.x, p.y, p.z);

/**
 * A seed line of spherical length `side`: two equator points at longitude
 * +/- side/2, so their great-circle distance is exactly `side`.
 */
const seed = (side: number): [Vec3, Vec3] => [
  v(Math.cos(side / 2), Math.sin(side / 2), 0),
  v(Math.cos(side / 2), -Math.sin(side / 2), 0),
];

/** Spherical angle at b of triangle a-b-c (law of cosines for angles). */
function angleAt(a: Vec3, b: Vec3, c: Vec3): number {
  const ab = G.distance(a, b);
  const bc = G.distance(b, c);
  const ac = G.distance(a, c);
  return Math.acos(
    (Math.cos(ac) - Math.cos(ab) * Math.cos(bc)) /
      (Math.sin(ab) * Math.sin(bc)),
  );
}

/** The largest side length at which an n-gon is a valid regular polygon. */
const sideMax = (n: number) => 2 * Math.asin(Math.sin(Math.PI / n));

describe("spherical distance", () => {
  it("the seed endpoints are one spherical side length apart", () => {
    for (const side of [0.25, 0.7, 1.2, 1.9, 2.6]) {
      const [a, b] = seed(side);
      assert.ok(Math.abs(G.edgeLength(a, b) - side) < 1e-9, "side " + side);
    }
  });

  it("distance from the north pole to the equator is pi/2", () => {
    assert.ok(Math.abs(G.distance(v(0, 0, 1), v(1, 0, 0)) - Math.PI / 2) < 1e-12);
  });

  it("is symmetric, zero for the same point, and at most pi", () => {
    const a = v(0.2, 0.1, 0.97);
    const b = v(-0.3, 0.4, 0.86);
    assert.ok(Math.abs(G.distance(a, b) - G.distance(b, a)) < 1e-12);
    assert.ok(G.distance(a, a) < 1e-7);
    assert.ok(Math.abs(G.distance(v(0, 0, 1), v(0, 0, -1)) - Math.PI) < 1e-12);
  });
});

describe("vertex expansion", () => {
  // A side length small enough to be valid for every n up to 8
  // (the largest is n = 8, whose maximum side is 2*asin(sin(pi/8)) ~ 0.785).
  const S = 0.6;

  it("out[0] and out[1] are exactly a and b, all sides equal", () => {
    const [a, b] = seed(S);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const verts = G.vertices(a, b, n);
      assert.equal(verts.length, n);
      assert.deepEqual(verts[0], a, "v0 === a");
      assert.deepEqual(verts[1], b, "v1 === b");
      for (let i = 0; i < n; i++) {
        const s = G.distance(verts[i], verts[(i + 1) % n]);
        assert.ok(Math.abs(s - S) < 1e-9, "edge " + i + " equals the side length");
      }
    }
  });

  it("all vertices lie on the circumcircle and on the unit sphere", () => {
    const [a, b] = seed(S);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const verts = G.vertices(a, b, n);
      const c = G.circumcenter(a, b, n);
      const R = G.circumradius(a, b, n);
      for (const p of verts) {
        assert.ok(Math.abs(G.distance(c, p) - R) < 1e-9, "n=" + n);
        assert.ok(Math.abs(norm(p) - 1) < 1e-12, "unit norm");
      }
    }
  });

  it("circumradius satisfies sin(R) = sin(s/2) / sin(pi/n)", () => {
    const [a, b] = seed(S);
    const s = G.edgeLength(a, b);
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const R = G.circumradius(a, b, n);
      assert.ok(Math.abs(Math.sin(R) - Math.sin(s / 2) / Math.sin(Math.PI / n)) < 1e-12);
    }
  });

  it("a {p,q} regular p-gon has interior angle 2*pi/q", () => {
    // The five Platonic configurations: q regular p-gons per vertex.
    const configs: Array<[number, number]> = [
      [3, 3], [3, 4], [3, 5], [4, 3], [5, 3],
    ];
    for (const [p, q] of configs) {
      // Solve sphericalInteriorAngle(s, p) = 2 * pi / q by bisection.
      let lo = 1e-9;
      let hi = sideMax(p);
      for (let i = 0; i < 200; i++) {
        const m = (lo + hi) / 2;
        if (sphericalInteriorAngle(m, p) > (2 * Math.PI) / q) hi = m;
        else lo = m;
      }
      const s = (lo + hi) / 2;
      const [a, b] = seed(s);
      const verts = G.vertices(a, b, p);
      const ang = angleAt(verts[p - 1], verts[0], verts[1]);
      assert.ok(Math.abs(ang - (2 * Math.PI) / q) < 1e-9, `{${p},${q}} interior angle`);
    }
  });

  it("the Platonic solids' edge lengths come out as acos(+/-1/3)", () => {
    // {3,3} tetrahedron: acos(-1/3); {3,4} octahedron: pi/2;
    // {4,3} cube: acos(1/3).
    const solve = (p: number, q: number) => {
      let lo = 1e-9;
      let hi = sideMax(p);
      for (let i = 0; i < 200; i++) {
        const m = (lo + hi) / 2;
        if (sphericalInteriorAngle(m, p) > (2 * Math.PI) / q) hi = m;
        else lo = m;
      }
      return (lo + hi) / 2;
    };
    assert.ok(Math.abs(solve(3, 3) - Math.acos(-1 / 3)) < 1e-9, "tetra edge");
    assert.ok(Math.abs(solve(3, 4) - Math.PI / 2) < 1e-9, "octa edge");
    assert.ok(Math.abs(solve(4, 3) - Math.acos(1 / 3)) < 1e-9, "cube edge");
  });
});

describe("interior angle", () => {
  it("tends to the Euclidean angle as the side length vanishes", () => {
    for (const n of [3, 4, 5, 6, 7, 8]) {
      const euclid = ((n - 2) * Math.PI) / n;
      assert.ok(Math.abs(sphericalInteriorAngle(1e-6, n) - euclid) < 1e-5, "n=" + n);
    }
  });

  it("increases with the side length (spherical polygons are fatter)", () => {
    for (const n of [3, 4, 5, 6]) {
      let prev = sphericalInteriorAngle(1e-6, n);
      for (const s of [0.1, 0.3, 0.6, 0.9]) {
        const cur = sphericalInteriorAngle(s, n);
        assert.ok(cur > prev, `n=${n} angle rises at s=${s}`);
        prev = cur;
      }
    }
  });
});

describe("spec validation", () => {
  it("rejects n < 2, non-integer n, a === b, non-finite coords", () => {
    assert.throws(() => G.vertices(v(0, 0, 1), v(1, 0, 0), 1), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0, 1), v(1, 0, 0), 2.5), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0, 1), v(0, 0, 1), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(NaN, 0, 1), v(1, 0, 0), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0, 1), v(Infinity, 0, 0), 4), InvalidPolygonError);
  });

  it("rejects points off the unit sphere", () => {
    assert.throws(() => G.vertices(v(0, 0, 1), v(2, 0, 0), 4), InvalidPolygonError);
    assert.throws(() => G.vertices(v(0, 0, 0), v(1, 0, 0), 4), InvalidPolygonError);
  });

  it("rejects a side length no regular n-gon can have (s beyond 2*asin(sin(pi/n)))", () => {
    // Antipodal endpoints (s = pi): no regular n-gon (n >= 3) exists there,
    // so it must throw rather than emit NaN vertices.
    const a = v(Math.cos(Math.PI / 2), Math.sin(Math.PI / 2), 0);
    const b = v(Math.cos(Math.PI / 2), -Math.sin(Math.PI / 2), 0);
    assert.throws(() => G.vertices(a, b, 3), InvalidPolygonError);
    // Just past the n = 4 limit (2*asin(sin(pi/4)) = pi/2): also rejected.
    const lim = sideMax(4);
    const [c, d] = seed(lim + 1e-6);
    assert.throws(() => G.vertices(c, d, 4), InvalidPolygonError);
    // A regular n-gon just inside the limit is fine and has no NaN.
    const [e, f] = seed(lim - 1e-6);
    for (const p of G.vertices(e, f, 4)) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    }
  });

  it("n === 2 is the empty polygon (line): vertices are exactly [a, b]", () => {
    const [a, b] = seed(1);
    const verts = G.vertices(a, b, 2);
    assert.deepEqual(verts, [a, b]);
  });

  it("a line never overlaps anything (zero area)", () => {
    const [a, b] = seed(0.6);
    const line = G.vertices(a, b, 2);
    const tri = G.vertices(a, b, 3);
    assert.equal(G.overlap(line, tri), false);
    assert.equal(G.overlap(tri, line), false);
  });
});

describe("bbox", () => {
  it("contains every vertex and every boundary sample", () => {
    const [a, b] = seed(0.6);
    const poly = G.vertices(a, b, 5);
    const bb = G.bbox(poly);
    for (const p of G.boundary(a, b, 5)) {
      assert.ok(p.x >= bb.minX - 1e-9 && p.x <= bb.maxX + 1e-9);
      assert.ok(p.y >= bb.minY - 1e-9 && p.y <= bb.maxY + 1e-9);
    }
  });
});

describe("boundary (great-circle arcs)", () => {
  const ARC_SAMPLES = 8; // SphericalGeometry.ARC_SAMPLES

  it("each edge's first sample is exactly its corner and stays on the sphere", () => {
    const [a, b] = seed(0.6);
    for (const n of [3, 4, 5, 6, 7]) {
      const corners = G.vertices(a, b, n);
      const bnd = G.boundary(a, b, n);
      assert.equal(bnd.length, n * ARC_SAMPLES);
      for (const p of bnd) assert.ok(Math.abs(norm(p) - 1) < 1e-12, "on the sphere");
      for (let k = 0; k < n; k++) {
        const s = bnd[k * ARC_SAMPLES];
        assert.ok(Math.hypot(s.x - corners[k].x, s.y - corners[k].y, s.z - corners[k].z) < 1e-9,
          `n=${n} edge ${k} starts at its corner`);
      }
    }
  });
});

describe("overlap and containsPoint", () => {
  it("a polygon overlaps itself but not a far one", () => {
    const north = G.vertices(v(0, 0, 1), v(Math.sin(0.5), 0, Math.cos(0.5)), 3);
    const south = G.vertices(v(0, 0, -1), v(Math.sin(0.5), 0, -Math.cos(0.5)), 3);
    assert.equal(G.overlap(north, north), true);
    assert.equal(G.overlap(north, south), false);
  });

  it("containsPoint holds the circumcenter and excludes the vertices", () => {
    const [a, b] = seed(0.6);
    const tri = G.vertices(a, b, 3);
    assert.equal(G.containsPoint(G.circumcenter(a, b, 3), tri), true);
    assert.equal(G.containsPoint(a, tri), false, "a corner is on the boundary");
    // A midpoint of an edge is also on the boundary (excluded), and a point
    // nudged inward is clearly inside — pinning the "strictly inside" contract
    // the boundary-eps test preserves.
    const mid = G.boundary(a, b, 3)[4]; // a sample on the first edge
    assert.equal(G.containsPoint(mid, tri), false, "an edge point is on the boundary");
    assert.equal(
      G.containsPoint({ x: -mid.x, y: -mid.y, z: -mid.z }, tri),
      false,
      "the antipode of an edge point is outside",
    );
    // A point nudged 1e-9 (linear) inside an edge sits ~1.8e-10 from it: within
    // eps (1e-9) it is still treated as boundary, i.e. NOT strictly inside.
    // (Under the old eps-squared comparison it would have been wrongly inside.)
    const centre = G.circumcenter(a, b, 3);
    const t = 1e-9;
    const nudge = (() => {
      const n = Math.hypot(
        mid.x + t * centre.x, mid.y + t * centre.y, mid.z + t * centre.z,
      );
      return {
        x: (mid.x + t * centre.x) / n,
        y: (mid.y + t * centre.y) / n,
        z: (mid.z + t * centre.z) / n,
      };
    })();
    assert.equal(G.containsPoint(nudge, tri), false,
      "a point within eps of the boundary is not strictly inside");
  });
});

describe("area and perimeter", () => {
  it("the spherical excess is positive and grows with the side length", () => {
    const area = (s: number, n: number) => {
      const [a, b] = seed(s);
      return G.area(a, b, n);
    };
    assert.equal(area(1.0, 2), 0, "a line has zero area");
    assert.ok(area(0.5, 4) > 0);
    assert.ok(area(1.0, 4) > area(0.5, 4), "area grows with the side length");
  });

  it("perimeter is n times the edge length", () => {
    const [a, b] = seed(0.8);
    assert.ok(Math.abs(G.perimeter(a, b, 5) - 5 * G.edgeLength(a, b)) < 1e-12);
  });
});

describe("sphericalCycleSideLength", () => {
  it("rejects malformed cycles", () => {
    assert.equal(sphericalCycleSideLength([3]).ok, false);
    assert.equal(sphericalCycleSideLength([3, 4, 2]).ok, false);
    assert.equal(sphericalCycleSideLength([3.5, 4, 4]).ok, false);
  });

  it("rejects cycles that already tile or overlap the Euclidean plane", () => {
    const r = sphericalCycleSideLength([4, 4, 4, 4]);
    assert.equal(r.ok, false);
    assert.match(r.reason ?? "", /Euclidean/);
  });

  it("solves the Platonic vertex cycles to the known edge lengths", () => {
    // {3,3} tetra, {3,4} octa, {4,3} cube, {5,3} dodeca, {3,5} icosa: the
    // number of polygons meeting at a vertex is q, and the unit-sphere edge
    // lengths are the standard ones.
    const cases: Array<[number[], number]> = [
      [[3, 3, 3], Math.acos(-1 / 3)],          // tetrahedron
      [[3, 3, 3, 3], Math.PI / 2],             // octahedron
      [[4, 4, 4], Math.acos(1 / 3)],           // cube
      [[5, 5, 5], Math.acos(Math.sqrt(5) / 3)], // dodecahedron
      [[3, 3, 3, 3, 3], 1.1071487177940904],   // icosahedron
    ];
    for (const [sides, expected] of cases) {
      const r = sphericalCycleSideLength(sides);
      assert.equal(r.ok, true, "cycle " + sides.join(",") + " solves");
      assert.ok(Math.abs((r.sideLength as number) - expected) < 1e-6,
        "cycle " + sides.join(",") + " length");
    }
  });

  it("the solved length makes the interior angles sum to 2*pi", () => {
    const sides = [3, 3, 3, 3, 3];
    const r = sphericalCycleSideLength(sides);
    assert.equal(r.ok, true);
    const s = r.sideLength as number;
    const total = sides.reduce((acc, n) => acc + sphericalInteriorAngle(s, n), 0);
    assert.ok(Math.abs(total - 2 * Math.PI) < 1e-6, "angles sum to 2*pi");
  });

  it("rejects a cycle whose polygons can never fill a full turn", () => {
    // 3,3,5: the Euclidean sum (3.927) is a full turn short, but even the
    // maximum achievable angle sum (about 5.807) stays below 2*pi, so no side
    // length closes it — the distinct "max below 2*pi" rejection path (not the
    // "already tiles the plane" one).
    const r = sphericalCycleSideLength([3, 3, 5]);
    assert.equal(r.ok, false);
    assert.match(r.reason ?? "", /maximum angle sum/);
  });
});
