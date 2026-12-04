import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { bundle } from "./bundle.js";
import { pageScript } from "./buildTilePaint.js";

// ---- Minimal DOM + canvas stubs ------------------------------------
// TilePaint's page script is plain DOM code with no other dependencies,
// so these stubs are all it needs to run under node and be driven with
// synthetic keyboard and pointer events.

type Listener = (ev: any) => void;

class StubEl {
  id: string;
  className = "";
  textContent = "";
  title = "";
  type = "";
  style: Record<string, string> = {};
  children: StubEl[] = [];
  listeners = new Map<string, Listener[]>();
  width = 0;
  height = 0;
  clientWidth = 1000;
  clientHeight = 700;
  value = "";
  classList = {
    _set: new Set<string>(),
    add: (c: string) => void this.classList._set.add(c),
    remove: (c: string) => void this.classList._set.delete(c),
    toggle: (c: string, on?: boolean) => {
      if (on === undefined ? !this.classList._set.has(c) : on) this.classList._set.add(c);
      else this.classList._set.delete(c);
    },
    contains: (c: string) => this.classList._set.has(c),
  };
  constructor(id = "") {
    this.id = id;
  }
  html = "";
  get innerHTML(): string {
    return this.html;
  }
  set innerHTML(v: string) {
    this.html = v;
    this.children = [];
  }
  appendChild(c: StubEl): StubEl {
    this.children.push(c);
    return c;
  }
  setAttribute(): void {}
  focus(): void {}
  blur(): void {}
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(): void {}
  dispatchEvent(ev: any): boolean {
    for (const fn of this.listeners.get(ev.type) ?? []) fn(ev);
    return true;
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  setPointerCapture(): void {}
  getContext(): any {
    const noop = () => {};
    return {
      setTransform: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop,
      fill: noop, stroke: noop, fillRect: noop, clearRect: noop, arc: noop, clip: noop,
      save: noop, restore: noop, setLineDash: noop,
    };
  }
  querySelector(sel: string): StubEl | null {
    if (sel === ".caret") {
      const c = new StubEl();
      (c as any).scrollIntoView = () => {};
      return c;
    }
    return null;
  }
}

/** Depth-first walk of the stubbed element tree. */
function walk(el: StubEl): StubEl[] {
  return [el, ...el.children.flatMap(walk)];
}

type Page = {
  win: StubEl;
  canvas: StubEl;
  toolbar: StubEl;
  clearBtn: StubEl;
  tokens: () => string[];
  cursor: () => number;
  pending: () => unknown;
  error: () => unknown;
  /** Pixels per world unit in the current canvas view. */
  scale: () => number;
  /** The status line as the page last rendered it. */
  status: () => string;
  /** Re-run the page's own refresh (as the CLI would after an action). */
  refresh: () => void;
  /** Type a single key through the page's keydown handler. */
  key: (k: string, code?: string, shiftKey?: boolean) => void;
  pointer: (type: string, x: number, y: number) => void;
};

function mountPage(): Page {
  const win = new StubEl("window");
  const doc = new StubEl("document") as StubEl & {
    getElementById(id: string): StubEl | null;
    createElement(tag: string): StubEl;
  };
  const els = new Map<string, StubEl>();
  for (const id of [
    "canvas", "stage", "code", "codewrap", "status", "empty-note", "readout",
    "clearbtn", "toolbar", "banks", "pending-bank",
  ]) {
    els.set(id, new StubEl(id));
  }
  doc.getElementById = (id: string) => els.get(id) ?? null;
  // Elements the page builds itself (the drag layer) are looked up by the
  // id the page gave them, exactly like the real document.
  const created = new Map<string, StubEl>();
  doc.createElement = () => {
    const el = new StubEl();
    // innerHTML is only ever assigned for markup, never an id; capture the
    // id when the page sets it.
    let id = "";
    Object.defineProperty(el, "id", {
      get: () => id,
      set: (v: string) => { id = v; created.set(v, el); els.set(v, el); },
      configurable: true,
    });
    return el;
  };
  const g = globalThis as any;
  g.window = win;
  g.document = doc;
  g.devicePixelRatio = 1;
  // Palette buttons dispatch a real KeyboardEvent to run the key path.
  g.KeyboardEvent = class {
    type: string;
    init: any;
    constructor(type: string, init: any) {
      this.type = type;
      this.init = init;
    }
    get key() {
      return this.init.key;
    }
    get code() {
      return this.init.code;
    }
    get shiftKey() {
      return this.init.shiftKey;
    }
    preventDefault() {}
  };
  g.TDAI = {};
  // The page loads the bundle as a classic script, so its wrapper's
  // globalThis assignment lands on the real global; mirror that here.
  g.eval(bundle);
  g.eval(pageScript());
  const local = (x: number, y: number) => ({
    clientX: x, clientY: y, pointerId: 1, preventDefault() {},
  });
  // The page takes pointer events on its overlay layer above the canvas, so
  // pointer events are sent there (mirroring a real page).
  const surface = () => els.get("drag-layer") ?? els.get("canvas")!;
  return {
    win,
    canvas: els.get("canvas")!,
    toolbar: els.get("toolbar")!,
    clearBtn: els.get("clearbtn")!,
    tokens: () => [...g.TilePaint.tokens],
    cursor: () => g.TilePaint.cursor,
    pending: () => g.TilePaint.pending,
    error: () => g.TilePaint.error,
    scale: () => g.TilePaint.scale,
    status: () => els.get("status")!.textContent,
    refresh: () => g.TilePaint.refresh(),
    // A real KeyboardEvent leaves unset modifier/composition flags
    // undefined (falsy); mirror that rather than passing `false`.
    key: (k: string, code?: string, shiftKey?: boolean) =>
      win.dispatchEvent({ type: "keydown", key: k, code, shiftKey, preventDefault() {} }),
    // Like a browser: events hit the paint surface and then bubble to
    // window (the page listens for pointerup on window as a backstop).
    pointer: (type: string, x: number, y: number) => {
      const ev = { type, ...local(x, y) };
      surface().dispatchEvent(ev);
      win.dispatchEvent(ev);
    },
  };
}

const code = (p: Page) => p.tokens().join("");

// Pixels per world unit for the current canvas view.
function scaleOf(p: Page): number {
  const m = /scale ([\d.]+)/.exec(p.status());
  return m ? Number(m[1]) : p.scale();
}

describe("TilePaint page: { inserts both brackets; empty {} only drops when the caret is outside", () => {
  it("the clear button shows a dark c key and a grey rest", () => {
    // The button's markup is in the page itself, so check the built page.
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    assert.match(html, /<button id="clearbtn"[^>]*><span class="key">c<\/span><span class="hint">lear<\/span><\/button>/);
    assert.match(html, /#clearbtn \.key \{ color: #111827; font-weight: 700; \}/);
    assert.match(html, /#clearbtn \.hint \{ color: #9ca3af; \}/);
    assert.match(html, /<button id="clearbtn" title="clear the code — key c">/);
  });

  it("the clear button and the c key both empty the code", () => {
    const p = mountPage();
    p.key("4");
    p.key("3");
    assert.equal(code(p), "43");
    p.key("c");
    assert.equal(code(p), "", "the c key clears");
    assert.equal(p.cursor(), 0);

    p.key("5");
    p.key("6");
    assert.equal(code(p), "56");
    p.clearBtn.dispatchEvent({ type: "click" });
    assert.equal(code(p), "", "the button clears");
    assert.equal(p.cursor(), 0);

    // Upper-case C does the same, and "c" is never a token.
    p.key("7");
    p.key("C");
    assert.equal(code(p), "");
    p.key("2");
    p.key("4");
    assert.ok(!code(p).includes("c"), "c is never inserted into the code");
  });

  it("has no } button in the palette", () => {
    const p = mountPage();
    const titles = walk(p.toolbar).map((b) => b.title).filter(Boolean);
    assert.ok(titles.some((t) => t.includes("{ }")), "has the { button");
    assert.ok(!titles.some((t) => /close a branch/.test(t)), "has no } button");
  });

  it("{ inserts both brackets and the caret waits between them", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    assert.deepEqual(p.tokens(), ["4", "{", "}"]);
    assert.equal(p.cursor(), 2, "the caret sits between the brackets");
    assert.deepEqual(p.pending(), { open: 1 });
  });

  it("a polygon typed inside the pair fills the branch", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    p.key("3");
    assert.equal(code(p), "4{3}");
    assert.equal(p.cursor(), 3, "the caret sits after the polygon it made");
    assert.equal(p.pending(), null, "a filled pair is no longer pending");
    // The caret is still inside the branch (before its "}"), so more
    // growth lands inside it.
    p.key("4");
    assert.equal(code(p), "4{34}");
  });

  it("rows hold five buttons, and the turns sit in their own group under polygons", () => {
    const p = mountPage();
    const groups = p.toolbar.children;
    const labels = groups.map((g) => g.children[0].textContent);
    assert.deepEqual(labels, ["polygons", "turns", "colours", "commands"]);
    for (const g of groups) {
      const rows = g.children.slice(1);
      assert.ok(rows.length >= 1, g.children[0].textContent + " has a row");
      for (const row of rows) {
        assert.ok(row.children.length <= 5, g.children[0].textContent + " row holds at most 5");
      }
    }
    const all = groups.flatMap((g) => g.children.slice(1)).flatMap((r) => r.children);
    const titles = all.map((b) => b.title);
    // The polygons row is exactly 10 buttons over two 5-wide rows.
    const polygons = groups[0].children.slice(1);
    assert.deepEqual(polygons.map((r) => r.children.length), [5, 5]);
    // The turn group has just the two turns.
    const turn = groups[1].children.slice(1).flatMap((r) => r.children);
    assert.equal(turn.length, 2);
    assert.ok(turn.every((b) => /^turn the active edge/.test(b.title)));
    // ... and they are no longer among the commands.
    const commands = groups[3].children.slice(1).flatMap((r) => r.children);
    assert.ok(!commands.some((b) => /^turn the active edge/.test(b.title)));
    assert.equal(commands.length, 4);
    assert.equal(titles.length, 10 + 2 + 10 + 4);
  });

  it("the turn buttons put both shortcut keys in the middle of the ring", () => {
    const p = mountPage();
    const turn = p.toolbar.children[1].children.slice(1).flatMap((r) => r.children);
    const texts = (b: StubEl) =>
      [...b.innerHTML.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    // Left-to-right: "<" (counter-clockwise), then ">" (clockwise). The
    // caption text is SVG-escaped, so "<" and ">" read as entities.
    assert.deepEqual(texts(turn[0]), ["&lt;,"]);
    assert.deepEqual(texts(turn[1]), ["&gt;."]);
    for (const b of turn) {
      // The caption sits in the middle of the ring (centre x = 14) and no
      // bottom mini-key remains.
      assert.match(b.innerHTML, /<text x="14" y="16\.1"[^>]*text-anchor="middle"/);
      assert.equal(texts(b).length, 1, "one caption, no separate bottom key");
    }
  });

  it("the trail button has no bottom \"t\" sub-label", () => {
    const p = mountPage();
    const trail = walk(p.toolbar).find((b) => b.title?.startsWith("toggle the trail"));
    assert.ok(trail, "palette has the trail button");
    const texts = [...trail.innerHTML.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    assert.deepEqual(texts, ["t"]);
    // The one "t" is the glyph on the swatch, centred above the bottom band.
    assert.match(trail.innerHTML, /class="tb-tglyph"[^>]*>t</);
  });

  it("buttons are square and the icon grows with the background highlight", () => {
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    assert.match(html, /\.tb \{[^}]*width: 34px; height: 34px;/);
    assert.match(html, /\.tb:hover svg \{ transform: scale\(1\.14\); \}/);
    assert.match(html, /\.tb:active svg \{ transform: scale\(1\.24\); \}/);
  });

  it("the ' and \" palette buttons and keys insert the colour steps", () => {
    const p = mountPage();
    const buttons = walk(p.toolbar);
    const stepDown = buttons.find((b) => b.title?.startsWith("step the colour back"));
    const stepUp = buttons.find((b) => b.title?.startsWith("step the colour forward"));
    assert.ok(stepDown && stepUp, "palette has both colour-step buttons");
    stepDown.dispatchEvent({ type: "click" });
    stepUp.dispatchEvent({ type: "click" });
    assert.equal(code(p), "'\"", "the buttons insert into the code");

    p.key("c");
    p.key("'");
    p.key('"');
    assert.equal(code(p), "'\"", "the keys insert too");
    assert.equal(p.error(), null);
  });

  it("the quote key still steps the colour when its key name is missing", () => {
    // Some layouts/IMEs report no usable key for the physical quote key;
    // the handler falls back to the physical code + shift state.
    const p = mountPage();
    p.win.dispatchEvent({ type: "keydown", key: "Dead", code: "Quote", shiftKey: true, preventDefault() {} });
    p.win.dispatchEvent({ type: "keydown", key: "Dead", code: "Quote", shiftKey: false, preventDefault() {} });
    assert.equal(code(p), '"\'');

    // An unused key is not swallowed.
    let blocked = false;
    p.win.dispatchEvent({ type: "keydown", key: "q", code: "KeyQ", preventDefault() { blocked = true; } });
    assert.equal(blocked, false, "unused keys are left to the browser");
  });

  it("the 2-gon button is a plain red line", () => {
    const p = mountPage();
    const buttons = p.toolbar.children.flatMap((g) => g.children).flatMap((row) => row.children);
    const line = buttons.find((b) => b.title.startsWith("digon"));
    assert.ok(line, "palette has the 2-gon button");
    assert.match(line.innerHTML, /<line [^>]*stroke="var\(--accent\)"/);
    assert.ok(!line.innerHTML.includes("<path"), "no curved outline");
    assert.ok(!line.innerHTML.includes("<polygon"), "not drawn as a polygon");
  });

  it("the 10- and 11-sided buttons show a grey leading \"1\"", () => {
    const p = mountPage();
    const buttons = p.toolbar.children.flatMap((g) => g.children).flatMap((row) => row.children);
    const texts = (b: StubEl) =>
      [...b.innerHTML.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
    const decagon = buttons.find((b) => b.title.startsWith("decagon"));
    const hendecagon = buttons.find((b) => b.title.startsWith("hendecagon"));
    assert.ok(decagon && hendecagon, "palette has the 10- and 11-sided buttons");
    // "10" = grey "1" + the dark "0" shortcut; "11" = grey "1" + dark "1".
    assert.deepEqual(texts(decagon), ["1", "0"]);
    assert.deepEqual(texts(hendecagon), ["1", "1"]);
    // The lead-in is drawn grey so only the shortcut key stands out.
    assert.match(decagon.innerHTML, /fill="#9ca3af"[^>]*>1</);
    assert.match(hendecagon.innerHTML, /fill="#9ca3af"[^>]*>1</);
    // Every other polygon keeps a single label.
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
      const b = buttons.find((x) => x.title.includes("(" + n + " sides)"));
      assert.ok(b, "button for " + n + " sides");
      assert.deepEqual(texts(b), [String(n)], n + "-sided button shows one glyph");
    }
  });

  it("a palette polygon fills it too", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    const btn = walk(p.toolbar).find((b) => b.title?.startsWith("triangle"));
    assert.ok(btn, "palette has the triangle button");
    btn.dispatchEvent({ type: "click" });
    assert.equal(code(p), "4{3}");
    assert.equal(p.pending(), null);
  });

  it("a drag on a chain of colour-stepped polygons commits a branch", () => {
    // Regression: a colour / trail token persists the current polygon, and
    // the old source tracking attributed that copy to the "'" (or colour
    // key) instead of the digit that grew it. A click then resolved to a
    // token that is not a tree node, so the drag was silently dropped.
    const p = mountPage();
    for (const ch of "5'5'5'5'5'") p.key(ch);
    assert.equal(code(p), "5'5'5'5'5'");
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    // The first pentagon spans the seed line; its centre is ~0.688 units
    // above the origin (the seed line is framed in the view).
    const px = scaleOf(p);
    const sy = cy - 0.688 * px;
    p.pointer("pointermove", cx, sy + 6);
    p.pointer("pointerdown", cx, sy + 6);
    p.pointer("pointermove", cx, sy - 0.4 * px);
    p.pointer("pointermove", cx, sy - 0.7 * px);
    p.pointer("pointerup", cx, sy - 0.7 * px);
    assert.equal(p.error(), null);
    const out = code(p);
    assert.notEqual(out, "5'5'5'5'5'", "the drag added code: " + out);
    assert.ok(out.length > "5'5'5'5'5'".length, "a branch was appended: " + out);
    assert.ok(/^5\{/.test(out), "the branch grows from the clicked pentagon: " + out);
  });

  it("an empty {} is kept while the caret is between the brackets", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    // Start from the pair; a refresh (any action that re-runs the code)
    // must not touch it while the caret is inside.
    p.refresh();
    assert.deepEqual(p.tokens(), ["4", "{", "}"], "refresh keeps a pair the caret is inside");
    assert.deepEqual(p.pending(), { open: 1 });
    // Leave it, then come back inside it: still kept.
    p.key("ArrowRight");
    assert.deepEqual(p.tokens(), ["4"]);
    p.key("{");
    assert.deepEqual(p.tokens(), ["4", "{", "}"]);
    assert.equal(p.cursor(), 2);
  });

  it("an empty {} is dropped once the caret leaves it", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    p.key("ArrowRight");   // out past "}, and no polygon was grown
    assert.deepEqual(p.tokens(), ["4"]);
    assert.equal(p.cursor(), 1);
    assert.equal(p.pending(), null);
  });

  it("Backspace inside the pair removes the whole pair", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    p.key("Backspace");
    assert.deepEqual(p.tokens(), ["4"]);
    assert.equal(p.cursor(), 1);
  });

  it("nesting: a second { inside the first", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    p.key("{");
    assert.deepEqual(p.tokens(), ["4", "{", "{", "}", "}"]);
    assert.equal(p.cursor(), 3);
    p.key("3");
    assert.equal(code(p), "4{{3}}");
    assert.equal(p.cursor(), 4);
  });

