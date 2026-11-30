/**
 * Builds Drive.html: an interactive, self-contained Drive page for the
 * tileDrive language. A canvas renders the polygon set (via
 * drawToCanvas) and a custom text panel shows the exact string that was
 * handed to execute(). The panel owns a logical cursor: single-character
 * instructions commit immediately, while multi-character instructions
 * ("+", "m", "f", "s", "x", "v", "/", "|", "?", "[") are built in a
 * floating panel and only added to the script once complete. Escape
 * aborts the instruction under construction.
 *
 * Like TDTest.html the page inlines the rbush UMD bundle plus the
 * compiled sources, so it runs straight from file://.
 *
 * Run with: npm run drive  (or node dist/test/buildDrive.js)
 */
import { writeFileSync } from "node:fs";
import { assertSelfContained, bundle, rootUrl } from "./bundle.js";

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>Drive — interactive tileDrive</title>
<style>
  :root { --accent: #e11d48; --ink: #111827; --muted: #6b7280; }
  html, body { height: 100%; margin: 0; }
  body {
    display: flex; flex-direction: column; font-family: system-ui, sans-serif;
    background: #f5f5f7; color: var(--ink); overflow: hidden;
  }
  #help {
    padding: 5px 14px; font-size: 12px; color: var(--muted);
    background: #fafafa; border-bottom: 1px solid #eee; white-space: nowrap;
    overflow-x: auto;
  }
  #help code { background: #eee; padding: 1px 4px; border-radius: 3px; color: #374151; }
  #help .key { color: var(--accent); font-weight: 600; }
  #stage { position: relative; flex: 1; overflow: hidden; display: flex; }
  #canvas { flex: 1; display: block; background: #fff; }
  #panel {
    border-top: 2px solid #d1d5db; background: #fff; padding: 10px 14px 30px;
    position: relative; min-height: 92px; box-sizing: border-box;
  }
  #panel-label {
    font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase;
    color: var(--muted); margin-bottom: 6px;
  }
  #script {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 20px; line-height: 1.5; white-space: pre-wrap; word-break: break-all;
    min-height: 30px; caret-color: transparent;
  }
  .tok { white-space: pre; }
  .tok-dig { color: var(--accent); font-weight: 700; }
  .tok-col { color: #2563eb; font-weight: 700; }
  .tok-trn { color: #7c3aed; font-weight: 700; }
  .tok-oth { color: #374151; }
  .caret {
    display: inline-block; width: 2px; height: 1.15em; vertical-align: -0.15em;
    background: var(--ink); animation: blink 1s step-end infinite;
  }
  @keyframes blink { 50% { opacity: 0; } }
  #empty-note {
    position: absolute; color: #9ca3af; font-size: 13px; pointer-events: none;
    transition: opacity 0.3s; top: 12px; left: 14px;
  }
  #build {
    position: absolute; display: none; z-index: 5;
    background: #1f2937; color: #f9fafb; border-radius: 8px;
    padding: 8px 12px; font-family: ui-monospace, monospace; font-size: 18px;
    box-shadow: 0 6px 20px rgba(0,0,0,0.28); pointer-events: none;
  }
  #build.show { display: block; }
  #build .hint { font-size: 12px; color: #9ca3af; margin-left: 8px; font-style: italic; }
  #build .partial { font-weight: 700; color: #fde047; }
  #build .car { display: inline-block; width: 2px; height: 1.1em; vertical-align: -0.15em; background: #fde047; animation: blink 1s step-end infinite; }
  #build.bad .partial { color: #fca5a5; }
  #build.bad { background: #7f1d1d; }
  #status {
    padding: 4px 14px; font-size: 12px; color: #374151; background: #fff;
    border-top: 1px solid #eee; min-height: 16px; font-family: ui-monospace, monospace;
  }
  #status.error { color: #b00020; font-weight: 600; }
