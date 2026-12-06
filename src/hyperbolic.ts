import { BBox, Geometry, InvalidPolygonError, PolySpec, Vec2 } from "./types.js";

const PI_H = Math.PI;

/**
 * Options for HyperbolicGeometry.
 *
 * eps: tolerance used for degeneracy checks and overlap decisions.
 * A pair of polygons whose separating-axis projection overlap is
 * <= eps is treated as non-overlapping (touching or near-touching).
 *
 * inside: points must lie strictly inside the unit disk (the Poincare
 * boundary is at |p| = 1). A point within `1 - inside` of the boundary
 * is rejected as not representable.
 */
export interface HyperbolicOptions {
  eps?: number;
  inside?: number;
}

/**
 * Regular-polygon implementation on the hyperbolic plane in the
 * Poincare-disk model, paralleling EuclideanGeometry.
 *
 * Conventions (identical to the Euclidean geometry, only the metric
 * changes):
 *  - Points live in the open unit disk; the unit circle is the ideal
 *    boundary at infinity.
 *  - Standard math orientation (y up). Counter-clockwise = positive.
 *  - Polygon vertices are generated in CLOCKWISE order starting at `a`.
 *  - n >= 3 generates a true regular hyperbolic polygon whose edges are
 *    geodesic arcs (circle arcs orthogonal to the unit circle); n === 2
 *    is the degenerate "empty polygon": a geodesic segment with vertices
 *    exactly [a, b] (zero area, so it never overlaps anything).
 *  - The interior of the polygon lies to the RIGHT of the directed edge
 *    a -> b.
 *  - The active edge a -> b has hyperbolic length
 *    d(a, b) = 2 * atanh(|b - a| / |1 - conj(a) b|), and the regular
 *    polygon built on it has that same side length, so consecutive
 *    vertices are always one hyperbolic edge apart.
 *  - The circumcenter is the hyperbolic center of the circumscribed
 *    circle; every vertex sits at the hyperbolic circumradius R, where
 *    sinh(R) = sinh(s / 2) / sin(pi / n) and s = d(a, b).
 *
 * Because the metric is curved, edges are arcs, not chords: `vertices`
 * returns the n corner points, while `boundary` samples each edge's
 * geodesic arc. The bbox and containsPoint tests accept either form;
 * overlap operates on corner vertices (chords) only.
 */
export class HyperbolicGeometry implements Geometry<Vec2> {
  readonly name = "hyperbolic";
  readonly eps: number;
  /** How close to the unit circle a point may come before it is invalid. */
  readonly inside: number;

  /** Below this hyperbolic edge length a spec is considered degenerate. */
  private static readonly MIN_EDGE = 1e-12;
  /** Arc samples per edge used for the curved-shape tests. */
  private static readonly ARC_SAMPLES = 8;

  constructor(options: HyperbolicOptions = {}) {
    this.eps = options.eps ?? 1e-9;
    this.inside = options.inside ?? 1e-9;
  }

  // ---- Disk model primitives ----------------------------------------

  /** Squared Euclidean norm of a point. */
  private norm2(p: Vec2): number {
    return p.x * p.x + p.y * p.y;
  }

  /** True iff p lies strictly inside the unit disk (within tolerance). */
  insideDisk(p: Vec2): boolean {
    return this.norm2(p) < (1 - this.inside) * (1 - this.inside);
  }

  /**
   * Hyperbolic distance between two disk points:
   *   d(u, v) = 2 * atanh( |v - u| / |1 - conj(u) v| ).
   * The denominator is the (real) modulus of 1 - conj(u) v, i.e.
   * sqrt(1 - 2 u.v + |u|^2 |v|^2) for real 2D points.
   */
  distance(u: Vec2, v: Vec2): number {
    const dx = v.x - u.x;
    const dy = v.y - u.y;
    const num = Math.hypot(dx, dy);
    const den = Math.sqrt(
      Math.max(
        0,
        1 - 2 * (u.x * v.x + u.y * v.y) + this.norm2(u) * this.norm2(v),
      ),
    );
    if (den <= 0) return Infinity;
    const t = Math.min(1, num / den);
    return 2 * Math.atanh(t);
  }

  /** Disk coordinates of the point at hyperbolic radius r along angle phi. */
  private diskPoint(r: number, phi: number): Vec2 {
    const rho = Math.tanh(r / 2);
    return { x: rho * Math.cos(phi), y: rho * Math.sin(phi) };
  }