  it("dragging a tile commits the painted polygon to the code", () => {
    const p = mountPage();
    p.key("4");
    // The square surrounds the canvas centre; dragging up paints above it.
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointerdown", cx, cy - 60);
    p.pointer("pointermove", cx, cy - 80);
    p.pointer("pointermove", cx, cy - 100);
    p.pointer("pointerup", cx, cy - 100);
    assert.equal(p.error(), null);
    assert.ok(p.tokens().length > 1, "the painted polygon was written to the code");
    assert.ok(p.tokens().slice(1).some((c) => "0123456789".includes(c)), "a growth instruction was added");
  });

  it("a drag from empty space near the foot of the stage commits code", () => {
    // Regression: the canvas is absolutely positioned in the stage, so with
    // the old status bar gone it could overrun the stage and the code panel
    // caught presses in the bottom band — drags there painted nothing. The
    // overlay layer above the canvas keeps every point paintable.
    const p = mountPage();
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    // Start well below the centre: the old band where the canvas overran.
    const sy = cy + 120;
    p.pointer("pointermove", cx + 0.2 * 60, sy);
    const px = scaleOf(p);
    p.pointer("pointerdown", cx, sy - 0.2 * px);
    p.pointer("pointermove", cx, sy - 0.7071 * px);
    p.pointer("pointerup", cx, sy - 0.7071 * px);
    assert.equal(p.error(), null);
    assert.ok(p.tokens().length > 0, "the first tile was committed: " + code(p));
    assert.ok(/^2>?\d/.test(code(p)), "the seed branch was written: " + code(p));
  });