</style>
</head>
<body>
<div id="help">
  <code>0-9</code> polygon · <code>r o y g l b p i a k</code> colour ·
  <code>&gt; &lt; . ,</code> turn · <code>t</code> trail · <code>{ }</code> branch ·
  <code>" '</code> step colour · <code>:</code> glue ·
  <code>x v</code>bank · <code>+</code>repeat · <code>s</code>store · <code>m</code>mix ·
  <code>f</code>format · <code>|</code>mirror · <code>/</code>backup · <code>?</code>cond ·
  <code>[</code>block · <span class="key">Esc</span> cancels a partial instruction
</div>
<div id="stage">
  <canvas id="canvas"></canvas>
  <div id="empty-note">type a tileDrive instruction to begin</div>
</div>
<div id="panel">
  <div id="panel-label">tileDrive &rarr; execute()</div>
  <div id="script"></div>
</div>
<div id="status"></div>
<div id="build"></div>
<script>
${bundle}
</script>
<script>
(function () {
  "use strict";
  const T = globalThis.TDAI;

  const COLOUR_CHARS = "royglbp iak".replace(/ /g, "");
  const DIGITS = "0123456789";
  const TURNS = "><.,";
  const SINGLE = new Set(
    [...DIGITS, ...COLOUR_CHARS, ...TURNS, "t", "{", "}", '"', "'", ":"],
  );

  // Instruction builders: how many operands, and what each operand is.
  // letters = bank letter A-Z; block = a balanced [..] anonymous bank;
  // either = letter or block; test = digit(1,3-9,0), t, or colour;
  // count = base-36 repetition count (0-9, a-z).
  const BUILDERS = {
    x: [{ kind: "letters" }],
    v: [{ kind: "letters" }],
    "|": [{ kind: "either" }],
    "/": [{ kind: "either" }],
    "+": [{ kind: "count" }, { kind: "either" }],
    m: [{ kind: "either" }, { kind: "either" }],
    f: [{ kind: "either" }, { kind: "either" }],
    s: [{ kind: "letters" }, { kind: "block" }],
    "?": [{ kind: "test" }, { kind: "either" }, { kind: "either" }],
    "[": [{ kind: "blockFirst" }],
  };

  const script = document.getElementById("script");
  const status = document.getElementById("status");
  const canvas = document.getElementById("canvas");
  const stage = document.getElementById("stage");
  const buildEl = document.getElementById("build");
  const emptyNote = document.getElementById("empty-note");
  const ctx = canvas.getContext("2d");

  // ---- Model --------------------------------------------------------
  // tokens: committed atomic instructions; cursor: index between tokens
  // (0..tokens.length); build: partial instruction text or null.
  let tokens = [];
  let cursor = 0;
  let build = null; // { start: string, spec: [...], operands: [..], arg: string }
  let buildBad = false;

  function fullScript() {
    return tokens.join("");
  }

  function promptFor() {
    if (!build) return "";
    const op = build.spec[build.operands.length];
    if (!op) return "";
    switch (op.kind) {
      case "letters": return "bank letter A-Z";
      case "count": return "count 0-9/a-z";
      case "block": return "store text [..]";
      case "blockFirst": return "anonymous block [..]";
      case "either": return "bank letter A-Z or [block]";
      case "test": return "test: digit, t, or colour";
      default: return "";
    }
  }

  // ---- Rendering: canvas -------------------------------------------
  function tokenClass(tok) {
    const c = tok[0];
    if (SIDES[tok[0]] !== undefined) {
      // Only a bare digit token is a polygon; compound tokens are "other".
      if (tok.length === 1) return "tok-dig";
    }
    if (tok.length === 1 && COLOUR_CHARS.indexOf(tok) >= 0) return "tok-col";
    if (tok.length === 1 && TURNS.indexOf(tok) >= 0) return "tok-trn";
    return "tok-oth";
  }

  let SIDES = null; // set after T is available

  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = stage.clientWidth || 300;
    const h = stage.clientHeight || 200;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    return { dpr, w, h };
  }

  function render() {
    SIDES = T.SIDES_BY_INSTRUCTION;
    const { dpr } = sizeCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    T.resetBank();
    const set = new T.PolygonSet(new T.EuclideanGeometry());
    const seed = T.defaultCurrent();
    let current;
    let error = null;
    try {
      current = T.execute(seed, fullScript(), set).current;
    } catch (err) {
      current = seed;
      error = err;
    }

    // Fit the content to the canvas, but never zoom in closer than a
    // 5x5 world-unit window centered on the origin: the view always
    // covers [-2.5, 2.5]^2 at minimum (0,0 at the centre).
    const boxes = set.list().map((p) => p.bbox);
    boxes.push(current.bbox, seed.bbox);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of boxes) {
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    if (!isFinite(minX)) { minX = -0.5; maxX = 0.5; minY = -0.5; maxY = 0.5; }
    // The bounds drawToCanvas will use internally (the real content bbox).
    const realMinX = minX;
    const realMaxY = maxY;
    // Window half-extents: at least the 5x5 minimum, otherwise large enough
    // to contain the content symmetrically about the origin (0,0).
    const halfX = Math.max(2.5, -minX, maxX);
    const halfY = Math.max(2.5, -minY, maxY);
    const pad = 24;
    const spanX = 2 * halfX;
    const spanY = 2 * halfY;
    const availW = canvas.width / dpr - 2 * pad;
    const availH = canvas.height / dpr - 2 * pad;
    let scale = Math.min(availW / spanX, availH / spanY);
    if (!isFinite(scale) || scale <= 0) scale = 100;
    scale = Math.min(scale, 100000);

    const viewW = canvas.width / dpr;
    const viewH = canvas.height / dpr;

    // drawToCanvas maps the *real* content bbox: world realMinX -> screen 0,
    // world realMaxY -> screen 0 (padding 0, flipY). Find where world (0,0)
    // lands, then translate so it sits at the canvas centre.
    const zeroX = (0 - realMinX) * scale;
    const zeroY = (realMaxY - 0) * scale;
    const originX = viewW / 2 - zeroX;
    const originY = viewH / 2 - zeroY;

    ctx.save();
    ctx.translate(originX, originY);
    T.drawToCanvas(ctx, set, current, {
      scale: scale,
      width: viewW,
      height: viewH,
      padding: 0,
      flipY: true,
      seed: seed,
      showActiveEdge: true,
    });
    ctx.restore();

    emptyNote.style.opacity = set.size === 0 && tokens.length === 0 ? "1" : "0";

    // Status bar.
    status.classList.toggle("error", !!error);
    if (error) {
      status.textContent = "ERROR: " + (error.message || String(error));
    } else {
      status.textContent =
        "tiles " + set.size +
        " · n=" + current.n + " dir=" + current.direction +
        " colour=" + current.colour + " trail=" + current.leaveTrail +
        (build ? " · building: " + build.start + build.operands.join("") + build.arg : "");
    }

    return set;
  }

  // ---- Rendering: text panel ---------------------------------------
  function renderPanel() {
    script.innerHTML = "";
    const frag = document.createDocumentFragment();

    function addToken(text, cls) {
      const span = document.createElement("span");
      span.className = "tok " + cls;
      span.textContent = text;
      frag.appendChild(span);
    }
    function addCaret() {
      const c = document.createElement("span");
      c.className = "caret";
      frag.appendChild(c);
    }

    for (let i = 0; i < tokens.length; i++) {
      if (i === cursor) addCaret();
      addToken(tokens[i], tokenClass(tokens[i]));
    }
    if (cursor === tokens.length) addCaret();

    script.appendChild(frag);
  }

  // ---- Rendering: floating build panel -----------------------------
  function renderBuild() {
    if (!build) {
      buildEl.classList.remove("show", "bad");
      buildEl.textContent = "";
      return;
    }
    buildEl.classList.add("show");
    buildEl.classList.toggle("bad", buildBad);
    buildEl.innerHTML = "";
    const p = document.createElement("span");
    p.className = "partial";
    p.textContent = build.start + build.operands.join("") + build.arg;
    buildEl.appendChild(p);
    const car = document.createElement("span");
    car.className = "car";
    buildEl.appendChild(car);
    const hint = document.createElement("span");
    hint.className = "hint";
    hint.textContent = promptFor() || "Esc to cancel";
    buildEl.appendChild(hint);

    // Position above the caret (bottom-centre of the text panel).
    const panelRect = document.getElementById("panel").getBoundingClientRect();
    const bodyRect = document.body.getBoundingClientRect();
    const caret = script.querySelector(".caret");
    let cx;
    if (caret) {
      const r = caret.getBoundingClientRect();
      cx = r.left - bodyRect.left;
    } else {
      cx = 14;
    }
    const top = panelRect.top - bodyRect.top - buildEl.offsetHeight - 8;
    buildEl.style.left = Math.max(8, cx) + "px";
    buildEl.style.top = (top > 0 ? top : panelRect.bottom - bodyRect.top + 8) + "px";
  }

  function rerender() {
    render();
    renderPanel();
    renderBuild();
  }

  // ---- Instruction completion --------------------------------------
  function operandsDone(op, arg) {
    switch (op.kind) {
      case "letters": return /^[A-Z]$/.test(arg);
      case "count": return /^[0-9a-z]$/i.test(arg);
      case "block":
      case "blockFirst":
        return arg.length >= 2 && balanced(arg) === 0 && arg[0] === "[";
      case "either":
        if (/^[A-Z]$/.test(arg)) return true;
        return arg[0] === "[" && arg.length >= 2 && balanced(arg) === 0;
      case "test":
        return arg.length === 1 &&
          (arg === "t" || (arg !== "2" && /[0-9]/.test(arg)) ||
            COLOUR_CHARS.indexOf(arg) >= 0);
      default: return false;
    }
  }

  function balanced(s) {
    let square = 0, brace = 0;
    for (const c of s) {
      if (c === "[") square++;
      else if (c === "]") { square--; if (square < 0) return 999; }
      else if (c === "{") brace++;
      else if (c === "}") { brace--; if (brace < 0) return 999; }
    }
    return square + brace === 0 ? 0 : (square || brace || 999);
  }

  function startBuild(ch) {
    const spec = BUILDERS[ch];
    if (spec.length === 1 && spec[0].kind === "blockFirst") {
      // A top-level "[" is itself the operand's opening bracket.
      build = { start: "", spec: spec, operands: [], arg: "[" };
    } else {
      build = { start: ch, spec: spec, operands: [], arg: "" };
    }
    buildBad = false;
  }

  function buildChar(ch) {
    const op = build.spec[build.operands.length];
    if (!op) return;
    const arg = build.arg + ch;
    if (operandsDone(op, arg)) {
      build.operands.push(arg);
      build.arg = "";
      buildBad = false;
      if (build.operands.length === build.spec.length) {
        commit(build.start + build.operands.join(""));
        build = null;
      }
    } else if (partialOk(op, arg)) {
      build.arg = arg;
      buildBad = false;
    } else {
      buildBad = true;
      // Reject the keystroke (don't append), leaving arg unchanged.
    }
  }

  function partialOk(op, arg) {
    // Only reject arrows that can never become a valid operand.
    switch (op.kind) {
      case "letters": return /^[A-Z]?$/.test(arg);
      case "count": return /^[0-9a-z]?$/i.test(arg);
      case "block":
      case "blockFirst": return arg[0] === "[" && blockPrefixOk(arg);
      case "either":
        if (arg[0] === "[") return blockPrefixOk(arg);
        return /^[A-Z]?$/.test(arg);
      case "test":
        return arg.length <= 1 &&
          (arg === "" || arg === "t" || (arg !== "2" && /[0-9]/.test(arg)) ||
            COLOUR_CHARS.indexOf(arg) >= 0);
      default: return true;
    }
  }

  function blockPrefixOk(arg) {
    // Must start with "[", keep [] and {} non-negative, and once the
    // outer "[" closes everything is balanced & complete.
    if (arg[0] !== "[") return false;
    let square = 0, brace = 0;
    for (const c of arg) {
      if (c === "[") square++;
      else if (c === "]") { square--; if (square < 0) return false; }
      else if (c === "{") brace++;
      else if (c === "}") { brace--; if (brace < 0) return false; }
    }
    return true;
  }

  function commit(text) {
    tokens.splice(cursor, 0, text);
    cursor++;
    build = null;
    buildBad = false;
  }

  // ---- Key handling -------------------------------------------------
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;

    if (k === "Escape") {
      if (build) { build = null; buildBad = false; e.preventDefault(); rerender(); }
      return;
    }
    if (k === "Backspace") {
      e.preventDefault();
      if (build) {
        if (build.arg.length > 0) { build.arg = build.arg.slice(0, -1); buildBad = false; }
        else if (build.operands.length > 0) {
          build.arg = build.operands.pop();
        } else {
          build = null;
        }
      } else if (cursor > 0) {
        tokens.splice(cursor - 1, 1);
        cursor--;
      }
      rerender();
      return;
    }
    if (k === "Delete") {
      e.preventDefault();
      if (build) { build = null; }
      else if (cursor < tokens.length) tokens.splice(cursor, 1);
      rerender();
      return;
    }
    if (k === "ArrowLeft") {
      e.preventDefault();
      if (build) return;
      if (cursor > 0) cursor--;
      rerender();
      return;
    }
    if (k === "ArrowRight") {
      e.preventDefault();
      if (build) return;
      if (cursor < tokens.length) cursor++;
      rerender();
      return;
    }
    if (k === "Home") { e.preventDefault(); if (!build) { cursor = 0; rerender(); } return; }
    if (k === "End") { e.preventDefault(); if (!build) { cursor = tokens.length; rerender(); } return; }
    if (k === "Enter") { e.preventDefault(); return; }

    if (k.length !== 1) return;

    // Ignore whitespace; the language ignores it too.
    if (k === " " || k === "\\t" || k === "\\n" || k === "\\r") { e.preventDefault(); return; }

    e.preventDefault();
    if (build) {
      buildChar(k);
    } else if (BUILDERS[k]) {
      if (BUILDERS[k].length === 0) {
        commit(k);
      } else {
        startBuild(k);
      }
    } else if (SINGLE.has(k)) {
      commit(k);
    } else {
      return;
    }
    rerender();
  }

  // ---- Wiring -------------------------------------------------------
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", () => rerender());

  SIDES = T.SIDES_BY_INSTRUCTION;
  rerender();
})();
</script>
</body>
</html>
`;

const outPath = rootUrl("Drive.html");
assertSelfContained(page);
writeFileSync(outPath, page, "utf8");
console.log(`wrote ${outPath.pathname} (${page.length} bytes, self-contained)`);
