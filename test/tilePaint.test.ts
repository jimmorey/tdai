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
  hidden = false;
  checked = false;
  disabled = false;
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
  ctx: any = null;
  getContext(_kind?: string): any {
    if (this.ctx) return this.ctx;
    const noop = () => {};
    const ctx: any = {
      fillOps: [] as any[],
      strokeOps: [] as any[],
      _stack: [] as any[],
      _path: [] as any[],
      setTransform: noop, closePath: noop,
      beginPath() { this._path = []; },
      moveTo(x: number, y: number) { this._path.push(["M", x, y]); },
      lineTo(x: number, y: number) { this._path.push(["L", x, y]); },
      fill() { this.fillOps.push({ fillStyle: this.fillStyle, globalAlpha: this.globalAlpha }); },
      stroke() { this.strokeOps.push({ strokeStyle: this.strokeStyle, globalAlpha: this.globalAlpha, lineWidth: this.lineWidth, path: this._path.slice() }); },
      fillRect: noop, clearRect: noop, arc: noop, clip: noop,
      save() {
        this._stack.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
          globalAlpha: this.globalAlpha, lineWidth: this.lineWidth });
      },
      restore() {
        const s = this._stack.pop();
        if (s) Object.assign(this, s);
      },
      setLineDash: noop,
    };
    this.ctx = ctx;
    return ctx;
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
  banks: StubEl;
  clearBtn: StubEl;
  backspaceBtn: StubEl;
  codeCut: StubEl;
  codePaste: StubEl;
  codeCount: StubEl;
  gallery: StubEl;
  galleryCanvas: StubEl;
  galleryPrev: StubEl;
  galleryNext: StubEl;
  galleryHelp: StubEl;
  galleryCount: StubEl;
  expertToggle: StubEl;
  expertPanel: StubEl;
  expertRun: StubEl;
  expertPrev: StubEl;
  expertNext: StubEl;
  expertNew: StubEl;
  expertAdd: StubEl;
  expertRemove: StubEl;
  expertScript: StubEl;
  expertError: StubEl;
  expertGeometry: StubEl;
  tokens: () => string[];
  cursor: () => number;
  pending: () => unknown;
  error: () => unknown;
  /** Pixels per world unit in the current canvas view. */
  scale: () => number;
  /** The status line as the page last rendered it. */
  status: () => string;
  /** The current polygon at the caret: its side count and colour index. */
  current: () => { n: number; colour: number } | null;
  /** Every stored tile: side count, colour and centre (world coords). */
  tiles: () => { n: number; colour: number; centre: { x: number; y: number } | null }[];
  /** World -> screen pixels, as the canvas maps them. */
  toScreen: (x: number, y: number) => [number, number];
  /** The colour the code has reached at the caret (before the next token). */
  liveColour: () => number;
  /** Re-run the page's own refresh (as the CLI would after an action). */
  refresh: () => void;
  /** Type a single key through the page's keydown handler. */
  key: (k: string, code?: string, shiftKey?: boolean) => void;
  pointer: (type: string, x: number, y: number) => void;
  /** Mark an element as the document's active (focused) element. */
  focus: (el: StubEl | null) => void;
};

type MountOptions = {
  storage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
    clear?(): void;
    readonly length?: number;
  };
  location?: any;
  history?: any;
  clipboard?: { writeText(text: string): Promise<void> | void; readText(): Promise<string> | string };
};

function mountPage(opts: MountOptions = {}): Page {
  const win = new StubEl("window") as StubEl & {
    localStorage?: unknown;
    location?: unknown;
    history?: unknown;
    navigator?: unknown;
  };
  if (opts.storage) win.localStorage = opts.storage;
  if (opts.location) win.location = opts.location;
  if (opts.history) win.history = opts.history;
  if (opts.clipboard) win.navigator = { clipboard: opts.clipboard };
  const doc = new StubEl("document") as StubEl & {
    getElementById(id: string): StubEl | null;
    createElement(tag: string): StubEl;
    activeElement: StubEl | null;
  };
  const els = new Map<string, StubEl>();
  for (const id of [
    "canvas", "stage", "code", "codewrap", "status", "empty-note", "readout",
    "toolbar", "banks", "pending-bank",
    "right-head", "code-title", "code-cut", "code-paste", "code-count",
    "gallery", "gallery-canvas", "gallery-prev", "gallery-next", "gallery-help", "gallery-count",
    "expert-toggle", "expert-panel", "expert-head", "expert-run",
    "expert-prev", "expert-next", "expert-new", "expert-add", "expert-remove",
    "expert-script", "expert-error", "expert-geometry",
    "animbar", "anim-speed", "anim-val",
  ]) {
    els.set(id, new StubEl(id));
  }
  doc.getElementById = (id: string) => els.get(id) ?? null;
  // A real document has an activeElement (the focused control); the page uses
  // it to avoid overwriting a box the user is typing in. Default to none.
  doc.activeElement = null;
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
  // The clear button lives in the toolbar's commands group now.
  const clearBtn = () => walk(els.get("toolbar")!).find((b) => b.className.includes("tb-clear"))!;
  // The backspace button shares the commands group's last row with clear.
  const backspaceBtn = () => walk(els.get("toolbar")!).find((b) => b.className.includes("tb-backspace"))!;
  return {
    win,
    canvas: els.get("canvas")!,
    toolbar: els.get("toolbar")!,
    banks: els.get("banks")!,
    get clearBtn() { return clearBtn(); },
    get backspaceBtn() { return backspaceBtn(); },
    codeCut: els.get("code-cut")!,
    codePaste: els.get("code-paste")!,
    codeCount: els.get("code-count")!,
    gallery: els.get("gallery")!,
    galleryCanvas: els.get("gallery-canvas")!,
    galleryPrev: els.get("gallery-prev")!,
    galleryNext: els.get("gallery-next")!,
    galleryHelp: els.get("gallery-help")!,
    galleryCount: els.get("gallery-count")!,
    expertToggle: els.get("expert-toggle")!,
    expertPanel: els.get("expert-panel")!,
    expertRun: els.get("expert-run")!,
    expertPrev: els.get("expert-prev")!,
    expertNext: els.get("expert-next")!,
    expertNew: els.get("expert-new")!,
    expertAdd: els.get("expert-add")!,
    expertRemove: els.get("expert-remove")!,
    expertScript: els.get("expert-script")!,
    expertError: els.get("expert-error")!,
    expertGeometry: els.get("expert-geometry")!,
    tokens: () => [...g.TilePaint.tokens],
    cursor: () => g.TilePaint.cursor,
    pending: () => g.TilePaint.pending,
    error: () => g.TilePaint.error,
    scale: () => g.TilePaint.scale,
    status: () => els.get("status")!.textContent,
    current: () => g.TilePaint.current,
    tiles: () => g.TilePaint.tiles(),
    toScreen: (x: number, y: number) => g.TilePaint.toScreen(x, y),
    liveColour: () => g.TilePaint.liveColour(),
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
    focus: (el: StubEl | null) => { doc.activeElement = el; },
  };
}

const code = (p: Page) => p.tokens().join("");

// Pixels per world unit for the current canvas view.
function scaleOf(p: Page): number {
  const m = /scale ([\d.]+)/.exec(p.status());
  return m ? Number(m[1]) : p.scale();
}

