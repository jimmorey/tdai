/**
 * Builds TilePaint.html: a click-and-drag tileDrive painting interface.
 *
 * The language is the "simple" subset only: { } braces, 0-9 polygons,
 * the colours r o y g l b p i a k plus ' " t (colour step / trail), and
 * the turns > < . ,.  There is no splicing, so the executed program is
 * exactly the token sequence and every stored polygon can be attributed
 * to the token that created it.
 *
 * Features:
 *  - The canvas renders the stored set; clicking a polygon moves the code
 *    caret to the instruction that created it.
 *  - Dragging from a polygon paints a prospective new polygon relative to
 *    the clicked one (nearest edge -> growth edge, pointer distance ->
 *    side count).  On release the chunk is grafted onto the code's polygon
 *    tree and re-serialized canonically: a leaf source just extends its
 *    path (no new branch), a branched source gets a sibling { ... } branch
 *    after its last child, so no existing code gains nesting.
 *  - The code panel indents by brace nesting, wraps long lines, and moves
 *    the caret up/down/left/right like a text editor.
 *  - The caret position is mirrored on the canvas as a highlighted
 *    polygon: outline, an arrow along its active edge (direction), solid
 *    when the trail is on and hatched when off, tinted by its colour.
 *
 * The page inlines the compiled sources (see bundle.js) so it runs
 * straight from file://.
 *
 * Run with: npm run tilepaint  (or node dist/test/buildTilePaint.js)
 */