  /** Validate a raw spec (used by PolygonSet before expansion). */
  validate(spec: PolySpec<Vec2>): void {
    if (!Number.isInteger(spec.n) || spec.n < 2) {
      throw new InvalidPolygonError(
        `n must be an integer >= 2, got ${spec.n}`,
      );
    }
    for (const p of [spec.a, spec.b]) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        throw new InvalidPolygonError(
          `vertices must have finite coordinates, got (${p.x}, ${p.y})`,
        );
      }
      if (!this.insideDisk(p)) {
        throw new InvalidPolygonError(
          `vertices must lie inside the unit disk, got (${p.x}, ${p.y})`,
        );
      }
    }
    const s = this.edgeLength(spec.a, spec.b);
    if (!(s > HyperbolicGeometry.MIN_EDGE)) {
      throw new InvalidPolygonError(
        "edge a->b is degenerate: a and b must be distinct",
      );
    }
  }

  /** Hyperbolic length of the directed edge a -> b. */
  edgeLength(a: Vec2, b: Vec2): number {
    return this.distance(a, b);
  }

  /**
   * Hyperbolic circumradius R of the regular n-gon with side length s:
   *   sinh(R) = sinh(s / 2) / sin(pi / n).
   */
  circumradius(a: Vec2, b: Vec2, n: number): number {
    const s = this.edgeLength(a, b);
    const sh = Math.sinh(s / 2) / Math.sin(PI_H / n);
    return Math.asinh(sh);
  }

  /**
   * Hyperbolic inradius (apothem) of the regular n-gon with side length s,
   * the right-triangle leg: cosh(apothem) = cosh(R) * cos(pi / n).
   */
  inradius(a: Vec2, b: Vec2, n: number): number {
    const R = this.circumradius(a, b, n);
    return Math.acosh(Math.cosh(R) * Math.cos(PI_H / n));
  }

  /**
   * Disk position of the polygon's hyperbolic circumcenter. The polygon is
   * built centered on the origin and moved onto the edge a -> b by a disk
   * isometry (Mobius transformation) that sends the canonical polygon's
   * first two vertices to a and b.
   */
  circumcenter(a: Vec2, b: Vec2, n: number): Vec2 {
    this.validate({ a, b, n });
    return this.frame(a, b, n).center;
  }

  /**
   * The disk isometry (as a function on disk points) that carries the
   * canonical regular n-gon — centered at the origin, first vertex at
   * (tanh(R/2), 0), going clockwise — onto the polygon on edge a -> b.
   * Also returns the image of the origin (the circumcenter).
   */
  private frame(
    a: Vec2,
    b: Vec2,
    n: number,
  ): { map: (z: Vec2) => Vec2; center: Vec2 } {
    const R = this.circumradius(a, b, n);
    const rho = Math.tanh(R / 2);
    // Canonical vertices: v0 = (rho, 0), v1 one step clockwise (-2pi/n).
    const v0: Vec2 = { x: rho, y: 0 };
    const v1 = this.diskPoint(R, -2 * PI_H / n);

    // S: a disk automorphism sending a -> 0 (S(z) = (z - a) / (1 - conj(a) z)).
    const Sb = this.diskApplyInverse(a, b); // w = S(b)
    // U(z) = e^{i psi} (z - v0) / (1 - conj(v0) z), with U(v0) = 0.
    // q = U(v1)/e^{i psi}; choose psi so U(v1) = w.
    const q = this.diskApplyInverse(v0, v1); // (v1 - v0) / (1 - conj(v0) v1)
    const psi = Math.atan2(Sb.y, Sb.x) - Math.atan2(q.y, q.x);

    // M = S^{-1} o U. S^{-1}(z) = (z + a) / (1 + conj(a) z) = diskApply(a, z).
    // U(z) = e^{i psi} (z - v0) / (1 - conj(v0) z).
    const map = (z: Vec2): Vec2 => {
      const uz = this.rotate(this.diskApplyInverse(v0, z), psi);
      return this.diskApply(a, uz);
    };
    const center = map({ x: 0, y: 0 });
    return { map, center };
  }

  /** Rotate a disk point about the origin by angle psi. */
  private rotate(z: Vec2, psi: number): Vec2 {
    const c = Math.cos(psi);
    const s = Math.sin(psi);
    return { x: z.x * c - z.y * s, y: z.x * s + z.y * c };
  }

  /**
   * The disk automorphism phi_m determined by an interior point m:
   *   phi_m(z) = (z + m) / (1 + conj(m) z).
   * phi_m(0) = m; its inverse sends m -> 0 (see diskApplyInverse).
   */
  private diskApply(m: Vec2, z: Vec2): Vec2 {
    // numerator (z + m), denominator (1 + conj(m) z) = 1 + m.z (real parts).
    const nx = z.x + m.x;
    const ny = z.y + m.y;
    const dr = 1 + (m.x * z.x + m.y * z.y);
    const di = m.x * z.y - m.y * z.x; // imag of conj(m) z
    const den = dr * dr + di * di;
    return { x: (nx * dr + ny * di) / den, y: (ny * dr - nx * di) / den };
  }

  /**
   * The inverse of diskApply(m, .): sends m -> 0,
   *   phi_m^{-1}(z) = (z - m) / (1 - conj(m) z).
   */
  private diskApplyInverse(m: Vec2, z: Vec2): Vec2 {
    const nx = z.x - m.x;
    const ny = z.y - m.y;
    const dr = 1 - (m.x * z.x + m.y * z.y);
    const di = -(m.x * z.y - m.y * z.x); // imag of -conj(m) z
    const den = dr * dr + di * di;
    return { x: (nx * dr + ny * di) / den, y: (ny * dr - nx * di) / den };
  }

  /**
   * Expand (a, b, n) into the full corner-vertex list, clockwise, starting
   * at a. out[0] === a and out[1] === b exactly; the rest are derived.
   */
  vertices(a: Vec2, b: Vec2, n: number): Vec2[] {
    this.validate({ a, b, n });
    const { map } = this.frame(a, b, n);
    const R = this.circumradius(a, b, n);
    const out: Vec2[] = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
    for (let k = 2; k < n; k++) {
      out.push(map(this.diskPoint(R, (-2 * PI_H * k) / n)));
    }
    return out;
  }

  /**
   * The closed boundary of the polygon as a dense polyline: each geodesic
   * edge contributes ARC_SAMPLES points (its start point through the point
   * just short of its end; the next edge's start supplies that endpoint, so
   * the closed path is exact). Used by the curved-shape tests (bbox /
   * containsPoint) and available to renderers. For n === 2 the result is
   * exactly [a, b].
   */
  boundary(a: Vec2, b: Vec2, n: number): Vec2[] {
    if (n === 2) return [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
    const corners = this.vertices(a, b, n);
    const out: Vec2[] = [];
    const m = corners.length;
    for (let k = 0; k < m; k++) {
      const from = corners[k];
      const to = corners[(k + 1) % m];
      for (let j = 0; j < HyperbolicGeometry.ARC_SAMPLES; j++) {
        out.push(this.geodesicSample(from, to, j / HyperbolicGeometry.ARC_SAMPLES));
      }
    }
    return out;
  }

  /**
   * Point a fraction t along the geodesic from u to v, in the disk. The
   * geodesic through u and v is the circle orthogonal to the unit circle;
   * when u and v are (near) antipodal through the origin the geodesic is a
   * diameter (a straight line).
   */
  private geodesicSample(u: Vec2, v: Vec2, t: number): Vec2 {
    const d = this.distance(u, v);
    if (!(d > 0) || t === 0) return { x: u.x, y: u.y };
    if (t === 1) return { x: v.x, y: v.y };
    // Hyperbolic interpolation is not a chord: the geodesic is the circle
    // through u and v orthogonal to the unit circle. Build that circle.
    const circle = this.orthogonalCircle(u, v);
    if (!circle) {
      // Straight diameter: linear interpolation.
      return { x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t };
    }
    const { cx, cy, r } = circle;
    const a0 = Math.atan2(u.y - cy, u.x - cx);
    let a1 = Math.atan2(v.y - cy, v.x - cx);
    // Take the shorter arc.
    let da = a1 - a0;
    while (da > PI_H) da -= 2 * PI_H;
    while (da < -PI_H) da += 2 * PI_H;
    const ang = a0 + da * t;
    return { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) };
  }

  /**
   * The circle through u and v orthogonal to the unit circle, or null when
   * u, v and the origin are collinear (the geodesic is then a diameter).
   */
  private orthogonalCircle(
    u: Vec2,
    v: Vec2,
  ): { cx: number; cy: number; r: number } | null {
    // The center c = (cx, cy) is equidistant from u and v,
    //   |c - u|^2 = |c - v|^2  =>  c . (v - u) = (|v|^2 - |u|^2) / 2,
    // and the circle is orthogonal to the unit circle, so |c|^2 = 1 + r^2.
    // Combined with |c - u|^2 = r^2, subtracting gives
    //   |u|^2 - 2 c . u = -1  =>  c . u = (|u|^2 + 1) / 2.
    // Solve the 2x2 system:
    //   (v - u) . c = (|v|^2 - |u|^2) / 2
    //   u       . c = (|u|^2 + 1) / 2
    const rhs = (this.norm2(v) - this.norm2(u)) / 2;
    const a1 = v.x - u.x;
    const a2 = v.y - u.y;
    const det = a1 * u.y - a2 * u.x;
    if (Math.abs(det) < 1e-12) return null; // collinear with the origin
    const cdotu = (this.norm2(u) + 1) / 2;
    const cx = (rhs * u.y - a2 * cdotu) / det;
    const cy = (a1 * cdotu - rhs * u.x) / det;
    const r = Math.sqrt(Math.max(0, cx * cx + cy * cy - 1));
    return { cx, cy, r };
  }

  /** Axis-aligned bounding box of a vertex set. */
  bbox(verts: Vec2[]): BBox {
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
    return { minX, minY, maxX, maxY };
  }

  /**
   * Positive-area overlap test between two CONVEX polygons via the
   * Separating Axis Theorem. The caller passes each polygon's corner
   * vertices (chords); the sampled arc boundary from `boundary` is
   * non-convex and must NOT be passed here. Touching (or near-touching
   * within eps) along any separating axis returns false.
   */
  overlap(vertsA: Vec2[], vertsB: Vec2[]): boolean {
    return this.sat(vertsA, vertsB) && this.sat(vertsB, vertsA);
  }

  /**
   * True iff p is strictly inside the polygon (boundary excluded).
   *
   * A crossing-number (even-odd) test over the closed polyline, correct for
   * ANY simple closed curve — the convex corner list from `vertices`, or the
   * non-convex sampled arc boundary from `boundary`. (A convex half-plane
   * test would be wrong for the latter: the arc samples introduce reflex
   * turns, so points genuinely inside near a curved edge would fall outside
   * some half-plane and be rejected.) Points on an edge count as outside.
   */
  containsPoint(p: Vec2, verts: Vec2[]): boolean {
    if (!this.insideDisk(p)) return false;
    const m = verts.length;
    if (m < 3) return false;
    let inside = false;
    for (let i = 0, j = m - 1; i < m; j = i++) {
      const a = verts[j];
      const b = verts[i];
      // On an edge (within eps) => treat as boundary, i.e. not strictly inside.
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const cross = ex * (p.y - a.y) - ey * (p.x - a.x);
      if (Math.abs(cross) <= this.eps) {
        const dot = (p.x - a.x) * ex + (p.y - a.y) * ey;
        const len2 = ex * ex + ey * ey;
        if (dot >= -this.eps && dot <= len2 + this.eps) return false;
      }
      // Crossing number: does the horizontal ray from p cross edge a->b?
      if ((a.y > p.y) !== (b.y > p.y)) {
        const xCross = a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x);
        if (p.x < xCross) inside = !inside;
      }
    }
    return inside;
  }

  /**
   * Hyperbolic area of the regular n-gon with side length s, via Gauss-
   * Bonnet: (n - 2) * pi - n * alpha, where alpha is the interior angle.
   * alpha is read off the polygon's first corner.
   */
  area(a: Vec2, b: Vec2, n: number): number {
    if (n === 2) return 0;
    const v = this.vertices(a, b, n);
    const alpha = this.interiorAngle(v[n - 1], v[0], v[1]);
    return (n - 2) * PI_H - n * alpha;
  }

  /** Hyperbolic perimeter of the regular n-gon described by (a, b, n). */
  perimeter(a: Vec2, b: Vec2, n: number): number {
    return n * this.edgeLength(a, b);
  }

  /**
   * The interior angle at vertex `b` of the hyperbolic triangle a-b-c, by
   * the hyperbolic law of cosines for angles.
   */
  private interiorAngle(a: Vec2, b: Vec2, c: Vec2): number {
    const ab = this.distance(a, b);
    const bc = this.distance(b, c);
    const ac = this.distance(a, c);
    const cosb =
      (Math.cosh(ab) * Math.cosh(bc) - Math.cosh(ac)) /
      (Math.sinh(ab) * Math.sinh(bc));
    return Math.acos(Math.max(-1, Math.min(1, cosb)));
  }

  /**
   * One-sided SAT check: for every edge normal of A, the projection
   * intervals of A and B must overlap by more than eps.
   */
  private sat(A: Vec2[], B: Vec2[]): boolean {
    const eps = this.eps;
    const m = A.length;
    for (let i = 0; i < m; i++) {
      const p = A[i];
      const q = A[(i + 1) % m];
      let ax = q.y - p.y;
      let ay = -(q.x - p.x);
      const len = Math.hypot(ax, ay);
      if (len === 0) continue; // degenerate edge (should not happen post-validate)
      ax /= len;
      ay /= len;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const v of A) {
        const t = v.x * ax + v.y * ay;
        if (t < minA) minA = t;
        if (t > maxA) maxA = t;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const v of B) {
        const t = v.x * ax + v.y * ay;
        if (t < minB) minB = t;
        if (t > maxB) maxB = t;
      }
      if (Math.min(maxA, maxB) - Math.max(minA, minB) <= eps) return false;
    }
    return true;
  }
}