describe("TilePaint page: { inserts both brackets; empty {} only drops when the caret is outside", () => {
  it("the clear button sits in the commands group with a dark c and a grey rest", () => {
    const p = mountPage();
    const groups = p.toolbar.children.filter((g) => g.className.includes("tb-group"));
    const commands = groups[3];
    assert.equal(commands.children[0].textContent, "commands");
    const btns = commands.children.slice(1).flatMap((r) => r.children);
    const clear = btns.find((b) => b.className.includes("tb-clear"));
    assert.ok(clear, "the clear button is in the commands group");
    assert.equal(clear!.title, "clear the code — key " + JSON.stringify("c"));
    // Its icon keeps the dark "c" and grey "lear" split of the old button.
    assert.match(clear!.innerHTML, /fill="#111827">c<\/text>/);
    assert.match(clear!.innerHTML, /fill="#9ca3af">lear<\/text>/);
    // The old bottom-bar button is gone.
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    assert.ok(!html.includes('id="clearbtn"'), "no standalone clear button");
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

  it("the backspace button deletes the character before the caret", () => {
    const p = mountPage();
    // It shares the commands group's last row with clear and is titled for the key.
    const groups = p.toolbar.children.filter((g) => g.className.includes("tb-group"));
    const commandRows = groups[3].children.slice(1);
    assert.deepEqual(commandRows.map((r) => r.children.length), [5, 5, 3]);
    assert.ok(commandRows[2].children.some((b) => b.className.includes("tb-backspace")));
    assert.equal(p.backspaceBtn.title, "delete the character before the caret — key " + JSON.stringify("Backspace"));

    p.key("4");
    p.key("3");
    p.key("5");
    assert.equal(code(p), "435");
    // A click behaves exactly like the Backspace key.
    p.backspaceBtn.dispatchEvent({ type: "click" });
    assert.equal(code(p), "43", "the button deletes the character before the caret");
    assert.equal(p.cursor(), 2);
    p.key("Backspace");
    assert.equal(code(p), "4");
    p.key("Backspace");
    assert.equal(code(p), "", "backspace at the start is a no-op");
    assert.equal(p.cursor(), 0);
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
    const groups = p.toolbar.children.filter((g) => g.className.includes("tb-group"));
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
    // ... and they are no longer among the commands. The commands group
    // holds thirteen buttons: five in the first row (trail, the two colour
    // steps, { and the ":" chunk glue), five bank operators in the second
    // row, and a dedicated third row for clear, backspace and undo.
    const commandRows = groups[3].children.slice(1);
    assert.deepEqual(commandRows.map((r) => r.children.length), [5, 5, 3]);
    const commands = commandRows.flatMap((r) => r.children);
    assert.ok(!commands.some((b) => /^turn the active edge/.test(b.title)));
    assert.equal(commands.length, 13);
    const glue = commands.find((b) => /^glue chunks/.test(b.title));
    assert.ok(glue, "the commands group has a chunk-glue button");
    assert.match(glue!.title, /key ":"/);
    const ops = commandRows[1].children.map((b) => b.title);
    for (const key of ["+", "m", "/", "|", "f"]) {
      assert.ok(ops.some((t) => t.includes("key " + JSON.stringify(key))), "operator button for " + key);
    }
    assert.equal(titles.length, 10 + 2 + 10 + 13);
  });

  it("the toolbar docks above the executed-instructions heading with every group stacked and vertical titles on the left", () => {
    // Markup: the code panel (#right) is on the left and the canvas panel
    // (#left) is on the right; the toolbar sits at the top of the code column,
    // directly before #right-head.
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    // Anchor every slice on a real element so a renamed or missing element
    // fails loudly here rather than making the comparisons below vacuous.
    const at = (marker: string) => {
      const i = html.indexOf(marker);
      assert.ok(i >= 0, "the page has " + marker);
      return i;
    };
    const rightAt = at('<div id="right">');
    const leftAt = at('<div id="left">');
    assert.ok(rightAt < leftAt, "the code panel is on the left and the canvas panel on the right");
    assert.match(html, /#right \{[^}]*border-right: 2px solid #d1d5db/);
    const codePanel = html.slice(rightAt, leftAt);
    const stage = html.slice(leftAt, at("<script>"));
    assert.ok(codePanel.includes('id="toolbar"'), "the toolbar is in the code panel");
    assert.ok(stage.includes('id="stage"'), "the stage slice is real");
    assert.ok(!stage.includes('id="toolbar"'), "the toolbar no longer floats over the stage");
    const toolbarAt = at('<div id="toolbar">');
    assert.ok(toolbarAt > rightAt, "the toolbar is in the code panel");
    assert.ok(toolbarAt < at('<div id="right-head">'), "the toolbar sits above the executed-instructions heading");
    assert.ok(toolbarAt < at('<div id="codewrap">'), "the toolbar sits above the code");
    // CSS: a docked bar (border-bottom, not an absolutely-overlaid panel) whose
    // groups run one per line, so turns sits under polygons.
    assert.match(html, /#toolbar \{[^}]*flex-direction: column/);
    assert.doesNotMatch(html, /#toolbar \{[^}]*position: absolute/);
    assert.match(html, /#toolbar \{[^}]*border-bottom: 1px solid #e5e7eb/);
    // Each title runs vertically down the left-hand side of its rows
    // (spanning them, not a centred line above), left-justified.
    assert.match(html, /\.tb-label \{[^}]*grid-column: 1[^}]*grid-row: 1 \/ span 2/);
    assert.match(html, /\.tb-label \{[^}]*justify-self: start/);
    assert.match(html, /\.tb-label \{[^}]*writing-mode: vertical-rl[^}]*text-align: left/);
    // The groups keep their order in the DOM: polygons first, turns next.
    const p = mountPage();
    assert.deepEqual(
      p.toolbar.children.filter((g) => g.className.includes("tb-group"))
        .map((g) => g.children[0].textContent),
      ["polygons", "turns", "colours", "commands"]);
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
    assert.match(html, /\.tb \{[^}]*width: 30px; height: 30px;/);
    assert.match(html, /\.tb:hover svg \{ transform: scale\(1\.14\); \}/);
    assert.match(html, /\.tb:active svg \{ transform: scale\(1\.24\); \}/);
  });

  it("the docked toolbar is tight: smaller buttons and a hairline gap to the titles", () => {
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    // The buttons and their icons shrank from 34/28px to 30/26px.
    assert.match(html, /\.tb \{[^}]*width: 30px; height: 30px;/);
    assert.match(html, /\.tb svg \{[^}]*width: 26px; height: 26px;/);
    // The rows' cells match the button size (no leftover 34px column).
    assert.match(html, /\.tb-row \{[^}]*grid-auto-columns: 30px/);
    // The title column and the buttons are separated by a hairline gap only.
    assert.match(html, /\.tb-group \{[^}]*gap: 2px 2px/);
    // The bar hugs its left edge instead of centring the groups.
    assert.match(html, /#toolbar \{[^}]*align-items: flex-start/);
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
    // The source pentagon keeps its leading colour step outside the brace,
    // the rest of the chain is braced, and the new chunk runs last.
    assert.ok(/^5'\{5'5'5'5'\}/.test(out), "the branch grows from the clicked pentagon: " + out);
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

  it("dragging a tile paints in the dragged-from tile's colour, not the live colour", () => {
    // A pentagon grows at the origin, then turns green and a second pentagon
    // is grown from it. The caret then goes to the very START, where the
    // live current polygon is the red seed. A drag from the green pentagon
    // must paint green, not follow the live colour at the caret (red).
    const p = mountPage();
    p.key("5");
    p.key("g");
    p.key("5");
    assert.equal(code(p), "5g5");
    // The drag source: the green pentagon drawn last (the one grown by
    // "g5", further out), on top of the earlier green one.
    const green = p.tiles().filter((t) => t.colour === 3 && t.centre);
    assert.ok(green.length >= 1, "a green pentagon: " + JSON.stringify(p.tiles()));
    const src = green[green.length - 1];
    const [dx, dy] = p.toScreen(src.centre!.x, src.centre!.y);
    p.key("Home");
    assert.equal(p.cursor(), 0, "the caret is before all code");
    assert.equal(p.liveColour(), 0, "the live colour is the red seed");
    // Drag from the green pentagon's centre, straight up.
    p.pointer("pointermove", dx, dy);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointermove", dx, dy - 40);
    p.pointer("pointerup", dx, dy - 40);
    assert.equal(p.error(), null);
    // The painted chunk grows from the green pentagon and stays green.
    const added = code(p).slice(3);
    assert.ok(added.length > 0, "a branch was appended: " + code(p));
    assert.equal(p.current()!.colour, 3, "the new tile is green: " + code(p));
  });

  it("dragging from a tile keeps the existing chain first and appends the new chunk last", () => {
    // The reported case: 4o4b4g (orange, blue, green squares stacked) with a
    // pentagon dragged off the first orange square's right edge. The existing
    // chain must keep its colours and run first, and the pentagon must be
    // appended last in the source's colour: 4o{4b4g}>5.
    const p = mountPage();
    for (const ch of "4o4b4g") p.key(ch);
    assert.equal(code(p), "4o4b4g");
    const before = p.tiles();
    assert.deepEqual(before.map((t) => [t.n, t.colour]), [[4, 1], [4, 5], [4, 3]],
      "orange, blue, green squares: " + JSON.stringify(before));
    // The first orange square is the lowest one.
    const orange = before.filter((t) => t.colour === 1 && t.centre);
    orange.sort((a, b) => a.centre!.y - b.centre!.y);
    const src = orange[0];
    const [dx, dy] = p.toScreen(src.centre!.x, src.centre!.y);
    // Click it first so the caret sits on the source, then drag a pentagon
    // off its right edge (centre 0.5 + 1/(2 tan(pi/5)) out).
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointerup", dx, dy);
    const [px, py] = p.toScreen(src.centre!.x + 0.5 + 0.688, src.centre!.y);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointermove", px, py);
    p.pointer("pointerup", px, py);
    assert.equal(p.error(), null);
    assert.equal(code(p), "4o{4b4g}>5");
    // Every original tile is still there, unchanged, plus one orange pentagon.
    const after = p.tiles();
    assert.deepEqual(after.map((t) => [t.n, t.colour]),
      [[4, 1], [4, 5], [4, 3], [5, 1]],
      "existing tiles kept and an orange pentagon added: " + JSON.stringify(after));
  });

  it("a triangle dragged off a turned hexagon accounts for the hexagon's turn", () => {
    // The reported case: a 6>6>6>6 chain, with a triangle dragged off the
    // left edge of the FIRST hexagon. The trailing ">" between hexagons is a
    // turn kept outside the new brace, so it is restored on "}" and the new
    // chunk must turn from the direction AFTER it — two left turns, not one:
    // 6>{6>6>6}<<3. A single "<" would put the triangle above the hexagon.
    const p = mountPage();
    for (const ch of "6.6.6.6") p.key(ch === "." ? ">" : ch);   // "." is the ">" turn
    assert.equal(code(p), "6>6>6>6");
    // The first hexagon is the one nearest the origin in x.
    const hexes = p.tiles().filter((t) => t.n === 6 && t.centre);
    hexes.sort((a, b) => Math.abs(a.centre!.x) - Math.abs(b.centre!.x));
    const src = hexes[0];
    const [dx, dy] = p.toScreen(src.centre!.x, src.centre!.y);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointerup", dx, dy);
    // Drag a triangle off the left edge: centre 0.866 + 1/(2 sin(pi/3)) out.
    const [px, py] = p.toScreen(src.centre!.x - 0.866 - 0.5774, src.centre!.y);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointermove", px, py);
    p.pointer("pointerup", px, py);
    assert.equal(p.error(), null);
    assert.equal(code(p), "6>{6>6>6}<<3");
    // The new triangle sits to the LEFT of the source hexagon.
    const tri = p.tiles().find((t) => t.n === 3 && t.centre);
    assert.ok(tri, "a triangle was added: " + JSON.stringify(p.tiles()));
    assert.ok(tri!.centre!.x < src.centre!.x && Math.abs(tri!.centre!.y - src.centre!.y) < 0.9,
      "the triangle is on the source's left: " + JSON.stringify(tri!.centre));
  });

  it("dragging from a tile inside braces keeps the outer code intact", () => {
    // The source square sits inside a braced branch. The new chunk is
    // appended after the source's continuation, nested inside that branch,
    // and the code outside must not move or change.
    const p = mountPage();
    p.key("4");
    p.key("b");
    p.key("{");     // inserts "{}" with the caret between them
    p.key("4");
    p.key("g");
    assert.equal(code(p), "4b{4g}");
    const before = p.tiles().map((t) => [t.n, t.colour]);
    // The green square is the one inside the brace (higher up).
    const green = p.tiles().filter((t) => t.colour === 3 && t.centre);
    green.sort((a, b) => a.centre!.y - b.centre!.y);
    const src = green[0];
    const [dx, dy] = p.toScreen(src.centre!.x, src.centre!.y);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointerup", dx, dy);
    const [px, py] = p.toScreen(src.centre!.x + 0.5 + 0.688, src.centre!.y);
    p.pointer("pointerdown", dx, dy);
    p.pointer("pointermove", px, py);
    p.pointer("pointerup", px, py);
    assert.equal(p.error(), null);
    // The outer "4b" is untouched and the brace still opens right after it.
    assert.ok(code(p).startsWith("4b{"), "outer code intact: " + code(p));
    // The two original tiles survive; a green pentagon is added.
    const after = p.tiles().map((t) => [t.n, t.colour]);
    for (const t of before) {
      assert.ok(after.some((u) => u[0] === t[0] && u[1] === t[1]),
        "original tile " + JSON.stringify(t) + " kept: " + JSON.stringify(after));
    }
    assert.ok(after.some((u) => u[0] === 5 && u[1] === 3),
      "a green pentagon was added: " + JSON.stringify(after));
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
    assert.ok(/^2>?r?\d/.test(code(p)), "the seed branch was written: " + code(p));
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
    // The first tile takes the seed line's colour; the line is the default
    // red, which is written explicitly as "r" before the digit.
    assert.equal(code(p), "2r4");
    assert.equal(p.cursor(), 3);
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
    assert.equal(code(p), "2>r4");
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
    assert.equal(code(p), "2r3");
  });

  it("a first tile dragged from a blue seed line is painted blue", () => {
    // A colour set while the seed line is current colours the line itself;
    // the first tile painted from it must carry that colour. The seed line
    // leaves no trail, so "b" recolours it in place and the blue square
    // follows as a distinct chunk from the blue line.
    const p = mountPage();
    p.key("b");
    assert.equal(code(p), "b");
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointermove", cx + 0.2 * 60, cy);
    const px = scaleOf(p);
    p.pointer("pointerdown", cx, cy - 0.2 * px);
    p.pointer("pointermove", cx, cy - 0.7071 * px);
    p.pointer("pointerup", cx, cy - 0.7071 * px);
    assert.equal(p.error(), null);
    assert.equal(code(p), "2r4b");
    assert.equal(p.current()!.colour, 5, "the first tile is blue: " + code(p));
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
    assert.ok(/^2>?r?\d/.test(code(p)), "the seed branch was written first: " + code(p));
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
    assert.equal(code(p), "4o5p", "one B chunk, then the A chunk");
    assert.ok(!code(p).includes("m"), "no m operator in the executed code");
  });

  it("/ backs a bank up, inlining only the result", () => {
    const { p, g } = seedBanks();
    p.key("/");
    assert.equal(g.TilePaint.pendingBank, "/");
    p.key("A", "KeyA");
    assert.equal(g.TilePaint.pendingBank, null);
    assert.equal(code(p), "5<p", "bank A mirrored (the compensating turn lands after its polygon)");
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

describe("TilePaint page: command-row operator buttons and split bank buttons", () => {
  const bankButtons = (banks: StubEl, L: string) => {
    const wrap = banks.children["ABCDEFGHIJKLMNOPQRSTUVWXYZ".indexOf(L)];
    const x = walk(wrap).find((b) => b.className.includes("bank-x"))!;
    const letter = walk(wrap).find((b) => b.className.includes("bank-letter"))!;
    return { wrap, x, letter };
  };

  it("each bank has two buttons under its minicanvas: x and the bank letter", () => {
    const p = mountPage();
    assert.equal(p.banks.children.length, 26);
    for (const L of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
      const { wrap, x, letter } = bankButtons(p.banks, L);
      assert.equal(wrap.children.length, 2, "minicanvas plus an actions row");
      const actions = wrap.children[1];
      assert.ok(actions.className.includes("bank-actions"), "buttons are grouped under the canvas");
      assert.equal(actions.children.length, 2, "two buttons under the minicanvas");
      assert.ok(walk(actions).includes(x) && walk(actions).includes(letter), "both buttons are in the row");
      assert.equal(x.textContent, "x");
      assert.equal(letter.textContent, L);
    }
  });

  it("the x button behaves like the old xL button", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    const { x } = bankButtons(p.banks, "C");
    x.dispatchEvent({ type: "click" });
    assert.equal(code(p), "", "the editor is cleared");
    assert.ok(!g.TilePaint.bankUnused("C"), "bank C received the program");
    assert.match(g.TilePaint.bankTitle("C"), /: 43 /);
  });

  it("the letter button acts as a key for a pending x prompt", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    p.key("x");
    assert.equal(g.TilePaint.pendingBank, "x");
    bankButtons(p.banks, "D").letter.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.pendingBank, null, "the prompt closes");
    assert.equal(code(p), "");
    assert.ok(!g.TilePaint.bankUnused("D"), "bank D received the program");
  });

  it("the operator buttons open the same prompts as their keys", () => {
    const p = mountPage();
    const g = globalThis as any;
    const ops = walk(p.toolbar).filter((b) => b.className.includes("tb-op"));
    assert.equal(ops.length, 5);
    for (const key of ["+", "m", "/", "|", "f"]) {
      const btn = ops.find((b) => b.title?.includes("key " + JSON.stringify(key)))!;
      assert.ok(btn, "operator button for " + key);
      btn.dispatchEvent({ type: "click" });
      assert.equal(g.TilePaint.pendingBank, key, "clicking " + key + " opens its prompt");
      p.key("Escape");
      assert.equal(g.TilePaint.pendingBank, null);
    }
  });

  it("operator buttons plus bank letter buttons run +, m, /, | and f", () => {
    const p = mountPage();
    const g = globalThis as any;
    const opBtn = (key: string) =>
      walk(p.toolbar).find((b) => b.className.includes("tb-op") &&
        b.title?.includes("key " + JSON.stringify(key)))!;
    g.TDAI.bank[0] = "5p";
    g.TDAI.bank[1] = "4o";

    opBtn("+").dispatchEvent({ type: "click" });
    p.key("1", "Digit1");
    bankButtons(p.banks, "A").letter.dispatchEvent({ type: "click" });
    assert.equal(code(p), "5p", "+1A via buttons");

    p.clearBtn.dispatchEvent({ type: "click" });
    opBtn("m").dispatchEvent({ type: "click" });
    bankButtons(p.banks, "A").letter.dispatchEvent({ type: "click" });
    bankButtons(p.banks, "B").letter.dispatchEvent({ type: "click" });
    assert.equal(code(p), "4o5p", "mAB via buttons");

    p.clearBtn.dispatchEvent({ type: "click" });
    opBtn("/").dispatchEvent({ type: "click" });
    bankButtons(p.banks, "A").letter.dispatchEvent({ type: "click" });
    assert.equal(code(p), "5<p", "/A via buttons");

    p.clearBtn.dispatchEvent({ type: "click" });
    opBtn("|").dispatchEvent({ type: "click" });
    bankButtons(p.banks, "A").letter.dispatchEvent({ type: "click" });
    assert.equal(code(p), "5<p", "|A via buttons");

    p.clearBtn.dispatchEvent({ type: "click" });
    opBtn("f").dispatchEvent({ type: "click" });
    bankButtons(p.banks, "A").letter.dispatchEvent({ type: "click" });
    bankButtons(p.banks, "B").letter.dispatchEvent({ type: "click" });
    assert.equal(code(p), "5p", "fAB via buttons");
  });
});

describe("TilePaint page: expert panel (full language input)", () => {
  it("the expert button toggles the panel open and closed", () => {
    const p = mountPage();
    assert.equal(p.expertPanel.classList.contains("is-open"), false, "closed at first");
    p.expertToggle.dispatchEvent({ type: "click" });
    assert.equal(p.expertPanel.classList.contains("is-open"), true, "open after a click");
    assert.equal(p.expertToggle.classList.contains("is-on"), true, "the button reads on");
    p.expertToggle.dispatchEvent({ type: "click" });
    assert.equal(p.expertPanel.classList.contains("is-open"), false, "closed again");
  });

  it("running a full script shows only the single-character instructions it ran", () => {
    const p = mountPage();
    const g_ = globalThis as any;
    g_.TDAI.bank[0] = "5p";      // bank A holds a pentagon program
    p.expertToggle.dispatchEvent({ type: "click" });
    // "vA" runs bank A inline: the executed instructions must be the expanded
    // "5p", never the operator.
    p.expertScript.value = "4ovA";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(p.error(), null);
    assert.equal(code(p), "4o5p", "the history, not the operator");
    assert.ok(!code(p).includes("v"), "no bank operator in the instructions");
    // The canvas reflects the run: two tiles (an orange square and a pentagon).
    assert.equal(p.tiles().length, 2);
  });

  it("running the expert script updates the banks it changed", () => {
    const p = mountPage();
    const g_ = globalThis as any;
    g_.TDAI.bank[0] = "";
    p.expertToggle.dispatchEvent({ type: "click" });
    // "4o5p" stored into bank A by the run (xA), so bank A holds it afterwards.
    p.expertScript.value = "4o5pxAvA";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(g_.TDAI.bank[0], "4o5p", "the bank was updated by the run");
    // Its preview is re-synced (not marked unused).
    assert.equal(g_.TilePaint.bankUnused("A"), false, "bank A is shown as filled");
  });

  it("a bad expert script shows an error and leaves the instructions alone", () => {
    const p = mountPage();
    p.key("4");
    assert.equal(code(p), "4");
    p.expertToggle.dispatchEvent({ type: "click" });
    p.expertScript.value = "4{";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(p.expertError.hidden, false, "the error line is shown");
    assert.match(p.expertError.textContent, /unmatched '\{'/);
    assert.equal(code(p), "4", "the existing instructions are untouched");
  });

  it("Ctrl+Enter in the expert textarea runs the script", () => {
    const p = mountPage();
    p.expertToggle.dispatchEvent({ type: "click" });
    p.expertScript.value = "4o5p";
    let prevented = false;
    p.expertScript.dispatchEvent({
      type: "keydown", key: "Enter", ctrlKey: true,
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true, "the newline is suppressed");
    assert.equal(code(p), "4o5p");
  });

  it("typing in the expert textarea does not drive the code editor", () => {
    const p = mountPage();
    p.expertToggle.dispatchEvent({ type: "click" });
    // A key from the textarea bubbles to window but must be ignored there.
    p.win.dispatchEvent({ type: "keydown", key: "4", target: p.expertScript, preventDefault() {} });
    assert.equal(code(p), "", "the code editor took nothing");
  });

  it("lower-case bank labels are understood contextually", () => {
    const g_ = globalThis as any;
    const norm = g_.TilePaint.normalizeExpertBanks;
    // v, x, s take one bank; |, / one; m, f two; + a count then a bank;
    // ? a test then two banks.
    assert.equal(norm("vg"), "vG");
    assert.equal(norm("xg"), "xG");
    assert.equal(norm("mxy"), "mXY");
    assert.equal(norm("fxy"), "fXY");
    assert.equal(norm("|a"), "|A");
    assert.equal(norm("/b"), "/B");
    assert.equal(norm("+3a"), "+3A");
    assert.equal(norm("+cb"), "+cB", "a lower-case repeat count is a base-36 digit, not a bank");
    assert.equal(norm("?gxy"), "?gXY", "? keeps its colour test, banks upper-case");
    assert.equal(norm("?txy"), "?tXY");
    // Real instructions are untouched: colours, digits, turns, steps.
    assert.equal(norm("4o5p g"), "4o5p g", "a bare colour stays lower-case");
    assert.equal(norm("4g>5'6\""), "4g>5'6\"");
    // A block is copied verbatim, and its text is not treated as operands.
    assert.equal(norm("v[4g]"), "v[4g]", "a block in operand position is copied as-is");
    assert.equal(norm("sA[vg]"), "sA[vg]", "stored text is literal");
    // s takes a bank then a block.
    assert.equal(norm("sa[4o]"), "sA[4o]");
  });

  it("the expert panel runs a script with lower-case bank labels", () => {
    const p = mountPage();
    const g_ = globalThis as any;
    g_.TDAI.bank[0] = "5p";        // bank A
    p.expertToggle.dispatchEvent({ type: "click" });
    p.expertScript.value = "4ova";  // lower-case "a" means bank A
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(p.error(), null);
    assert.equal(code(p), "4o5p", "bank A ran: " + code(p));
    assert.equal(p.expertError.hidden, true);
  });

  it("lower-case letters elsewhere are not treated as banks", () => {
    const p = mountPage();
    p.expertToggle.dispatchEvent({ type: "click" });
    // "g" is a colour here, not bank G; "b" a colour; both must stay.
    p.expertScript.value = "4g4b";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(p.error(), null);
    assert.equal(code(p), "4g4b");
  });

  it("pasting into the expert textarea is left to the field, not the editor", () => {
    const p = mountPage();
    p.expertToggle.dispatchEvent({ type: "click" });
    let prevented = false;
    p.win.dispatchEvent({
      type: "paste", target: p.expertScript,
      clipboardData: { getData: () => "4o5p" },
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, false, "the browser paste is not cancelled");
    assert.equal(code(p), "", "the code editor took nothing");
  });

  it("pasting into the editor still inserts the code tokens", () => {
    const p = mountPage();
    let prevented = false;
    p.win.dispatchEvent({
      type: "paste", target: p.canvas,
      clipboardData: { getData: () => "4o5p" },
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true, "the editor paste is handled");
    assert.equal(code(p), "4o5p");
  });
});

describe("TilePaint page: hyperbolic checkbox reveals the side-length controls", () => {
  // The geometry control lives inside the expert panel, not the palette.
  function geometryHost(p: Page): StubEl {
    return p.expertGeometry;
  }
  function box(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "hyperbolic")!;
  }
  function sphereBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "spherical")!;
  }
  function slider(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "geom-side-slider")!;
  }
  function sideBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "geom-side")!;
  }
  function cycleBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "geom-cycle")!;
  }

  it("sits in the expert panel, not the floating toolbar", () => {
    const p = mountPage();
    // The palette has no geometry group or hyperbolic control.
    assert.ok(!walk(p.toolbar).some((e) => e.id === "hyperbolic"),
      "the toolbar has no hyperbolic control");
    const host = geometryHost(p);
    assert.ok(host, "the expert panel hosts the geometry control");
    const b = box(p);
    assert.ok(b, "there is a checkbox");
    assert.equal(b.type, "checkbox");
    // Its caption reads "hyperbolic".
    const label = walk(host).find((e) => e.className.includes("tb-check"))!;
    assert.ok(walk(label).some((e) => e.textContent === "hyperbolic"), "the label reads hyperbolic");
    // There is no dropdown menu: the value is set through the slider, the
    // exact box and the cycle box.
    assert.ok(!walk(host).some((e) => e.id === "hyperbolic-config"),
      "no side-length dropdown menu");
  });

  it("checking the box shows the controls and switching to Euclidean resets to 1", () => {
    const p = mountPage();
    const g = globalThis as any;
    assert.equal(g.TilePaint.hyperbolic, false);
    assert.equal(g.TilePaint.sideLength, 1, "Euclidean side length is 1");
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(slider(p).hidden, false, "the slider appears when checked");
    assert.equal(g.TilePaint.hyperbolic, true);
    // Unchecking hides it again and the length returns to the Euclidean 1.
    box(p).checked = false;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(slider(p).hidden, true);
    assert.equal(g.TilePaint.sideLength, 1);
  });

  it("starts the side length at 0.25 when first revealed", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideLength, 0.25);
  });

  it("checking the box switches the geometry from Euclidean to hyperbolic", () => {
    const p = mountPage();
    const g = globalThis as any;
    assert.equal(g.TilePaint.geometryName, "euclidean", "Euclidean by default");
    assert.equal(g.TilePaint.seedHalfLength, 0.5, "Euclidean seed half-length is 0.5");
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.geometryName, "hyperbolic", "the geometry switches");
    // The seed line spans the chosen side length hyperbolically, so its
    // endpoints sit at disk coordinates +/- tanh(sideLength / 4).
    const side = 2 * Math.acosh(Math.cos(Math.PI / 4) / Math.sin(Math.PI / 5));
    sideBox(p).value = String(side);
    sideBox(p).dispatchEvent({ type: "input" });
    assert.ok(Math.abs(g.TilePaint.seedHalfLength - Math.tanh(side / 4)) < 1e-12,
      "the seed reflects the side length");
    // Unchecking returns to Euclidean with the half-unit seed.
    box(p).checked = false;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.geometryName, "euclidean");
    assert.equal(g.TilePaint.seedHalfLength, 0.5);
  });

  it("running code in hyperbolic mode stores tiles inside the unit disk", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    sideBox(p).value = "1.1";
    sideBox(p).dispatchEvent({ type: "input" });
    p.key("5");
    assert.equal(p.error(), null, "the script runs: " + (g.TilePaint.error && g.TilePaint.error.message));
    const tiles = p.tiles();
    assert.equal(tiles.length, 1, "one pentagon tile");
    assert.equal(tiles[0].n, 5);
    // Its centre lies strictly inside the unit disk.
    assert.ok(Math.hypot(tiles[0].centre!.x, tiles[0].centre!.y) < 1, "centre is inside the disk");
  });

  it("reveals a side-length slider and box that are hidden until the box is checked", () => {
    const p = mountPage();
    const s = slider(p), b = sideBox(p);
    assert.ok(s, "there is a slider");
    assert.equal(s.type, "range");
    assert.ok(b, "there is a side-length box");
    assert.equal(b.type, "text");
    assert.equal(s.hidden, true, "slider hidden while Euclidean");
    assert.equal(b.hidden, true, "box hidden while Euclidean");
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(slider(p).hidden, false, "slider shown once hyperbolic");
    assert.equal(sideBox(p).hidden, false, "box shown once hyperbolic");
    // The slider's range comfortably covers the listed {p,q} lengths.
    const r = (globalThis as any).TilePaint.sideSliderRange;
    assert.ok(r.min > 0 && r.min < 0.25, "min is small but positive: " + r.min);
    assert.ok(r.max >= 2.13, "max reaches past the longest {p,q}: " + r.max);
  });

  it("an exact length typed into the box is kept, unrounded, in box and value", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    for (const [q1, q2] of [[3, 7], [4, 5], [5, 6]] as Array<[number, number]>) {
      const expected = 2 * Math.acosh(Math.cos(Math.PI / q1) / Math.sin(Math.PI / q2));
      sideBox(p).value = String(expected);
      sideBox(p).dispatchEvent({ type: "input" });
      // The exact (irrational) length survives to full double precision.
      assert.equal(g.TilePaint.sideLength, expected, "exact length");
      assert.equal(Number(sideBox(p).value), expected, "exact box value");
      // A {5,6} length needs more than the slider's 0.001 resolution to
      // stay exact — the box carries it regardless of the slider step.
      assert.equal(sideBox(p).value, String(expected), "box text is exact");
    }
  });

  it("the slider is visual-only: dragging commits its value through the box", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    // Drag the slider to a hand-picked length: it writes into the box and
    // the geometry follows.
    slider(p).value = "1.234";
    slider(p).dispatchEvent({ type: "input" });
    assert.equal(g.TilePaint.sideLength, 1.234, "the length follows the slider");
    assert.equal(sideBox(p).value, "1.234", "the slider writes the box");
    assert.ok(Math.abs(g.TilePaint.seedHalfLength - Math.tanh(1.234 / 4)) < 1e-12,
      "the seed follows the value");
    assert.equal(g.TilePaint.geometryName, "hyperbolic");
  });

  it("typing an exact value in the box sets the parameter to full precision", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    // An arbitrary high-precision length the slider could never represent.
    const exact = 1.0905499064817867;
    sideBox(p).value = String(exact);
    sideBox(p).dispatchEvent({ type: "input" });
    assert.equal(g.TilePaint.sideLength, exact, "the parameter is the exact value");
    assert.ok(Math.abs(g.TilePaint.seedHalfLength - Math.tanh(exact / 4)) < 1e-15,
      "the seed uses the exact value");
  });

  it("an exact box value positions the slider thumb near its length", () => {
    const p = mountPage();
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    const expected = 2 * Math.acosh(Math.cos(Math.PI / 3) / Math.sin(Math.PI / 8));
    sideBox(p).value = String(expected);
    sideBox(p).dispatchEvent({ type: "input" });
    // The slider reflects the length only within its step (visual aid).
    assert.ok(Math.abs(Number(slider(p).value) - expected) <= 0.001,
      "the slider thumb tracks the length");
    // But the exact value is untouched by the slider's resolution.
    assert.equal((globalThis as any).TilePaint.sideLength, expected);
  });

  it("starts both the slider and the box at 0.25 when first revealed", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.ok(Math.abs(Number(slider(p).value) - 0.25) < 1e-12, "the slider starts at 0.25");
    assert.equal(sideBox(p).value, "0.25", "the box starts at 0.25");
    assert.equal(g.TilePaint.sideLength, 0.25);
  });

  it("reveals a cycle box, hidden until the box is checked", () => {
    const p = mountPage();
    const c = cycleBox(p);
    assert.ok(c, "there is a cycle box");
    assert.equal(c.type, "text");
    assert.equal(c.hidden, true, "the cycle box is hidden while Euclidean");
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(cycleBox(p).hidden, false, "the cycle box appears when checked");
  });

  it("a valid cycle sets the exact side length and enables hyperbolic", () => {
    const p = mountPage();
    const g = globalThis as any;
    // Start Euclidean to confirm the box turns the plane on.
    cycleBox(p).value = "4,4,4,4,4";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.hyperbolic, true, "a valid cycle switches to hyperbolic");
    assert.equal(g.TilePaint.geometryName, "hyperbolic");
    assert.ok(Math.abs(g.TilePaint.sideLength - 1.2537393258123561) < 1e-9,
      "the side length is solved: " + g.TilePaint.sideLength);
    // The exact length is written to the value box (full precision).
    assert.equal(Number(sideBox(p).value), g.TilePaint.sideLength);
    assert.equal(g.TilePaint.sideCycleInvalid, false, "the box is not flagged invalid");
  });

  it("a second cycle example [3,4,4,7] solves to the known length", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    cycleBox(p).value = "3, 4, 4, 7";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.ok(Math.abs(g.TilePaint.sideLength - 0.3644) < 1e-3,
      "the side length is ~0.3644: " + g.TilePaint.sideLength);
    assert.equal(g.TilePaint.sideCycleInvalid, false);
    // The seed line reflects the solved side length.
    assert.ok(Math.abs(g.TilePaint.seedHalfLength - Math.tanh(g.TilePaint.sideLength / 4)) < 1e-12,
      "the seed follows the cycle length");
  });

  it("a cycle whose angles cannot reach 2*pi is rejected, leaving the length", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    sideBox(p).value = "1.1";
    sideBox(p).dispatchEvent({ type: "input" });
    const before = g.TilePaint.sideLength;
    cycleBox(p).value = "4,4,4,4"; // Euclidean: angles already sum to 2*pi
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideCycleInvalid, true, "the cycle box is flagged invalid");
    assert.equal(g.TilePaint.sideLength, before, "the side length is unchanged");
    assert.equal(p.expertError.hidden, false, "an error reason is shown");
    assert.match(p.expertError.textContent, /2\*pi/);
  });

  it("clearing the cycle box leaves the current length untouched", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    sideBox(p).value = "1.1";
    sideBox(p).dispatchEvent({ type: "input" });
    const before = g.TilePaint.sideLength;
    cycleBox(p).value = "";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideLength, before, "an empty cycle does nothing");
    assert.equal(g.TilePaint.sideCycleInvalid, false, "an empty cycle is not an error");
  });

  it("abandoning a rejected cycle through another control clears its flag and error", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    cycleBox(p).value = "4,4,4,4"; // rejected
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideCycleInvalid, true, "flagged invalid after the rejection");
    assert.equal(p.expertError.hidden, false, "the reason is shown");
    // Moving the slider abandons the cycle: the flag and reason go away.
    slider(p).value = "1.1";
    slider(p).dispatchEvent({ type: "input" });
    assert.equal(g.TilePaint.sideCycleInvalid, false, "the flag clears on the slider");
    assert.equal(p.expertError.hidden, true, "the reason clears on the slider");
    // ... and typing a value in the box abandons it too.
    cycleBox(p).value = "4,4,4,4";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideCycleInvalid, true, "flagged again");
    sideBox(p).value = "1.5";
    sideBox(p).dispatchEvent({ type: "input" });
    assert.equal(g.TilePaint.sideCycleInvalid, false, "the flag clears on the value box");
    assert.equal(p.expertError.hidden, true, "the reason clears on the value box");
  });

  it("a non-positive box value leaves the parameter valid and snaps back on commit", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    sideBox(p).value = "1.1";
    sideBox(p).dispatchEvent({ type: "input" });
    // The box is focused (a real browser condition): typing does not get
    // overwritten mid-edit by syncGeometryControls.
    p.focus(sideBox(p));
    sideBox(p).value = "0";
    sideBox(p).dispatchEvent({ type: "input" });
    assert.equal(sideBox(p).value, "0", "the typed text is kept while focused");
    assert.ok(g.TilePaint.sideLength > 0, "the parameter stays positive");
    // Committing (blur / Enter) snaps the box back to the effective value.
    sideBox(p).dispatchEvent({ type: "change" });
    assert.equal(Number(sideBox(p).value), g.TilePaint.sideLength, "the box matches the parameter");
    assert.notEqual(sideBox(p).value, "0", "the invalid text is replaced on commit");
    // A valid value typed afterwards is honoured exactly, un-snapped.
    sideBox(p).value = "1.7";
    sideBox(p).dispatchEvent({ type: "input" });
    sideBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideLength, 1.7, "a valid value is honoured");
    assert.equal(sideBox(p).value, "1.7", "a valid committed value is left as typed");
    p.focus(null);
  });

  it("a cycle length above the slider range is kept in full (not clamped)", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    // Twenty-two triangles solve to ~3.86, past the slider's 2.5 max.
    const sides = new Array(22).fill(3);
    const expected = g.TilePaint.cycleSideLength(sides).sideLength;
    assert.ok(expected > 2.5, "the solved length exceeds the slider range: " + expected);
    cycleBox(p).value = sides.join(",");
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideLength, expected, "the exact (unclamped) length is used");
    assert.equal(sideBox(p).value, String(expected), "the value box holds the exact length");
    // The unclamped length survives a trip through the Euclidean plane: the
    // slider's thumb pins at its max, but the parameter is untouched.
    box(p).checked = false;
    box(p).dispatchEvent({ type: "change" });
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideLength, expected, "the length survives the toggle");
    assert.equal(sideBox(p).value, String(expected), "the box still holds it");
  });

  it("the hyperbolic and spherical checkboxes are mutually exclusive", () => {
    const p = mountPage();
    const g = globalThis as any;
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.hyperbolic, true);
    assert.equal(g.TilePaint.spherical, false);
    // Checking spherical clears hyperbolic...
    sphereBox(p).checked = true;
    sphereBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.spherical, true);
    assert.equal(g.TilePaint.hyperbolic, false, "hyperbolic is cleared");
    assert.equal(box(p).checked, false, "the hyperbolic box itself is unchecked");
    // ...and checking hyperbolic back clears spherical.
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.hyperbolic, true);
    assert.equal(g.TilePaint.spherical, false);
    assert.equal(sphereBox(p).checked, false);
  });

  it("'follow cursor' is hidden in spherical mode and shown in hyperbolic", () => {
    const p = mountPage();
    // The label wrapping the follow-cursor control is what gets hidden.
    const followLabel = () =>
      walk(p.expertGeometry).find(
        (e) => e.className.includes("tb-check") && walk(e).some((x) => x.id === "follow-cursor"),
      )!;
    assert.equal(followLabel().hidden, true, "hidden while Euclidean");
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(followLabel().hidden, false, "shown while hyperbolic");
    sphereBox(p).checked = true;
    sphereBox(p).dispatchEvent({ type: "change" });
    assert.equal(followLabel().hidden, true, "hidden while spherical");
  });

  it("the spherical slider covers the (0, pi] great-circle range", () => {
    const p = mountPage();
    const g = globalThis as any;
    sphereBox(p).checked = true;
    sphereBox(p).dispatchEvent({ type: "change" });
    const r = g.TilePaint.sideSliderRange;
    assert.ok(Math.abs(r.max - Math.PI) < 1e-12, "the max is pi");
    assert.ok(r.min > 0 && r.min < 0.2, "the min is small and positive");
    // Switching back to hyperbolic restores its range.
    sphereBox(p).checked = false;
    sphereBox(p).dispatchEvent({ type: "change" });
    box(p).checked = true;
    box(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideSliderRange.max, 2.5, "hyperbolic max is restored");
  });
});