import { writeFileSync } from "node:fs";
import { assertSelfContained, bundle, rootUrl } from "./bundle.js";

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>TilePaint — drag to grow tileDrive patterns</title>
<style>
  :root {
    --accent: #e11d48; --ink: #111827; --muted: #6b7280; --panel: #ffffff;
    --gutter: #f3f4f6; --code-bg: #fbfbfd;
  }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; font-family: system-ui, sans-serif; background: #eef0f3;
    color: var(--ink); overflow: hidden;
  }
  /* ---- canvas side ---- */
  #left { flex: 1 1 auto; display: flex; flex-direction: column; min-width: 0; }
  #help {
    padding: 6px 14px; font-size: 12px; color: var(--muted);
    background: #fafafa; border-bottom: 1px solid #e5e7eb; line-height: 1.7;
  }
  #help code { background: #eef0f3; padding: 1px 5px; border-radius: 3px; color: #374151; }
  #help b { color: var(--accent); }
  #stage { position: relative; flex: 1; overflow: hidden; }
  #canvas { position: absolute; inset: 0; display: block; background: #fff; cursor: crosshair; }
  #empty-note {
    position: absolute; top: 12px; left: 14px; color: #9ca3af; font-size: 13px;
    pointer-events: none; transition: opacity .3s;
  }
  #status {
    padding: 4px 14px; font-size: 12px; color: #374151; background: #fff;
    border-top: 1px solid #e5e7eb; min-height: 16px; font-family: ui-monospace, monospace;
  }
  #status.error { color: #b00020; font-weight: 600; }

  /* ---- code side ---- */
  #right {
    flex: 0 0 auto; width: 380px; max-width: 46vw; display: flex; flex-direction: column;
    background: var(--panel); border-left: 2px solid #d1d5db;
  }
  #right-head {
    padding: 8px 14px 6px; font-size: 11px; letter-spacing: .08em;
    text-transform: uppercase; color: var(--muted);
  }
  #codewrap { flex: 1; overflow: auto; background: var(--code-bg); }
  #code {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 15px; line-height: 1.55; padding: 8px 10px 40px 0;
    caret-color: transparent; user-select: none; white-space: pre-wrap;
    word-break: break-word; overflow-wrap: anywhere;
  }
  .line { display: block; white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; }
  .gutter {
    display: inline-block; width: 2.6ch; text-align: right; margin-right: .7ch;
    color: #c7cbd1; user-select: none;
  }
  .indent { color: #d7dae0; }
  .tok { white-space: pre; }
  .tk-dig { color: var(--accent); font-weight: 700; }
  .tk-col { color: #2563eb; font-weight: 700; }
  .tk-trn { color: #7c3aed; font-weight: 700; }
  .tk-brace { color: #059669; font-weight: 700; }
  .tk-other { color: #374151; }
  .caret {
    display: inline-block; width: 2px; height: 1.15em; vertical-align: -0.18em;
    background: var(--ink); animation: blink 1s step-end infinite;
  }
  @keyframes blink { 50% { opacity: 0; } }

  #bigbar { padding: 6px 14px; border-top: 1px solid #e5e7eb; font-size: 12px; color: var(--muted); }
  #clearbtn {
    font-size: 12px; padding: 3px 10px; border: 1px solid #cbd5e1; border-radius: 6px;
    background: #fff; color: #334155; cursor: pointer;
  }
  #clearbtn:hover { background: #f1f5f9; }
  #readout { margin-left: 10px; font-family: ui-monospace, monospace; }
</style>
</head>
<body>
<div id="left">
  <div id="help">
    <b>type</b> <code>0-9</code> polygon · <code>r o y g l b p i a k</code> colour ·
    <code>' "</code> step colour · <code>t</code> trail · <code>&gt; &lt; . ,</code> turn ·
    <code>{ }</code> branch &nbsp;|&nbsp;
    <b>click</b> a tile to jump the caret &nbsp;|&nbsp;
    <b>drag</b> a tile to paint a branch (nearest edge &rarr; side, distance &rarr; sides)
  </div>
  <div id="stage">
    <canvas id="canvas"></canvas>
    <div id="empty-note">click a tile to jump to its code · drag a tile to paint a branch</div>
  </div>
  <div id="status"></div>
</div>
<div id="right">
  <div id="right-head">code &mdash; executed instructions</div>
  <div id="codewrap"><div id="code"></div></div>
  <div id="bigbar">
    <button id="clearbtn">clear</button>
    <span id="readout"></span>
  </div>
</div>
<script>
${bundle}
</script>
<script>
(function () {
  "use strict";
  const T = globalThis.TDAI;
  const SIDES = T.SIDES_BY_INSTRUCTION;       // "2".."1" -> side counts
  const COLOUR = T.COLOUR_BY_INSTRUCTION;     // "r".."k" -> colour index
  const COLOUR_CHARS = Object.keys(COLOUR).join("");
  const DIGITS = "0123456789";
  const TURNS = "><.,";
  const SINGLE = new Set([...DIGITS, ...COLOUR_CHARS, ...TURNS, "t", "{", "}"]);

  const canvas = document.getElementById("canvas");
  const stage = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const codeEl = document.getElementById("code");
  const codeWrap = document.getElementById("codewrap");
  const statusEl = document.getElementById("status");
  const emptyNote = document.getElementById("empty-note");
  const readout = document.getElementById("readout");
  document.getElementById("clearbtn").addEventListener("click", () => {
    tokens.length = 0; cursor = 0; rerender();
  });

  // ---- Model -------------------------------------------------------
  // tokens: the executed instruction sequence (one char each, in the
  // simple language). cursor: index into tokens (0..tokens.length).
  let tokens = [];
  let cursor = 0;

  // Results of the last instrumented execution.
  let model = {
    set: null,          // PolygonSet of stored polygons
    current: null,      // current polygon at end
    srcOf: new Map(),   // polygon id -> source token index
    tokenStates: [],    // tokenStates[i] = state before token i
    error: null,
  };

  // Drag state while painting a branch.
  let drag = null;      // { originToken, originPoly, edge, sides, preview, colour, trail }

  // ---- Instrumented executor ---------------------------------------
  // A faithful re-implementation of the simple-language subset of
  // tileDrive's execute(), recording (a) which token created each stored
  // polygon and (b) the interpreter state before every token.
  function interpret(script) {
    const geometry = new T.EuclideanGeometry();
    const set = new T.PolygonSet(geometry);
    const srcOf = new Map();
    const tokenStates = [];

    let cur = T.defaultCurrent(geometry);
    const initial = {
      spec: cur.spec, geometry: geometry,
      direction: cur.direction, colour: cur.colour, leaveTrail: cur.leaveTrail,
    };
    const stack = [];

    const snapshot = (p) => ({
      n: p.n,
      direction: p.direction,
      colour: p.colour,
      leaveTrail: p.leaveTrail,
      spec: { a: { x: p.spec.a.x, y: p.spec.a.y }, b: { x: p.spec.b.x, y: p.spec.b.y }, n: p.spec.n },
      geometry: p.geometry,
      id: p.id,
    });

    const persist = (poly, srcIndex) => {
      if (poly.spec.n === 2) return poly;
      for (const victim of set.findOverlapping(poly.spec)) set.remove(victim.id);
      const stored = set.addPolygon(poly);
      srcOf.set(stored.id, srcIndex);
      return stored;
    };

    for (let i = 0; i < script.length; i++) {
      const ch = script[i];
      // Record state BEFORE the token executes.
      tokenStates[i] = { poly: snapshot(cur) };

      if (ch === "{") {
        stack.push({ poly: cur, direction: cur.direction, colour: cur.colour, leaveTrail: cur.leaveTrail });
        continue;
      }
      if (ch === "}") {
        const s = stack.pop();
        if (!s) throw new T.TileDriveError("unmatched '}'");
        s.poly.direction = s.direction;
        s.poly.colour = s.colour;
        s.poly.leaveTrail = s.leaveTrail;
        cur = s.poly;
        continue;
      }
      if (ch === "<" || ch === ">" || ch === "," || ch === ".") {
        // "," and "." are the unshifted forms of "<" and ">".
        const left = ch === "<" || ch === ",";
        if (left) cur.left(); else cur.right();
        continue;
      }
      if (ch === "t") { cur.leaveTrail = !cur.leaveTrail; continue; }
      const ci = COLOUR[ch];
      if (ci !== undefined) {
        cur.changeColour(ci);
        if (cur.leaveTrail) cur = persist(cur, i);
        continue;
      }
      if (ch === '"' || ch === "'") {
        cur.changeColour(ch === '"' ? T.COLOUR_STEP_UP[cur.colour] : T.COLOUR_STEP_DOWN[cur.colour]);
        if (cur.leaveTrail) cur = persist(cur, i);
        continue;
      }
      const ns = SIDES[ch];
      if (ns === undefined) throw new T.TileDriveError("unknown instruction '" + ch + "'");

      const [from, to] = cur.edge();
      const spec = { a: to, b: from, n: ns };
      const grown = new T.RegularPolygon(T.UNATTACHED_ID, spec, cur.geometry, {
        colour: cur.colour, leaveTrail: cur.leaveTrail,
      });
      if (grown.leaveTrail) cur = persist(grown, i);
      else cur = grown;
    }
    if (stack.length) throw new T.TileDriveError("unmatched '{'");

    // tokenStates has an entry per token; add one past the end for the
    // caret sitting after the last token.
    tokenStates[script.length] = { poly: snapshot(cur) };
    return { set, current: cur, srcOf, tokenStates, error: null, geometry, initial };
  }

  // ---- Re-execute + redraw -----------------------------------------
  function refresh() {
    codeEl.innerHTML = "";
    statusEl.classList.remove("error");
    try {
      model = interpret(tokens.join(""));
    } catch (err) {
      model.error = err;
    }
    renderCanvas();
    renderCode();
    renderStatus();
  }

  // ---- Canvas ------------------------------------------------------
  let view = { scale: 100, ox: 0, oy: 0, w: 0, h: 0, minX: 0, maxY: 0 };

  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = stage.clientWidth || 300;
    const h = stage.clientHeight || 200;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    return { dpr, w, h };
  }

  function computeView(dpr) {
    const set = model.set;
    const cur = model.current;
    const boxes = [];
    if (set) for (const p of set.list()) boxes.push(p.bbox);
    if (cur) boxes.push(cur.bbox);
    const seed = { minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 };
    boxes.push(seed);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of boxes) {
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    if (!isFinite(minX)) { minX = -0.5; maxX = 0.5; minY = -0.5; maxY = 0.5; }
    // Include the drag preview in the framing.
    if (drag && drag.preview) {
      const b = drag.preview.bbox;
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    // 10x10 world-unit minimum window centred on the origin.
    const halfX = Math.max(5, -minX, maxX);
    const halfY = Math.max(5, -minY, maxY);
    const pad = 28;
    const availW = canvas.width / dpr - 2 * pad;
    const availH = canvas.height / dpr - 2 * pad;
    let scale = Math.min(availW / (2 * halfX), availH / (2 * halfY));
    if (!isFinite(scale) || scale <= 0) scale = 100;
    scale = Math.min(scale, 100000);
    const w = canvas.width / dpr, h = canvas.height / dpr;
    // world (0,0) at canvas centre; screen = (x*scale + cx, -y*scale + cy)
    view = { scale, w, h, ox: w / 2, oy: h / 2, minX, maxY };
  }

  const toScreen = (p) => [view.ox + p.x * view.scale, view.oy - p.y * view.scale];
  const toWorld = (sx, sy) => ({ x: (sx - view.ox) / view.scale, y: (view.oy - sy) / view.scale });

  function cssColour(index) {
    const c = T.TD_COLOURS[((index % 10) + 10) % 10];
    return "rgb(" + c.r + "," + c.g + "," + c.b + ")";
  }

  function tracePath(poly) {
    ctx.beginPath();
    const vs = poly.vertices;
    const s0 = toScreen(vs[0]);
    ctx.moveTo(s0[0], s0[1]);
    for (let i = 1; i < vs.length; i++) {
      const s = toScreen(vs[i]);
      ctx.lineTo(s[0], s[1]);
    }
    if (poly.n > 2) ctx.closePath();
  }

  function renderCanvas() {
    const dpr = window.devicePixelRatio || 1;
    sizeCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    computeView(dpr);

    // Background.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, view.w, view.h);
    drawGrid();

    const set = model.set;
    if (!set) { emptyNote.style.opacity = tokens.length ? "0" : "1"; return; }

    // Stored tiles.
    for (const poly of set) {
      tracePath(poly);
      if (poly.n === 2) {
        ctx.strokeStyle = cssColour(poly.colour);
        ctx.lineWidth = 2; ctx.stroke();
      } else {
        ctx.fillStyle = cssColour(poly.colour);
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.25)"; ctx.lineWidth = 1.5; ctx.stroke();
      }
    }

    // Drag preview (prospective polygon), not yet in the code.
    if (drag && drag.preview) {
      tracePath(drag.preview);
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = cssColour(drag.preview.colour);
      if (drag.preview.n > 2) ctx.fill();
      ctx.restore();
      ctx.strokeStyle = "#0ea5e9"; ctx.lineWidth = 3; ctx.stroke();
      // Link line from origin polygon centre to the preview's centre.
      const pv = drag.preview;
      if (pv.n > 2) {
        const pc = pv.geometry.circumcenter(pv.spec.a, pv.spec.b, pv.n);
        const [psx, psy] = toScreen(pc);
        const [ox, oy] = toScreen(drag.originCenter);
        ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(psx, psy);
        ctx.strokeStyle = "rgba(14,165,233,0.5)"; ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
        // Centre marker: the pointer sits here, showing the new centre.
        ctx.beginPath();
        ctx.moveTo(psx - 6, psy); ctx.lineTo(psx + 6, psy);
        ctx.moveTo(psx, psy - 6); ctx.lineTo(psx, psy + 6);
        ctx.strokeStyle = "#0369a1"; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(psx, psy, 3, 0, Math.PI * 2);
        ctx.fillStyle = "#0ea5e9"; ctx.fill();
      }
    }

    // Caret highlight: the current polygon at the cursor, if any.
    drawCaretHighlight();

    emptyNote.style.opacity = (set.size === 0 && tokens.length === 0) ? "1" : "0";
  }

  function drawGrid() {
    // Faint unit grid around the origin to keep orientation.
    const s = view.scale;
    if (s < 12) return;
    ctx.strokeStyle = "rgba(0,0,0,0.05)";
    ctx.lineWidth = 1;
    const worldLeft = Math.floor(-view.ox / s) - 1;
    const worldRight = Math.ceil((view.w - view.ox) / s) + 1;
    const worldTop = Math.ceil(view.oy / s) + 1;
    const worldBot = Math.floor((view.oy - view.h) / s) - 1;
    ctx.beginPath();
    for (let x = worldLeft; x <= worldRight; x++) {
      const sx = Math.round(view.ox + x * s) + 0.5;
      ctx.moveTo(sx, 0); ctx.lineTo(sx, view.h);
    }
    for (let y = worldBot; y <= worldTop; y++) {
      const sy = Math.round(view.oy - y * s) + 0.5;
      ctx.moveTo(0, sy); ctx.lineTo(view.w, sy);
    }
    ctx.stroke();
    // Axes.
    ctx.strokeStyle = "rgba(0,0,0,0.14)";
    ctx.beginPath();
    ctx.moveTo(Math.round(view.ox) + 0.5, 0); ctx.lineTo(Math.round(view.ox) + 0.5, view.h);
    ctx.moveTo(0, Math.round(view.oy) + 0.5); ctx.lineTo(view.w, Math.round(view.oy) + 0.5);
    ctx.stroke();
  }

  // Build a RegularPolygon from a tokenStates snapshot.
  function polyFromState(state) {
    return new T.RegularPolygon(T.UNATTACHED_ID, state.spec, state.geometry || new T.EuclideanGeometry(), {
      direction: state.direction, colour: state.colour, leaveTrail: state.leaveTrail,
    });
  }

  function drawCaretHighlight() {
    if (!model.tokenStates || cursor > tokens.length) return;
    const st = model.tokenStates[cursor];
    if (!st || !st.poly) return;
    const p = st.poly;
    if (p.n <= 2 && (p.spec.a.x === p.spec.b.x && p.spec.a.y === p.spec.b.y)) return;
    const poly = polyFromState(p);

    const col = cssColour(p.colour);
    ctx.setLineDash([]);

    if (p.leaveTrail) {
      // Solid translucent fill (trail on: this polygon persists).
      ctx.save();
      tracePath(poly);
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.restore();
    } else {
      // Hatched fill (trail off: transient polygon). Build the path, clip
      // to it, then rule diagonal lines across the whole viewport; the
      // clip confines them to the polygon.
      ctx.save();
      tracePath(poly);
      ctx.clip();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      const step = 9;
      for (let d = -view.h; d < view.w + view.h; d += step) {
        ctx.moveTo(d, 0); ctx.lineTo(d + view.h, view.h);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Outline in the polygon's colour, bright and thick.
    ctx.save();
    tracePath(poly);
    ctx.strokeStyle = col;
    ctx.lineWidth = 4;
    ctx.globalAlpha = 0.95;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 1;
    ctx.stroke();
    ctx.restore();

    // Direction arrow along the active edge.
    if (p.n > 2) {
      const [from, to] = poly.edge();
      const a = toScreen(from), b = toScreen(to);
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const nx = -dy, ny = dx; // inward normal (toward centre)
      const alen = Math.min(len, 34);
      const tipX = mx + dx * alen / 2, tipY = my + dy * alen / 2;
      ctx.save();
      ctx.strokeStyle = "#111827"; ctx.fillStyle = col;
      ctx.lineWidth = 2.5; ctx.setLineDash([]);
      // Arrow shaft offset toward the interior so it rides the highlight.
      const off = Math.min(len / 6, 8);
      const sx0 = mx - dx * alen / 2 + nx * off, sy0 = my - dy * alen / 2 + ny * off;
      ctx.beginPath(); ctx.moveTo(sx0, sy0); ctx.lineTo(tipX + nx * off, tipY + ny * off); ctx.stroke();
      const hx = tipX + nx * off, hy = tipY + ny * off;
      const ah = 8;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx - dx * ah + nx * ah * 0.6, hy - dy * ah + ny * ah * 0.6);
      ctx.lineTo(hx - dx * ah - nx * ah * 0.6, hy - dy * ah - ny * ah * 0.6);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  // ---- Code panel --------------------------------------------------
  function tokenClass(ch) {
    if (ch === "{" || ch === "}") return "tk-brace";
    if (SIDES[ch] !== undefined) return "tk-dig";
    if (COLOUR[ch] !== undefined) return "tk-col";
    if (TURNS.indexOf(ch) >= 0) return "tk-trn";
    return "tk-other";
  }

  // Lay the token stream out as indented, wrapped lines. Each "{" ends
  // its line and opens a deeper indent; each "}" begins a new line at the
  // shallower indent and keeps going (so a trailing sibling resumes the
  // parent). Returns [{ indent, items: [{ch, index}] }].
  function layout() {
    const lines = [];
    let cur = { indent: 0, items: [] };
    const push = () => { lines.push(cur); };
    for (let i = 0; i < tokens.length; i++) {
      const ch = tokens[i];
      if (ch === "{") {
        cur.items.push({ ch, index: i });
        push();
        cur = { indent: cur.indent + 1, items: [] };
      } else if (ch === "}") {
        if (cur.items.length) push();
        cur = { indent: Math.max(0, cur.indent - 1), items: [{ ch, index: i }] };
      } else {
        cur.items.push({ ch, index: i });
      }
    }
    if (cur.items.length) push();
    else if (lines.length === 0) push();
    return lines;
  }

  // Render the token stream with nest indentation and soft-wrapping.
  function renderCode() {
    codeEl.innerHTML = "";
    const lines = layout();

    let caretPlaced = false;
    for (const ln of lines) {
      const div = document.createElement("div");
      div.className = "line";
      const gut = document.createElement("span");
      gut.className = "gutter";
      gut.textContent = "";
      div.appendChild(gut);
      if (ln.indent > 0) {
        const ind = document.createElement("span");
        ind.className = "indent";
        ind.textContent = "\u2502 ".repeat(ln.indent);
        div.appendChild(ind);
      }
      for (const it of ln.items) {
        if (it.index === cursor) { div.appendChild(makeCaret()); caretPlaced = true; }
        const span = document.createElement("span");
        span.className = "tok " + tokenClass(it.ch);
        span.textContent = it.ch;
        div.appendChild(span);
      }
      codeEl.appendChild(div);
    }
    // Caret at end of stream.
    if (!caretPlaced) {
      const div = document.createElement("div");
      div.className = "line";
      const gut = document.createElement("span");
      gut.className = "gutter";
      div.appendChild(gut);
      if (lines.length) {
        const ind = document.createElement("span");
        ind.className = "indent";
        ind.textContent = "\u2502 ".repeat(lines[lines.length - 1].indent);
        div.appendChild(ind);
      }
      div.appendChild(makeCaret());
      codeEl.appendChild(div);
    }
  }

  function makeCaret() {
    const c = document.createElement("span");
    c.className = "caret";
    return c;
  }

  function renderStatus() {
    const set = model.set;
    if (model.error) {
      statusEl.classList.add("error");
      statusEl.textContent = "ERROR: " + (model.error.message || String(model.error));
      readout.textContent = "";
      return;
    }
    statusEl.classList.remove("error");
    const cur = model.current;
    statusEl.textContent =
      "tiles " + (set ? set.size : 0) +
      " · caret " + cursor + "/" + tokens.length +
      (cur ? " · current n=" + cur.n + " dir=" + cur.direction +
        " colour=" + cur.colour + " trail=" + cur.leaveTrail : "");
    readout.textContent = drag
      ? "painting: " + drag.sides + " sides, edge " + drag.edge
      : "";
  }

  // ---- Editing -----------------------------------------------------
  function insertToken(ch) {
    tokens.splice(cursor, 0, ch);
    cursor++;
    refresh();
  }

  function moveCursor(delta) {
    cursor = Math.max(0, Math.min(tokens.length, cursor + delta));
    renderCode();
    renderCanvas();
    renderStatus();
  }

  // ---- Resolve a click to a polygon + its source token ------------
  // Rebuild the stored polygons as plain objects with a source index so
  // hit-testing can report which token created the clicked tile.
  function storedPolys() {
    const out = [];
    if (!model.set) return out;
    for (const p of model.set.list()) {
      out.push({ poly: p, src: model.srcOf.has(p.id) ? model.srcOf.get(p.id) : null });
    }
    return out;
  }

  function hitTest(sx, sy) {
    const w = toWorld(sx, sy);
    const geom = new T.EuclideanGeometry();
    // Topmost (last drawn) first.
    const list = storedPolys();
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i].poly;
      if (p.n === 2) continue;
      if (geom.containsPoint(w, p.vertices)) return { poly: p, src: list[i].src };
    }
    return null;
  }

  // ---- Drag: paint a branch ---------------------------------------
  function nearestEdge(poly, world) {
    // Index of the edge of the polygon (0..n-1) whose outward direction the
    // pointer is nearest. The outward direction of an edge is simply its
    // midpoint minus the centre, so this works for either winding.
    const vs = poly.vertices;
    const c = poly.geometry.circumcenter(poly.spec.a, poly.spec.b, poly.n);
    let best = 0, bestDot = -Infinity;
    for (let k = 0; k < vs.length; k++) {
      const a = vs[k], b = vs[(k + 1) % vs.length];
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      let ox = mx - c.x, oy = my - c.y;           // outward direction
      const ol = Math.hypot(ox, oy) || 1; ox /= ol; oy /= ol;
      let dx = world.x - c.x, dy = world.y - c.y; // pointer from centre
      const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
      const dot = dx * ox + dy * oy;
      if (dot > bestDot) { bestDot = dot; best = k; }
    }
    return best;
  }

  function sideCountFor(poly, edge, world) {
    // Choose the side count (2..11) whose new polygon would have its
    // CENTRE closest to the pointer, so the pointer reads as the centre of
    // the polygon being painted. The new polygon grows across a fixed edge
    // of length s, so its circumcentre sits at
    //   edgeMidpoint + outwardNormal * apothem(n),
    // with apothem(n) = s / (2 tan(pi/n)) (0 for the n = 2 line).
    const geom = poly.geometry;
    const vs = poly.vertices;
    const a = vs[edge], b = vs[(edge + 1) % vs.length];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    // Outward unit normal (away from the origin polygon's centre).
    const c = geom.circumcenter(poly.spec.a, poly.spec.b, poly.n);
    let nx = mx - c.x, ny = my - c.y;
    const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
    const s = geom.edgeLength(poly.spec.a, poly.spec.b) || 1;
    let best = 2, bestD = Infinity;
    for (let n = 2; n <= 11; n++) {
      const apothem = s / (2 * Math.tan(Math.PI / n));
      const cx = mx + nx * apothem, cy = my + ny * apothem;
      const d = Math.hypot(world.x - cx, world.y - cy);
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  function previewPolygon(originPoly, edge, sides) {
    // Grow "sides" sides across the origin polygon's edge "edge", traversed
    // in reverse (exactly as a digit instruction would).
    const vs = originPoly.vertices;
    const a = vs[edge], b = vs[(edge + 1) % vs.length];
    const spec = { a: { x: b.x, y: b.y }, b: { x: a.x, y: a.y }, n: sides };
    try {
      return new T.RegularPolygon(T.UNATTACHED_ID, spec, originPoly.geometry, {
        colour: originPoly.colour, leaveTrail: true,
      });
    } catch (e) { return null; }
  }

  // ---- Polygon tree ------------------------------------------------
  // The code is the serialization of a forest of polygon nodes. A node is
  // one growth step: the modifier instructions (turns / colour / trail)
  // that prepare the current polygon, a digit that grows the new polygon,
  // and the list of child polygons grown from it. Keeping the tree as the
  // structure (rather than patching a token string) means branches can only
  // be inserted where they really belong, so no redundant nesting arises.
  //
  // parseForest()  : tokens -> { roots, nodeByDigit, tail }  (nodeByDigit
  //                  maps a token index to the node its digit created; tail
  //                  is the run of modifier tokens after the last digit,
  //                  which belongs to no node but must round-trip)
  // serialize()    : roots  -> tokens (canonical: a final, terminal child
  //                  chains on without braces; every other child is braced).
  //                  When 'mark' is given, mark.pos is set to the index of
  //                  that node's digit token in the output.
  function parseForest(toks) {
    const ROOT = { digitToken: -1 };
    const roots = [];
    const nodeByDigit = new Map();
    const stack = [];
    let current = ROOT;
    let mods = [];
    let lastDigit = -1;
    let unmatched = 0;         // currently unmatched '{' count
    let openAtLast = 0;        // unmatched '{' right after the last digit
    for (let i = 0; i < toks.length; i++) {
      const ch = toks[i];
      if (ch === "{") { unmatched++; stack.push(current); continue; }
      if (ch === "}") { unmatched--; current = stack.pop() || ROOT; if (unmatched < 0) unmatched = 0; continue; }
      const ns = SIDES[ch];
      if (ns === undefined) { mods.push(ch); continue; }
      const node = { mods, digit: ch, children: [], digitToken: i };
      (current === ROOT ? roots : current.children).push(node);
      nodeByDigit.set(i, node);
      current = node;
      mods = [];
      lastDigit = i;
      openAtLast = unmatched;
    }
    // Tokens after the last digit: leading modifiers there are modifiers of
    // the NEXT node the user types and must round-trip; trailing '}'s close
    // groups already accounted for by the tree (serialize re-emits those
    // braces around the children that need them) and are dropped. A '{'
    // opened after the last digit is unmatched code (the page would show a
    // parse error) — keep from there on so the error state survives too.
    const cut = toks.length - openAtLast;
    return { roots, nodeByDigit, tail: toks.slice(lastDigit + 1, Math.max(lastDigit + 1, cut)) };
  }

  // Serialize a node/forest to a canonical token list. A node's final child
  // always chains on WITHOUT braces (the origin is current right after its
  // digit, so it reads as the plain path continuation — e.g. 4{3}4 rather
  // than 4{3}{4}); every other child is wrapped in its own braces. Roots
  // behave like the children of a virtual root, so each root but the last
  // is braced and the final root chains on bare.
  function serialize(roots, tail, mark) {
    const out = [];
    const emit = (node) => {
      for (const m of node.mods) out.push(m);
      if (mark && node === mark.node) mark.pos = out.length;
      out.push(node.digit);
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (i < node.children.length - 1) {
          out.push("{");
          emit(child);
          out.push("}");
        } else {
          emit(child); // final child: plain path continuation
        }
      }
    };
    for (let i = 0; i < roots.length; i++) {
      if (i < roots.length - 1) {
        out.push("{");
        emit(roots[i]);
        out.push("}");
      } else {
        emit(roots[i]);
      }
    }
    if (tail) for (const t of tail) out.push(t);
    return out;
  }

  // ---- Pointer handling --------------------------------------------
  function localPoint(ev) {
    const r = canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (model.error) return;
    const [sx, sy] = localPoint(ev);
    const hit = hitTest(sx, sy);
    if (!hit) return;
    canvas.setPointerCapture(ev.pointerId);
    const originPoly = hit.poly;
    const geom = originPoly.geometry;
    const world = toWorld(sx, sy);
    const edge = nearestEdge(originPoly, world);
    const sides = sideCountFor(originPoly, edge, world);
    const preview = previewPolygon(originPoly, edge, sides);
    const centre = geom.circumcenter(originPoly.spec.a, originPoly.spec.b, originPoly.n);
    drag = {
      originPoly, originToken: hit.src, edge, sides, preview,
      originCenter: centre, pointer: [sx, sy], moved: false,
    };
    renderCanvas();
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (model.error) return;
    const [sx, sy] = localPoint(ev);
    if (drag) {
      const world = toWorld(sx, sy);
      drag.edge = nearestEdge(drag.originPoly, world);
      drag.sides = sideCountFor(drag.originPoly, drag.edge, world);
      drag.preview = previewPolygon(drag.originPoly, drag.edge, drag.sides);
      drag.pointer = [sx, sy];
      drag.moved = true;
      renderCanvas();
      renderStatus();
      return;
    }
    // Hover feedback.
    const hit = hitTest(sx, sy);
    canvas.style.cursor = hit ? "grab" : "crosshair";
  });

  canvas.addEventListener("pointerup", (ev) => {
    if (!drag) return;
    const [sx, sy] = localPoint(ev);
    const d = drag; drag = null;
    if (!d.moved) {
      // A click: jump the code caret to just after the token that created
      // the tile, so the caret highlight shows that very polygon.
      if (d.originToken !== null && d.originToken !== undefined) {
        cursor = Math.min(tokens.length, d.originToken + 1);
        renderCode(); renderCanvas(); renderStatus();
        scrollCaretIntoView();
      } else {
        renderCanvas();
      }
      return;
    }
    // A drag: commit the branch into the code and re-execute.
    commitBranch(d);
  });

  canvas.addEventListener("pointercancel", () => { drag = null; renderCanvas(); });

  function scrollCaretIntoView() {
    const c = codeEl.querySelector(".caret");
    if (c && c.scrollIntoView) c.scrollIntoView({ block: "nearest" });
  }

  // ---- Branch commit -----------------------------------------------
  // Build the code for a new polygon chunk grown from "originPoly" (edge
  // and side count chosen by the drag), graft it onto the polygon tree, and
  // re-serialize the code. Growing is height-neutral where possible:
  //  - If the origin node is a leaf, the new node becomes its only child,
  //    which canonical serialization chains on WITHOUT braces — the leaf
  //    simply extends, no new branch is formed.
  //  - If the origin already has children, the new node is appended after
  //    the last child; serialization renders it as a sibling "{ ... }"
  //    branch at the origin's own depth, executed last among the origin's
  //    children. No existing subtree gains nesting.
  function commitBranch(d) {
    const k = d.originToken;
    if (k === null || k === undefined) { renderCanvas(); return; }

    // State just AFTER the origin token executed: this is the origin
    // polygon as the code created it (its initial direction/colour).
    const after = model.tokenStates[k + 1] && model.tokenStates[k + 1].poly;
    if (!after) { renderCanvas(); return; }
    const originDir = after.direction;    // active edge right after creation
    const originN = after.n;              // sides of the origin polygon
    if (!(originN >= 2)) { renderCanvas(); return; }

    // Find the origin's node in the polygon forest.
    const forest = parseForest(tokens);
    const originNode = forest.nodeByDigit.get(k);
    if (!originNode) { renderCanvas(); return; }

    // Desired absolute edge index on the origin polygon (as displayed).
    const targetEdge = ((d.edge % originN) + originN) % originN;

    // Turns to reach targetEdge from originDir, using the language's
    // convention (">" = +1 clockwise, "<" = -1). Pick the shorter way.
    let delta = ((targetEdge - originDir) % originN + originN) % originN;
    const turns = delta <= originN - delta ? ">".repeat(delta) : "<".repeat(originN - delta);

    // The branch carries the origin's colour/trail (already current at
    // that point), so no colour/trail instruction is needed.
    // Side count -> instruction digit: "2".."9" for 2..9 sides, "0" for 10
    // (decagon) and "1" for 11 (hendecagon) — each a single character.
    const digit = d.sides < 10 ? String(d.sides) : String(d.sides - 10);

    // Graft the new node after the origin's last child and re-serialize
    // canonically; the tree decides braced-vs-bare, and the caret is found
    // by the serialization mark.
    const childNode = { mods: turns.split(""), digit, children: [], digitToken: -1 };
    originNode.children.push(childNode);
    const mark = { node: childNode, pos: -1 };
    tokens = serialize(forest.roots, forest.tail, mark);
    cursor = mark.pos >= 0 ? mark.pos + 1 : tokens.length;
    refresh();
    scrollCaretIntoView();
  }

  // ---- Keyboard ----------------------------------------------------
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === "ArrowLeft") { e.preventDefault(); moveCursor(-1); return; }
    if (k === "ArrowRight") { e.preventDefault(); moveCursor(1); return; }
    if (k === "ArrowUp") { e.preventDefault(); moveCursorUpDown(-1); return; }
    if (k === "ArrowDown") { e.preventDefault(); moveCursorUpDown(1); return; }
    if (k === "Home") { e.preventDefault(); cursor = 0; refresh(); scrollCaretIntoView(); return; }
    if (k === "End") { e.preventDefault(); cursor = tokens.length; refresh(); scrollCaretIntoView(); return; }
    if (k === "Backspace") {
      e.preventDefault();
      if (cursor > 0) { tokens.splice(cursor - 1, 1); cursor--; refresh(); scrollCaretIntoView(); }
      return;
    }
    if (k === "Delete") {
      e.preventDefault();
      if (cursor < tokens.length) { tokens.splice(cursor, 1); refresh(); scrollCaretIntoView(); }
      return;
    }
    if (k === "Enter") { e.preventDefault(); return; }
    if (k.length !== 1) return;
    if (k === " " || k === "\\t" || k === "\\n" || k === "\\r") { e.preventDefault(); return; }
    if (!SINGLE.has(k)) { e.preventDefault(); return; }
    e.preventDefault();
    insertToken(k);
    scrollCaretIntoView();
  });

  // Up/Down: move the caret between visual lines (by nesting depth order),
  // approximating a text editor.
  function moveCursorUpDown(dir) {
    const lines = layout();
    if (!lines.length) return;
    // Locate the caret's line and column (column = its position among the
    // line's token slots). A caret at end-of-stream lives past the last
    // line's tokens.
    let li = lines.length - 1, col = lines[li].items.length;
    for (let i = 0; i < lines.length; i++) {
      const items = lines[i].items;
      for (let j = 0; j < items.length; j++) {
        if (items[j].index === cursor) { li = i; col = j; i = lines.length; break; }
      }
    }
    const target = li + dir;
    if (target < 0 || target >= lines.length) return;
    const items = lines[target].items;
    if (items.length === 0) { cursor = target === 0 ? 0 : tokens.length; refresh(); scrollCaretIntoView(); return; }
    const j = Math.max(0, Math.min(items.length - 1, col));
    cursor = items[j].index;
    refresh();
    scrollCaretIntoView();
  }

  // ---- Init --------------------------------------------------------
  refresh();
  window.addEventListener("resize", () => { renderCanvas(); });
})();
</script>
</body>
</html>
`;

const outPath = rootUrl("TilePaint.html");
assertSelfContained(page);
writeFileSync(outPath, page, "utf8");
console.log(`wrote ${outPath.pathname} (${page.length} bytes, self-contained)`);
