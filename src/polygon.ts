import { BBox, Geometry, PolySpec, Vec2 } from "./types.js";

/**
 * A concrete polygon: the compact spec plus its expanded vertices and
 * bounding box, computed once at construction by the active geometry.
 */
export class RegularPolygon<P = Vec2> {
  readonly id: number;
  readonly spec: PolySpec<P>;
  readonly geometry: Geometry<P>;
  readonly vertices: P[];
  readonly bbox: BBox;

  constructor(id: number, spec: PolySpec<P>, geometry: Geometry<P>) {
    this.id = id;
    this.spec = spec;
    this.geometry = geometry;
    this.vertices = geometry.vertices(spec.a, spec.b, spec.n);
    this.bbox = geometry.bbox(this.vertices);
  }

  get n(): number {
    return this.spec.n;
  }

  /** Positive-area overlap against another polygon. */
  overlaps(other: RegularPolygon<P>): boolean {
    return this.geometry.overlap(this.vertices, other.vertices);
  }

  toString(): string {
    return `RegularPolygon#${this.id} (n=${this.spec.n})`;
  }
}