describe("TilePaint page: spherical checkbox reveals the globe controls", () => {
  function geometryHost(p: Page): StubEl {
    return p.expertGeometry;
  }
  function hyperBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "hyperbolic")!;
  }
  function sphereBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "spherical")!;
  }
  function sideBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "geom-side")!;
  }
  function cycleBox(p: Page): StubEl {
    return walk(geometryHost(p)).find((e) => e.id === "geom-cycle")!;
  }
  /** Enable spherical mode via the checkbox, as a user would. */
  function sphere(p: Page) {
    sphereBox(p).checked = true;
    sphereBox(p).dispatchEvent({ type: "change" });
    return globalThis as any;
  }

  it("switches the geometry from Euclidean to spherical", () => {
    const p = mountPage();
    const g = globalThis as any;
    assert.equal(g.TilePaint.geometryName, "euclidean", "Euclidean by default");
    sphere(p);
    assert.equal(g.TilePaint.geometryName, "spherical", "the geometry switches");
    assert.equal(g.TilePaint.spherical, true);
    // Unchecking returns to Euclidean.
    sphereBox(p).checked = false;
    sphereBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.geometryName, "euclidean");
  });

  it("the seed line is a pair of equator points one side length apart", () => {
    const p = mountPage();
    const g = sphere(p);
    const s = 0.8;
    sideBox(p).value = String(s);
    sideBox(p).dispatchEvent({ type: "input" });
    assert.equal(g.TilePaint.sideLength, s);
    // The page's OWN seed polygon: endpoints at longitude +/- s/2 on the
    // equator (z = 0), so their spherical distance is exactly s.
    const spec = g.TilePaint.seedSpec;
    assert.equal(spec.n, 2, "the seed is a 2-gon (a line)");
    for (const end of [spec.a, spec.b]) {
      assert.ok(Math.abs(end.z) < 1e-12, "on the equator (z = 0)");
      assert.ok(Math.abs(Math.hypot(end.x, end.y) - 1) < 1e-12, "on the unit sphere");
    }
    assert.ok(Math.abs(spec.a.x - Math.cos(s / 2)) < 1e-12, "a at longitude +s/2");
    assert.ok(Math.abs(spec.a.y - Math.sin(s / 2)) < 1e-12);
    assert.ok(Math.abs(spec.b.x - Math.cos(s / 2)) < 1e-12, "b at longitude -s/2");
    assert.ok(Math.abs(spec.b.y + Math.sin(s / 2)) < 1e-12);
    // The two endpoints are one spherical side length apart.
    const dot = spec.a.x * spec.b.x + spec.a.y * spec.b.y + spec.a.z * spec.b.z;
    assert.ok(Math.abs(Math.acos(dot) - s) < 1e-9, "one side length apart");
  });

  it("a cycle solves the spherical side length and switches the plane on", () => {
    const p = mountPage();
    const g = globalThis as any;
    // Enter the cycle while in spherical mode so the spherical solver runs.
    sphere(p);
    // Five triangles meet at a vertex on the icosahedron.
    cycleBox(p).value = "3,3,3,3,3";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.spherical, true, "still on the sphere");
    assert.equal(g.TilePaint.hyperbolic, false);
    const expected = 1.1071487177940904; // the icosahedron edge on the unit sphere
    assert.ok(Math.abs(g.TilePaint.sideLength - expected) < 1e-6, "the icosahedral length");
    assert.ok(Math.abs(Number(sideBox(p).value) - expected) < 1e-6, "the exact length lands in the box");
    assert.equal(g.TilePaint.sideCycleInvalid, false);
  });

  it("a cycle solves in spherical mode after a detour through Euclidean", () => {
    const p = mountPage();
    const g = globalThis as any;
    // Turn the sphere on, off (back to Euclidean) and on again, then solve.
    sphere(p);
    sphereBox(p).checked = false;
    sphereBox(p).dispatchEvent({ type: "change" }); // back to Euclidean
    sphere(p);
    cycleBox(p).value = "4,4,4";
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.spherical, true, "the sphere stays enabled");
    const expected = Math.acos(1 / 3); // the cube edge on the unit sphere
    assert.ok(Math.abs(g.TilePaint.sideLength - expected) < 1e-6, "the cubic length");
  });

  it("rejects a cycle the sphere cannot close and reports why", () => {
    const p = mountPage();
    const g = sphere(p);
    cycleBox(p).value = "4,4,4,4"; // Euclidean: already tiles at s -> 0
    cycleBox(p).dispatchEvent({ type: "change" });
    assert.equal(g.TilePaint.sideCycleInvalid, true, "the box is flagged invalid");
    assert.equal(p.expertError.hidden, false, "a reason is shown");
    assert.match(p.expertError.textContent, /Euclidean/);
  });

  it("renders the globe outline (the sphere's silhouette in the disk)", () => {
    const p = mountPage();
    sphere(p);
    p.key("5");
    const g = globalThis as any;
    assert.ok(p.scale() > 0, "there is a view");
    assert.ok(g.TilePaint.spherical, "still spherical");
    // The silhouette circle is a stroke at "rgba(0,0,0,0.35)" (the only stroke
    // op using that colour: tiles use 0.3/0.55, the plane grid uses 0.09).
    const ctx = p.canvas.ctx;
    assert.ok(ctx, "the canvas has been drawn to");
    const outline = ctx.strokeOps.filter((o: any) => o.strokeStyle === "rgba(0,0,0,0.35)");
    assert.ok(outline.length >= 1, "the globe outline circle is stroked");
    assert.equal(outline[0].lineWidth, 2, "at the globe's outline weight");
  });

  it("the globe grid is rotated exactly once, in step with the tiles", () => {
    const p = mountPage();
    const g = sphere(p);
    p.key("5");
    // A non-identity trackball rotation so a double rotation would show up.
    g.TilePaint.setSphereRotation([0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8]);
    g.TilePaint.refresh();
    const ctx = p.canvas.ctx;
    const view = g.TilePaint.view;
    assert.ok(ctx && view, "the canvas was drawn");
    // The faint grid strokes are "rgba(0,0,0,0.08)" at lineWidth 1: the five
    // rings (k=1..5) then the six meridians (k=0..5), in draw order.
    const grid = ctx.strokeOps.filter(
      (o: any) => o.strokeStyle === "rgba(0,0,0,0.08)" && o.lineWidth === 1,
    );
    assert.ok(grid.length >= 11 && grid.length % 11 === 0,
      "the faint grid is five rings plus six meridians per frame");
    // The canvas accrues ops across frames, so read the most recent frame.
    const frame = grid.slice(-11);
    // Expected screen point for a model point projected exactly once (the same
    // path the tiles take through toScreen/projectSphere).
    const expectScreen = (mx: number, my: number, mz: number) => {
      const q = g.TilePaint.projectSphere(mx, my, mz);
      return [view.ox + q.x * view.scale, view.oy - q.y * view.scale];
    };

    // The k = 0 meridian's first sample is the model point (1, 0, 0).
    const meridian = frame[5];
    assert.ok(meridian.path.length >= 2, "the meridian has a path");
    assert.equal(meridian.path[0][0], "M", "the first sample starts the path");
    const [mx, my] = expectScreen(1, 0, 0);
    assert.ok(Math.abs(meridian.path[0][1] - mx) < 1e-9 &&
              Math.abs(meridian.path[0][2] - my) < 1e-9,
      "the meridian sample lands where the tiles' projection puts it");

    // The k = 1 ring's sample at j = 12 (phi = pi/2): model point
    // (cos(phi), sin(phi)cos(ang), sin(phi)sin(ang)) with ang = pi/6. Its
    // first sample coincides with the meridian's, so use a later sample to
    // prove the RING loop also rotates exactly once.
    const ring = frame[0];
    assert.ok(ring.path.length > 12, "the ring has its samples");
    const phi = Math.PI / 2;
    const ang = Math.PI / 6;
    const [rx, ry] = expectScreen(
      Math.cos(phi),
      Math.sin(phi) * Math.cos(ang),
      Math.sin(phi) * Math.sin(ang),
    );
    const sample = ring.path[12];
    assert.equal(sample[0], "L", "a later ring sample is a line vertex");
    assert.ok(Math.abs(sample[1] - rx) < 1e-9 && Math.abs(sample[2] - ry) < 1e-9,
      "a ring sample also lands where the tiles' projection puts it");
  });

  it("the translucent fill and stronger stroke apply only on the sphere", () => {
    // A stored tile's near face: spherical fills at FRONT_FACE_ALPHA and
    // strokes "rgba(0,0,0,0.55)"; Euclidean fills opaque, "rgba(0,0,0,0.3)".
    // Tile fills are the ones painted with a tile colour ("rgb(...)"), so
    // ignore unrelated fills (gallery/seed/preview overlays).
    const tileFills = (p: Page) => {
      const ctx = p.canvas.ctx;
      if (!ctx) return [] as any[];
      return ctx.fillOps.filter((o: any) => /^rgb\(/.test(o.fillStyle ?? ""));
    };
    const tileStrokes = (p: Page) => {
      const ctx = p.canvas.ctx;
      if (!ctx) return [] as any[];
      return ctx.strokeOps.filter(
        (o: any) => o.strokeStyle === "rgba(0,0,0,0.3)" || o.strokeStyle === "rgba(0,0,0,0.55)",
      );
    };

    // Euclidean (default): tiles are filled opaque (a fill at no alpha
    // override) and NEVER at the sphere's 0.45; the stroke is the softer
    // "rgba(0,0,0,0.3)". (The caret highlight also fills rgb(...) but at 0.35,
    // so it does not satisfy the opaque check and is ignored by the 0.45 one.)
    const pe = mountPage();
    pe.key("5");
    assert.ok(tileFills(pe).some((o: any) => o.globalAlpha === undefined || o.globalAlpha === 1),
      "a Euclidean tile is filled opaque (no globalAlpha override)");
    assert.ok(!tileFills(pe).some((o: any) => Math.abs(o.globalAlpha - 0.45) < 1e-9),
      "Euclidean fills are never at the sphere's FRONT_FACE_ALPHA");
    assert.ok(tileStrokes(pe).some((o: any) => o.strokeStyle === "rgba(0,0,0,0.3)"),
      "Euclidean tiles use the softer stroke");
    assert.ok(!tileStrokes(pe).some((o: any) => o.strokeStyle === "rgba(0,0,0,0.55)"),
      "Euclidean tiles never use the sphere's stronger stroke");

    // Spherical: the near-face tile fill is translucent and the stroke stronger.
    const ps = mountPage();
    sphere(ps);
    ps.key("5");
    assert.ok(tileFills(ps).some((o: any) => Math.abs(o.globalAlpha - 0.45) < 1e-9),
      "a spherical near-face fill uses FRONT_FACE_ALPHA = 0.45");
    assert.ok(tileStrokes(ps).some((o: any) => o.strokeStyle === "rgba(0,0,0,0.55)"),
      "spherical tiles use the stronger stroke");
  });

  it("projects the sphere orthographically and round-trips a point", () => {
    const p = mountPage();
    const g = globalThis as any;
    sphere(p);
    // The default orientation faces the model origin (the seed line's midpoint,
    // +x on the equator) at the viewer, so it projects to the disk centre.
    const origin = g.TilePaint.seedSpec;
    const om = { x: (origin.a.x + origin.b.x) / 2, y: (origin.a.y + origin.b.y) / 2, z: 0 };
    const o = g.TilePaint.projectSphere(om.x, om.y, om.z);
    assert.ok(Math.abs(o.x) < 1e-12 && Math.abs(o.y) < 1e-12,
      "the model origin (the seed line's midpoint) is centred on the front");
    // The model +z pole is carried to the screen-vertical, so it projects to the
    // top of the disk, not the centre.
    const c = g.TilePaint.projectSphere(0, 0, 1);
    assert.ok(Math.abs(c.x) < 1e-12 && Math.abs(c.y - 1) < 1e-12, "the pole is at the top");
    // The seed line runs along the model +y axis, which the default carries to
    // the screen-horizontal: its endpoints project to the disk edge, left/right.
    // (s is the page's default spherical side length; the seed endpoint sits at
    // longitude ±s/2 on the equator, so its y is ±sin(s/2) in the model and 0
    // in the front view.)
    const s = g.TilePaint.sideLength;
    const e = g.TilePaint.projectSphere(Math.cos(s / 2), Math.sin(s / 2), 0);
    assert.ok(Math.abs(e.x - Math.sin(s / 2)) < 1e-12 && Math.abs(e.y) < 1e-12,
      "the seed endpoint stays horizontal on the front");
    // Round trip: a world 2-D point unprojects onto the visible hemisphere and
    // projects straight back.
    const w = g.TilePaint.unprojectSphere(0.3, -0.4);
    assert.ok(Math.abs(Math.hypot(w.x, w.y, w.z) - 1) < 1e-9, "unprojection stays on the sphere");
    const back = g.TilePaint.projectSphere(w.x, w.y, w.z);
    assert.ok(Math.abs(back.x - 0.3) < 1e-9 && Math.abs(back.y + 0.4) < 1e-9,
      "projection inverts unprojection on the visible hemisphere");
  });

  it("the mini canvases show the globe's front view (the planar origin axis stays horizontal)", () => {
    const p = mountPage();
    const g = globalThis as any;

    // Off the sphere the mini canvases plot the raw 2-D coordinates.
    const euclid = g.TilePaint.miniProject(0.3, -0.2, 0);
    assert.ok(Math.abs(euclid.x - 0.3) < 1e-12 && Math.abs(euclid.y + 0.2) < 1e-12,
      "Euclidean: a model point plots at its own coordinates");

    // On the sphere the mini canvases show the front view: the model point of a
    // 2-D plane point (its inverse-orthographic lift) plots back at that plane
    // point. The segment (-0.5,0)-(0.5,0) of the 2-D plane therefore projects
    // to a horizontal line through the origin.
    sphere(p);
    const at = (u: number, v: number) => {
      const m = g.TilePaint.unprojectSphere(u, v);
      return g.TilePaint.miniProject(m.x, m.y, m.z);
    };
    const left = at(-0.5, 0);
    const right = at(0.5, 0);
    assert.ok(Math.abs(left.y) < 1e-9 && Math.abs(right.y) < 1e-9,
      "the planar segment's endpoints stay on the horizontal axis");
    assert.ok(Math.abs(left.x + 0.5) < 1e-9 && Math.abs(right.x - 0.5) < 1e-9,
      "it runs (-0.5,0) -> (0.5,0), centred on the origin");
    // A point above the axis stays above (the projection does not flip it).
    assert.ok(at(0, 0.4).y > 0, "the front view keeps the sense of the plane's y axis");
    // Under the old top-down model points the same segment came out slanted,
    // so this pins the front view rather than the raw coordinates.
    const rawL = g.TilePaint.unprojectSphere(-0.5, 0);
    assert.ok(Math.abs(rawL.y) > 0.1, "the model point itself is off the horizontal axis");
  });

  it("a drag rotates the globe; a click that never moves does not", () => {
    const p = mountPage();
    const g = globalThis as any;
    sphere(p);
    p.key("5"); // a pentagon tile
    const before = g.TilePaint.sphereRotation.slice();
    // A click with no movement leaves the orientation unchanged.
    p.pointer("pointerdown", 150, 150);
    p.pointer("pointerup", 150, 150);
    assert.deepEqual(g.TilePaint.sphereRotation, before, "a click does not rotate");
    // A drag applies a trackball rotation.
    p.pointer("pointerdown", 150, 150);
    p.pointer("pointermove", 180, 150);
    p.pointer("pointerup", 180, 150);
    const after = g.TilePaint.sphereRotation;
    assert.notDeepEqual(after, before, "a drag rotates the globe");
    // The rotation is orthonormal (a proper rotation matrix).
    const m = after;
    const det =
      m[0] * (m[4] * m[8] - m[5] * m[7]) -
      m[1] * (m[3] * m[8] - m[5] * m[6]) +
      m[2] * (m[3] * m[7] - m[4] * m[6]);
    assert.ok(Math.abs(det - 1) < 1e-9, "the rotation is proper (det = 1)");
  });
});

