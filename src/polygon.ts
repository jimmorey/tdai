import { TD_COLOUR_COUNT, wrapIndex } from "./colours.js";
import { BBox, Geometry, PolySpec, Vec2 } from "./types.js";

/** Initial attribute values for a polygon. */
export interface PolygonAttrs {
  /**
   * Initial edge index; wrapped modulo the side count.
   * Default: n/2 for even n, floor(n/2)+1 for odd n.
   */
  direction?: number;
  /**
   * Initial TD_COLOURS index; wrapped modulo TD_COLOUR_COUNT. Default 0.
   */
  colour?: number;
  /**
   * Whether tileDrive digit/colour instructions persist this polygon
   * (and its descendants) into the PolygonSet. Default true.
   */
  leaveTrail?: boolean;
}

/** id of a polygon that is not attached to any PolygonSet. */
export const UNATTACHED_ID = -1;

/**
 * A concrete polygon: the compact spec plus its expanded vertices and
 * bounding box, computed once at construction by the active geometry,
 * and two mutable index attributes:
 *
 *  - direction: which edge is "active". 0 is the encoding edge
 *    (vertices[0] -> vertices[1]); each +1 steps to the next clockwise
 *    edge. Equivalent modulo the number of sides (n == sides === 0).
 *    Defaults to spec.n / 2 when n is even, Math.floor(spec.n / 2) + 1
 *    when n is odd (the edge opposite the encoding edge).
 *  - colour: index into TD_COLOURS, wrapping modulo TD_COLOUR_COUNT.
 *  - leaveTrail: whether tileDrive instructions persist the polygon
 *    into the PolygonSet (default true; see tileDrive.ts).
 */
export class RegularPolygon<P = Vec2> {
  readonly id: number;
  readonly spec: PolySpec<P>;
  readonly geometry: Geometry<P>;
  readonly vertices: P[];
  readonly bbox: BBox;

  private _direction: number;
  private _colour: number;

  /**
   * tileDrive flag: when true, digit and colour instructions persist
   * the polygon into the PolygonSet; when false they only affect the
   * current polygon. Mutable, inherited by grown children.
   */
  leaveTrail: boolean;

  constructor(
    id: number,
    spec: PolySpec<P>,
    geometry: Geometry<P>,
    attrs: PolygonAttrs = {},
  ) {
    this.id = id;
    this.spec = spec;
    this.geometry = geometry;
    this.vertices = geometry.vertices(spec.a, spec.b, spec.n);
    this.bbox = geometry.bbox(this.vertices);
    const defaultDirection =
      spec.n % 2 === 0 ? spec.n / 2 : Math.floor(spec.n / 2) + 1;
    this._direction = wrapIndex(
      attrs.direction ?? defaultDirection,
      spec.n,
    );
    this._colour = wrapIndex(attrs.colour ?? 0, TD_COLOUR_COUNT);
    this.leaveTrail = attrs.leaveTrail ?? true;
  }

  get n(): number {
    return this.spec.n;
  }

  /** Active edge index in [0, n). */
  get direction(): number {
    return this._direction;
  }

  set direction(d: number) {
    this._direction = wrapIndex(d, this.n);
  }

  /** Colour index into TD_COLOURS, in [0, TD_COLOUR_COUNT). */
  get colour(): number {
    return this._colour;
  }

  set colour(c: number) {
    this._colour = wrapIndex(c, TD_COLOUR_COUNT);
  }

  /** The active directed edge (from, to) given by `direction`. */
  edge(): [P, P] {
    const m = this.n;
    return [
      this.vertices[this._direction],
      this.vertices[(this._direction + 1) % m],
    ];
  }

  /** Step the active edge one position clockwise (wraps). */
  right(): void {
    this._direction = (this._direction + 1) % this.n;
  }

  /** Step the active edge one position counter-clockwise (wraps). */
  left(): void {
    this._direction = (this._direction - 1 + this.n) % this.n;
  }

  /** Set the colour index (wraps modulo TD_COLOUR_COUNT). */
  changeColour(c: number): void {
    this._colour = wrapIndex(c, TD_COLOUR_COUNT);
  }

  /** Colour index + 1, wrapping past the end of TD_COLOURS. */
  upColour(): void {
    this._colour = (this._colour + 1) % TD_COLOUR_COUNT;
  }

  /** Colour index - 1, wrapping before the start of TD_COLOURS. */
  downColour(): void {
    this._colour = (this._colour + TD_COLOUR_COUNT - 1) % TD_COLOUR_COUNT;
  }

  /** Positive-area overlap against another polygon. */
  overlaps(other: RegularPolygon<P>): boolean {
    return this.geometry.overlap(this.vertices, other.vertices);
  }

  /**
   * Build a new polygon on rp's ACTIVE EDGE, traversed in reverse, with
   * ns sides. Reversing the clockwise edge makes the new polygon grow
   * outward from rp across that edge. The new polygon carries the same
   * colour, starts at direction 0, and is unattached (id === -1); pass
   * it to PolygonSet.addPolygon() to store it.
   */
  static create<P>(rp: RegularPolygon<P>, ns: number): RegularPolygon<P> {
    const [from, to] = rp.edge();
    const spec: PolySpec<P> = { a: to, b: from, n: ns };
    return new RegularPolygon<P>(
      UNATTACHED_ID,
      spec,
      rp.geometry,
      { direction: 0, colour: rp.colour },
    );
  }

  toString(): string {
    return `RegularPolygon#${this.id} (n=${this.spec.n}, dir=${this._direction}, colour=${this._colour}, trail=${this.leaveTrail})`;
  }
}
