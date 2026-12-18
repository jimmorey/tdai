import { BBox, Geometry, InvalidPolygonError, PolySpec, Vec3 } from "./types.js";

const PI_S = Math.PI;

/**
 * The interior (vertex) angle of a regular n-gon on the unit sphere S^2
 * with spherical side length s, in radians, for 0 < s <= pi.
 *
 * Unlike the hyperbolic case the angle INCREASES with the side length: at
 * s -> 0 it tends to the Euclidean angle (n - 2) * pi / n, and it rises to
 * a maximum before the edge length reaches the antipodal half-circumference.
 * The regular n-gon's isoceles centre-vertex-vertex triangle splits into
 * two right spherical triangles (centre, edge midpoint, vertex). The right
 * triangle has angle pi / n at the centre, hypotenuse the circumradius R and
 * opposite leg s / 2, and its half-vertex angle beta satisfies
 *   cos(beta) = tan(s / 2) / tan(R),   sin(R) = sin(s / 2) / sin(pi / n).
 * A regular spherical n-gon exists for s in (0, s_max) with
 * s_max = 2 * asin(sin(pi / n))... i.e. while R <= pi / 2.
 */
export function sphericalInteriorAngle(s: number, n: number): number {
  const R = Math.asin(Math.sin(s / 2) / Math.sin(PI_S / n));
  const cosBeta = Math.tan(s / 2) / Math.tan(R);
  return 2 * Math.acos(Math.max(-1, Math.min(1, cosBeta)));
}

/**
 * Result of solving for the side length of a cycle of regular polygons on
 * the sphere. On success `ok` is true and `sideLength` is the common
 * spherical side length at which the `sides[i]`-gons meet around a vertex
 * with their interior angles summing to exactly 2 * pi. On failure `ok` is
 * false and `reason` explains why.
 */
export interface SphericalCycleSideLengthResult {
  ok: boolean;
  sideLength?: number;
  reason?: string;
}

/**
 * The spherical side length at which the given cycle of regular polygons
 * tiles around a vertex: a set of side counts `sides` whose regular n-gons
 * meet at a common vertex with the angles between consecutive edges summing
 * to exactly 2 * pi.
 *
 * The angle sum (a) starts at the Euclidean sum as s -> 0, (b) rises as s
 * grows (spherical polygons are "fatter" than Euclidean ones), reaching a
 * maximum, then (c) falls again as the edge approaches the antipodal limit
 * and the polygon degenerates. So a cycle closes only when its Euclidean
 * angle sum is already < 2 * pi (the polygons are, in Euclidean terms, too
 * "thin" to fit around a vertex) AND the maximum achievable sum reaches
 * 2 * pi. When the Euclidean sum is already >= 2 * pi the cycle never needs
 * the sphere (it tiles or overlaps the plane at s -> 0); when even the
 * maximum is below 2 * pi the polygons can never fill a full turn. In the
 * (rare) case the sum crosses 2 * pi twice, the smaller root is returned
 * (the non-degenerate, smallest-side tiling).
 *
 * Order is ignored (a vertex cycle has no distinguished starting polygon).
 */