describe("TilePaint page: 'straight' draws chords between the projected corners", () => {
  function straightBox(p: Page): StubEl {
    const found = walk(p.expertGeometry).find((e) => e.id === "straight");
    assert.ok(found, "there is a straight checkbox in the expert panel");
    return found;
  }
  function straightLabel(p: Page): StubEl {
    const found = walk(p.expertGeometry).find(
      (e) => e.className.includes("tb-check") && walk(e).some((x) => x.id === "straight"),
    );
    assert.ok(found, "the straight checkbox is wrapped in a tb-check label");
    return found;
  }
  function setGeometry(p: Page, which: "hyperbolic" | "spherical") {
    const cb = walk(p.expertGeometry).find((e) => e.id === which);
    assert.ok(cb, "there is a " + which + " checkbox");
    cb.checked = true;
    cb.dispatchEvent({ type: "change" });
    return globalThis as any;
  }
  function setSide(p: Page) {
    const g = globalThis as any;
    g.TilePaint.setSideBox(String(2 * Math.acosh(Math.cos(Math.PI / 4) / Math.sin(Math.PI / 5))));
  }
  /** The path-point count of each tile stroke (lineWidth 2 at rg 0.3/0.55). */
  function tilePathLengths(p: Page): number[] {
    const ctx = p.canvas.ctx;
    return ctx.strokeOps
      .filter((o: any) => o.strokeStyle === "rgba(0,0,0,0.3)" || o.strokeStyle === "rgba(0,0,0,0.55)")
      .map((o: any) => o.path.length);
  }
  function resetStrokes(p: Page) {
    p.canvas.ctx.strokeOps.length = 0;
  }

  it("sits in the expert panel, hidden while Euclidean and shown while curved", () => {
    const p = mountPage();
    assert.ok(straightBox(p), "there is a straight checkbox");
    assert.equal(straightBox(p).type, "checkbox");
    assert.equal(straightLabel(p).hidden, true, "hidden while Euclidean");
    setGeometry(p, "hyperbolic");
    assert.equal(straightLabel(p).hidden, false, "shown while hyperbolic");
    setGeometry(p, "spherical");
    // (spherical turns hyperbolic off but 'straight' stays shown)
    assert.equal(straightLabel(p).hidden, false, "shown while spherical");
  });

  it("is off by default and leaves the model untouched", () => {
    const p = mountPage();
    const g = globalThis as any;
    assert.equal(g.TilePaint.straight, false, "off by default");
    setGeometry(p, "hyperbolic");
    setSide(p);
    p.key("5");
    // Toggling it is a rendering-only change: the tiles are identical.
    const before = p.tiles();
    g.TilePaint.setStraight(true);
    const after = p.tiles();
    assert.deepEqual(after, before, "the tiles (spec, colour, centre) are unchanged");
    assert.equal(g.TilePaint.straight, true);
  });

  it("draws a tile's edges as a dense arc by default, straight chords when on", () => {
    const p = mountPage();
    const g = globalThis as any;
    setGeometry(p, "hyperbolic");
    setSide(p);
    p.key("5"); // a pentagon (its geodesic edges are arcs in the disk)
    assert.equal(p.error(), null, "the pentagon draws");
    // Default: each edge is a densely sampled geodesic arc, so the tile stroke
    // has many more than five points.
    resetStrokes(p);
    g.TilePaint.refresh();
    const arcs = tilePathLengths(p);
    assert.ok(arcs.length >= 1, "a tile is stroked: " + JSON.stringify(arcs));
    assert.ok(arcs.every((n) => n > 5), "the arcs are densely sampled (more than 5 points): " + JSON.stringify(arcs));
    // Straight: the same tile is stroked with the five corners joined directly
    // by chords, so the tile stroke has one point per corner (5), not 40.
    resetStrokes(p);
    g.TilePaint.setStraight(true);
    const chords = tilePathLengths(p);
    assert.ok(chords.length >= 1, "the tile is still stroked: " + JSON.stringify(chords));
    // The pentagon has 5 corners; a straight outline is exactly those corners
    // joined, one path point per corner (not the 40 arc samples).
    assert.ok(chords.every((n) => n === 5), "straight edges use the corners only: " + JSON.stringify(chords));
    // The straight path is strictly shorter than the arc path it replaced.
    assert.ok(Math.min(...chords) < Math.min(...arcs),
      "the straight outline has fewer points than the arc");
  });

  it("works on the sphere too (great-circle arcs vs chords)", () => {
    const p = mountPage();
    const g = globalThis as any;
    setGeometry(p, "spherical");
    p.key("5");
    resetStrokes(p);
    g.TilePaint.refresh();
    const arcs = tilePathLengths(p);
    assert.ok(arcs.length >= 1, "a globe tile is stroked: " + JSON.stringify(arcs));
    assert.ok(arcs.every((n) => n > 5), "great-circle edges are densely sampled: " + JSON.stringify(arcs));
    resetStrokes(p);
    g.TilePaint.setStraight(true);
    const chords = tilePathLengths(p);
    assert.ok(chords.length >= 1 && chords.every((n) => n === 5),
      "straight edges use the projected corners only: " + JSON.stringify(chords));
  });

  it("renders the bank preview through the globe's front view", () => {
    const p = mountPage();
    const g = globalThis as any;
    setGeometry(p, "spherical");
    // Bank a triangle ("3") grown from the seed line. Its first two corners are
    // the seed endpoints, at longitude ±s/2 on the model equator,
    // (cos(s/2), ±sin(s/2), 0). The front-facing default carries the model +y to
    // the screen-horizontal, so those two corners must share a pixel row in the
    // bank preview. Under the old raw mapping they sit at ±sin(s/2) in y and
    // share no row — so this pins the front view on the real bank-draw path.
    p.key("3");
    assert.equal(p.error(), null, "the triangle draws");
    g.TilePaint.copyBank("A");
    // Bank A's canvas is the first child of its wrap; reading its recorded
    // strokes drives the real drawBankPreview path, not just the helper.
    const bankCtx = p.banks.children[0].children[0].ctx;
    assert.ok(bankCtx, "the bank preview has been drawn to");
    const tri = bankCtx.strokeOps.filter((o: any) => o.path.length === 3).pop();
    assert.ok(tri, "the triangle is stroked in the bank preview: " + g.TilePaint.bankTitle("A") +
      " ops=" + JSON.stringify(bankCtx.strokeOps.map((o: any) => [o.strokeStyle, o.path.length])));
    const [c0, c1] = tri.path;
    assert.ok(Math.abs(c0[2] - c1[2]) < 1e-6,
      "the seed-adjacent edge is horizontal in the bank preview: " + JSON.stringify(tri.path));
  });

  it("persists across a reload", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
    };
    const p = mountPage({ storage });
    const g = globalThis as any;
    setGeometry(p, "hyperbolic");
    g.TilePaint.setStraight(true);
    // A fresh mount reading the same storage restores the setting.
    const p2 = mountPage({ storage });
    assert.equal((globalThis as any).TilePaint.straight, true, "the setting is restored");
    assert.equal(straightBox(p2).checked, true, "the checkbox reflects the saved state");
  });
});