  it("the paint surface is a full-stage overlay above the canvas", () => {
    // The page's own markup carries the layer's geometry: absolute inset 0
    // (covers the whole stage) and a z-index above the canvas.
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    assert.match(html, /#drag-layer \{[^}]*position: absolute; inset: 0; z-index: 4;/);
    assert.match(html, /touch-action: none/);
  });

  // The seed line is framed at a few dozen px per world unit; measure its
  // scale from the status line so distances are expressed in world units.
  // The seed line is the default current 2-gon through the origin. The
  // plain "2" puts its polygon on the side above the line (screen -y);
  // painting below it first turns the line round with "2>".
  it("dragging above the seed line paints the first tile with no turn", () => {
    const p = mountPage();
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    // Hover first so the seed line is framed and the scale is final.
    p.pointer("pointermove", cx + 0.2 * 60, cy);
    const px = scaleOf(p);
    // Start just above the line, then paint out to a square's centre,
    // which is 1/(2 sin(pi/4)) ~= 0.7071 units from the side.
    p.pointer("pointerdown", cx, cy - 0.2 * px);
    p.pointer("pointermove", cx, cy - 0.7071 * px);
    p.pointer("pointerup", cx, cy - 0.7071 * px);
    assert.equal(p.error(), null);
    assert.equal(code(p), "24");
    assert.equal(p.cursor(), 2);
  });

  it("dragging below the seed line turns the line round first", () => {
    const p = mountPage();
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointermove", cx + 0.2 * 60, cy);
    const px = scaleOf(p);
    p.pointer("pointerdown", cx, cy + 0.2 * px);
    p.pointer("pointermove", cx, cy + 0.7071 * px);
    p.pointer("pointerup", cx, cy + 0.7071 * px);
    assert.equal(p.error(), null);
    assert.equal(code(p), "2>4");
  });

  it("a short reach from the seed line makes a triangle", () => {
    const p = mountPage();
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointermove", cx + 0.2 * 60, cy);
    const px = scaleOf(p);
    p.pointer("pointerdown", cx, cy - 0.2 * px);
    p.pointer("pointermove", cx, cy - 0.5 * px);
    p.pointer("pointerup", cx, cy - 0.5 * px);
    assert.equal(p.error(), null);
    assert.equal(code(p), "23");
  });

  it("a drag from empty space appends the seed branch to existing code", () => {
    const p = mountPage();
    p.key("4");                      // a square at the origin
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    // Drag well clear of the existing square, on empty canvas, where the
    // seed line is the thing to aim at.
    const sx = cx + 300;
    const sy = cy - 170;
    p.pointer("pointermove", sx, sy);
    const px = scaleOf(p);
    p.pointer("pointerdown", sx, sy - 0.2 * px);
    p.pointer("pointermove", sx, sy - 0.7071 * px);
    p.pointer("pointerup", sx, sy - 0.7071 * px);
    assert.equal(p.error(), null);
    // The seed branch goes first, the existing square follows as a sibling.
    assert.ok(/^2>?\d/.test(code(p)), "the seed branch was written first: " + code(p));
    assert.ok(code(p).endsWith("4"), "the existing square is still there: " + code(p));
  });

  it("the first-tile preview has its centre on the line's perpendicular", () => {
    // The seed line runs along x, so its perpendicular through the middle
    // is the y-axis. Every preview's centre must be on that axis (on the
    // painted side), with a vertex on the same axis.
    const p = mountPage();
    const g = globalThis as any;
    for (const n of [3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      for (const worldY of [-0.3, 0.3]) {
        const centre = g.TilePaint.previewCentre(n, worldY);
        assert.ok(centre, n + "-gon has a preview");
        assert.ok(Math.abs(centre.x) < 1e-6, n + "-gon centre is on the y-axis: x=" + centre.x);
        assert.equal(Math.sign(centre.y), Math.sign(worldY), n + "-gon centre is on the painted side");
        // The perpendicular through the centre holds a vertex for odd n
        // and the apex (edge midpoint) for even n.
        assert.ok(g.TilePaint.previewOnAxis(n, worldY), n + "-gon is symmetric about the perpendicular");
      }
    }
    void p;
  });

  it("a click on the canvas is not a fill: the still-empty {} goes", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointerdown", cx, cy);
    p.pointer("pointerup", cx, cy);
    assert.deepEqual(p.tokens(), ["4"], "the click is not a fill, so the {} goes");
    assert.equal(p.pending(), null);
  });
});

