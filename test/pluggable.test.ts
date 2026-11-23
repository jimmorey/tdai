import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet, type IndexItem } from "../src/polygonSet.js";
import type { BBox, Geometry, SpatialIndex, Vec2 } from "../src/types.js";

const v = (x: number, y: number): Vec2 => ({ x, y });

/**
 * A non-Euclidean-flavored geometry: delegates the hard math to Euclidean
 * but reports bounding boxes in microns (x1000). Proves PolygonSet never
 * assumes anything about how a Geometry computes vertices/bbox/overlap —
 * exactly the seam a spherical / hyperbolic / Mobius geometry plugs into.
 */
class MicronGeometry implements Geometry<Vec2> {
  readonly name = "euclidean-micron-bbox";
  private readonly base = new EuclideanGeometry();
  private readonly scale = 1000;

  vertices(a: Vec2, b: Vec2, n: number): Vec2[] {
    return this.base.vertices(a, b, n);
  }
  bbox(verts: Vec2[]): BBox {
    const bb = this.base.bbox(verts);
    return {
      minX: bb.minX * this.scale,
      minY: bb.minY * this.scale,
      maxX: bb.maxX * this.scale,
      maxY: bb.maxY * this.scale,
    };
  }
  overlap(a: Vec2[], b: Vec2[]): boolean {
    return this.base.overlap(a, b);
  }
}

/** A trivial brute-force index, to prove SpatialIndex is pluggable. */
class LinearIndex<P> implements SpatialIndex<IndexItem<P>> {
  private items: IndexItem<P>[] = [];
  insert(item: IndexItem<P>): void {
    this.items.push(item);
  }
  remove(item: IndexItem<P>): void {
    this.items = this.items.filter((i) => i !== item);
  }
  search(): IndexItem<P>[] {
    return [...this.items];
  }
  load(items: IndexItem<P>[]): void {
    this.items.push(...items);
  }
  clear(): void {
    this.items = [];
  }
}

describe("geometry pluggability", () => {
  it("PolygonSet works with an alternate geometry", () => {
    const set = new PolygonSet(new MicronGeometry());
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    // Overlapping query -> found despite micron bboxes.
    assert.equal(
      set.overlapsAny({ a: v(0.5, 1.5), b: v(1.5, 1.5), n: 4 }),
      true,
    );
    // Touching query -> not found.
    assert.equal(
      set.overlapsAny({ a: v(1, 1), b: v(2, 1), n: 4 }),
      false,
    );
    // Stored bbox is reported in the geometry's units (microns).
    const p = set.list()[0];
    for (const key of ["minX", "minY", "maxX", "maxY"] as const) {
      const want = key.startsWith("min") ? 0 : 1000;
      assert.ok(
        Math.abs(p.bbox[key] - want) < 1e-6,
        `${key}: expected ~${want}, got ${p.bbox[key]}`,
      );
    }
  });

  it("PolygonSet works with a custom spatial index", () => {
    const set = new PolygonSet(new EuclideanGeometry(), {
      index: new LinearIndex<Vec2>(),
    });
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    set.add({ a: v(20, 21), b: v(21, 21), n: 4 });
    assert.equal(set.size, 2);
    assert.equal(
      set.findOverlapping({ a: v(0.5, 1.5), b: v(1.5, 1.5), n: 4 }).length,
      1,
    );
    assert.equal(set.allOverlappingPairs().length, 0);
    set.remove(1);
    assert.equal(set.size, 1);
  });
});
