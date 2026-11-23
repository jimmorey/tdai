export type {
  Vec2,
  BBox,
  PolySpec,
  Geometry,
  SpatialIndex,
} from "./types.js";
export { InvalidPolygonError } from "./types.js";

export { EuclideanGeometry } from "./euclidean.js";
export type { EuclideanOptions } from "./euclidean.js";

export { RegularPolygon } from "./polygon.js";

export { PolygonSet, RTreeIndex } from "./polygonSet.js";
export type { IndexItem, PolygonSetOptions } from "./polygonSet.js";
