export type {
  Vec2,
  Vec3,
  BBox,
  PolySpec,
  Geometry,
  SpatialIndex,
} from "./types.js";
export { InvalidPolygonError } from "./types.js";

export { EuclideanGeometry } from "./euclidean.js";
export type { EuclideanOptions } from "./euclidean.js";

export { HyperbolicGeometry } from "./hyperbolic.js";
export type { HyperbolicOptions } from "./hyperbolic.js";
export {
  hyperbolicInteriorAngle,
  hyperbolicCycleSideLength,
} from "./hyperbolic.js";
export type { CycleSideLengthResult } from "./hyperbolic.js";

export { SphericalGeometry } from "./spherical.js";
export type { SphericalOptions } from "./spherical.js";
export {
  sphericalInteriorAngle,
  sphericalCycleSideLength,
} from "./spherical.js";
export type { SphericalCycleSideLengthResult } from "./spherical.js";

export {
  TD_COLOURS,
  TD_COLOUR_COUNT,
  COLOUR_BY_INSTRUCTION,
  COLOUR_STEP_UP,
  COLOUR_STEP_DOWN,
  wrapIndex,
} from "./colours.js";
export type { Colour } from "./colours.js";

export { RegularPolygon, UNATTACHED_ID } from "./polygon.js";
export type { PolygonAttrs } from "./polygon.js";

export { PolygonSet, RTreeIndex } from "./polygonSet.js";
export type { IndexItem, PolygonSetOptions, PolygonRecord } from "./polygonSet.js";

export {
  execute,
  undo,
  run,
  defaultCurrent,
  drawToCanvas,
  toSVG,
  TileDriveError,
  SIDES_BY_INSTRUCTION,
  splitChunks,
  mixChunkList,
  expandForAnimation,
  bank,
  resetBank,
} from "./tileDrive.js";
export type {
  Update,
  TileResult,
  AnimStep,
  AnimExpansion,
  Canvas2DLike,
  DisplayOptions,
} from "./tileDrive.js";