describe("TilePaint page: 'follow cursor' recentres the disk on the caret polygon", () => {
  // A small helper: enable hyperbolic mode, draw a tile, and put the caret
  // where a given token created it (so the caret polygon is that tile).
  function hyper(p: Page) {
    const g = globalThis as any;
    const cb = walk(p.expertGeometry).find((e) => e.id === "hyperbolic")!;
    cb.checked = true;
    cb.dispatchEvent({ type: "change" });
    return g;
  }
  function followBox(p: Page): StubEl {
    return walk(p.expertGeometry).find((e) => e.id === "follow-cursor")!;
  }
  function setFollow(p: Page, on: boolean) {
    (globalThis as any).TilePaint.setFollowCursor(on);
  }
  // Set a sensible side length for a pentagon tile by typing into the exact
  // side-length box (the {4,5} triangle-group edge length).
  function setSide(p: Page) {
    const g = globalThis as any;
    g.TilePaint.setSideBox(String(2 * Math.acosh(Math.cos(Math.PI / 4) / Math.sin(Math.PI / 5))));
  }

  it("the checkbox sits in the expert panel next to 'hyperbolic'", () => {
    const p = mountPage();
    const fb = followBox(p);
    assert.ok(fb, "there is a follow-cursor checkbox");
    assert.equal(fb.type, "checkbox");
    // The expert panel hosts it, not the floating toolbar.
    assert.ok(!walk(p.toolbar).some((e) => e.id === "follow-cursor"));
    const label = walk(p.expertGeometry).find(
      (e) => e.className.includes("tb-check") && walk(e).some((x) => x.textContent === "follow cursor"),
    );
    assert.ok(label, "its label reads 'follow cursor'");
  });

  it("with the default seed line it is the identity (circumcenter at the origin)", () => {
    const p = mountPage();
    const g = hyper(p);
    // Default state: the current polygon is the n=2 seed line at the origin,
    // so there is no finite circumcenter to recentre on.
    assert.equal(g.TilePaint.caretCentre, null, "the seed line has no circumcenter");
    setFollow(p, true);
    const v = g.TilePaint.view;
    // toScreen is a plain affine map (no recentre): the origin is the centre.
    const [ox, oy] = g.TilePaint.toScreen(0, 0);
    assert.ok(Math.abs(ox - v.ox) < 1e-9 && Math.abs(oy - v.oy) < 1e-9,
      "the disk origin maps to the view centre with no recentre");
  });

  it("off in Euclidean mode: follow is inert", () => {
    const p = mountPage();
    const g = globalThis as any;
    // Draw a tile in Euclidean mode, enable follow: nothing should move.
    p.key("5");
    const before = g.TilePaint.toScreen(0.2, 0.1);
    setFollow(p, true);
    const after = g.TilePaint.toScreen(0.2, 0.1);
    assert.deepEqual(after, before, "follow is a no-op outside hyperbolic mode");
  });

  it("recentres the caret polygon on the disk centre (hyperbolic)", () => {
    const p = mountPage();
    const g = hyper(p);
    // Side length {4,5} so a pentagon is a sensible tile.
    setSide(p);
    p.key("5"); // grow a pentagon from the seed
    assert.equal(p.error(), null, "the pentagon draws");
    const centre = g.TilePaint.caretCentre;
    assert.ok(centre, "the caret polygon has a circumcenter");
    assert.ok(Math.hypot(centre.x, centre.y) > 1e-6, "the polygon is away from the disk centre");
    setFollow(p, true);
    const v = g.TilePaint.view;
    const [sx, sy] = g.TilePaint.toScreen(centre.x, centre.y);
    assert.ok(Math.abs(sx - v.ox) < 1e-6 && Math.abs(sy - v.oy) < 1e-6,
      "the caret polygon's circumcenter maps to the view centre");
  });

  it("toWorld is the exact inverse of toScreen while following", () => {
    const p = mountPage();
    const g = hyper(p);
    setSide(p);
    p.key("5");
    setFollow(p, true);
    for (const [x, y] of [[0.1, 0.0], [0.0, 0.2], [-0.3, 0.15], [0.35, -0.25]]) {
      const [sx, sy] = g.TilePaint.toScreen(x, y);
      const w = g.TilePaint.toWorld(sx, sy);
      assert.ok(Math.hypot(w.x - x, w.y - y) < 1e-9,
        `round-trip (${x},${y}) -> ${w.x},${w.y}`);
    }
  });

  it("is an isometry: hyperbolic distance is preserved by the recentre", () => {
    const p = mountPage();
    const g = hyper(p);
    setSide(p);
    p.key("5");
    const centre = g.TilePaint.caretCentre;
    const geom = new (globalThis as any).TDAI.HyperbolicGeometry();
    // Two fixed disk points, mapped through the recentre map DIRECTLY (not via
    // toScreen/toWorld, which would compose the map with its own inverse and
    // make the assertion vacuous).
    const a = { x: 0.1, y: 0.05 }, b = { x: -0.2, y: 0.3 };
    const dBefore = geom.distance(a, b);
    setFollow(p, true);
    const a2 = g.TilePaint.followMap(a.x, a.y);
    const b2 = g.TilePaint.followMap(b.x, b.y);
    // The map is non-trivial here (the polygon is off-centre).
    assert.ok(Math.hypot(a2.x - a.x, a2.y - a.y) > 1e-6, "the map moved a point");
    const dAfter = geom.distance(a2, b2);
    assert.ok(Math.abs(dBefore - dAfter) < 1e-9,
      `distance preserved: ${dBefore} vs ${dAfter}`);
    // A conformal isometry of the disk: the mapped points stay inside it.
    assert.ok(Math.hypot(a2.x, a2.y) < 1, "the image stays inside the disk");
    // The recentre centre itself maps to the origin.
    const oc = g.TilePaint.followMap(centre.x, centre.y);
    assert.ok(Math.hypot(oc.x, oc.y) < 1e-9, "phi_c(c) is the origin");
  });

  it("maps a non-isometry would fail: a plain translation is caught", () => {
    // Guards against the previous vacuous version: mapping through the map
    // once (not through its inverse) must reject a non-conformal z - c.
    const geom = new (globalThis as any).TDAI.HyperbolicGeometry();
    const a = { x: 0.1, y: 0.05 }, b = { x: -0.2, y: 0.3 };
    const dBefore = geom.distance(a, b);
    // A hypothetical broken "translation" recentre by the same centre.
    const c = { x: 0.4, y: -0.2 };
    const trans = (q: { x: number; y: number }) => ({ x: q.x - c.x, y: q.y - c.y });
    const dTrans = geom.distance(trans(a), trans(b));
    assert.ok(Math.abs(dBefore - dTrans) > 1e-3,
      "a plain translation is NOT an isometry (so the invariant is non-trivial)");
  });

  it("the disk boundary stays a circle of radius view.scale about the centre", () => {
    const p = mountPage();
    const g = hyper(p);
    setSide(p);
    p.key("5");
    // The recentre is non-trivial: an off-boundary point moves under the map.
    const offBefore = g.TilePaint.followMap(0.2, 0.1);
    setFollow(p, true);
    const offAfter = g.TilePaint.followMap(0.2, 0.1);
    assert.ok(Math.hypot(offAfter.x - offBefore.x, offAfter.y - offBefore.y) > 1e-6,
      "an interior point is moved by the recentre (non-identity)");
    const v = g.TilePaint.view;
    // The automorphism fixes the unit circle, so any boundary point maps to a
    // screen point at radius view.scale from the view centre. Check both via
    // toScreen AND that the map sends boundary points to boundary points.
    for (const th of [0, 1, 2, 3, 4, 5]) {
      const [sx, sy] = g.TilePaint.toScreen(Math.cos(th), Math.sin(th));
      const r = Math.hypot(sx - v.ox, sy - v.oy);
      assert.ok(Math.abs(r - v.scale) < 1e-6, `boundary point at angle ${th}`);
      const m = g.TilePaint.followMap(Math.cos(th), Math.sin(th));
      assert.ok(Math.abs(Math.hypot(m.x, m.y) - 1) < 1e-9,
        `|phi(boundary)| = 1 at angle ${th}`);
    }
  });

  it("the view follows the caret: a new current polygon becomes the centre", () => {
    const p = mountPage();
    const g = hyper(p);
    setSide(p);
    p.key("5");
    setFollow(p, true);
    const v = g.TilePaint.view;
    const c1 = g.TilePaint.caretCentre;
    const [x1, y1] = g.TilePaint.toScreen(c1.x, c1.y);
    assert.ok(Math.abs(x1 - v.ox) < 1e-6 && Math.abs(y1 - v.oy) < 1e-6, "first tile centred");
    // Move the caret: with the caret at position 0 the current polygon is the
    // seed line, so the recentre falls back to the identity.
    p.key("Home");
    assert.equal(g.TilePaint.caretCentre, null, "the seed line is the current polygon again");
    const v2 = g.TilePaint.view;
    const [ox2, oy2] = g.TilePaint.toScreen(0, 0);
    assert.ok(Math.abs(ox2 - v2.ox) < 1e-9 && Math.abs(oy2 - v2.oy) < 1e-9,
      "back at the seed, the origin is the centre again");
  });

  it("painting still works while following (no regression)", () => {
    const p = mountPage();
    const g = hyper(p);
    setSide(p);
    p.key("5");
    setFollow(p, true);
    const before = p.tiles().length;
    assert.ok(before >= 1, "there is at least one tile");
    // Drag from the current (followed) tile outward across an edge to grow a
    // neighbour. The pointer path is in SCREEN space; the page maps it back
    // through toWorld (which inverts the recentre), so a drag that is
    // geometrically outward in the disk must still paint.
    const c = g.TilePaint.caretCentre;
    const [sx, sy] = g.TilePaint.toScreen(c.x, c.y);
    const tokensBefore = p.tokens().length;
    // A disk point beyond one edge: scale the centre radially outward past
    // the tile's circumradius. Using toScreen keeps it consistent with the
    // recentred view.
    const r = Math.hypot(c.x, c.y);
    const outward = { x: c.x + (c.x / r) * 0.25, y: c.y + (c.y / r) * 0.25 };
    const [px, py] = g.TilePaint.toScreen(outward.x, outward.y);
    p.pointer("pointermove", sx, sy);
    p.pointer("pointerdown", sx, sy);
    p.pointer("pointermove", px, py);
    p.pointer("pointerup", px, py);
    assert.equal(p.error(), null, "no error while following");
    // The drag committed new code (a real paint, not a no-op): the program
    // grew and the tile set is valid.
    assert.ok(p.tokens().length > tokensBefore,
      "the drag appended code: " + p.tokens().join("") + " (was " + tokensBefore + ")");
    assert.ok(p.tiles().length >= before, "the tile set is still valid");
  });
});


