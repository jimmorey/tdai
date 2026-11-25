import { BBox, Geometry, InvalidPolygonError, PolySpec, Vec2 } from "./types.js";

const PI = Math.PI;

/**
 * Options for EuclideanGeometry.
 *
 * eps: tolerance used for degeneracy checks and overlap decisions.
 * A pair of polygons whose separating-axis projection overlap is
 * <= eps is treated as non-overlapping (touching or near-touching).
 */
export interface EuclideanOptions {
  eps?: number;
}

/**
 * Full Euclidean-plane implementation of the Geometry interface.
 *
 * Conventions:
 *  - Standard math orientation (y up). Counter-clockwise = positive angles.
 *  - Polygon vertices are generated in CLOCKWISE order starting at `a`.
 *  - n >= 3 generates a true regular polygon; n === 2 is the degenerate
 *    "empty polygon": a line with vertices exactly [a, b] (zero area,
 *    so it never overlaps anything).
 *  - The interior of the polygon lies to the RIGHT of the directed edge a -> b.
 *  - Circumcenter = midpoint(a,b) + right-normal(a->b) * apothem,
 *    where apothem = (s/2) * cot(pi/n) and s = |b - a|.
 *  - Remaining vertices = rotate `a` about the circumcenter in steps of
 *    -2*pi/n (clockwise).
 */
export class EuclideanGeometry implements Geometry<Vec2> {
  readonly name = "euclidean";
  readonly eps: number;

  /** Below this edge length a spec is considered degenerate. */
  private static readonly MIN_EDGE = 1e-12;

  constructor(options: EuclideanOptions = {}) {
    this.eps = options.eps ?? 1e-9;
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
    }
    const s = this.edgeLength(spec.a, spec.b);
    if (s <= EuclideanGeometry.MIN_EDGE) {
      throw new InvalidPolygonError(
        "edge a->b is degenerate: a and b must be distinct",
      );
    }
  }

  /** Length of the directed edge a -> b. */
  edgeLength(a: Vec2, b: Vec2): number {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  /** Circumcenter of the regular polygon described by (a, b, n). */
  circumcenter(a: Vec2, b: Vec2, n: number): Vec2 {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const s = Math.hypot(dx, dy);
    // apothem = (s/2) * cot(pi/n)
    const apothem = s / 2 / Math.tan(PI / n);
    // right normal of (dx, dy) is (dy, -dx), normalized by /s
    return {
      x: (a.x + b.x) / 2 + (dy / s) * apothem,
      y: (a.y + b.y) / 2 - (dx / s) * apothem,
    };
  }

  /** Circumradius of the regular polygon described by (a, b, n). */
  circumradius(a: Vec2, b: Vec2, n: number): number {
    const s = Math.hypot(b.x - a.x, b.y - a.y);
    return s / 2 / Math.sin(PI / n);
  }

  /** Inradius (apothem) of the regular polygon described by (a, b, n). */
  inradius(a: Vec2, b: Vec2, n: number): number {
    const s = Math.hypot(b.x - a.x, b.y - a.y);
    return s / 2 / Math.tan(PI / n);
  }

  /**
   * Expand (a, b, n) into the full vertex list, clockwise, starting at a.
   * out[0] === a and out[1] === b exactly; the rest are derived.
   */
  vertices(a: Vec2, b: Vec2, n: number): Vec2[] {
    this.validate({ a, b, n });
    const c = this.circumcenter(a, b, n);
    const R = this.circumradius(a, b, n);
    const a0 = Math.atan2(a.y - c.y, a.x - c.x);
    const step = (-2 * PI) / n;
    const out: Vec2[] = [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
    for (let k = 2; k < n; k++) {
      const t = a0 + step * k;
      out.push({ x: c.x + R * Math.cos(t), y: c.y + R * Math.sin(t) });
    }
    return out;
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
   * Positive-area overlap test between two convex polygons via the
   * Separating Axis Theorem. Touching (or near-touching within eps)
   * along any separating axis returns false.
   */
  overlap(vertsA: Vec2[], vertsB: Vec2[]): boolean {
    return this.sat(vertsA, vertsB) && this.sat(vertsB, vertsA);
  }

  /** True iff p is strictly inside the polygon (boundary excluded). */
  containsPoint(p: Vec2, verts: Vec2[]): boolean {
    const m = verts.length;
    for (let i = 0; i < m; i++) {
      const v = verts[i];
      const w = verts[(i + 1) % m];
      const ex = w.x - v.x;
      const ey = w.y - v.y;
      const px = p.x - v.x;
      const py = p.y - v.y;
      // clockwise polygon: interior is right of each edge => cross < -eps
      const cross = ex * py - ey * px;
      if (cross > -this.eps) return false;
    }
    return true;
  }

  /** Area of the regular polygon described by (a, b, n). */
  area(a: Vec2, b: Vec2, n: number): number {
    const s = Math.hypot(b.x - a.x, b.y - a.y);
    return (n * s * s) / (4 * Math.tan(PI / n));
  }

  /** Perimeter of the regular polygon described by (a, b, n). */
  perimeter(a: Vec2, b: Vec2, n: number): number {
    return n * Math.hypot(b.x - a.x, b.y - a.y);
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
