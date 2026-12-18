/**
 * Shared bundling helpers for the self-contained tileDrive HTML pages
 * (TDTest.html, Drive.html). The pages must run straight from file://
 * (where ES modules and bare imports such as "rbush" cannot load), so
 * everything is inlined into classic scripts: the rbush UMD bundle plus
 * the compiled ESM sources converted to IIFE scope, exposing the TDAI
 * namespace on globalThis.
 */
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);

/** Read a file path relative to the repository root. */
export function read(p: string): string {
  return readFileSync(new URL(p, root), "utf8");
}

/** Absolute URL of a path relative to the repository root. */
export function rootUrl(p: string): URL {
  return new URL(p, root);
}

/** Convert a compiled ESM file (no re-exports) to classic-script text. */
export function toClassic(esm: string): string {
  return esm
    .split("\n")
    .filter((line) => !/^import .*;$/.test(line))
    .map((line) => (line.startsWith("export ") ? line.slice(7) : line))
    .join("\n");
}

/** Compiled library files inlined into every page, in dependency order. */
export const LIB_FILES = [
  "dist/src/types.js",
  "dist/src/colours.js",
  "dist/src/euclidean.js",
  "dist/src/hyperbolic.js",
  "dist/src/spherical.js",
  "dist/src/polygon.js",
  "dist/src/polygonSet.js",
  "dist/src/tileDrive.js",
];

/** Names re-exported on globalThis.TDAI for the page scripts. */
export const TDAI_EXPORTS = [
  "InvalidPolygonError",
  "EuclideanGeometry",
  "HyperbolicGeometry",
  "hyperbolicInteriorAngle",
  "hyperbolicCycleSideLength",
  "SphericalGeometry",
  "sphericalInteriorAngle",
  "sphericalCycleSideLength",
  "TD_COLOURS",
  "TD_COLOUR_COUNT",
  "COLOUR_BY_INSTRUCTION",
  "COLOUR_STEP_UP",
  "COLOUR_STEP_DOWN",
  "wrapIndex",
  "RegularPolygon",
  "UNATTACHED_ID",
  "PolygonSet",
  "RTreeIndex",
  "execute",
  "undo",
  "run",
  "defaultCurrent",
  "drawToCanvas",
  "toSVG",
  "TileDriveError",
  "SIDES_BY_INSTRUCTION",
  "splitChunks",
  "mixChunkList",
  "expandForAnimation",
  "bank",
  "resetBank",
];

/**
 * The classic-script bundle: rbush plus the compiled sources, ending with
 * `globalThis.TDAI = { ... }`. Wrap in a `<script>` tag.
 */
export const bundle = [
  "(function () {",
  read("node_modules/rbush/rbush.js"),
  "var RBush = globalThis.RBush;",
  ...LIB_FILES.map((f) => toClassic(read(f))),
  `globalThis.TDAI = {\n    ${TDAI_EXPORTS.join(",\n    ")},\n  };`,
  "})();",
].join("\n");

/**
 * Guard that a generated page is self-contained. Offline pages must run
 * straight from file:// with no network access, so any external resource
 * reference is rejected. The SVG XML namespace URI is an identifier
 * (never fetched), so it is allowed.
 */
export function assertSelfContained(page: string): void {
  const externalUrls = (page.match(/https?:\/\/[^\s"'<>)]+/g) ?? []).filter(
    (u) => u !== "http://www.w3.org/2000/svg",
  );
  const externalTags =
    page.match(
      /<script[^>]*\bsrc\s*=|<link\b[^>]*\bhref\s*=|type="module"|\bimport\s*\(/gi,
    ) ?? [];
  if (externalUrls.length || externalTags.length) {
    throw new Error(
      `page is not self-contained.\nURLs: ${externalUrls.join(", ") || "none"}\nTags: ${externalTags.join(" | ") || "none"}`,
    );
  }
}