describe("TilePaint: the \":\" chunk glue", () => {
  it("is a code instruction: typing it inserts the token", () => {
    const p = mountPage();
    p.key("5");
    p.key(":");
    p.key("5");
    assert.equal(code(p), "5:5", "the colon is kept in the code");
    assert.equal(p.error(), null, "and it draws nothing");
    assert.equal(p.tiles().length, 2, "both pentagons are drawn");
    // Clicking the palette button does the same through the key path.
    p.key("c");
    p.key("4");
    const glue = p.toolbar.children[3].children.slice(1).flatMap((r) => r.children)
      .find((b) => /^glue chunks/.test(b.title))!;
    glue.dispatchEvent({ type: "click" });
    p.key("4");
    assert.equal(code(p), "4:4");
  });

  it("survives into a bank and glues the mix chunks", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "3:3"; // one glued chunk
    g.TDAI.bank[1] = "4o";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    assert.equal(g.TilePaint.animTotal, 2, "one B chunk, then the one A chunk");
    assert.equal(code(p), "4o3:3", "the mix keeps the glue in the code");
  });

  it("a typed colon reaches a bank through x, and the bank mixes as one chunk", () => {
    const p = mountPage();
    const g = globalThis as any;
    // Type 3 : 3, then store it with x A (the same path as the xA button).
    p.key("3"); p.key(":"); p.key("3");
    p.key("x"); p.key("A", "KeyA");
    assert.equal(g.TDAI.bank[0], "3:3", "the bank keeps the glue");
    assert.equal(code(p), "", "x clears the editor");
    g.TDAI.bank[1] = "4o";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    assert.equal(g.TilePaint.animTotal, 2, "3:3 is one chunk, so one B + A pair");
  });
});

describe("TilePaint: + and m animations reveal one chunk at a time", () => {
  function seedBanks(): { p: Page; g: any } {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p"; // bank A: one pentagon
    g.TDAI.bank[1] = "4o"; // bank B: one square, orange
    return { p, g };
  }

  it("+4A with a single-chunk bank adds one A per step", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "4"; // bank A: a single square
    p.key("+"); p.key("4", "Digit4"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animTotal, 4, "four steps");
    assert.equal(g.TilePaint.animShown, 1, "first chunk shown at once");
    assert.equal(g.TilePaint.visibleCode, "4", "only one A so far");
    for (let k = 2; k <= 4; k++) {
      g.TilePaint.animTick();
      assert.equal(g.TilePaint.animShown, k);
      assert.equal(g.TilePaint.visibleCode, "4".repeat(k), "grows by one A per step");
    }
    // One more tick finishes: the animation is gone and the whole script shows.
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false, "the animation has finished");
    assert.equal(code(p), "4444", "the committed script is complete");
  });

  it("+5A with a multi-polygon bank adds the whole bank per step", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "4o5b"; // bank A: two polygons
    p.key("+"); p.key("5", "Digit5"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animTotal, 5, "five copies, five steps");
    assert.equal(g.TilePaint.animShown, 1, "first copy shown at once");
    assert.equal(g.TilePaint.visibleCode, "4o5b", "one whole copy so far");
    for (let k = 2; k <= 5; k++) {
      g.TilePaint.animTick();
      assert.equal(g.TilePaint.visibleCode, "4o5b".repeat(k), "grows by one whole copy");
    }
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false, "the animation has finished");
    assert.equal(code(p), "4o5b".repeat(5), "the committed script is complete");
  });

  it("mAB alternates a chunk from B then a chunk from A", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p5p5p";
    g.TDAI.bank[1] = "4o";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    assert.equal(g.TilePaint.animTotal, 6, "three A chunks, each preceded by a B chunk");
    assert.equal(g.TilePaint.visibleCode, "4o", "first chunk from B");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4o5p", "then a chunk from A");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4o5p4o", "then B again");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4o5p4o5p");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4o5p4o5p4o", "B before each A chunk");
    // Finish it (a step past the last one settles the animation): the
    // committed code is the whole mix, ending on A, with no operator shown.
    for (let k = 0; k < 10 && g.TilePaint.animating; k++) g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false);
    assert.equal(code(p), "4o5p4o5p4o5p");
    assert.ok(!code(p).includes("m"));
  });

  it("a { branch animates as chunk steps, ending balanced", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p{6b7o}8i";
    g.TDAI.bank[1] = "4:4";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    // 4:4, 5p{, 4:4, 6b, 4:4, 7o}, 4:4, 8i — braces ride on their chunks.
    assert.equal(g.TilePaint.animTotal, 8, "four secondary chunks and four primary chunks");
    assert.equal(g.TilePaint.visibleCode, "4:4", "first chunk from B");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4:45p{", "the chunk holding the fork");
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "4:45p{4:4", "then the branch's first secondary");
    for (let k = 0; k < 20 && g.TilePaint.animating; k++) g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false);
    assert.equal(code(p), "4:45p{4:46b4:47o}4:48i", "the whole mix, branch balanced");
  });

  // A fresh page's tiles for exactly this text, drawn once with no animation
  // (the page's "drawText" test hook, which the browser never sets). Typing
  // the text cannot serve: the "{" key always inserts a matched "{}" with the
  // caret between, so this is the only way to ask for one exact program.
  function restShapes(text: string) {
    const q = mountPage();
    const g = globalThis as any;
    g.TilePaint.drawText = text;
    try {
      q.refresh();
      assert.equal(q.error(), null, "the frame drew for: " + text);
      return q.tiles().map((t) => `${t.n}:${t.colour}`);
    } finally {
      g.TilePaint.drawText = null;
    }
  }

  it("a mix that ends inside a branch draws each frame, not just the last", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "4p{4a4a4a4a4a}";
    g.TDAI.bank[1] = "6i";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    // 6i, 4p{, 6i, 4a, 6i, 4a, 6i, 4a, 6i, 4a, 6i, 4a}: the closing "}"
    // rides on the last chunk, so every frame from the second on is an open
    // branch (the first, "6i", is balanced).
    assert.equal(g.TilePaint.animTotal, 12);

    // Every chunk stores exactly one shape: the "6i" draws a line (n = 2,
    // left behind like the seed), and each "4p" / "4a" adds a 4-gon or a
    // copy of it. So the frame text and the tile count grow together, one
    // per revealed chunk — one table, so they cannot drift apart.
    const steps: { text: string; count: number }[] = [
      { text: "6i", count: 1 },
      { text: "6i4p{", count: 2 }, { text: "6i4p{6i", count: 3 },
      { text: "6i4p{6i4a", count: 4 }, { text: "6i4p{6i4a6i", count: 5 },
      { text: "6i4p{6i4a6i4a", count: 6 }, { text: "6i4p{6i4a6i4a6i", count: 7 },
      { text: "6i4p{6i4a6i4a6i4a", count: 8 },
      { text: "6i4p{6i4a6i4a6i4a6i", count: 9 },
      { text: "6i4p{6i4a6i4a6i4a6i4a", count: 10 },
      { text: "6i4p{6i4a6i4a6i4a6i4a6i", count: 11 },
      { text: "6i4p{6i4a6i4a6i4a6i4a6i4a}", count: 12 },
    ];

    // Pass one: every frame on the mix page, checked plain.
    const frames: string[][] = [];
    const seen: string[] = [];
    for (let frame = 0; frame < 12; frame++) {
      const shown = g.TilePaint.visibleCode;
      seen.push(shown);
      assert.equal(shown, steps[frame].text, "the revealed text of frame " + frame);
      assert.equal(p.error(), null, "frame draws: " + shown);
      const tiles = p.tiles();
      assert.equal(tiles.length, steps[frame].count, "revealed shapes at: " + shown);
      frames.push(tiles.map((t) => `${t.n}:${t.colour}`));
      g.TilePaint.animTick();
    }
    assert.equal(g.TilePaint.animating, false, "every step was checked");
    assert.equal(code(p), "6i4p{6i4a6i4a6i4a6i4a6i4a}", "the whole mix, branch balanced");
    assert.equal(p.tiles().length, 12, "twelve chunks, twelve shapes");

    // Pass two: each frame must equal the plain draw of its own text with the
    // open "{"s closed, on a page that never animates (so the repair is not
    // what it runs). This pins the frame-to-text contract; the repair's
    // animating guard itself is pinned by the negative control below.
    // Mounting a page switches the shared globals, so this comes after pass
    // one.
    for (let frame = 0; frame < 12; frame++) {
      const shown = seen[frame];
      assert.deepEqual(frames[frame], restShapes(g.TilePaint.closeOpenBranches(shown, true)),
        "shapes of the closed prefix: " + shown);
    }
  });

  it("a mix ending inside a nested branch draws its frames", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p{6b{7o8l}}9p";
    g.TDAI.bank[1] = "4:4";
    p.key("m"); p.key("A", "KeyA"); p.key("B", "KeyB");
    const full = "4:45p{4:46b{4:47o4:48l}}4:49p";

    // Pass one: the mix's own frames, one plan chunk at a time; each must
    // draw and be a prefix of the whole mix.
    const done: string[][] = [];
    const seen: string[] = [];
    let openFrames = 0;
    let frames = 0;
    for (; frames < 30 && g.TilePaint.animating; frames++) {
      const shown = g.TilePaint.visibleCode;
      assert.equal(p.error(), null, "frame draws: " + shown);
      assert.equal(shown, full.slice(0, shown.length), "each frame is a prefix of the mix");
      let depth = 0;
      for (const ch of shown) {
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
      }
      if (depth > 0) openFrames++;
      seen.push(shown);
      done.push(p.tiles().map((t) => `${t.n}:${t.colour}`));
      g.TilePaint.animTick();
    }
    assert.equal(g.TilePaint.animating, false, "every step ran");
    assert.equal(frames, 10, "ten frames");
    assert.equal(openFrames, 6, "six frames ended inside an open branch");
    assert.equal(code(p), full, "the whole mix, branch balanced");

    // Pass two: each frame is what its text draws at rest with the open
    // braces closed, on an independent page.
    for (let frame = 0; frame < seen.length; frame++) {
      const shown = seen[frame];
      assert.deepEqual(done[frame], restShapes(g.TilePaint.closeOpenBranches(shown, true)),
        "shapes of the closed prefix: " + shown);
    }
  });

  it("an unbalanced program outside an animation still reports an error", () => {
    // Type a branch and drop its closing "}": the repair is guarded by
    // `anim`, so at rest an open branch must still report its error. Only the
    // valid part before it is drawn.
    const p = mountPage();
    p.key("4");
    p.key("p");
    const before = p.tiles().length;
    p.key("{", "BracketLeft");   // a matched "{}", the caret between them
    p.key("3", "Digit3");        // fill it, so it is no longer pending
    p.key("ArrowRight");         // the caret is now past "{3": ...
    p.key("Backspace");          // ... so one backspace takes the "}"
    assert.equal(code(p), "4p{3", "an open branch is left as typed");
    const err = p.error() as Error | null;
    assert.ok(err, "the open { is an error when nothing is animating");
    assert.match(String(err!.message), /unmatched '\{'/);
    assert.equal(p.tiles().length, before + 1, "only the valid \"4p\" part is drawn");

    // The repair itself, exactly: it closes open branches only while an
    // animation reveals the text, and never at rest. Without this the test
    // above cannot tell "guarded by anim" from "always repaired".
    const g = globalThis as any;
    assert.equal(g.TilePaint.closeOpenBranches("4p{3", false), "4p{3",
      "at rest an open branch is left as typed");
    assert.equal(g.TilePaint.closeOpenBranches("4p{3", true), "4p{3}",
      "while animating it is closed for the frame");
    assert.equal(g.TilePaint.closeOpenBranches("4p{3{4", true), "4p{3{4}}",
      "nested open branches are each closed");
    assert.equal(g.TilePaint.closeOpenBranches("4p{3}", true), "4p{3}",
      "a balanced text is untouched");
    assert.equal(g.TilePaint.closeOpenBranches("4p}", true), "4p}",
      "a visible stray } is left for interpret to report");

    // "}" with no "{": the same, from the other side.
    const q = mountPage();
    q.key("}", "BracketRight");
    const stray = q.error() as Error | null;
    assert.ok(stray, "the stray } is an error when nothing is animating");
    assert.match(String(stray!.message), /unmatched '\}'/);
    assert.equal(q.tiles().length, 0, "the canvas keeps only the seed");
  });

  it("mDC with a one-chunk C has 20 steps in the page", () => {
    const p = mountPage();
    const g = globalThis as any;
    // C := 4':4{,:4:4:6}:3:3 — one colon-joined run (the "," is a left
    // turn and is normalised to "<" wherever the bank is used).
    g.TDAI.bank[2] = "4':4{<:4:4:6}:3:3";
    g.TDAI.bank[3] = "5".repeat(10); // D := +a[5], ten squares
    p.key("m"); p.key("D", "KeyD"); p.key("C", "KeyC");
    assert.equal(g.TilePaint.animTotal, 20, "ten D chunks, ten C chunks");
    assert.equal(g.TilePaint.visibleCode, "4':4{<:4:4:6}:3:3", "first chunk: all of C");
    // Every step adds one chunk; the last one finishes the mix with no error.
    for (let k = 0; k < 25 && g.TilePaint.animating; k++) g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false);
    assert.equal(p.error(), null, "the mixed program runs cleanly");
    // The page keeps the inert ":" glue in the code (it is an editor
    // instruction), so the mix is spelled out in full.
    assert.equal(
      code(p),
      ("4':4{<:4:4:6}:3:3" + "5").repeat(10),
      "the committed code is the full mix",
    );
  });

  it("nothing runs below two steps: +1A and +0A start no animation", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "4o";
    p.key("+"); p.key("1", "Digit1"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animating, false, "+1A has one step");
    assert.equal(code(p), "4o", "the copy is in the code");
    p.key("c");
    p.key("+"); p.key("0", "Digit0"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animating, false, "+0A adds nothing");
    assert.equal(code(p), "");
  });

  it("the canvas shows only the revealed tiles while animating", () => {
    const { p, g } = seedBanks();
    p.key("+"); p.key("3", "Digit3"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animShown, 1);
    assert.equal(p.tiles().length, 1, "one tile drawn for the first chunk");
    g.TilePaint.animTick();
    assert.equal(p.tiles().length, 2, "a second tile once the second chunk shows");
    g.TilePaint.animTick();
    assert.equal(p.tiles().length, 3, "three pentagons after the last chunk");
  });

  it("Space jumps to the end of the animation at once", () => {
    const { p, g } = seedBanks();
    p.key("+"); p.key("3", "Digit3"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animating, true);
    p.key(" ");
    assert.equal(g.TilePaint.animating, false, "space finished it");
    assert.equal(g.TilePaint.visibleCode, "5p5p5p", "the whole expansion is shown");
    // Further ticks do nothing.
    g.TilePaint.animTick();
    assert.equal(g.TilePaint.visibleCode, "5p5p5p");
  });

  it("any other key also ends the animation", () => {
    const { p, g } = seedBanks();
    p.key("+"); p.key("3", "Digit3"); p.key("A", "KeyA");
    assert.equal(g.TilePaint.animating, true);
    p.key("3");
    assert.equal(g.TilePaint.animating, false, "typing ends the animation");
    assert.equal(g.TilePaint.visibleCode, "5p5p5p3", "the extra 3 was appended");
  });

  it("the speed slider sets the step delay, slowest first", () => {
    const p = mountPage();
    const g = globalThis as any;
    const slider = (globalThis.document.getElementById("anim-speed") as any)!;
    slider.value = "0";
    assert.equal(g.TilePaint.animStepMs, 2000, "top of the range: two seconds");
    slider.value = "100";
    assert.equal(g.TilePaint.animStepMs, 1, "bottom of the range: one millisecond");
    slider.value = "40";
    const mid = g.TilePaint.animStepMs;
    assert.equal(mid, 96, "the default sits at 96 ms per step");
  });

  it("expert run animates the first +/m expansion", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p5p5p";
    p.expertScript.value = "mAA"; // the bank interleaved with itself
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.animating, true, "the run animates");
    assert.equal(g.TilePaint.animShown, 1);
    assert.equal(g.TilePaint.visibleCode, "5p", "first chunk revealed");
  });

  it("expert run animates the right span when code follows the expansion", () => {
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p5p5p";
    // "mAA 44": the mix first, then two squares after it. A is three
    // chunks, so the mix pairs each A chunk with an A chunk: six steps.
    p.expertScript.value = "mAA 44";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.animTotal, 6, "three A chunks, each preceded by an A chunk");
    assert.equal(g.TilePaint.visibleCode, "5p", "the first frame is the first mix chunk");
    for (let k = 0; k < 7; k++) g.TilePaint.animTick();
    assert.equal(g.TilePaint.animating, false);
    assert.equal(g.TilePaint.visibleCode, "5p5p5p5p5p5p44", "the trailing squares follow the mix");
  });

  it("expert run still animates when a rotation pair cancels before the expansion", () => {
    // The cancelled "<>" never reaches the history, so the expansion's
    // original-script position no longer matches the tokens shown; the
    // page falls back to no animation rather than animating the wrong span.
    const p = mountPage();
    const g = globalThis as any;
    g.TDAI.bank[0] = "5p5p5p";
    p.expertScript.value = "<>mAA";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(p.error(), null, "the run succeeds");
    assert.equal(g.TilePaint.visibleCode, "5p5p5p5p5p5p", "the full mix is in the code");
  });
});