export function sphericalCycleSideLength(
  sides: number[],
): SphericalCycleSideLengthResult {
  if (!Array.isArray(sides) || sides.length < 3) {
    return {
      ok: false,
      reason: "a cycle needs at least three polygons (three integers)",
    };
  }
  for (const n of sides) {
    if (!Number.isInteger(n) || n < 3) {
      return {
        ok: false,
        reason: `every polygon needs an integer side count >= 3 (got ${n})`,
      };
    }
  }
  // Euclidean angle sum: the limit as the side length -> 0. A cycle only
  // closes on the sphere when its polygons are, in Euclidean terms, too
  // "thin" to fit around a vertex (sum < 2 * pi); otherwise it already fits
  // (sum == 2 * pi, e.g. [4,4,4,4]) or overlaps (sum > 2 * pi).
  const euclid = sides.reduce((acc, n) => acc + ((n - 2) * PI_S) / n, 0);
  const target = 2 * PI_S;
  if (!(euclid < target)) {
    return {
      ok: false,
      reason:
        `angles already sum to ${euclid.toFixed(6)} >= 2*pi = ${target.toFixed(6)} ` +
        "with zero side length (the Euclidean cycle already tiles or overlaps)",
    };
  }
  // The largest side length at which EVERY polygon of the cycle is still a
  // valid (non-degenerate) regular spherical polygon: a regular n-gon on
  // S^2 exists while its circumradius R <= pi / 2, i.e.
  //   asin(sin(s/2) / sin(pi/n)) <= pi/2  =>  sin(s/2) <= sin(pi/n)
  //   => s <= 2 * asin(sin(pi/n)).
  // Beyond that R would exceed pi / 2 and the "regular n-gon" is degenerate.
  let sMax = Infinity;
  for (const n of sides) {
    sMax = Math.min(sMax, 2 * Math.asin(Math.sin(PI_S / n)));
  }
  const sum = (s: number): number =>
    sides.reduce((acc, n) => acc + sphericalInteriorAngle(s, n), 0);
  // sum(s) rises from euclid (< 2pi) to a maximum then may fall. Scan the
  // valid range for the first place the sum reaches 2 * pi; if it never
  // does (the maximum is below 2 * pi) the cycle cannot close.
  const steps = 4000;
  let lo = 1e-12;
  let crossed = false;
  let hi = lo;
  let prev = sum(lo);
  for (let i = 1; i <= steps; i++) {
    const s = (sMax * i) / steps;
    const cur = sum(s);
    if (cur > target) {
      hi = s;
      crossed = true;
      break;
    }
    lo = s;
    prev = cur;
  }
  if (!crossed) {
    return {
      ok: false,
      reason:
        "no side length closes the cycle: even the maximum angle sum " +
        `(about ${prev.toFixed(6)}) stays below 2*pi = ${target.toFixed(6)}`,
    };
  }
  // Bisect the bracket [lo, hi] where sum crosses 2 * pi from below.
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (sum(mid) > target) hi = mid;
    else lo = mid;
  }
  return { ok: true, sideLength: (lo + hi) / 2 };
}

/**
 * Options for SphericalGeometry.
 *
 * eps: tolerance used for degeneracy checks and overlap decisions.
 * A pair of polygons whose separating-axis projection overlap is
 * <= eps is treated as non-overlapping (touching or near-touching).
 */
export interface SphericalOptions {
  eps?: number;
}

/**
 * Regular-polygon implementation on the unit sphere S^2, paralleling
 * EuclideanGeometry and HyperbolicGeometry.
 *
 * Conventions (identical to the planar geometries, only the metric and the
 * model coordinates change):
 *  - Points are unit vectors on S^2 (|p| = 1); the model coordinates are
 *    the sphere embedded in R^3.
 *  - Edges are geodesic arcs: great-circle arcs of length
 *    d(a, b) = acos(clamp(a . b, -1, 1)) in (0, pi].
 *  - Orientation follows the right-hand rule about the outward normal:
 *    traversing a clockwise-from-outside polygon. (Internally the geometry
 *    builds the canonical polygon with a consistent winding and maps it onto
 *    the edge a -> b.)
 *  - n >= 3 generates a true regular spherical polygon whose edges are
 *    great-circle arcs; n === 2 is the degenerate "empty polygon": a
 *    geodesic segment with vertices exactly [a, b] (zero area, so it never
 *    overlaps anything).
 *  - The active edge a -> b has spherical length d(a, b), and the regular
 *    polygon built on it has that same side length, so consecutive vertices
 *    are always one spherical edge apart.
 *  - The circumcenter is the spherical center of the circumscribed small
 *    circle; every vertex sits at the spherical circumradius R, where
 *    sin(R) = sin(s / 2) / sin(pi / n), and R <= pi / 2 for a valid polygon.
 *
 * Because the metric is curved, edges are arcs, not chords: `vertices`
 * returns the n corner points, while `boundary` samples each edge's
 * great-circle arc. The bbox and containsPoint tests accept either form;
 * overlap operates on corner vertices only.
 */
export class SphericalGeometry implements Geometry<Vec3> {
  readonly name = "spherical";
  readonly eps: number;

