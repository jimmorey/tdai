/**
 * Core type definitions for the regular-polygon library.
 *
 * A regular polygon is encoded by a PolySpec: a directed edge (a -> b)
 * traversed in clockwise order, plus the number of sides n (>= 2).
 * All remaining vertices are derived from that encoding by the active
 * Geometry implementation.
 */

/** A 2D point / vector. */
export interface Vec2 {
  x: number;
  y: number;
}

/**
 * A 3D point / vector. For the spherical geometry these are unit vectors
 * on S^2 (|p| = 1); the geometry's model coordinates are the sphere
 * embedded in R^3.
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Axis-aligned bounding box. */
export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * The compact encoding of a regular polygon:
 * one directed edge (a -> b, clockwise) and the side count.
 * n >= 3 is a true regular polygon; n === 2 denotes the degenerate
 * "empty polygon" (a line: vertices [a, b], zero area).
 *
 * The point type P is determined by the active geometry
 * (Vec2 for Euclidean; e.g. {x, y, z} unit vectors for spherical).
 */
export interface PolySpec<P = Vec2> {
  a: P;
  b: P;
  n: number;
}

/**
 * A geometry implementation defines how the polygon encoding is expanded
 * into concrete vertices and how those vertices are tested for overlap.
 *
 * Ship with EuclideanGeometry; swap in spherical / hyperbolic / quotient
 * (torus, Mobius strip) geometries by implementing this interface.
 */
export interface Geometry<P = Vec2> {
  /** Human-readable identifier, e.g. "euclidean". */
  readonly name: string;

  /**
   * Expand the directed-edge encoding into the full vertex list, in
   * clockwise traversal order starting at `a`. For n === 2 the result
   * is exactly [a, b].
   *
   * Must throw an InvalidPolygonError for invalid specs
   * (n not an integer >= 2, a === b, non-finite coordinates).
   */
  vertices(a: P, b: P, n: number): P[];

  /** Bounding box of a vertex set, in the geometry's model coordinates. */
  bbox(verts: P[]): BBox;

  /**
   * True iff the two convex polygons share a region of positive area.
   * Mere touching (shared point or shared edge) must return false.
   */
  overlap(vertsA: P[], vertsB: P[]): boolean;

  /** True iff p lies strictly inside the polygon. */
  containsPoint?(p: P, verts: P[]): boolean;
}

/** Error thrown when a PolySpec cannot describe a regular polygon. */
export class InvalidPolygonError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidPolygonError";
  }
}

/**
 * A spatial index over bounding-box items. The default PolygonSet uses an
 * R-tree (rbush); geometries with wrap-around bboxes (torus, Mobius strip)
 * can supply a custom index.
 */
export interface SpatialIndex<T> {
  insert(item: T): void;
  remove(item: T): void;
  search(box: BBox): T[];
  load(items: T[]): void;
  clear(): void;
}