describe("TilePaint page: bank panel (x copies, canvas click runs v — plain instructions)", () => {
  it("builds 26 bank slots, all unused (and tiny) at first", () => {
    const g = globalThis as any;
    mountPage();
    assert.equal(g.TilePaint.bankCount, 26);
    for (const L of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") assert.ok(g.TilePaint.bankUnused(L), L + " starts unused");
  });

  it("xL stores the code into that bank and leaves no x in the editor", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    g.TilePaint.copyBank("C");
    assert.equal(code(p), "", "the editor is cleared (no x instruction left)");
    assert.equal(p.error(), null);
    assert.ok(!g.TilePaint.bankUnused("C"), "C now has content");
    assert.ok(g.TilePaint.bankUnused("D"), "D is still unused");
    assert.match(g.TilePaint.bankTitle("C"), /: 43 /);
  });

  it("clicking a bank canvas appends only its plain instructions (no v)", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("6");
    g.TilePaint.copyBank("A");
    assert.equal(code(p), "");
    g.TilePaint.runBank("A");
    assert.equal(code(p), "6", "A's program (just '6') is inlined, not 'vA'");
    assert.ok(!code(p).includes("v"), "no v instruction in the executed code");
    assert.equal(p.error(), null, "the inlined program runs cleanly");
    assert.equal(p.cursor(), 1);
  });

  it("bank operators never appear in the code panel after any bank action", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    g.TilePaint.copyBank("B");
    p.key("5");
    g.TilePaint.copyBank("D");
    g.TilePaint.runBank("B");
    g.TilePaint.runBank("D");
    assert.equal(code(p), "435", "only the two copied programs, inlined");
    for (const ch of code(p)) {
      assert.ok(!"xv/|+mf".includes(ch), "only plain instructions in the code: " + ch);
    }
  });
});