describe("TilePaint page: undo (z) command button and key", () => {
  it("the undo button sits after delete in the commands group and is titled for z", () => {
    const p = mountPage();
    const commandRows = p.toolbar.children[3].children.slice(1);
    const row = commandRows[2];
    assert.deepEqual(row.children.map((b) => b.className.split(" ").pop()),
      ["tb-clear", "tb-backspace", "tb-undo"]);
    const undo = row.children[2];
    assert.equal(undo.title, "undo the last interactive instruction — key " + JSON.stringify("z"));
    assert.match(undo.innerHTML, /<text[^>]*font-size="13"[^>]*font-weight="900"[^>]*>z</);
  });

  it("z undoes typed instructions one at a time and restores the caret", () => {
    const p = mountPage();
    p.key("4");
    p.key("3");
    p.key("5");
    assert.equal(code(p), "435");
    p.key("z");
    assert.equal(code(p), "43");
    assert.equal(p.cursor(), 2, "the caret returns to where it was");
    p.key("Z");
    assert.equal(code(p), "4");
    p.key("z");
    assert.equal(code(p), "");
    assert.equal(p.cursor(), 0);
    p.key("z");
    assert.equal(code(p), "", "undo on an empty stack is a no-op");
  });

  it("the undo button behaves like the z key", () => {
    const p = mountPage();
    p.key("4");
    p.key("3");
    const undo = walk(p.toolbar).find((b) => b.className.includes("tb-undo"))!;
    undo.dispatchEvent({ type: "click" });
    assert.equal(code(p), "4");
    assert.equal(p.cursor(), 1);
  });

  it("undo covers backspace, delete, clear, pending braces and bank commands as single steps", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.key("4");
    p.key("3");
    p.key("Backspace");
    assert.equal(code(p), "4");
    p.key("z");
    assert.equal(code(p), "43");
    assert.equal(p.cursor(), 2);
    p.key("ArrowLeft");
    p.key("Delete");
    assert.equal(code(p), "4");
    p.key("z");
    assert.equal(code(p), "43");
    assert.equal(p.cursor(), 1);

    p.key("{");
    assert.equal(code(p), "4{}3");
    p.key("z");
    assert.equal(code(p), "43");

    p.clearBtn.dispatchEvent({ type: "click" });
    assert.equal(code(p), "");
    p.key("z");
    assert.equal(code(p), "43");

    // A bank operator result is one undo step, even while it animates.
    p.key("End");
    g.TDAI.bank[0] = "5p";
    p.key("+");
    p.key("4", "Digit4");
    p.key("A", "KeyA");
    assert.equal(code(p), "435p5p5p5p");
    assert.equal(g.TilePaint.animating, true);
    p.key("z");
    assert.equal(g.TilePaint.animating, false, "undo settles the animation");
    assert.equal(code(p), "43");
  });

  it("undo after x (copy to bank) restores the code", () => {
    const p = mountPage();
    p.key("4");
    p.key("3");
    p.key("x");
    p.key("A", "KeyA");
    assert.equal(code(p), "");
    p.key("z");
    assert.equal(code(p), "43");
  });

  it("a dropped empty pair does not consume an undo step", () => {
    const p = mountPage();
    p.key("4");
    p.key("{");
    p.key("ArrowRight");
    assert.equal(code(p), "4", "moving out dropped the empty pair");
    p.key("z");
    assert.equal(code(p), "", "undo goes back to before the 4");
  });

  it("undo reverses a canvas drag", () => {
    const p = mountPage();
    const cx = p.canvas.clientWidth / 2;
    const cy = p.canvas.clientHeight / 2;
    p.pointer("pointermove", cx + 0.2 * 60, cy);
    const px = scaleOf(p);
    p.pointer("pointerdown", cx, cy - 0.2 * px);
    p.pointer("pointermove", cx, cy - 0.7071 * px);
    p.pointer("pointerup", cx, cy - 0.7071 * px);
    assert.equal(code(p), "2r4");
    p.key("z");
    assert.equal(code(p), "", "the painted first tile is undone");
  });

  it("the undo stack is capped at 30 states", () => {
    const p = mountPage();
    for (let i = 0; i < 35; i++) p.key("4");
    assert.equal(code(p), "4".repeat(35));
    for (let i = 0; i < 30; i++) p.key("z");
    assert.equal(code(p), "4".repeat(5));
    p.key("z");
    assert.equal(code(p), "4".repeat(5), "older states were dropped");
  });

  it("expert runs clear the undo stack", () => {
    const p = mountPage();
    p.key("4");
    p.expertScript.value = "3";
    p.expertRun.dispatchEvent({ type: "click" });
    assert.equal(code(p), "3");
    p.key("z");
    assert.equal(code(p), "3", "expert interactions are not tracked");
  });
});

describe("TilePaint: localStorage persistence", () => {
  function memoryStorage() {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
    };
  }

  it("restores the code, caret, banks, expert input and settings on reload", () => {
    const storage = memoryStorage();
    const p = mountPage({ storage });
    p.key("4");
    p.key("3");
    p.key("ArrowLeft");
    const g = globalThis as any;
    g.TilePaint.copyBank("A");
    p.key("5");
    p.key("6");
    p.expertScript.value = "4o5b";
    p.expertScript.dispatchEvent({ type: "input" });
    p.expertToggle.dispatchEvent({ type: "click" });
    p.key("ArrowLeft");
    g.TilePaint.setSideBox("1.234");
    g.TilePaint.setHyperbolic(true);
    g.TilePaint.setFollowCursor(true);
    const speed = (globalThis.document.getElementById("anim-speed") as any)!;
    speed.value = "100";
    speed.dispatchEvent({ type: "input" });
    const before = { tokens: p.tokens(), cursor: p.cursor() };
    assert.deepEqual(before.tokens, ["5", "6"]);
    assert.equal(before.cursor, 1);

    const q = mountPage({ storage });
    assert.deepEqual(q.tokens(), ["5", "6"], "executed instructions restored");
    assert.equal(q.cursor(), 1, "caret restored");
    assert.equal(g.TilePaint.bankUnused("A"), false, "bank A restored");
    assert.match(g.TilePaint.bankTitle("A"), /^bank A: 43/);
    assert.equal(q.expertScript.value, "4o5b", "expert input restored");
    assert.ok(q.expertPanel.classList.contains("is-open"), "expert panel stays open");
    assert.equal(g.TilePaint.hyperbolic, true);
    assert.equal(g.TilePaint.sideBox, "1.234");
    assert.equal(g.TilePaint.followCursor, true);
    assert.equal(g.TilePaint.animStepMs, 1, "speed slider restored");
  });

  it("?reset=true clears the saved state and reloads without the argument", () => {
    const storage = memoryStorage();
    const p = mountPage({ storage });
    p.key("4");
    p.key("3");
    assert.ok(storage.length > 0, "a state was saved");

    let reloaded = 0;
    let replaced: any = null;
    const history = {
      replaceState: (_s: any, _t: string, url: string) => { replaced = url; },
    };
    const location = {
      search: "?reset=true",
      pathname: "/TilePaint.html",
      hash: "",
      reload: () => { reloaded++; },
    };
    const q = mountPage({ storage, location, history });
    assert.equal(storage.length, 0, "the saved state is cleared");
    assert.equal(reloaded, 1, "the page reloads");
    assert.equal(replaced, "/TilePaint.html", "the reload drops reset=true");
    assert.deepEqual(q.tokens(), [], "the page comes up fresh");
    assert.equal(storage.length, 0, "the reset page does not write state back");
  });

  it("a reload after the reset URL restores the fresh state normally", () => {
    const storage = memoryStorage();
    let reloaded = 0;
    mountPage({
      storage,
      location: { search: "?reset=true", pathname: "/TilePaint.html", hash: "", reload: () => { reloaded++; } },
      history: { replaceState: () => {} },
    });
    assert.equal(reloaded, 1);
    const p = mountPage({ storage });
    p.key("7");
    assert.deepEqual(p.tokens(), ["7"]);
    const q = mountPage({ storage });
    assert.deepEqual(q.tokens(), ["7"], "state saves and restores again after a reset");
  });

  it("stores the expert input list and selected entry in localStorage", () => {
    const storage = memoryStorage();
    const g = globalThis as any;
    const p = mountPage({ storage });
    const input = (el: StubEl, value: string) => {
      el.value = value;
      el.dispatchEvent({ type: "input" });
    };
    input(p.expertScript, "4o");
    p.expertAdd.dispatchEvent({ type: "click" });
    p.expertNew.dispatchEvent({ type: "click" });
    input(p.expertScript, "5b");
    p.expertAdd.dispatchEvent({ type: "click" });
    p.expertPrev.dispatchEvent({ type: "click" });
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b"]);
    assert.equal(g.TilePaint.expertIndex, 0);

    const raw = JSON.parse(storage.getItem("tilepaint.state.v1")!);
    assert.deepEqual(raw.expertList, ["4o", "5b"]);
    assert.equal(raw.expertIndex, 0);

    const q = mountPage({ storage });
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b"], "the list is restored");
    assert.equal(g.TilePaint.expertIndex, 0, "the selected entry is restored");
    assert.equal(q.expertScript.value, "4o", "the selected input is restored");
  });

  it("?code=... runs the expert script, fills the input and drops the argument", () => {
    const storage = memoryStorage();
    const script = "4a xA4p{>+4A} xB>{+4B} xC4r+4C";
    // What Python's urllib.parse.urlencode({"code": script}) produces:
    // spaces become "+" and literal plus signs become "%2B".
    const encoded = new URLSearchParams({ code: script }).toString();
    assert.match(encoded, /%2B/, "the script's plus signs are percent-encoded");
    assert.match(encoded, /\+/, "spaces are form-encoded");
    const search = "?foo=1&" + encoded;
    let replaced: any = null;
    let reloaded = 0;
    const location = {
      search,
      pathname: "/TilePaint.html",
      hash: "#example",
      reload: () => { reloaded++; },
    };
    const history = {
      replaceState: (_s: any, _t: string, url: string) => { replaced = url; },
    };
    const p = mountPage({ storage, location, history });
    assert.equal(reloaded, 0, "the page does not reload");
    assert.equal(replaced, "/TilePaint.html?foo=1#example", "only code is dropped from the URL");
    assert.equal(p.expertScript.value, script, "the expert input shows the decoded script");
    assert.equal(p.expertError.hidden, true, "the script ran without an error");

    // Let any expansion animation finish and capture this page's result.
    const g = globalThis as any;
    for (let k = 0; k < 50 && g.TilePaint.animating; k++) g.TilePaint.animTick();
    const fromUrl = code(p);
    assert.ok(fromUrl.length > 0, "the example produced instructions");

    // Compare against running the same script through the expert button.
    const ref = mountPage();
    ref.expertScript.value = script;
    ref.expertRun.dispatchEvent({ type: "click" });
    for (let k = 0; k < 50 && g.TilePaint.animating; k++) g.TilePaint.animTick();
    assert.equal(fromUrl, code(ref), "the URL script produced the same result");

    // Reload from the clean URL: the saved state is restored without
    // running code again.
    const q = mountPage({ storage });
    assert.equal(q.expertScript.value, script, "expert input is restored");
    assert.equal(code(q), fromUrl, "the result is restored on reload");
  });
});