  /** Below this spherical edge length a spec is considered degenerate. */
  private static readonly MIN_EDGE = 1e-12;
  /** Arc samples per edge used for the curved-shape tests. */
  private static readonly ARC_SAMPLES = 8;

  constructor(options: SphericalOptions = {}) {
    this.eps = options.eps ?? 1e-9;
  }

  // ---- Sphere primitives --------------------------------------------

  /** Euclidean norm of a point. */
  private norm(p: Vec3): number {
    return Math.sqrt(p.x * p.x + p.y * p.y + p.z * p.z);
  }

  /** Unit vector in the direction of p (p assumed non-zero). */
  private unit(p: Vec3): Vec3 {
    const n = this.norm(p);
    return n > 0 ? { x: p.x / n, y: p.y / n, z: p.z / n } : { x: 0, y: 0, z: 1 };
  }

  /** Dot product. */
  private dot(a: Vec3, b: Vec3): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  /** Cross product. */
  private cross(a: Vec3, b: Vec3): Vec3 {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  /** True iff p lies on the unit sphere (within tolerance). */
  onSphere(p: Vec3): boolean {
    return Math.abs(this.norm(p) - 1) <= 1e-6;
  }

  /**
   * Spherical (great-circle) distance between two unit vectors:
   *   d(u, v) = acos(clamp(u . v, -1, 1))  in [0, pi].
   */
  distance(u: Vec3, v: Vec3): number {
    const c = Math.max(-1, Math.min(1, this.dot(this.unit(u), this.unit(v))));
    return Math.acos(c);
  }

  /**
   * Rotate the point p on the sphere by the rotation taking unit vector
   * `from` to unit vector `to` (Rodrigues' rotation in the plane spanned by
   * the two), through their geodesic. Used to place the canonical polygon
   * onto the target edge.
   */
  private rotateAbout(axis: Vec3, angle: number, p: Vec3): Vec3 {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const k = this.cross(axis, p);
    const kd = this.dot(axis, p);
    return {
      x: p.x * c + k.x * s + axis.x * kd * (1 - c),
      y: p.y * c + k.y * s + axis.y * kd * (1 - c),
      z: p.z * c + k.z * s + axis.z * kd * (1 - c),
    };
  }

  /** Validate a raw spec (used by PolygonSet before expansion). */
  validate(spec: PolySpec<Vec3>): void {
    if (!Number.isInteger(spec.n) || spec.n < 2) {
      throw new InvalidPolygonError(
        `n must be an integer >= 2, got ${spec.n}`,
      );
    }
    for (const p of [spec.a, spec.b]) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
        throw new InvalidPolygonError(
          `vertices must have finite coordinates, got (${p.x}, ${p.y}, ${p.z})`,
        );
      }
      if (!this.onSphere(p)) {
        throw new InvalidPolygonError(
          `vertices must lie on the unit sphere, got (${p.x}, ${p.y}, ${p.z})`,
        );
      }
    }
    const s = this.edgeLength(spec.a, spec.b);
    if (!(s > SphericalGeometry.MIN_EDGE)) {
      throw new InvalidPolygonError(
        "edge a->b is degenerate: a and b must be distinct",
      );
    }
    // A regular spherical n-gon exists only while its circumradius R <= pi/2,
    // i.e. sin(s/2) <= sin(pi/n). Beyond that R would exceed pi/2 and the
    // polygon is degenerate (vertices would be NaN), so reject it outright
    // rather than emit NaN coordinates. n === 2 is the degenerate line: it has
    // no circumcircle and needs no such check.
    if (spec.n >= 3 && !(Math.sin(s / 2) / Math.sin(PI_S / spec.n) <= 1)) {
      const sMax = 2 * Math.asin(Math.sin(PI_S / spec.n));
      throw new InvalidPolygonError(
        `no regular ${spec.n}-gon has side length ${s}: ` +
        `it must not exceed 2*asin(sin(pi/${spec.n})) = ${sMax}`,
      );
    }
  }

  /** Spherical length of the directed edge a -> b. */
  edgeLength(a: Vec3, b: Vec3): number {
    return this.distance(a, b);
  }

  /**
   * Spherical circumradius R of the regular n-gon with side length s:
   *   sin(R) = sin(s / 2) / sin(pi / n).
   * Returns NaN when the polygon does not exist (R would exceed pi / 2).
   */
  circumradius(a: Vec3, b: Vec3, n: number): number {
    const s = this.edgeLength(a, b);
    const arg = Math.sin(s / 2) / Math.sin(PI_S / n);
    if (!(arg <= 1)) return NaN;
    return Math.asin(arg);
  }

  /**
   * Spherical inradius (apothem) of the regular n-gon with side length s,
   * the right-triangle leg: cos(apothem) = cos(R) * cos(pi / n).
   */
  inradius(a: Vec3, b: Vec3, n: number): number {
    const R = this.circumradius(a, b, n);
    return Math.acos(Math.max(-1, Math.min(1, Math.cos(R) * Math.cos(PI_S / n))));
  }

  /**
   * Spherical position of the polygon's circumcenter. The polygon is built
   * centered on the north pole (0, 0, 1) and rotated so that its first two
   * vertices land on a and b.
   */
  circumcenter(a: Vec3, b: Vec3, n: number): Vec3 {
    this.validate({ a, b, n });
    return this.alignMatrix(a, b, n)({ x: 0, y: 0, z: 1 });
  }

  /**
   * The rotation (as a function on sphere points) that carries the canonical
   * regular n-gon — centered on the north pole, first vertex on the +x
   * meridian at radius R, second vertex one step clockwise (azimuth
   * -2*pi/n) — onto the polygon on edge a -> b, sending the canonical v0 to
   * a and v1 to b.
   */
  private alignMatrix(a: Vec3, b: Vec3, n: number): (z: Vec3) => Vec3 {
    const R = this.circumradius(a, b, n);
    const v0: Vec3 = { x: Math.sin(R), y: 0, z: Math.cos(R) };
    // M1: rotate v0 -> a about the axis perpendicular to the (v0, a) plane.
    const axis1 = this.cross(v0, a);
    const axis1Len = this.norm(axis1);
    const ang1 = this.distance(v0, a);
    const M1 = (z: Vec3): Vec3 => {
      if (axis1Len < 1e-12) {
        // v0 and a coincide (or are antipodal): identity, or the half-turn.
        return ang1 < 1e-12 ? z : { x: -z.x, y: -z.y, z: -z.z };
      }
      const axis = {
        x: axis1.x / axis1Len,
        y: axis1.y / axis1Len,
        z: axis1.z / axis1Len,
      };
      return this.rotateAbout(axis, ang1, z);
    };
    // Canonical v1 (second vertex) and its image under M1; then rotate about
    // the axis `a` so M1(v1) lands on b.
    const v1canon: Vec3 = {
      x: Math.sin(R) * Math.cos((-2 * PI_S) / n),
      y: Math.sin(R) * Math.sin((-2 * PI_S) / n),
      z: Math.cos(R),
    };
    const m1v1 = M1(v1canon);
    const aUnit = this.unit(a);
    const t1 = this.unit(this.cross(aUnit, m1v1));
    const t2 = this.unit(this.cross(aUnit, b));
    let ang2 = Math.acos(Math.max(-1, Math.min(1, this.dot(t1, t2))));
    // Sign: if t1 x t2 points opposite to a, rotate the other way.
    if (this.dot(this.cross(t1, t2), aUnit) < 0) ang2 = -ang2;
    return (z: Vec3): Vec3 => this.rotateAbout(aUnit, ang2, M1(z));
  }

  /**
   * Expand (a, b, n) into the full corner-vertex list starting at a.
   * out[0] === a and out[1] === b exactly; the rest are derived.
   */
  vertices(a: Vec3, b: Vec3, n: number): Vec3[] {
    this.validate({ a, b, n });
    const map = this.alignMatrix(a, b, n);
    const R = this.circumradius(a, b, n);
    const out: Vec3[] = [{ x: a.x, y: a.y, z: a.z }, { x: b.x, y: b.y, z: b.z }];
    for (let k = 2; k < n; k++) {
      const phi = (-2 * PI_S * k) / n;
      const can: Vec3 = {
        x: Math.sin(R) * Math.cos(phi),
        y: Math.sin(R) * Math.sin(phi),
        z: Math.cos(R),
      };
      out.push(map(can));
    }
    return out;
  }

  /**
   * The closed boundary of the polygon as a dense polyline: each great-circle
   * edge contributes ARC_SAMPLES points (its start point through the point
   * just short of its end; the next edge's start supplies that endpoint, so
   * the closed path is exact). For n === 2 the result is exactly [a, b].
   */
  boundary(a: Vec3, b: Vec3, n: number): Vec3[] {
    if (n === 2) return [{ x: a.x, y: a.y, z: a.z }, { x: b.x, y: b.y, z: b.z }];
    const corners = this.vertices(a, b, n);
    const out: Vec3[] = [];
    const m = corners.length;
    for (let k = 0; k < m; k++) {
      const from = corners[k];
      const to = corners[(k + 1) % m];
      for (let j = 0; j < SphericalGeometry.ARC_SAMPLES; j++) {
        out.push(this.geodesicSample(from, to, j / SphericalGeometry.ARC_SAMPLES));
      }
    }
    return out;
  }

  /**
   * Point a fraction t along the great-circle geodesic from u to v, on the
   * sphere: spherical linear interpolation (slerp).
   */
  private geodesicSample(u: Vec3, v: Vec3, t: number): Vec3 {
    const d = this.distance(u, v);
    if (!(d > 0) || t === 0) return { x: u.x, y: u.y, z: u.z };
    if (t === 1) return { x: v.x, y: v.y, z: v.z };
    const sd = Math.sin(d);
    const A = Math.sin((1 - t) * d) / sd;
    const B = Math.sin(t * d) / sd;
    const p = {
      x: A * u.x + B * v.x,
      y: A * u.y + B * v.y,
      z: A * u.z + B * v.z,
    };
    return this.unit(p);
  }

  /**
   * Axis-aligned bounding box of a vertex set (in R3 model coords).
   *
   * The box must be conservative for indexing: the caller passes the corner
   * vertices, but a great-circle edge bulges off the chord between its ends,
   * so each corner box is padded by the worst-case sagitta
   *   1 - cos(theta_max / 2),
   * with theta_max the longest edge among the corners. Every point of a
   * geodesic arc lies within that distance (in R3) of its chord, so the
   * padded box contains the whole curved polygon.
   */
  bbox(verts: Vec3[]): BBox {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const v of verts) {
      if (v.x < minX) minX = v.x;
      if (v.x > maxX) maxX = v.x;
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
    if (verts.length >= 3) {
      let thetaMax = 0;
      for (let i = 0; i < verts.length; i++) {
        const d = this.distance(verts[i], verts[(i + 1) % verts.length]);
        if (d > thetaMax) thetaMax = d;
      }
      const pad = 1 - Math.cos(thetaMax / 2);
      minX -= pad;
      maxX += pad;
      minY -= pad;
      maxY += pad;
    }
    return { minX, minY, maxX, maxY };
  }

  /**
   * Positive-area overlap test between two CONVEX spherical polygons. A
   * great-circle edge of a convex spherical polygon defines a plane through
   * the origin; the polygon lies entirely on one side, and a cap-separating
   * plane between the two polygons proves they do not overlap. The test is
   * symmetric: each polygon's edge planes are checked as candidate
   * separators. Touching (or near-touching within eps) returns false.
   */
  overlap(vertsA: Vec3[], vertsB: Vec3[]): boolean {
    return this.sat(vertsA, vertsB) && this.sat(vertsB, vertsA);
  }

  /**
   * True iff p is strictly inside the polygon (boundary excluded). A convex
   * spherical polygon is the intersection of the interior half-spaces of its
   * edge great-circles; p is inside iff it lies strictly on the interior
   * side of every edge. The interior side is the one holding the polygon's
   * centre, whose orientation is taken from the first non-degenerate edge.
   */
  containsPoint(p: Vec3, verts: Vec3[]): boolean {
    if (!this.onSphere(p)) return false;
    const m = verts.length;
    if (m < 3) return false;
    const q = this.unit(p);
    const centre = this.centerOf(verts);
    for (let i = 0; i < m; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % m];
      const nrm = this.cross(a, b);
      const nl = this.norm(nrm);
      if (nl < 1e-12) continue;
      const axis = { x: nrm.x / nl, y: nrm.y / nl, z: nrm.z / nl };
      // Orient the axis toward the polygon centre (the interior side).
      const sgn = this.dot(axis, centre) >= 0 ? 1 : -1;
      const d = this.dot(axis, q) * sgn;
      // Strictly interior requires d > 0; on/over the boundary is excluded.
      // d is a linear projection of a unit vector, so eps (not eps^2) is the
      // right boundary tolerance, matching the SAT and hyperbolic tests.
      if (d <= this.eps) return false;
    }
    return true;
  }

  /** Normalized mean direction of a vertex set (a rough interior point). */
  private centerOf(verts: Vec3[]): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const v of verts) {
      sx += v.x;
      sy += v.y;
      sz += v.z;
    }
    return this.unit({ x: sx, y: sy, z: sz });
  }

  /**
   * Spherical area (solid angle) of the regular n-gon with side length s,
   * via the spherical excess: n * alpha - (n - 2) * pi, where alpha is the
   * interior angle (larger than the Euclidean angle, so the excess is
   * positive). alpha is read off the polygon's first corner.
   */
  area(a: Vec3, b: Vec3, n: number): number {
    if (n === 2) return 0;
    const v = this.vertices(a, b, n);
    const alpha = this.interiorAngle(v[n - 1], v[0], v[1]);
    return n * alpha - (n - 2) * PI_S;
  }

  /** Spherical perimeter of the regular n-gon described by (a, b, n). */
  perimeter(a: Vec3, b: Vec3, n: number): number {
    return n * this.edgeLength(a, b);
  }

  /**
   * The interior angle at vertex `b` of the spherical triangle a-b-c, by the
   * spherical law of cosines for angles.
   */
  private interiorAngle(a: Vec3, b: Vec3, c: Vec3): number {
    const ab = this.distance(a, b);
    const bc = this.distance(b, c);
    const ac = this.distance(a, c);
    const cosb =
      (Math.cos(ac) - Math.cos(ab) * Math.cos(bc)) /
      (Math.sin(ab) * Math.sin(bc));
    return Math.acos(Math.max(-1, Math.min(1, cosb)));
  }

  /**
   * One-sided SAT check for convex spherical polygons: for every edge of A,
   * its great-circle plane is a candidate separating plane. A plane separates
   * the two polygons (so they do not overlap) when B lies entirely on the
   * outer side, beyond A's farthest corner. Touching within eps returns false.
   */
  private sat(A: Vec3[], B: Vec3[]): boolean {
    const eps = this.eps;
    const m = A.length;
    const centre = this.centerOf(A);
    for (let i = 0; i < m; i++) {
      const p = A[i];
      const q = A[(i + 1) % m];
      const nrm = this.cross(p, q);
      const nl = this.norm(nrm);
      if (nl < 1e-12) continue; // degenerate edge (should not happen post-validate)
      const ax = nrm.x / nl;
      const ay = nrm.y / nl;
      const az = nrm.z / nl;
      // Point the normal inward (toward A's centre) so "larger dot" means
      // deeper inside; A's corners then have the largest inward projection.
      const sgn = this.dot({ x: ax, y: ay, z: az }, centre) >= 0 ? 1 : -1;
      const nx = ax * sgn;
      const ny = ay * sgn;
      const nz = az * sgn;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const v of A) {
        const t = v.x * nx + v.y * ny + v.z * nz;
        if (t < minA) minA = t;
        if (t > maxA) maxA = t;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of B) {
        const t = v.x * nx + v.y * ny + v.z * nz;
        if (t < minB) minB = t;
        if (t > maxB) maxB = t;
      }
      if (Math.min(maxA, maxB) - Math.max(minA, minB) <= eps) return false;
    }
    return true;
  }
}