describe("TilePaint page: x/v keyboard shortcuts prompt for a bank letter", () => {
  it("pressing x opens the prompt and waits (no code change)", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    assert.equal(g.TilePaint.pendingBank, null);
    p.key("x");
    assert.equal(g.TilePaint.pendingBank, "x", "x opens the prompt");
    assert.equal(code(p), "4", "no token is inserted while waiting");
  });

  it("x then a letter copies like the xL button", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    p.key("x");
    p.key("C");
    assert.equal(g.TilePaint.pendingBank, null, "the prompt closes");
    assert.equal(code(p), "", "the editor is cleared, like an xL copy");
    assert.ok(!g.TilePaint.bankUnused("C"), "C received the program");
    assert.match(g.TilePaint.bankTitle("C"), /: 43 /);
  });

  it("v then a letter runs the bank like clicking its canvas", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("6");
    g.TilePaint.copyBank("A");
    p.key("v");
    assert.equal(g.TilePaint.pendingBank, "v", "v opens the prompt");
    p.key("A");
    assert.equal(g.TilePaint.pendingBank, null, "the prompt closes");
    assert.equal(code(p), "6", "A's plain program is inlined, not 'vA'");
    assert.equal(p.error(), null);
  });

  it("Esc, Delete and Backspace each cancel the prompt", () => {
    const g = globalThis as any;
    for (const cancel of ["Escape", "Delete", "Backspace"]) {
      const p = mountPage();
      p.key("4");
      p.key("x");
      assert.equal(g.TilePaint.pendingBank, "x");
      p.key(cancel);
      assert.equal(g.TilePaint.pendingBank, null, cancel + " cancels the prompt");
      assert.equal(code(p), "4", cancel + " leaves the code untouched");
    }
  });

  it("a key pressed while waiting never leaks into the code", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("x");
    p.key("7");           // a digit while waiting: swallowed
    assert.equal(code(p), "4", "the digit is not inserted");
    assert.equal(g.TilePaint.pendingBank, "x", "still waiting");
    p.key("7", "Digit7");  // still swallowed
    assert.equal(code(p), "4");
  });

  it("uppercase X (shift) also opens the prompt and copies", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("X");
    assert.equal(g.TilePaint.pendingBank, "x", "shift-X opens the same prompt");
    p.key("A", "KeyA");
    assert.equal(code(p), "");
    assert.ok(!g.TilePaint.bankUnused("A"));
  });
});

