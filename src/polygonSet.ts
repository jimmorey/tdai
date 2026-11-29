import RBush from "rbush";
import { BBox, Geometry, SpatialIndex, Vec2 } from "./types.js";
import { PolySpec } from "./types.js";
import { RegularPolygon, UNATTACHED_ID, type PolygonAttrs } from "./polygon.js";

/** An indexed entry: a polygon's bbox plus a reference to the polygon. */
export interface IndexItem<P = Vec2> extends BBox {
  polygon: RegularPolygon<P>;
}

/**
 * A serializable snapshot of a stored polygon: its pure geometric encoding
 * plus the mutable direction/colour attributes. JSON-safe for plain point
 * types (e.g. Vec2).
 */
export interface PolygonRecord<P = Vec2> {
  spec: PolySpec<P>;
  direction: number;
  colour: number;
}

/**
 * Default spatial index: an R-tree backed by rbush.
 * Items carry their bbox fields inline so rbush can index them directly.
 */
export class RTreeIndex<P = Vec2> implements SpatialIndex<IndexItem<P>> {
  private readonly tree: RBush<IndexItem<P>>;

  constructor(maxEntries = 9) {
    this.tree = new RBush<IndexItem<P>>(maxEntries);
  }

  insert(item: IndexItem<P>): void {
    this.tree.insert(item);
  }

  remove(item: IndexItem<P>): void {
    this.tree.remove(item);
  }

  search(box: BBox): IndexItem<P>[] {
    return this.tree.search(box);
  }

  load(items: IndexItem<P>[]): void {
    this.tree.load(items);
  }

  clear(): void {
    this.tree.clear();
  }

  get all(): IndexItem<P>[] {
    return this.tree.all();
  }
}

export interface PolygonSetOptions<P> {
  /** Custom spatial index (e.g. wrap-aware for torus / Mobius geometries). */
  index?: SpatialIndex<IndexItem<P>>;
  /** R-tree node capacity for the default index. */
  maxEntries?: number;
}

/**
 * A mutable collection of regular polygons with fast overlap queries.
 *
 * Empty polygons (n === 2, a line) are never stored: `add`/`addPolygon`/
 * `addMany`/`restore`/`loadRecords` skip them, and the overlap queries
 * (`overlapsAny`/`findOverlapping`/`findOverlappingIds`/`allOverlappingPairs`)
 * ignore them on both the query side and the candidate side, since a
 * zero-area line has no positive-area intersection with anything.
 *
 * Usage:
 *   const set = new PolygonSet(new EuclideanGeometry());
 *   set.add({ a: {x:0,y:0}, b: {x:1,y:0}, n: 4 });
 *   set.overlapsAny({ a: {x:0.5,y:0}, b: {x:1.5,y:0}, n: 3 }); // true
 *   set.findOverlapping(spec);                                  // [poly, ...]
 */
export class PolygonSet<P = Vec2> {
  private readonly geometry: Geometry<P>;
  private readonly index: SpatialIndex<IndexItem<P>>;
  private readonly items = new Map<number, IndexItem<P>>();
  private nextId = 1;

  constructor(geometry: Geometry<P>, options: PolygonSetOptions<P> = {}) {
    this.geometry = geometry;
    this.index =
      options.index ?? new RTreeIndex<P>(options.maxEntries ?? 9);
  }

  /** Number of stored polygons. */
  get size(): number {
    return this.items.size;
  }

  /** The active geometry implementation. */
  get geom(): Geometry<P> {
    return this.geometry;
  }

  /**
   * Add a polygon from its compact encoding (directed edge a -> b,
   * clockwise, plus side count n) and optional initial direction/colour
   * attributes. Returns the created polygon. Empty polygons (n === 2) are
   * not stored: an unattached copy is returned instead.
   * Throws InvalidPolygonError for degenerate specs.
   */
  add(spec: PolySpec<P>, attrs: PolygonAttrs = {}): RegularPolygon<P> {
    if (spec.n === 2) {
      return new RegularPolygon<P>(UNATTACHED_ID, spec, this.geometry, attrs);
    }
    const polygon = new RegularPolygon<P>(this.nextId++, spec, this.geometry, attrs);
    this.register(polygon);
    return polygon;
  }

  /**
   * Attach an externally created polygon (e.g. from RegularPolygon.create,
   * whose id is UNATTACHED_ID): it is copied with a fresh id, keeping its
   * spec, direction, and colour, then indexed. Returns the stored copy.
   * Empty polygons (n === 2) are not stored: the input is returned as-is.
   */
  addPolygon(poly: RegularPolygon<P>): RegularPolygon<P> {
    if (poly.spec.n === 2) return poly;
    const attached = new RegularPolygon<P>(this.nextId++, poly.spec, this.geometry, {
      direction: poly.direction,
      colour: poly.colour,
      leaveTrail: poly.leaveTrail,
    });
    this.register(attached);
    return attached;
  }

  private register(polygon: RegularPolygon<P>): void {
    const item: IndexItem<P> = {
      minX: polygon.bbox.minX,
      minY: polygon.bbox.minY,
      maxX: polygon.bbox.maxX,
      maxY: polygon.bbox.maxY,
      polygon,
    };
    this.items.set(polygon.id, item);
    this.index.insert(item);
  }

