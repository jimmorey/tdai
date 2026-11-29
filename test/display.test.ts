import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet } from "../src/polygonSet.js";
import { defaultCurrent, execute, drawToCanvas, toSVG, type Canvas2DLike } from "../src/tileDrive.js";
import type { Vec2 } from "../src/types.js";

const G = new EuclideanGeometry();
const v = (x: number, y: number): Vec2 => ({ x, y });

class MockCtx implements Canvas2DLike {
  fillStyle = "";
  strokeStyle = "";
  lineWidth = 0;
  ops: string[] = [];
  beginPath(): void {
    this.ops.push("beginPath");
  }
  moveTo(x: number, y: number): void {
    this.ops.push(`moveTo ${x},${y}`);
  }
  lineTo(x: number, y: number): void {
    this.ops.push(`lineTo ${x},${y}`);
  }
  closePath(): void {
    this.ops.push("closePath");
  }
  fill(): void {
    this.ops.push(`fill ${this.fillStyle}`);
  }
  stroke(): void {
    this.ops.push(`stroke ${this.strokeStyle}@${this.lineWidth}`);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.ops.push(`fillRect ${w}x${h} ${this.fillStyle}`);
  }
  setLineDash(segments: number[]): void {
    this.ops.push(`dash ${segments.join(",")}`);
  }
}

describe("toSVG", () => {
  it("empty set renders a default viewport", () => {
    const svg = toSVG(new PolygonSet(G));
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes('width="116" height="116"')); // 1 unit * 100 + 2*8 pad
    assert.ok(svg.includes("<rect"));
    assert.ok(svg.trimEnd().endsWith("</svg>"));
    assert.ok(!svg.includes("<polygon"));
  });

  it("fills tiles with their TD_COLOURS colour", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 }, { colour: 0 }); // red square
    set.add({ a: v(2, 3), b: v(3, 3), n: 4 }, { colour: 2 }); // yellow square
    const svg = toSVG(set);
    assert.equal(svg.split("<polygon").length - 1, 2);
    assert.ok(svg.includes('fill="rgb(255,0,0)"'));
    assert.ok(svg.includes('fill="rgb(255,255,0)"'));
  });

  it("maps world coords with y-up (flipY default): (0,1) -> (8,8)", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const svg = toSVG(set);
    assert.ok(svg.includes('points="8,8 108,8 108,108 8,108"'), svg);
  });

  it("honours flipY: false", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const svg = toSVG(set, undefined, { flipY: false });
    assert.ok(svg.includes('points="8,108 108,108 108,8 8,8"'), svg);
  });

  it("renders the empty seed polygon (n=2) as a polyline (no fill)", () => {
    const set = new PolygonSet(G);
    const svg = toSVG(set, undefined, { seed: defaultCurrent(G) });
    assert.ok(svg.includes("<polyline"));
    assert.ok(!svg.includes("<polygon"));
  });

  it("renders the seed polygon as a bold dashed outline on top", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const svg = toSVG(set, undefined, { seed: defaultCurrent(G) });
    const dashIdx = svg.indexOf('stroke-dasharray="8,5"');
    const lastPolyIdx = svg.lastIndexOf("<polygon");
    assert.ok(dashIdx >= 0, "dashed seed present");
    assert.ok(
      dashIdx > lastPolyIdx,
      "seed drawn after (on top of) the tiles",
    );
    assert.ok(svg.includes('stroke="#000000"'));
  });

  it("no seed by default", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const svg = toSVG(set);
    assert.ok(!svg.includes("stroke-dasharray"));
  });

  it("seed-only scene sizes to the seed", () => {
    const svg = toSVG(new PolygonSet(G), undefined, { seed: defaultCurrent(G) });
    assert.ok(svg.includes('width="116" height="16"'), svg);
  });

  it("current polygon gets an outline and active-edge line", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "4", set);
    const svg = toSVG(set, current);
    assert.ok(svg.includes('stroke="#111111" stroke-width="3"'));
    assert.ok(svg.includes("<line "));
    assert.ok(svg.includes('stroke="#e11d48" stroke-width="4"'));
  });

  it("current outside the set still renders", () => {
    const set = new PolygonSet(G);
    const svg = toSVG(set, defaultCurrent(G));
    assert.ok(svg.includes('stroke="#111111"'));
  });
});

describe("drawToCanvas", () => {
  it("fills each tile with its colour after a background", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 }, { colour: 0 });
    set.add({ a: v(2, 3), b: v(3, 3), n: 4 }, { colour: 1 }); // orange
    const ctx = new MockCtx();
    drawToCanvas(ctx, set);
    assert.equal(ctx.ops[0], "fillRect 316x316 #ffffff"); // content [0,3]^2
    assert.equal(ctx.ops.filter((o) => o === "fill rgb(255,0,0)").length, 1);
    assert.equal(ctx.ops.filter((o) => o === "fill rgb(255,170,0)").length, 1);
  });

  it("strokes the current outline and active edge with default styles", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "44", set);
    const ctx = new MockCtx();
    drawToCanvas(ctx, set, current);
    assert.ok(ctx.ops.includes("stroke #111111@3"));
    assert.ok(ctx.ops.includes("stroke #e11d48@4"));
  });

  it("respects custom options", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const ctx = new MockCtx();
    drawToCanvas(ctx, set, undefined, {
      background: "#000000",
      tileStroke: "#444",
      tileLineWidth: 2,
    });
    assert.ok(ctx.ops[0].includes("#000000"));
    assert.ok(ctx.ops.includes("stroke #444@2"));
  });

  it("strokes the seed dashed after all tile ops", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const ctx = new MockCtx();
    drawToCanvas(ctx, set, undefined, { seed: defaultCurrent(G) });
    const dashIdx = ctx.ops.indexOf("dash 8,5");
    const fillIdx = ctx.ops.findIndex((o) => o.startsWith("fill rgb"));
    assert.ok(dashIdx >= 0 && dashIdx > fillIdx, ctx.ops.join("|"));
    assert.ok(ctx.ops.includes("dash ")); // reset after seed
    assert.ok(ctx.ops.some((o) => o.startsWith("stroke #000000@3")));
  });

  it("empty seed (n=2) is stroked, never filled", () => {
    const set = new PolygonSet(G);
    const ctx = new MockCtx();
    drawToCanvas(ctx, set, undefined, { seed: defaultCurrent(G) });
    assert.equal(ctx.ops.filter((o) => o.startsWith("fill ")).length, 0);
    assert.ok(ctx.ops.some((o) => o.startsWith("stroke ")));
  });

  it("coordinate transform matches the SVG one", () => {
    const set = new PolygonSet(G);
    set.add({ a: v(0, 1), b: v(1, 1), n: 4 });
    const ctx = new MockCtx();
    drawToCanvas(ctx, set);
    assert.ok(ctx.ops.includes("moveTo 8,8"), ctx.ops.join("|"));
    assert.ok(ctx.ops.includes("lineTo 108,108"));
  });
});

describe("display of grown scenes", () => {
  it("a full tileDrive scene renders consistently", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "444<0", set);
    const svg = toSVG(set, current);
    const polys = svg.split("<polygon").length - 1;
    assert.equal(polys, set.size + 1); // tiles + current outline
    const ctx = new MockCtx();
    drawToCanvas(ctx, set, current);
    const fills = ctx.ops.filter((o) => /^fill rgb/.test(o)).length;
    assert.equal(fills, set.size);
  });
});