describe("TilePaint page: / | + m f operators inline their result only", () => {
  // Seed bank A with "5p" and bank B with "4o", then start from a clean code.
  function seedBanks(): { p: Page; g: any } {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p";
    g.TDAI.bank[1] = "4o";
    return { p, g };
  }

  it("+ repeats a bank N times, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("4");
    p.key("+");
    assert.equal(g.TilePaint.pendingBank, "+", "the + prompt opens");
    p.key("3", "Digit3");
    assert.equal(g.TilePaint.pendingBank, "+3", "the count is shown, still waiting");
    p.key("A", "KeyA");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "45p5p5p", "bank A's program repeats three times inline");
    assert.ok(!code(p).includes("+"), "no + operator in the executed code");
  });

  it("m mixes two banks, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("m");
    assert.equal(g.TilePaint.pendingBank, "m");
    p.key("A", "KeyA");
    assert.equal(g.TilePaint.pendingBank, "mA", "one letter yet, still waiting");
    p.key("B", "KeyB");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "5p4o", "banks interleaved: 5p4o");
    assert.ok(!code(p).includes("m"), "no m operator in the executed code");
  });

  it("/ backs a bank up, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("/");
    assert.equal(g.TilePaint.pendingBank, "/");
    p.key("A", "KeyA");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "5p<", "bank A reversed");
    assert.ok(!code(p).includes("/"), "no / operator in the executed code");
  });

  it("| mirrors a bank, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("|", "Backslash", true);
    assert.equal(g.TilePaint.pendingBank, "|", "shift-backslash opens the mirror prompt");
    p.key("A", "KeyA");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "5<p", "bank A mirrored");
    assert.ok(!code(p).includes("|"), "no | operator in the executed code");
  });

  it("f formats a bank, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("f");
    assert.equal(g.TilePaint.pendingBank, "f");
    p.key("A", "KeyA");
    p.key("B", "KeyB");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "5p", "bank A reformatted by bank B");
    assert.ok(!code(p).includes("f"), "no f operator in the executed code");
  });

  it("cancelling at any operand step leaves the code untouched", () => {
    const { p, g } = seedBanks();
    // Each case: the keys already chosen, then the cancel key. Build up the
    // prompt step by step, cancel, and confirm the editor stayed empty.
    const cases: Array<{ open: [string, string?]; typed: Array<[string, string?]>; cancel: string }> = [
      { open: ["+"], typed: [], cancel: "Escape" },
      { open: ["+"], typed: [["7", "Digit7"]], cancel: "Delete" },
      { open: ["m"], typed: [["A", "KeyA"]], cancel: "Backspace" },
      { open: ["f"], typed: [["A", "KeyA"]], cancel: "Escape" },
      { open: ["/"], typed: [], cancel: "Escape" },
      { open: ["|", "Backslash"], typed: [], cancel: "Escape" },
    ];
    for (const c of cases) {
      p.clearBtn.dispatchEvent({ type: "click" });
      p.key(c.open[0], c.open[1]);
      for (const [k, kc] of c.typed) p.key(k, kc);
      assert.notEqual(g.TilePaint.pendingBank, null, "prompt is open before cancelling");
      p.key(c.cancel);
      assert.equal(g.TilePaint.pendingBank, null, c.cancel + " cancels");
      assert.equal(code(p), "", c.cancel + " leaves the code empty");
    }
  });

  it("commas and dots in a bank expand the same under v and +", () => {
    // A bank can hold "," / "." (the page's turns); the library only knows
    // "<" / ">". Every operator must normalise them identically.
    const { p, g } = seedBanks();
    g.TDAI.bank[1] = "4,5.";         // bank B holds comma and dot turns
    p.key("v"); p.key("B", "KeyB");
    const viaV = code(p);
    p.clearBtn.dispatchEvent({ type: "click" });
    p.key("+"); p.key("1", "Digit1"); p.key("B", "KeyB");
    const viaPlus = code(p);
    assert.equal(viaV, "4<5>", "v normalises , and . to < and >");
    assert.equal(viaPlus, "4<5>", "+ expands to the same instructions");
    assert.equal(viaV, viaPlus);
  });
});