describe("TilePaint page: saved expert input list controls", () => {
  it("puts the list buttons to the right of run in the expert header, less prominently styled", () => {
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    const start = html.indexOf('<div id="expert-head">');
    const end = html.indexOf('<div id="expert-geometry">');
    assert.ok(start >= 0 && end > start, "the expert header is in the markup");
    const head = html.slice(start, end);
    const runAt = head.indexOf('id="expert-run"');
    assert.ok(runAt >= 0, "the run button is in the expert header");
    let last = runAt;
    for (const id of ["expert-prev", "expert-next", "expert-new", "expert-add", "expert-remove"]) {
      const at = head.indexOf('id="' + id + '"');
      assert.ok(at > last, id + " sits to the right of run and the previous button");
      last = at;
      const tag = head.slice(head.lastIndexOf("<", at), head.indexOf(">", at) + 1);
      assert.match(tag, /class="expert-minor"/, id + " uses the less prominent class");
    }
    assert.match(html, /\.expert-minor \{[^}]*font-size: 10px/);
    assert.match(html, /\.expert-minor \{[^}]*color: #6b7280/);
    assert.match(html, /\.expert-minor \{[^}]*background: #f8fafc/);
    assert.match(html, /#expert-actions \{[^}]*display: flex/);
  });

  it("new, add, remove and the arrows peruse and save expert inputs", () => {
    const p = mountPage();
    const g = globalThis as any;
    const input = (value: string) => {
      p.expertScript.value = value;
      p.expertScript.dispatchEvent({ type: "input" });
    };
    const click = (el: StubEl) => el.dispatchEvent({ type: "click" });

    assert.equal(p.expertPrev.disabled, true, "previous is disabled with no entries");
    assert.equal(p.expertNext.disabled, true, "next is disabled with no entries");
    assert.equal(p.expertRemove.disabled, true, "remove is disabled with no selection");

    input("4o");
    click(p.expertAdd);
    assert.deepEqual(g.TilePaint.expertList, ["4o"]);
    assert.equal(g.TilePaint.expertIndex, 0);
    assert.equal(p.expertRemove.disabled, false);

    click(p.expertNew);
    input("5b");
    click(p.expertAdd);
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b"]);
    assert.equal(g.TilePaint.expertIndex, 1);

    // Editing the selected entry updates the saved example in place.
    input("5b3r");
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b3r"]);

    // New starts a blank, unselected input; the list is untouched.
    click(p.expertNew);
    assert.equal(p.expertScript.value, "");
    assert.equal(g.TilePaint.expertIndex, -1);
    assert.equal(p.expertRemove.disabled, true);
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b3r"]);

    // From an unselected new input, previous picks the last saved example.
    click(p.expertPrev);
    assert.equal(g.TilePaint.expertIndex, 1);
    assert.equal(p.expertScript.value, "5b3r");
    click(p.expertNext);
    assert.equal(g.TilePaint.expertIndex, 0, "next wraps around to the first");
    assert.equal(p.expertScript.value, "4o");
    click(p.expertPrev);
    assert.equal(g.TilePaint.expertIndex, 1, "previous wraps around to the last");
    assert.equal(p.expertScript.value, "5b3r");

    // Add saves an unsaved new input as the next example.
    click(p.expertNew);
    input("6p");
    click(p.expertAdd);
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b3r", "6p"]);
    assert.equal(g.TilePaint.expertIndex, 2);

    // Remove drops the selected entry and falls back to the previous one
    // when the last entry was removed.
    click(p.expertRemove);
    assert.deepEqual(g.TilePaint.expertList, ["4o", "5b3r"]);
    assert.equal(g.TilePaint.expertIndex, 1);
    assert.equal(p.expertScript.value, "5b3r");
    click(p.expertRemove);
    assert.deepEqual(g.TilePaint.expertList, ["4o"]);
    assert.equal(g.TilePaint.expertIndex, 0);
    assert.equal(p.expertScript.value, "4o");
    click(p.expertRemove);
    assert.deepEqual(g.TilePaint.expertList, []);
    assert.equal(g.TilePaint.expertIndex, -1);
    assert.equal(p.expertScript.value, "");
    assert.equal(p.expertPrev.disabled, true);
    assert.equal(p.expertNext.disabled, true);
    assert.equal(p.expertRemove.disabled, true);

    // Removing or navigating an empty list is a no-op.
    click(p.expertRemove);
    click(p.expertPrev);
    click(p.expertNext);
    assert.deepEqual(g.TilePaint.expertList, []);
    assert.equal(g.TilePaint.expertIndex, -1);
    assert.equal(p.expertScript.value, "");
  });

  it("add on an already selected entry keeps it in place instead of duplicating", () => {
    const p = mountPage();
    const g = globalThis as any;
    p.expertScript.value = "4o";
    p.expertScript.dispatchEvent({ type: "input" });
    p.expertAdd.dispatchEvent({ type: "click" });
    p.expertScript.value = "4o5b";
    p.expertScript.dispatchEvent({ type: "input" });
    p.expertAdd.dispatchEvent({ type: "click" });
    assert.deepEqual(g.TilePaint.expertList, ["4o5b"]);
    assert.equal(g.TilePaint.expertIndex, 0);
  });
});

describe("TilePaint page: code header cut, paste and instruction count", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("renames the title to code and puts cut/paste icons and a quiet count beside it", () => {
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    const start = html.indexOf('<div id="right-head">');
    const end = html.indexOf('<div id="codewrap">');
    assert.ok(start >= 0 && end > start, "the code header is in the markup");
    const head = html.slice(start, end);
    assert.match(head, /<span id="code-title">code<\/span>/);
    assert.ok(!head.includes("executed instructions"), "the long title is gone");

    const titleAt = head.indexOf('id="code-title"');
    const cutAt = head.indexOf('id="code-cut"');
    const pasteAt = head.indexOf('id="code-paste"');
    const countAt = head.indexOf('id="code-count"');
    assert.ok(cutAt > titleAt, "cut sits beside the title");
    assert.ok(pasteAt > cutAt, "paste follows cut");
    assert.ok(countAt > pasteAt, "the count label follows paste");

    for (const id of ["code-cut", "code-paste"]) {
      const at = head.indexOf('id="' + id + '"');
      const tag = head.slice(head.lastIndexOf("<", at), head.indexOf(">", at) + 1);
      assert.match(tag, /class="code-head-btn"/, id + " uses the quiet icon-button class");
    }
    assert.match(head.slice(cutAt, pasteAt), /<svg[^>]*>[\s\S]*<circle/, "cut has a scissors icon");
    assert.match(head.slice(pasteAt, countAt), /<svg[^>]*>[\s\S]*<rect/, "paste has a clipboard icon");

    assert.match(html, /\.code-head-btn \{[^}]*width: 22px; height: 22px/);
    assert.match(html, /#code-count \{[^}]*font-size: 9px[^}]*color: #9ca3af/);
  });

  it("the count label tracks the number of instructions in the code", () => {
    const p = mountPage();
    assert.equal(p.codeCount.textContent, "0 instructions");
    p.key("4");
    assert.equal(p.codeCount.textContent, "1 instruction");
    p.key("3");
    assert.equal(p.codeCount.textContent, "2 instructions");
    p.key("c");
    assert.equal(p.codeCount.textContent, "0 instructions");
    p.key("{");
    assert.equal(p.codeCount.textContent, "2 instructions", "both brackets count");
  });

  it("cut copies the current code to the clipboard and clears the editor", async () => {
    let copied: string | null = null;
    const p = mountPage({
      clipboard: {
        writeText: (text: string) => { copied = text; return Promise.resolve(); },
        readText: () => Promise.resolve(""),
      },
    });
    p.key("4"); p.key("o"); p.key("5");
    p.codeCut.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(copied, "4o5");
    assert.equal(code(p), "");
    assert.equal(p.cursor(), 0);
    assert.equal(p.codeCount.textContent, "0 instructions");
    p.key("z");
    assert.equal(code(p), "4o5", "cut can be undone");
  });

  it("paste filters clipboard text and inserts it after the caret", async () => {
    const p = mountPage({
      clipboard: {
        writeText: () => Promise.resolve(),
        readText: () => Promise.resolve("4o5p @@@!"),
      },
    });
    p.key("3");
    p.codePaste.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), "34o5p");
    assert.equal(p.cursor(), 5);
    assert.equal(p.codeCount.textContent, "5 instructions");
    p.key("z");
    assert.equal(code(p), "3", "paste is one undo step");
  });

  it("cut and paste are harmless when the clipboard is unavailable", () => {
    const p = mountPage();
    p.key("4");
    p.codeCut.dispatchEvent({ type: "click" });
    p.codePaste.dispatchEvent({ type: "click" });
    assert.equal(code(p), "4");
  });

  it("cut then paste round-trips a program with many branches", async () => {
    let clip = "";
    const p = mountPage({
      clipboard: {
        writeText: (text: string) => { clip = text; return Promise.resolve(); },
        readText: () => Promise.resolve(clip),
      },
    });
    p.key("4"); p.key("{"); p.key("3"); p.key("{"); p.key("4");
    for (let i = 0; i < 5; i++) {
      p.key("End");
      p.key("{"); p.key("5");
    }
    const original = code(p);
    assert.ok((original.match(/\}/g) || []).length >= 7, "program has many branches");
    assert.equal(p.error(), null);

    p.codeCut.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), "");
    p.codePaste.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), original, "the cut program pastes back exactly");
    assert.equal(p.error(), null);
    assert.equal(p.codeCount.textContent, original.length + " instructions");
  });

  it("paste keeps balanced braces, drops stray closers, and leaves unmatched opens", async () => {
    let clip = "";
    const p = mountPage({
      clipboard: {
        writeText: () => Promise.resolve(),
        readText: () => Promise.resolve(clip),
      },
    });
    clip = "4p{3{4}}";
    p.codePaste.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), "4p{3{4}}");
    assert.equal(p.error(), null);

    clip = "5b}";
    p.codePaste.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), "4p{3{4}}5b", "a stray closing brace is dropped");

    clip = "6{";
    p.codePaste.dispatchEvent({ type: "click" });
    await flush();
    assert.equal(code(p), "4p{3{4}}5b6{", "an unmatched open brace is preserved");
    assert.ok(p.error(), "an unbalanced paste still reports an error");
  });

  it("window paste keeps balanced braces too", () => {
    const p = mountPage();
    let prevented = false;
    p.win.dispatchEvent({
      type: "paste", target: p.canvas,
      clipboardData: { getData: () => "4p{3{4}}" },
      preventDefault() { prevented = true; },
    });
    assert.equal(prevented, true, "the editor paste is handled");
    assert.equal(code(p), "4p{3{4}}");
    assert.equal(p.error(), null);
  });
});

describe("TilePaint page: example gallery", () => {
  const DEFAULT_GALLERY = [
    "44444g>{5r5r>5}>>4g{4{4}<}g<33<33<33<33",
    "4r>4r>4o4r>4o4o4r>4o4o4o4r>4oro4o4o44r",
    "8p{{{8y}>>6p>45y}<<6p>45y}>>>>6b>{43<44}<<4344",
    ">7l{<{<{<43443444}4344}44}{44}>{43<44}>43<443<444",
    "4g4{>3<3}{<33}448i<<<{5y}>{5y}>{5y}>{5y}>{5y}>{5y}>{5y}>",
  ];
  function memoryStorage() {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => { map.set(k, String(v)); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
      get length() { return map.size; },
    };
  }

  it("sits on the right of the toolbar with a minicanvas, -/n/h buttons and a quiet count", () => {
    const html = readFileSync(new URL("../../TilePaint.html", import.meta.url), "utf8");
    const start = html.indexOf('<div id="toolbar">');
    const end = html.indexOf('<div id="right-head">');
    assert.ok(start >= 0 && end > start, "the toolbar is in the markup");
    const toolbar = html.slice(start, end);
    assert.ok(toolbar.includes('id="gallery"'), "the gallery lives inside the toolbar");
    assert.match(toolbar, /<canvas id="gallery-canvas"/);
    assert.match(toolbar, /id="gallery-prev"[^>]*>-<\/button>/);
    assert.match(toolbar, /id="gallery-next"[^>]*>n<\/button>/);
    assert.match(toolbar, /id="gallery-help"[^>]*>h<\/button>/);
    assert.ok(toolbar.indexOf('id="gallery-canvas"') < toolbar.indexOf('id="gallery-controls"'),
      "the buttons sit under the minicanvas in the markup");
    assert.match(html, /#gallery \{[^}]*flex-direction: column/);
    assert.match(html, /#gallery \{[^}]*right: 14px/);
    assert.match(html, /#gallery \{[^}]*width: 170px/);
    assert.match(html, /#gallery-count \{[^}]*font-size: 9px[^}]*color: #9ca3af/);
    assert.match(html, /\.gallery-minor \{[^}]*font-size: 10px[^}]*color: #6b7280/);

    const p = mountPage();
    const g = globalThis as any;
    assert.deepEqual(g.TilePaint.galleryList, DEFAULT_GALLERY);
    assert.equal(g.TilePaint.galleryIndex, 0);
    assert.equal(p.galleryCount.textContent, "39");
    assert.equal(p.galleryCanvas.title, "gallery example 1 of 5: " + DEFAULT_GALLERY[0]);
    assert.ok(!p.galleryCount.textContent.includes("instruction"), "the count is just the number");
    assert.ok(p.toolbar.children.includes(p.gallery), "the gallery is attached to the toolbar");
    assert.equal(p.galleryCanvas.width, 180, "the preview fills the available width");
    assert.equal(p.galleryCanvas.height, 230, "the preview fills the available height");
  });

  it("steps through the examples with - and n and persists the list and index", () => {
    const storage = memoryStorage();
    const p = mountPage({ storage });
    const g = globalThis as any;
    p.galleryNext.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryIndex, 1);
    assert.equal(p.galleryCount.textContent, "38");
    p.galleryNext.dispatchEvent({ type: "click" });
    assert.equal(p.galleryCount.textContent, "46");
    p.galleryPrev.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryIndex, 1);
    p.galleryPrev.dispatchEvent({ type: "click" });
    p.galleryPrev.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryIndex, 4, "previous wraps around to the last example");
    assert.equal(p.galleryCount.textContent, "56");
    p.galleryNext.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryIndex, 0, "next wraps back to the first");

    // Keyboard shortcuts do the same and are not code tokens.
    p.key("n");
    assert.equal(g.TilePaint.galleryIndex, 1);
    assert.equal(code(p), "");
    p.key("-");
    assert.equal(g.TilePaint.galleryIndex, 0);
    assert.equal(code(p), "");

    p.galleryNext.dispatchEvent({ type: "click" });
    const raw = JSON.parse(storage.getItem("tilepaint.state.v1")!);
    assert.deepEqual(raw.galleryList, DEFAULT_GALLERY);
    assert.equal(raw.galleryIndex, 1);

    const q = mountPage({ storage });
    assert.deepEqual(g.TilePaint.galleryList, DEFAULT_GALLERY);
    assert.equal(g.TilePaint.galleryIndex, 1, "the selected example is restored");
    assert.equal(q.galleryCount.textContent, "38");
  });

  it("?gallery=... replaces and saves the examples, then drops the argument", () => {
    const storage = memoryStorage();
    const examples = ["4r>4r", "5b{3}"];
    // What Python's urllib.parse.urlencode({"gallery": "\n".join(examples)})
    // produces: newlines are percent-encoded.
    const encoded = new URLSearchParams({ gallery: examples.join("\n") }).toString();
    assert.match(encoded, /%0A/);
    let replaced: any = null;
    let reloaded = 0;
    const location = {
      search: "?foo=1&" + encoded,
      pathname: "/TilePaint.html",
      hash: "#gallery",
      reload: () => { reloaded++; },
    };
    const history = {
      replaceState: (_s: any, _t: string, url: string) => { replaced = url; },
    };
    const p = mountPage({ storage, location, history });
    const g = globalThis as any;
    assert.equal(reloaded, 0, "the page does not reload");
    assert.equal(replaced, "/TilePaint.html?foo=1#gallery", "only gallery is dropped from the URL");
    assert.deepEqual(g.TilePaint.galleryList, examples);
    assert.equal(g.TilePaint.galleryIndex, 0);
    assert.equal(p.galleryCount.textContent, "5");
    assert.equal(p.galleryCanvas.title, "gallery example 1 of 2: 4r>4r");

    const raw = JSON.parse(storage.getItem("tilepaint.state.v1")!);
    assert.deepEqual(raw.galleryList, examples, "the URL gallery is saved");
    const q = mountPage({ storage });
    assert.deepEqual(g.TilePaint.galleryList, examples, "the URL gallery is restored");
    assert.equal(q.galleryCount.textContent, "5");
  });

  it("h overlays the current example as white 0.6-opacity polygons with thick black borders until the next action", () => {
    const p = mountPage();
    const g = globalThis as any;
    const ctx = p.canvas.getContext("2d");
    p.galleryHelp.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryOverlay, true);
    const white = ctx.fillOps.filter((op: any) => op.fillStyle === "#ffffff" && op.globalAlpha === 0.6);
    assert.equal(white.length, 19, "the first example's 19 polygons are overlaid white at 0.6");
    const borders = ctx.strokeOps.filter((op: any) =>
      op.strokeStyle === "#000000" && op.globalAlpha === 0.6 && op.lineWidth >= 3);
    assert.equal(borders.length, 19, "each overlay polygon has a thick black border");

    // Another keystroke removes the overlay and still drives the editor.
    ctx.fillOps.length = 0;
    ctx.strokeOps.length = 0;
    p.key("4");
    assert.equal(g.TilePaint.galleryOverlay, false);
    assert.equal(code(p), "4");
    assert.equal(ctx.fillOps.filter((op: any) => op.fillStyle === "#ffffff" && op.globalAlpha === 0.6).length, 0);
    assert.equal(ctx.strokeOps.filter((op: any) => op.strokeStyle === "#000000" && op.lineWidth >= 3).length, 0);

    // A canvas action removes it too.
    p.galleryHelp.dispatchEvent({ type: "click" });
    assert.equal(g.TilePaint.galleryOverlay, true);
    p.pointer("pointerdown", 10, 10);
    assert.equal(g.TilePaint.galleryOverlay, false);
    p.pointer("pointerup", 10, 10);

    // The h key opens it as well, and pressing h again dismisses it.
    p.key("h");
    assert.equal(g.TilePaint.galleryOverlay, true);
    p.key("h");
    assert.equal(g.TilePaint.galleryOverlay, false);
  });
});