  addMany(specs: PolySpec<P>[]): RegularPolygon<P>[] {
    return specs.map((s) => this.add(s));
  }

  /**
   * Re-register an existing polygon instance under its original id (used
   * to undo removals). Throws if the id is already occupied. Empty
   * polygons are never stored, so they are returned unchanged.
   */
  restore(poly: RegularPolygon<P>): RegularPolygon<P> {
    if (poly.spec.n === 2) return poly;
    if (this.items.has(poly.id)) {
      throw new Error(`id ${poly.id} is already in the set`);
    }
    if (poly.id >= this.nextId) this.nextId = poly.id + 1;
    this.register(poly);
    return poly;
  }

  /** Remove a polygon by id. Returns false if not present. */
  remove(id: number): boolean {
    const item = this.items.get(id);
    if (!item) return false;
    this.items.delete(id);
    this.index.remove(item);
    return true;
  }

  has(id: number): boolean {
    return this.items.has(id);
  }

  get(id: number): RegularPolygon<P> | undefined {
    return this.items.get(id)?.polygon;
  }

  /** All stored polygons, in insertion order. */
  list(): RegularPolygon<P>[] {
    return [...this.items.values()].map((i) => i.polygon);
  }

  *[Symbol.iterator](): IterableIterator<RegularPolygon<P>> {
    for (const item of this.items.values()) yield item.polygon;
  }

  /**
   * True iff a polygon with this encoding overlaps any stored polygon
   * (positive-area intersection; mere touching does not count). Empty
   * polygons (n === 2) never overlap anything, so an empty query is false.
   */
  overlapsAny(spec: PolySpec<P>): boolean {
    if (spec.n === 2) return false;
    const verts = this.geometry.vertices(spec.a, spec.b, spec.n);
    const box = this.geometry.bbox(verts);
    for (const item of this.index.search(box)) {
      if (item.polygon.spec.n === 2) continue;
      if (this.geometry.overlap(verts, item.polygon.vertices)) return true;
    }
    return false;
  }

  /**
   * All stored polygons overlapping the given encoding. An empty query
   * (n === 2) returns none.
   */
  findOverlapping(spec: PolySpec<P>): RegularPolygon<P>[] {
    if (spec.n === 2) return [];
    const verts = this.geometry.vertices(spec.a, spec.b, spec.n);
    const box = this.geometry.bbox(verts);
    const out: RegularPolygon<P>[] = [];
    for (const item of this.index.search(box)) {
      if (item.polygon.spec.n === 2) continue;
      if (this.geometry.overlap(verts, item.polygon.vertices)) out.push(item.polygon);
    }
    return out;
  }

  /** All ids of stored polygons overlapping the given encoding. */
  findOverlappingIds(spec: PolySpec<P>): number[] {
    return this.findOverlapping(spec).map((p) => p.id);
  }

  /**
   * Every overlapping pair among the stored polygons, as [lowerId, higherId].
   * Uses the index for candidate generation, so it stays near-linear for
   * sparse sets.
   */
  allOverlappingPairs(): [RegularPolygon<P>, RegularPolygon<P>][] {
    const pairs: [RegularPolygon<P>, RegularPolygon<P>][] = [];
    for (const item of this.items.values()) {
      if (item.polygon.spec.n === 2) continue;
      for (const cand of this.index.search(item)) {
        if (cand.polygon.id <= item.polygon.id) continue;
        if (cand.polygon.spec.n === 2) continue;
        if (this.geometry.overlap(item.polygon.vertices, cand.polygon.vertices)) {
          pairs.push([item.polygon, cand.polygon]);
        }
      }
    }
    return pairs;
  }

  /** Remove everything. Ids restart from 1. */
  clear(): void {
    this.items.clear();
    this.index.clear();
    this.nextId = 1;
  }

  /** Export all specs (for serialization / re-import). */
  toSpecs(): PolySpec<P>[] {
    return this.list().map((p) => p.spec);
  }

  /**
   * Export all polygons as records: spec plus current direction and
   * colour. Round-trips with loadRecords().
   */
  toRecords(): PolygonRecord<P>[] {
    return this.list().map((p) => ({
      spec: p.spec,
      direction: p.direction,
      colour: p.colour,
    }));
  }

  /**
   * Replace the set's contents with the given records. Ids are
   * regenerated (1..n in record order); specs are re-validated, so an
   * invalid record throws and leaves the set untouched (validation runs
   * per record before clearing).
   */
  loadRecords(records: PolygonRecord<P>[]): void {
    // Validate first: construction expands vertices, which throws on
    // degenerate specs, before anything is cleared.
    const staged = records.map((r) => {
      const verts = this.geometry.vertices(r.spec.a, r.spec.b, r.spec.n);
      return { record: r, verts };
    });
    this.clear();
    for (const { record } of staged) {
      this.add(record.spec, {
        direction: record.direction,
        colour: record.colour,
      });
    }
  }
}