describe("TilePaint page: lowercase bank letters are accepted (xa = xA)", () => {
  it("xa copies into bank A exactly like xA", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    p.key("x");
    p.key("a");                       // lowercase bank letter
    assert.equal(g.TilePaint.pendingBank, null, "the prompt closes on a lowercase letter");
    assert.equal(code(p), "", "the editor is cleared");
    assert.ok(!g.TilePaint.bankUnused("A"), "bank A received the program");
    assert.match(g.TilePaint.bankTitle("A"), /: 43 /);
  });

  it("vb and +1b run bank B like vB / +1B", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[1] = "4o5b";
    p.key("v"); p.key("b");
    assert.equal(code(p), "4o5b", "vb inlines bank B");
    p.clearBtn.dispatchEvent({ type: "click" });
    p.key("+"); p.key("1", "Digit1"); p.key("b");
    assert.equal(code(p), "4o5b", "+1b repeats bank B once");
  });

  it("the reported sequence: +1B and vB give identical results (any case)", () => {
    // 4o5b xA +aA xB +1B   vs   4o5b xA +aA xB vB
    function build(finalOp: "plus" | "v", lower: boolean): string {
      const p = mountPage();
      for (const ch of "4o5b") p.key(ch);
      p.key("x"); p.key(lower ? "a" : "A", "KeyA");
      p.key("+"); p.key("a", "KeyA"); p.key(lower ? "a" : "A", "KeyA");
      p.key("x"); p.key(lower ? "b" : "B", "KeyB");
      if (finalOp === "plus") { p.key("+"); p.key("1", "Digit1"); p.key(lower ? "b" : "B", "KeyB"); }
      else { p.key("v"); p.key(lower ? "b" : "B", "KeyB"); }
      return code(p);
    }
    const plus = build("plus", false);
    const v = build("v", false);
    assert.equal(plus, v, "+1B and vB must match (uppercase)");
    assert.equal(build("plus", true), build("v", true), "+1b and vb must match (lowercase)");
    assert.equal(build("plus", true), plus, "lowercase matches uppercase");
  });
});
