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
 *  - The instruction toolbar (docked at the top of the code panel, above
 *    the "code" heading) offers graphical buttons for every
 *    single-letter instruction: polygon keys are drawn as the polygon they
 *    grow, colour keys are tinted with their colour, the trail toggle shows
 *    the live state (solid vs hatched, like the canvas caret), and the two
 *    colour-step keys carry a rainbow.  Presses dispatch the real
 *    keystroke, and every button displays its shortcut.
 *  - Dragging from empty canvas paints the FIRST tile: the polygon is
 *    drawn across the seed line (the default current 2-gon) and written
 *    to the code as "2" (turned if the painted side needs it) plus the
 *    polygon, so no keypress or button is needed to start.
 *  - Dragging from a polygon paints a prospective new polygon relative to
 *    the clicked one (nearest edge -> growth edge, pointer distance ->
 *    side count).  On release the chunk is grafted onto the code's polygon
 *    tree and re-serialized canonically: a leaf source just extends its
 *    path (no new branch), a branched source gets a sibling { ... } branch
 *    after its last child, so no existing code gains nesting.
 *  - There is no "}" button. "{" inserts both brackets and leaves the
 *    caret between them, ready for the next polygon to grow inside the
 *    branch. An empty "{}" is only removed when the caret is not between
 *    its brackets (e.g. the caret was moved away without filling it).
 *  - The "z" button/key undoes the last interactive code edit, using a
 *    stack of up to 30 previous token/caret snapshots.
 *  - The code panel indents by brace nesting, wraps long lines, and moves
 *    the caret up/down/left/right like a text editor.
 *  - The caret position is mirrored on the canvas as a highlighted
 *    polygon: outline, a racetrack around its active edge, solid
 *    when the trail is on and hatched when off, tinted by its colour.
 *  - The expert panel keeps a saved list of example inputs, with new / add /
 *    remove and previous / next controls to the right of run; the list and
 *    selected entry persist in localStorage.
 *  - The toolbar's right-hand example gallery shows a minicanvas preview of
 *    the current example, - / n / h controls and its instruction count. The
 *    examples persist in localStorage and can be replaced with ?gallery=...
 *    (decoded with URLSearchParams, then removed from the URL); h overlays the
 *    current example on the main canvas in white at 0.6 opacity with a thick
 *    black border until the next keystroke or action.
 *  - The expert panel's geometry bar offers "hyperbolic" and "spherical"
 *    checkboxes (mutually exclusive; both off means Euclidean) that reveal a
 *    visual side-length slider, an exact side-length box, and a cycle box;
 *    the value is the regular tiling's side length (1 while Euclidean, the
 *    solved cycle length or the hand-picked value in the curved planes). On
 *    the sphere the tiling is drawn on a globe that can be rotated by
 *    dragging off a tile; it starts with the model origin (the planar point
 *    (0,0), the seed line's midpoint) centred on the front of the globe. A
 *    "follow cursor" checkbox (hyperbolic only)
 *    recentres the disk on the caret polygon by the unit-disk automorphism
 *    z -> (z - c)/(1 - conj(c) z), a hyperbolic isometry that moves that
 *    polygon to the disk centre; it is the identity on the default seed line
 *    (whose circumcenter is the origin). A "straight" checkbox (shown while a
 *    curved plane is on) draws the tiles, the caret outline and the drag
 *    preview with straight Euclidean chords between their corners — the
 *    endpoints projected into the active geometry — instead of the geodesic
 *    arcs; it is a rendering-only toggle and leaves the model, the tiles and
 *    the code untouched.
 *
 * The page inlines the compiled sources (see bundle.js) so it runs
 * straight from file://.
 *
 * Run with: npm run tilepaint  (or node dist/test/buildTilePaint.js)
 */
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { assertSelfContained, bundle, rootUrl } from "./bundle.js";

const page = (script: string) => `<!DOCTYPE html>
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
  /* North bank strip: 26 mini canvases (A-Z), horizontally scrollable. */
  #banks {
    flex: 0 0 auto; display: flex; align-items: flex-end; gap: 6px;
    padding: 6px 10px; min-height: 70px; overflow-x: auto; overflow-y: hidden;
    background: #f8fafc; border-bottom: 2px solid #d1d5db;
    scrollbar-gutter: stable;
  }
  .bank {
    flex: 0 0 auto; display: flex; flex-direction: column; align-items: stretch;
    gap: 3px; transition: opacity .12s;
  }
  .bank.unused { opacity: .55; }
  .bank.unused:hover { opacity: 1; }
  .bank canvas {
    display: block; border: 1px solid #cbd5e1; border-radius: 5px;
    background: #fdfaf1; cursor: pointer;
  }
  .bank.unused canvas { width: 30px; height: 18px; }
  .bank:not(.unused) canvas { width: 64px; height: 44px; }
  .bank canvas:hover { border-color: #e11d48; }
  .bank-actions { display: flex; gap: 2px; }
  .bank-x, .bank-letter {
    flex: 1 1 0; min-width: 0;
    font: inherit; font-size: 10px; line-height: 1; font-weight: 700;
    padding: 2px 0; border: 1px solid #cbd5e1; border-radius: 4px;
    background: #fff; cursor: pointer;
  }
  .bank-x { color: #b91c1c; }
  .bank-x:hover { background: #fee2e2; border-color: #fca5a5; }
  .bank-letter { color: #1d4ed8; }
  .bank-letter:hover { background: #dbeafe; border-color: #93c5fd; }
  /* The status line is hidden, so pad the foot like the old bar did (4px +
     a 12px line + 4px) to keep the hint where it was. */
  #stage { position: relative; flex: 1; overflow: hidden; padding-bottom: 24px; }
  #canvas { position: absolute; inset: 0; display: block; background: #fdfaf1; cursor: crosshair; }
  #empty-note {
    position: absolute; bottom: 12px; left: 14px; color: #9ca3af; font-size: 13px;
    pointer-events: none; transition: opacity .3s; z-index: 5;
  }
  // An error line overlays the foot of the stage: lift the hint above it.
  #stage.has-error #empty-note { bottom: 34px; }
  /* A transparent layer over the canvas takes the press. Previously the
     status line below the canvas shrank the stage; the canvas is absolutely
     positioned inside it, so with the status hidden it can overrun the
     stage's bottom and be covered by the code panel — drags then missed the
     canvas. A full-stage layer above the canvas keeps every pixel paintable
     whatever the DOM stubs or the layout do, and it uses the canvas' own
     pointer styles so painting still feels the same. */
  #drag-layer {
    position: absolute; inset: 0; z-index: 4; cursor: crosshair;
    touch-action: none; user-select: none; -webkit-user-select: none;
  }
  #drag-layer.grabbing { cursor: grabbing; }
  /* Floating prompt for a pending x/v awaiting a bank letter. */
  #pending-bank {
    position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
    z-index: 9; display: flex; align-items: baseline; gap: 8px;
    padding: 10px 16px; border-radius: 12px; border: 1px solid #cbd5e1;
    background: rgba(255,255,255,0.97); box-shadow: 0 6px 24px rgba(17,24,39,0.22);
    font-family: ui-monospace, monospace; user-select: none;
  }
  #pending-bank[hidden] { display: none; }
  #pending-bank .pb-key {
    font-size: 26px; font-weight: 800; color: var(--accent); line-height: 1;
  }
  #pending-bank .pb-hint {
    font-size: 12px; color: var(--muted); letter-spacing: .02em;
  }
  /* Decimal reading of the base-36 repeat count typed after "+". */
  #pending-bank .pb-dec {
    font-size: 13px; color: #9ca3af; letter-spacing: .02em;
  }
  /* Instruction toolbar: docked at the top of the code panel, directly
     above the "code" heading (it used to float over the canvas). The
     groups are stacked in one column, led by the group titles. */
  #toolbar {
    position: relative;
    flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-start;
    gap: 3px; padding: 5px 14px 6px;
    border-bottom: 1px solid #e5e7eb; background: #fff; user-select: none;
  }
  /* Example gallery on the right-hand side of the toolbar: a large preview
     of the current example, with its prev / next / help buttons and a quiet
     count stacked underneath. */
  #gallery {
    position: absolute; right: 14px; top: 5px; bottom: 6px;
    width: 170px; max-width: 46%;
    display: flex; flex-direction: column; align-items: stretch; gap: 3px;
  }
  #gallery canvas {
    display: block; flex: 1 1 auto; min-height: 0;
    border: 1px solid #cbd5e1; border-radius: 5px; background: #fdfaf1;
  }
  #gallery-side { display: flex; flex-direction: column; align-items: center; gap: 2px; flex: 0 0 auto; }
  #gallery-controls { display: flex; align-items: center; gap: 2px; }
  .gallery-minor {
    font: inherit; font-size: 10px; font-weight: 500; line-height: 1.2;
    padding: 2px 6px; border: 1px solid #d1d5db; border-radius: 5px;
    background: #f8fafc; color: #6b7280; cursor: pointer;
  }
  .gallery-minor:hover { background: #eef2f7; border-color: #cbd5e1; color: #374151; }
  .gallery-minor:active { background: #e2e8f0; }
  .gallery-minor:disabled { opacity: .45; cursor: default; }
  #gallery-count {
    font-size: 9px; font-weight: 500; letter-spacing: .04em;
    color: #9ca3af; white-space: nowrap;
  }
  /* Each group is a block of button rows with its title running vertically
     down the left-hand side instead of a centred line above the buttons —
     the labels no longer cost a row, keeping the docked toolbar short. The
     label spans both row cells so it stretches beside a two-row group. */
  .tb-group {
    display: grid; grid-template-columns: auto auto; gap: 2px 2px;
    align-items: start; justify-content: start; justify-items: start;
  }
  .tb-label {
    grid-column: 1; grid-row: 1 / span 2; justify-self: start;
    writing-mode: vertical-rl; text-align: left;
    font-size: 8.5px; line-height: 1; letter-spacing: .14em; text-transform: uppercase;
    color: #9ca3af;
  }
  /* Rows hold at most five buttons, left-aligned flush against the title;
     a short second row (the commands' clear + backspace) starts beneath the
     first button rather than being centred. */
  .tb-row {
    grid-column: 2; display: grid; grid-auto-flow: column; grid-auto-columns: 30px;
    gap: 2px; justify-content: start;
  }
  /* Square buttons; the icon (the "foreground") grows as the background
     highlight comes in, so hover/press read as one motion. */
  .tb {
    width: 30px; height: 30px; padding: 0; border: 1px solid #e2e5ea; border-radius: 6px;
    background: #fff; cursor: pointer; display: grid; place-items: center;
    transition: transform .05s, background .12s, border-color .12s;
  }
  .tb svg {
    width: 26px; height: 26px; display: block; pointer-events: none;
    transition: transform .12s ease-out;
  }
  .tb:hover { background: #f1f5f9; border-color: #cbd5e1; }
  .tb:hover svg { transform: scale(1.14); }
  .tb:active { background: #e2e8f0; border-color: #c7d2de; }
  .tb:active svg { transform: scale(1.24); }
  .tb svg text { font-family: var(--tt-font, system-ui, sans-serif); }
  .tb-trail .tb-surf { fill: #10b981; stroke: rgba(0,0,0,0.28); stroke-width: 0.8; }
  .tb-trail .tb-hatchmark { display: none; }
  .tb-trail .tb-tglyph { fill: #111827; }
  .tb-trail.is-off .tb-surf { fill: #f8fafc; }
  .tb-trail.is-off .tb-hatchmark { display: block; opacity: .55; }
  /* Geometry group: the hyperbolic / spherical toggles and their
     side-length controls. It lives inside the expert panel, so it lays out
     as a compact bar under the panel head rather than a floating palette
     group. */
  #expert-geometry { padding: 0 14px 6px; }
  #expert-geometry:empty { display: none; }
  .tb-check {
    display: inline-flex; align-items: center; gap: 5px;
    font-size: 11px; color: #374151; cursor: pointer; user-select: none;
    padding: 1px 0;
  }
  .tb-check input { margin: 0; cursor: pointer; }
  .geom-range {
    display: block; box-sizing: border-box; width: 100%; margin-top: 5px;
    height: 18px; cursor: pointer; accent-color: #0ea5e9;
  }
  .geom-range[hidden] { display: none; }
  .geom-value {
    display: block; box-sizing: border-box; width: 100%; margin-top: 4px;
    font: inherit; font-size: 11px; font-variant-numeric: tabular-nums;
    padding: 3px 6px; border-radius: 6px;
    border: 1px solid #cbd5e1; background: #fff; color: #334155;
  }
  .geom-value[hidden] { display: none; }
  /* The cycle box: a comma-separated list of polygon side counts whose
     common hyperbolic side length is solved for (e.g. "4,4,4,4,4"). */
  .geom-cycle {
    display: block; box-sizing: border-box; width: 100%; margin-top: 4px;
    font: inherit; font-size: 11px; font-family: ui-monospace, monospace;
    padding: 3px 6px; border-radius: 6px;
    border: 1px solid #cbd5e1; background: #fff; color: #334155;
  }
  .geom-cycle[hidden] { display: none; }
  /* The cycle box turns red while its contents are not a valid cycle. */
  .geom-cycle.is-invalid { border-color: #dc2626; background: #fef2f2; }
  /* The status line is hidden; it is kept only to surface an error. */
  #status { display: none; }
  #status.error {
    display: block; position: absolute; left: 0; right: 0; bottom: 0; z-index: 7;
    padding: 4px 14px; font-size: 12px; color: #b00020; font-weight: 600;
    background: #fff; border-top: 1px solid #e5e7eb;
    font-family: ui-monospace, monospace;
  }

  /* ---- code side ---- */
  #right {
    flex: 0 0 auto; width: 380px; max-width: 46vw; display: flex; flex-direction: column;
    background: var(--panel); border-right: 2px solid #d1d5db;
  }
  #right-head {
    padding: 8px 14px 6px; font-size: 11px; letter-spacing: .08em;
    text-transform: uppercase; color: var(--muted);
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  #code-heading { display: flex; align-items: center; gap: 6px; min-width: 0; }
  /* Small, quiet icon buttons beside the "code" title for moving the whole
     code to and from the clipboard. */
  .code-head-btn {
    display: inline-flex; align-items: center; justify-content: center;
    width: 22px; height: 22px; padding: 0; border: 1px solid #e2e5ea;
    border-radius: 5px; background: #fff; color: #6b7280; cursor: pointer;
  }
  .code-head-btn:hover { background: #f1f5f9; border-color: #cbd5e1; color: #374151; }
  .code-head-btn:active { background: #e2e8f0; }
  .code-head-btn svg { width: 13px; height: 13px; display: block; pointer-events: none; }
  #code-count {
    font-size: 9px; font-weight: 500; letter-spacing: .04em;
    text-transform: none; color: #9ca3af; white-space: nowrap;
  }
  #expert-toggle {
    font: inherit; font-size: 10px; letter-spacing: .06em; text-transform: uppercase;
    padding: 2px 8px; border: 1px solid #cbd5e1; border-radius: 6px;
    background: #fff; color: #334155; cursor: pointer;
  }
  #expert-toggle:hover { background: #f1f5f9; }
  #expert-toggle.is-on { background: var(--accent); border-color: var(--accent); color: #fff; }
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
  .tk-glue { color: #b45309; font-weight: 700; }
  .tk-other { color: #374151; }
  /* Clicking a token jumps the caret there; the faint box hints it is a target. */
  .tok.clickable { cursor: pointer; border-radius: 2px; }
  .tok.clickable:hover { background: rgba(3,105,161,0.14); }
  .caret {
    display: inline-block; width: 2px; height: 1.15em; vertical-align: -0.18em;
    background: var(--ink); animation: blink 1s step-end infinite;
  }
  @keyframes blink { 50% { opacity: 0; } }

  #bigbar { padding: 6px 14px; border-top: 1px solid #e5e7eb; font-size: 12px; color: var(--muted); }
  #readout { font-family: ui-monospace, monospace; }
  /* Animation speed: a slider pinned to the bottom of the code panel. It
     sets how long each animated chunk of a "+" / "m" command takes. */
  #animbar {
    flex: 0 0 auto; display: flex; align-items: center; gap: 10px;
    padding: 6px 14px; border-top: 1px solid #e5e7eb; background: #fff;
    font-size: 10px; letter-spacing: .06em; text-transform: uppercase;
    color: var(--muted); user-select: none;
  }
  #animbar label { white-space: nowrap; }
  #anim-speed { flex: 1; min-width: 60px; accent-color: var(--accent); cursor: pointer; }
  #anim-val {
    font-family: ui-monospace, monospace; letter-spacing: 0; text-transform: none;
    color: #374151; min-width: 64px; text-align: right;
  }
  /* The chunk just added by an animation step, flashing in the code. */
  .tok.anim-fresh { background: #fde68a; border-radius: 3px; }
  /* Expert panel: the bottom third of the right side. Hidden until the
     expert button is toggled on. Its own textarea takes the full tileDrive
     language; Run replaces the executed instructions with the run's
     single-character history and updates the banks. */
  #expert-panel {
    flex: 0 0 33%; min-height: 0; display: none; flex-direction: column;
    border-top: 2px solid #d1d5db; background: var(--panel);
  }
  #expert-panel.is-open { display: flex; }
  #expert-head {
    padding: 6px 14px 4px; font-size: 11px; letter-spacing: .08em;
    text-transform: uppercase; color: var(--muted);
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
  }
  #expert-actions { display: flex; align-items: center; gap: 6px; }
  #expert-list-controls { display: flex; align-items: center; gap: 2px; }
  #expert-run {
    font: inherit; font-size: 11px; font-weight: 600; letter-spacing: .04em;
    padding: 3px 12px; border: 0; border-radius: 6px;
    background: var(--accent); color: #fff; cursor: pointer;
  }
  #expert-run:hover { background: #be123c; }
  /* List controls sit to the right of run but stay quiet: smaller, muted,
     and outlined rather than filled with the accent colour. */
  .expert-minor {
    font: inherit; font-size: 10px; font-weight: 500; letter-spacing: .02em;
    line-height: 1.2; padding: 2px 6px; border: 1px solid #d1d5db;
    border-radius: 5px; background: #f8fafc; color: #6b7280; cursor: pointer;
  }
  .expert-minor:hover { background: #eef2f7; border-color: #cbd5e1; color: #374151; }
  .expert-minor:active { background: #e2e8f0; }
  .expert-minor:disabled { opacity: .45; cursor: default; }
  #expert-script {
    flex: 1; min-height: 0; margin: 0 10px 10px; padding: 8px 10px;
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 13px; line-height: 1.5; resize: none;
    border: 1px solid #d1d5db; border-radius: 6px; background: var(--code-bg);
    color: var(--ink); white-space: pre; overflow: auto;
  }
  #expert-script:focus { outline: none; border-color: var(--accent); }
  #expert-error { padding: 0 14px 6px; font-size: 12px; color: #b00020; font-weight: 600;
    font-family: ui-monospace, monospace; }
  #expert-error[hidden] { display: none; }
</style>
</head>
<body>
<div id="right">
  <div id="toolbar">
    <div id="gallery" aria-label="example gallery">
      <canvas id="gallery-canvas" width="64" height="44"></canvas>
      <div id="gallery-side">
        <div id="gallery-controls">
          <button id="gallery-prev" class="gallery-minor" type="button" title="previous gallery example" aria-label="previous gallery example">-</button>
          <button id="gallery-next" class="gallery-minor" type="button" title="next gallery example" aria-label="next gallery example">n</button>
          <button id="gallery-help" class="gallery-minor" type="button" title="overlay this example on the canvas" aria-label="overlay this example on the canvas">h</button>
        </div>
        <span id="gallery-count" title="gallery example length">0</span>
      </div>
    </div>
  </div>
  <div id="right-head">
    <div id="code-heading">
      <span id="code-title">code</span>
      <button id="code-cut" class="code-head-btn" type="button" title="cut the code to the clipboard" aria-label="cut the code to the clipboard">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
      </button>
      <button id="code-paste" class="code-head-btn" type="button" title="paste code from the clipboard" aria-label="paste code from the clipboard">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
      </button>
      <span id="code-count" title="number of instructions">0 instructions</span>
    </div>
    <button id="expert-toggle" type="button" title="show the expert input">expert</button>
  </div>
  <div id="codewrap"><div id="code"></div></div>
  <div id="animbar">
    <label for="anim-speed">anim speed</label>
    <input id="anim-speed" type="range" min="0" max="100" value="40" aria-label="Animation speed">
    <span id="anim-val">96 ms</span>
  </div>
  <div id="bigbar">
    <span id="readout"></span>
  </div>
  <div id="expert-panel">
    <div id="expert-head">
      <span>expert input</span>
      <div id="expert-actions">
        <button id="expert-run" type="button" title="run this script (ctrl+enter)">run</button>
        <div id="expert-list-controls" role="group" aria-label="saved expert inputs">
          <button id="expert-prev" class="expert-minor" type="button" title="previous saved expert input" aria-label="previous saved expert input">&#8249;</button>
          <button id="expert-next" class="expert-minor" type="button" title="next saved expert input" aria-label="next saved expert input">&#8250;</button>
          <button id="expert-new" class="expert-minor" type="button" title="start a new expert input">new</button>
          <button id="expert-add" class="expert-minor" type="button" title="save this expert input in the list">add</button>
          <button id="expert-remove" class="expert-minor" type="button" title="remove the selected expert input from the list">remove</button>
        </div>
      </div>
    </div>
    <div id="expert-geometry"></div>
    <div id="expert-error" hidden></div>
    <textarea id="expert-script" spellcheck="false" placeholder="type a full tileDrive script..."></textarea>
  </div>
</div>
<div id="left">
  <div id="banks"></div>
  <div id="stage">
    <canvas id="canvas"></canvas>
    <div id="pending-bank" hidden></div>
    <div id="empty-note">click a tile to jump to its code · drag a tile to paint a branch · drag empty space to start</div>
    <div id="status"></div>
  </div>
</div>
<script>
${bundle}
</script>
<script>
${script}
</script>
</body>
</html>
`;

/**
 * The page's own logic (the second <script>). Exported so the DOM-level
 * tests can run exactly the code the page ships against a stubbed DOM.
 * PAGE_CONSTANTS is spliced in so the page and the tests agree on what a
 * key means, and the rest of the script sees them as plain consts.
 */
export const PAGE_CONSTANTS = `  const DIGITS = "0123456789";
  const TURNS = "><.,";
  // '"' and "'" are the two colour steps; they must be editable tokens too.
  // Built with fromCharCode so the quotes need no escaping in this template.
  const STEPS = String.fromCharCode(34, 39);
  const SINGLE = new Set([...DIGITS, ...COLOUR_CHARS, ...TURNS, ...STEPS, "t", "{", "}", ":"]);
`;

export function pageScript(): string {
  return pageBodyFirst + PAGE_CONSTANTS + pageBodyRest;
}

const pageBodyFirst = `(function () {
  "use strict";
  const T = globalThis.TDAI;
  const SIDES = T.SIDES_BY_INSTRUCTION;       // "2".."1" -> side counts
  const COLOUR = T.COLOUR_BY_INSTRUCTION;     // "r".."k" -> colour index
  const COLOUR_CHARS = Object.keys(COLOUR).join("");
`;

const pageBodyRest = `
  // ---- Persistent state (localStorage) ------------------------------
  // The editor's instructions and caret, the bank table, the expert input
  // and its geometry/speed settings are saved as one JSON record and
  // restored on load. Loading with ?reset=true clears the record and
  // reloads the page at the same URL without the reset argument, so an
  // accidental reload afterwards restores the fresh state instead of
  // clearing it again. Loading with ?code=... runs that expert script,
  // puts it in the expert input, and removes code from the address bar
  // (no reload), so links can open a shared example and a reload later
  // just restores the saved result.
  const STORAGE_KEY = "tilepaint.state.v1";

  // The example gallery: a persisted list of simple tileDrive programs and
  // the selected entry. ?gallery=... replaces the list (and saves it), just
  // like ?code=... sets the expert input; the defaults apply until then.
  const DEFAULT_GALLERY = [
    "44444g>{5r5r>5}>>4g{4{4}<}g<33<33<33<33",
    "4r>4r>4o4r>4o4o4r>4o4o4o4r>4oro4o4o44r",
    "8p{{{8y}>>6p>45y}<<6p>45y}>>>>6b>{43<44}<<4344",
    ">7l{<{<{<43443444}4344}44}{44}>{43<44}>43<443<444",
    "4g4{>3<3}{<33}448i<<<{5y}>{5y}>{5y}>{5y}>{5y}>{5y}>{5y}>",
  ];
  const galleryList = DEFAULT_GALLERY.slice();
  let galleryIndex = 0;
  let galleryOverlay = false;

  function getStorage() {
    try {
      if (window && window.localStorage) return window.localStorage;
    } catch (e) {}
    try {
      // Some environments expose localStorage on globalThis only. Read the
      // property descriptor so Node's experimental getter is not invoked
      // when no storage was provided.
      const desc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
      if (desc && "value" in desc && desc.value) return desc.value;
    } catch (e) {}
    return null;
  }

  function currentLocation() {
    try {
      if (window && window.location) return window.location;
    } catch (e) {}
    try {
      if (typeof location !== "undefined" && location) return location;
    } catch (e) {}
    return null;
  }

  // One or more query arguments and the page URL with them removed
  // (pathname + remaining query + hash). Every occurrence of a named
  // argument is collected, so repeated ?gallery=... links work too.
  function urlParamsInfo(names) {
    const loc = currentLocation();
    if (!loc) return null;
    let pathname = loc.pathname;
    let search = loc.search;
    let hash = loc.hash;
    const href = typeof loc.href === "string" ? loc.href : "";
    if ((typeof pathname !== "string" || typeof search !== "string") && href) {
      try {
        const u = new URL(href);
        if (typeof pathname !== "string") pathname = u.pathname;
        if (typeof search !== "string") search = u.search;
        if (typeof hash !== "string") hash = u.hash;
      } catch (e) {}
    }
    if (typeof search !== "string") search = "";
    const params = new URLSearchParams(search);
    const values = {};
    let found = false;
    for (const name of names) {
      if (!params.has(name)) continue;
      found = true;
      values[name] = params.getAll(name);
      params.delete(name);
    }
    if (!found) return null;
    const qs = params.toString();
    const clean = (typeof pathname === "string" ? pathname : "") +
      (qs ? "?" + qs : "") + (typeof hash === "string" ? hash : "");
    return {
      values: values,
      clean: clean || (href ? href.split("#")[0].split("?")[0] : ""),
    };
  }

  // The value of a query argument and the page URL with that argument
  // removed (pathname + remaining query + hash).
  function urlParamInfo(name) {
    const loc = currentLocation();
    if (!loc) return null;
    let pathname = loc.pathname;
    let search = loc.search;
    let hash = loc.hash;
    const href = typeof loc.href === "string" ? loc.href : "";
    if ((typeof pathname !== "string" || typeof search !== "string") && href) {
      try {
        const u = new URL(href);
        if (typeof pathname !== "string") pathname = u.pathname;
        if (typeof search !== "string") search = u.search;
        if (typeof hash !== "string") hash = u.hash;
      } catch (e) {}
    }
    if (typeof search !== "string") search = "";
    const params = new URLSearchParams(search);
    if (!params.has(name)) return null;
    const value = params.get(name);
    params.delete(name);
    const qs = params.toString();
    const clean = (typeof pathname === "string" ? pathname : "") +
      (qs ? "?" + qs : "") + (typeof hash === "string" ? hash : "");
    return {
      value: value === null ? "" : value,
      clean: clean || (href ? href.split("#")[0].split("?")[0] : ""),
    };
  }

  function replaceUrl(clean) {
    try {
      const hist = (window && window.history) ||
        (typeof history !== "undefined" ? history : null);
      if (hist && typeof hist.replaceState === "function") {
        hist.replaceState(null, "", clean);
        return true;
      }
    } catch (e) {}
    return false;
  }

  function handleResetParam() {
    const info = urlParamInfo("reset");
    if (!info || info.value !== "true") return false;
    const store = getStorage();
    if (store) {
      try { store.removeItem(STORAGE_KEY); } catch (e) {}
    }
    const loc = currentLocation();
    const replacedUrl = replaceUrl(info.clean);
    try {
      if (replacedUrl && loc && typeof loc.reload === "function") loc.reload();
      else if (loc && typeof loc.replace === "function") loc.replace(info.clean);
      else if (loc && typeof loc.reload === "function") loc.reload();
      else if (loc) loc.href = info.clean;
    } catch (e) {}
    return true;
  }

  const resetRequested = handleResetParam();

  const canvas = document.getElementById("canvas");
  const stage = document.getElementById("stage");
  const ctx = canvas.getContext("2d");
  const codeEl = document.getElementById("code");
  const codeWrap = document.getElementById("codewrap");
  const codeCount = document.getElementById("code-count");
  const codeCut = document.getElementById("code-cut");
  const codePaste = document.getElementById("code-paste");
  const galleryEl = document.getElementById("gallery");
  const galleryCanvas = document.getElementById("gallery-canvas");
  const galleryPrev = document.getElementById("gallery-prev");
  const galleryNext = document.getElementById("gallery-next");
  const galleryHelp = document.getElementById("gallery-help");
  const galleryCount = document.getElementById("gallery-count");
  const galleryCtx = galleryCanvas ? galleryCanvas.getContext("2d") : null;
  const statusEl = document.getElementById("status");
  const emptyNote = document.getElementById("empty-note");
  const readout = document.getElementById("readout");
  // Paint a transparent layer over the canvas so a press lands on it while
  // the pointer still works like it did on the canvas itself (pointer
  // capture, the page's own cursor, no text selection or touch panning).
  const dragLayer = document.createElement("div");
  dragLayer.id = "drag-layer";
  stage.appendChild(dragLayer);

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
  // Hovering empty space means "drag here to paint the first tile"; the
  // seed line is included in the view then, so it is visible to aim at.
  let dragHover = false;

  // A pair opened with "{": both brackets are inserted and the caret waits
  // between them. That pair is filed for a possible clean-up, which only
  // happens once the caret has left it without a polygon inside — i.e.
  // the fit is still an empty "{}" and the caret is not between the
  // brackets. While the caret is between them the pair stays.
  let pendingBranch = null; // { open: index of "{" } while the pair is empty

  // Undo stack: snapshots of the code instructions before each interactive
  // edit (typing, deleting, pasting, bank results, canvas drags). Capped at
  // 30 states. Expert runs are not tracked and clear the stack.
  const UNDO_LIMIT = 30;
  const undoStack = [];
  function pushUndo() {
    undoStack.push({
      tokens: tokens.slice(),
      cursor,
      pendingBranch: pendingBranch ? { open: pendingBranch.open } : null,
    });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }
  function undoLast() {
    const snap = undoStack.pop();
    if (!snap) return;
    tokens = snap.tokens.slice();
    cursor = Math.max(0, Math.min(tokens.length, snap.cursor));
    pendingBranch = snap.pendingBranch;
    refresh();
  }

  // Set once the page has finished restoring its saved state; until then
  // refresh() must not write the default (empty) state over the record.
  let storageReady = false;

  // Collect the page's persistent settings and write them to localStorage.
  // Anything transient (drag, hover, pending prompt, a running animation)
  // is deliberately left out.
  function saveState() {
    if (!storageReady) return;
    const store = getStorage();
    if (!store) return;
    try {
      const record = {
        version: 1,
        tokens: tokens.join(""),
        cursor: cursor,
        banks: T.bank.slice(0, 26),
        expertScript: expertScript ? expertScript.value : "",
        expertList: expertList.slice(),
        expertIndex: expertIndex,
        galleryList: galleryList.slice(),
        galleryIndex: galleryIndex,
        expertOpen: !!(expertPanel && expertPanel.classList.contains("is-open")),
        hyperbolic: !!(hyperbolicCheckbox && hyperbolicCheckbox.checked),
        spherical: !!(sphericalCheckbox && sphericalCheckbox.checked),
        hyperbolicSide: hyperbolicBox ? hyperbolicBox.value : "",
        hyperbolicCycle: hyperbolicCycle ? hyperbolicCycle.value : "",
        followCursor: !!followCursor,
        straight: !!straightEdges,
        animSpeed: animSpeed ? animSpeed.value : "40",
      };
      store.setItem(STORAGE_KEY, JSON.stringify(record));
    } catch (e) {}
  }

  // Read the saved record, if any, and apply it to the editor and controls.
  // Invalid or missing fields fall back to the page's normal defaults.
  function restoreState() {
    const store = getStorage();
    if (!store) return;
    let saved = null;
    try {
      const raw = store.getItem(STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {
      saved = null;
    }
    if (!saved || typeof saved !== "object") return;
    if (typeof saved.tokens === "string") {
      tokens = simpleTokens(saved.tokens);
      const c = Number(saved.cursor);
      cursor = isFinite(c) ? Math.max(0, Math.min(tokens.length, Math.floor(c))) : tokens.length;
    }
    if (Array.isArray(saved.banks)) {
      for (let i = 0; i < 26; i++) {
        T.bank[i] = typeof saved.banks[i] === "string" ? saved.banks[i] : "";
      }
    }
    if (expertScript && typeof saved.expertScript === "string") {
      expertScript.value = saved.expertScript;
    }
    if (Array.isArray(saved.expertList)) {
      expertList.length = 0;
      for (const item of saved.expertList) {
        if (typeof item === "string") expertList.push(item);
      }
      const idx = saved.expertIndex;
      expertIndex = Number.isInteger(idx) && idx >= 0 && idx < expertList.length ? idx : -1;
    }
    if (Array.isArray(saved.galleryList)) {
      const items = saved.galleryList.filter((item) => typeof item === "string" && item.length > 0);
      if (items.length) {
        galleryList.length = 0;
        for (const item of items) galleryList.push(item);
        const gi = saved.galleryIndex;
        galleryIndex = Number.isInteger(gi) && gi >= 0 && gi < galleryList.length ? gi : 0;
      }
    }
    if (expertPanel && expertToggle && saved.expertOpen) {
      expertPanel.classList.add("is-open");
      expertToggle.classList.add("is-on");
    }
    if (animSpeed && saved.animSpeed !== undefined && saved.animSpeed !== null) {
      animSpeed.value = String(saved.animSpeed);
      updateAnimLabel();
    }
    if (hyperbolicBox && typeof saved.hyperbolicSide === "string") {
      hyperbolicBox.value = saved.hyperbolicSide;
    }
    if (hyperbolicCycle && typeof saved.hyperbolicCycle === "string") {
      hyperbolicCycle.value = saved.hyperbolicCycle;
    }
    if (hyperbolicCheckbox) {
      hyperbolicCheckbox.checked = !!saved.hyperbolic;
    }
    if (sphericalCheckbox) {
      sphericalCheckbox.checked = !!saved.spherical;
    }
    // The two curved geometries are mutually exclusive; a corrupt record
    // that turns both on keeps spherical (the later, more specific choice).
    if (sphericalCheckbox && sphericalCheckbox.checked && hyperbolicCheckbox) {
      hyperbolicCheckbox.checked = false;
    }
    followCursor = !!saved.followCursor;
    if (followCheckbox) followCheckbox.checked = followCursor;
    straightEdges = !!saved.straight;
    if (straightCheckbox) straightCheckbox.checked = straightEdges;
    updateGeometryGroup();
  }

  // ---- Bank panel --------------------------------------------------
  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const bankEl = document.getElementById("banks");
  const bankSlots = [];   // { letter, wrap, canvas, ctx, button }

  // Refresh every bank preview from the library's bank table (the page
  // writes each bank's plain program there when its xL button is used).
  function syncBanks() {
    for (let i = 0; i < 26; i++) {
      const slot = bankSlots[i];
      drawBankPreview(slot, T.bank[i] || "");
    }
  }

  // Frame a world bbox (plus the origin seed) into a mini canvas and run
  // fn with a scale / offset mapper, like the main canvas' framing.
  function withMiniView(cv, g, wCss, hCss, boxes, fn) {
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(wCss * dpr) || cv.height !== Math.round(hCss * dpr)) {
      cv.width = Math.round(wCss * dpr); cv.height = Math.round(hCss * dpr);
      cv.style.width = wCss + "px"; cv.style.height = hCss + "px";
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, wCss, hCss);
    const list = boxes.concat([{ minX: -0.5, minY: -0.5, maxX: 0.5, maxY: 0.5 }]);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const b of list) {
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    if (!isFinite(minX)) { minX = -0.5; maxX = 0.5; minY = -0.5; maxY = 0.5; }
    const pad = 4;
    const spanX = Math.max(1e-6, maxX - minX), spanY = Math.max(1e-6, maxY - minY);
    const scale = Math.min((wCss - 2 * pad) / spanX, (hCss - 2 * pad) / spanY);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const ox = wCss / 2, oy = hCss / 2;
    const toPx = (p) => [ox + (p.x - cx) * scale, oy - (p.y - cy) * scale];
    fn({ g, toPx });
  }

  // The view-space 2-D point of a single model point for a mini canvas. On the
  // sphere the mini canvases show the globe's front view, so every model point
  // goes through the same front-facing default orientation the main canvas uses
  // (the orthographic z-drop of projectSphere). Off the sphere the model
  // coordinates are already 2-D and are used as-is.
  function miniPoint(v) {
    if (sphericalMode()) {
      const q = projectSphere(v);
      return { x: q.x, y: q.y };
    }
    return { x: v.x, y: v.y };
  }

  // The view-space 2-D points of a polygon for a mini canvas. So the planar
  // segment (-0.5,0)-(0.5,0) — the model's horizontal axis through the origin,
  // which the default orientation carries to the screen-horizontal — projects
  // to a horizontal line in the mini canvas, just as it does on the main
  // canvas.
  function miniPlot(poly) {
    return poly.vertices.map(miniPoint);
  }

  // The axis-aligned box of a point list, for framing a mini canvas. An empty
  // list gives the degenerate box at the origin (the caller folds in the seed
  // box, so this never divides by an infinite span).
  function plotBox(pts) {
    if (pts.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  }

  // Frame a world bbox (plus the origin seed) into the bank mini canvas and
  // run fn with a scale / offset mapper, like the main canvas' framing.
  function withBankView(slot, boxes, fn) {
    const unused = slot.wrap.classList.contains("unused");
    const wCss = unused ? 30 : 64;
    const hCss = unused ? 18 : 44;
    withMiniView(slot.canvas, slot.ctx, wCss, hCss, boxes, fn);
  }

  function drawBankPreview(slot, content) {
    const wrap = slot.wrap;
    const empty = !content;
    wrap.classList.toggle("unused", empty);
    if (empty) {
      // Unused banks keep an extremely small, blank canvas.
      withBankView(slot, [], () => {});
      wrap.title = "bank " + slot.letter + " (empty)";
      return;
    }
    // The mini canvas previews the bank as the plain program "vL" would
    // append, framed by its own extents.
    let set = null, err = null;
    try {
      const geom = makeGeometry();
      set = new T.PolygonSet(geom);
      T.execute(seedCurrent(geom), simpleTokens(content).join(""), set);
    } catch (e) { err = e; }
    if (err) {
      // A broken bank: show the error as a tiny red dot, no preview.
      withBankView(slot, [], ({ g }) => {
        g.fillStyle = "#ef4444";
        g.beginPath(); g.arc(32, 22, 3.5, 0, Math.PI * 2); g.fill();
      });
      wrap.title = "bank " + slot.letter + ": " + (err.message || err);
      return;
    }
    const polys = [...set];
    const plots = polys.map(miniPlot);
    const boxes = plots.map(plotBox);
    withBankView(slot, boxes, ({ g, toPx }) => {
      for (let i = 0; i < polys.length; i++) {
        const poly = polys[i];
        const vs = plots[i].map(toPx);
        g.beginPath();
        g.moveTo(vs[0][0], vs[0][1]);
        for (let k = 1; k < vs.length; k++) g.lineTo(vs[k][0], vs[k][1]);
        if (poly.n > 2) g.closePath();
        const col = cssColour(poly.colour);
        if (poly.n === 2) {
          g.strokeStyle = col; g.lineWidth = 1; g.stroke();
        } else {
          g.fillStyle = col; g.fill();
          g.strokeStyle = "rgba(0,0,0,0.3)"; g.lineWidth = 0.75; g.stroke();
        }
      }
    });
    wrap.title = "bank " + slot.letter + ": " + content + " — click to run it here";
  }

  // ---- Example gallery ----------------------------------------------
  // Run a gallery example with the page's own simple-language interpreter
  // and return its stored polygons, or null when the example is broken.
  function galleryPolys(script) {
    try {
      const m = interpret(simpleTokens(String(script || "")).join(""));
      return m.set ? [...m.set] : [];
    } catch (e) {
      return null;
    }
  }

  function updateGalleryCount() {
    if (!galleryCount) return;
    const script = galleryList[galleryIndex] || "";
    galleryCount.textContent = String(simpleTokens(script).length);
  }

  // Size the gallery preview to the space the toolbar gives it, leaving a
  // small strip underneath for the control buttons and the count.
  function galleryCanvasSize() {
    let w = 64, h = 44;
    if (galleryEl) {
      const availW = galleryEl.clientWidth || 0;
      const availH = galleryEl.clientHeight || 0;
      if (availW > 0) w = availW;
      if (availH > 0) h = Math.max(44, availH - 44);
    }
    w = Math.max(64, Math.min(180, Math.floor(w)));
    h = Math.max(44, Math.min(230, Math.floor(h)));
    return { w: w, h: h };
  }

  function renderGallery() {
    updateGalleryCount();
    if (galleryPrev) galleryPrev.disabled = galleryList.length === 0;
    if (galleryNext) galleryNext.disabled = galleryList.length === 0;
    if (galleryHelp) galleryHelp.disabled = galleryList.length === 0;
    if (!galleryCanvas || !galleryCtx) return;
    const script = galleryList[galleryIndex] || "";
    galleryCanvas.title = galleryList.length
      ? "gallery example " + (galleryIndex + 1) + " of " + galleryList.length +
        (script ? ": " + script : "")
      : "gallery is empty";
    const size = galleryCanvasSize();
    const polys = galleryPolys(script);
    if (!polys) {
      withMiniView(galleryCanvas, galleryCtx, size.w, size.h, [], ({ g }) => {
        g.fillStyle = "#ef4444";
        g.beginPath(); g.arc(size.w / 2, size.h / 2, 3.5, 0, Math.PI * 2); g.fill();
      });
      return;
    }
    const plots = polys.map(miniPlot);
    const boxes = plots.map(plotBox);
    withMiniView(galleryCanvas, galleryCtx, size.w, size.h, boxes, ({ g, toPx }) => {
      for (let i = 0; i < polys.length; i++) {
        const poly = polys[i];
        const vs = plots[i].map(toPx);
        g.beginPath();
        g.moveTo(vs[0][0], vs[0][1]);
        for (let k = 1; k < vs.length; k++) g.lineTo(vs[k][0], vs[k][1]);
        if (poly.n > 2) g.closePath();
        const col = cssColour(poly.colour);
        if (poly.n === 2) {
          g.strokeStyle = col; g.lineWidth = 1; g.stroke();
        } else {
          g.fillStyle = col; g.fill();
          g.strokeStyle = "rgba(0,0,0,0.3)"; g.lineWidth = 0.75; g.stroke();
        }
      }
    });
  }

  function dismissGalleryOverlay() {
    if (!galleryOverlay) return false;
    galleryOverlay = false;
    return true;
  }

  function showGalleryHelp() {
    if (!galleryList.length) return;
    galleryOverlay = true;
    renderCanvas();
  }

  function toggleGalleryHelp() {
    if (galleryOverlay) {
      galleryOverlay = false;
      renderCanvas();
    } else {
      showGalleryHelp();
    }
  }

  function selectGallery(index) {
    if (!galleryList.length) return;
    const n = galleryList.length;
    galleryIndex = ((index % n) + n) % n;
    if (dismissGalleryOverlay()) renderCanvas();
    renderGallery();
    saveState();
  }

  function prevGallery() { selectGallery(galleryIndex - 1); }
  function nextGallery() { selectGallery(galleryIndex + 1); }

  // Parse the ?gallery= argument into a list of examples. Newline-separated
  // is the canonical form (Python urllib.parse.urlencode encodes it as
  // %0A); a JSON array, repeated gallery parameters, and comma/pipe-separated
  // single strings are also accepted so links are forgiving.
  function parseGalleryItems(raw) {
    let text = String(raw == null ? "" : raw);
    const trimmed = text.trim();
    if (trimmed.startsWith("[")) {
      try {
        const arr = JSON.parse(trimmed);
        if (Array.isArray(arr)) {
          return arr.filter((s) => typeof s === "string")
            .map((s) => s.trim()).filter((s) => s.length > 0);
        }
      } catch (e) {}
    }
    let parts;
    if (/[\\r\\n]/.test(text)) parts = text.split(/\\r?\\n/);
    else if (text.indexOf("|") >= 0) parts = text.split("|");
    else if (text.indexOf(",") >= 0) parts = text.split(",");
    else parts = [text];
    return parts.map((s) => s.trim()).filter((s) => s.length > 0);
  }

  function applyGalleryParam(values) {
    let items = [];
    for (const value of values) items = items.concat(parseGalleryItems(value));
    if (!items.length) return;
    galleryList.length = 0;
    for (const item of items) galleryList.push(item);
    galleryIndex = 0;
    if (dismissGalleryOverlay()) renderCanvas();
    renderGallery();
    saveState();
  }

  function buildGallery() {
    if (galleryPrev) galleryPrev.addEventListener("click", () => { prevGallery(); });
    if (galleryNext) galleryNext.addEventListener("click", () => { nextGallery(); });
    if (galleryHelp) galleryHelp.addEventListener("click", () => { toggleGalleryHelp(); });
    renderGallery();
  }

  // The simple-language tokens the editor understands and shows (the code
  // panel only renders these, and an inlined operator result becomes these).
  // This includes the inert ":" glue, so a stored bank keeps its chunk joins.
  function simpleTokens(chars) {
    return [...chars].filter((c) => SINGLE.has(c));
  }


  // "xL" button: store the program that is currently on the canvas into
  // bank L, then clear the editor. This is exactly what "xL" does (copy the
  // executed string to the bank, erase the set), but nothing is left in the
  // editor — so no "x" instruction is ever shown.
  function copyToBank(L) {
    // Fill the bank with the program currently on the canvas (which is
    // exactly the simple instructions in the editor), then clear the editor
    // — the same end state "xL" produces, with no "x" left behind.
    T.bank[L.charCodeAt(0) - 65] = tokens.join("");
    clearCode();
    syncBanks();
    scrollCaretIntoView();
  }

  // Clicking a mini canvas runs "vL": its program is inlined as plain
  // instructions, so the canvas shows the result and the code panel lists
  // exactly those instructions (and no "v").
  function runBank(L) {
    const res = expandBankOperator("v" + L);
    if (!res || !res.chars || !res.chars.length) { syncBanks(); return; }
    insertTokens(res.chars, res.steps);
    scrollCaretIntoView();
    syncBanks();
  }

  // ---- Pending bank command (keyboard) -----------------------------
  // The bank operators begin with a letter that is not a code token:
  //   x <L>        store the code into bank L and clear (copyToBank)
  //   v <L>        run bank L's program inline (runBank)
  //   / <L>        backup: run bank L reversed               -> inline
  //   | <L>        mirror: run bank L mirrored              -> inline
  //   + <N><L>     repeat bank L N (base-36) times          -> inline
  //   m <R><S>     mix banks R and S                        -> inline
  //   f <R><S>     format bank R by bank S                  -> inline
  // Only an operator's RESULT is added to the code (as plain instructions);
  // the operator itself never appears in the executed instructions.
  // The prompt shows the command so far and waits for the next operand
  // character. Esc, Delete or Backspace cancels at any point.
  const pendingEl = document.getElementById("pending-bank");
  let pendingBank = null; // { cmd, parts: [] } while waiting for operands

  // What character the next slot expects, and a short hint for it.
  // Bank letters accept either case (context makes the slot unambiguous), so
  // "xa" and "xA" both name bank A.
  const LETTER_SLOT = { re: /^[A-Z]$/i, hint: "bank letter A-Z" };
  const BASE36_SLOT = { re: /^[0-9a-z]$/i, hint: "repeat count 0-9/a-z" };
  function slotFor(cmd, parts) {
    if (cmd === "+") return parts.length === 0 ? BASE36_SLOT : LETTER_SLOT;
    if (cmd === "m" || cmd === "f") return LETTER_SLOT; // two letters
    return LETTER_SLOT; // x, v, /, |
  }

  // How many operand characters this command needs before it runs.
  function operandCount(cmd) {
    if (cmd === "+") return 2;
    if (cmd === "m" || cmd === "f") return 2;
    return 1;
  }

  function renderPendingBank() {
    const cmd = pendingBank.cmd;
    const typed = pendingBank.parts.join("");
    const slot = slotFor(cmd, pendingBank.parts);
    pendingEl.innerHTML = "";
    const key = document.createElement("span");
    key.className = "pb-key";
    key.textContent = cmd + typed;
    const hint = document.createElement("span");
    hint.className = "pb-hint";
    hint.textContent = slot.hint + "  ·  esc cancels";
    pendingEl.appendChild(key);
    pendingEl.appendChild(hint);
    // After "+<digit>" and while waiting for the bank letter, show what the
    // base-36 repeat count means in decimal (e.g. "+A" -> 10).
    if (cmd === "+") {
      const digits = pendingBank.parts[0] || "";
      const count = parseInt(digits, 36);
      if (digits && !isNaN(count)) {
        const dec = document.createElement("span");
        dec.className = "pb-dec";
        dec.textContent = "(= " + count + ")";
        pendingEl.appendChild(dec);
      }
    }
    pendingEl.hidden = false;
  }

  function showPendingBank(cmd) {
    pendingBank = { cmd, parts: [] };
    renderPendingBank();
  }

  function cancelPendingBank() {
    pendingBank = null;
    pendingEl.hidden = true;
    pendingEl.innerHTML = "";
  }

  // Expand a bank operator (or a bare "vL") into the plain program it would
  // splice in, by asking the library's executor for the run's history. The
  // history is exactly the instructions that ran, so the result can be
  // inlined as ordinary code (no operator ever enters the editor).
  //
  // The page's editor treats "," and "." as turns "<" and ">" (see
  // interpret()), but the library's execute() only knows "<" and ">". A bank
  // may therefore hold "," / "." — normalise those in a temporary copy of the
  // bank table so every operator (v, +, m, f, /, |) expands identically.
  function expandBankOperator(opText) {
    const saved = T.bank.slice();
    try {
      for (let i = 0; i < T.bank.length; i++) {
        if (typeof T.bank[i] === "string") T.bank[i] = T.bank[i].replace(/,/g, "<").replace(/\\./g, ">");
      }
      const geom = makeGeometry();
      const set = new T.PolygonSet(geom);
      const r = T.execute(seedCurrent(geom), opText, set, { animate: true });
      // The code the operator contributes to the editor: every character
      // of the executed program that the editor shows, ":" glue included
      // (it is kept so a later x/m sees it).
      const chars = simpleTokens(r.history);
      // The animation steps for a "+"/"m" command: our expansion concatenates
      // every step (they are chunks of exactly the inlined program). For any
      // other operator the steps are ignored.
      let steps = null;
      if ((opText[0] === "+" || opText[0] === "m") && r.animations && r.animations.length) {
        steps = [];
        for (const a of r.animations) for (const st of a.steps) steps.push(st.text);
      }
      return { chars, steps, history: r.history };
    } catch (e) {
      return null;
    } finally {
      for (let i = 0; i < T.bank.length; i++) T.bank[i] = saved[i];
    }
  }

  // Run a completed bank command. x copies; everything else inlines its
  // expanded result as plain instructions (animating + and m chunk by chunk).
  function runBankCommand(cmd, operand) {
    if (cmd === "x") { copyToBank(operand); return; }
    if (cmd === "v") { runBank(operand); return; }
    const res = expandBankOperator(cmd + operand);
    if (!res || !res.chars || !res.chars.length) { syncBanks(); return; }
    insertTokens(res.chars, res.steps);
    scrollCaretIntoView();
    syncBanks();
  }

  // Feed a key to the prompt. Returns true always (a key while the prompt is
  // open is always consumed, so nothing leaks into the code).
  function pendingBankKey(k, code) {
    if (!pendingBank) return false;
    if (k === "Escape" || k === "Esc" || k === "Delete" || k === "Backspace") {
      cancelPendingBank();
      refresh();
      scrollCaretIntoView();
      return true;
    }
    // Normalise the pressed character: prefer the physical key code so
    // shifted punctuation and letter keys are read reliably.
    let ch = "";
    if (k && k.length === 1) ch = k;
    else if (code && /^Key[A-Z]$/.test(code)) ch = code.slice(3);
    else if (code === "Digit0" || code === "Digit1" || code === "Digit2" || code === "Digit3" ||
             code === "Digit4" || code === "Digit5" || code === "Digit6" || code === "Digit7" ||
             code === "Digit8" || code === "Digit9") ch = code.slice(5);

    const slot = slotFor(pendingBank.cmd, pendingBank.parts);
    if (ch && slot.re.test(ch)) {
      // Bank letters are upper-case; the "+N" count keeps its case (a-z are
      // valid base-36 digits and the executor reads them case-insensitively).
      pendingBank.parts.push(slot === LETTER_SLOT ? ch.toUpperCase() : ch);
      if (pendingBank.parts.length >= operandCount(pendingBank.cmd)) {
        const cmd = pendingBank.cmd;
        const operand = pendingBank.parts.join("");
        cancelPendingBank();
        runBankCommand(cmd, operand);
      } else {
        renderPendingBank();
      }
    }
    return true;
  }

  function buildBanks() {
    for (let i = 0; i < 26; i++) {
      const L = LETTERS[i];
      const wrap = document.createElement("div");
      wrap.className = "bank unused";
      const cv = document.createElement("canvas");
      const actions = document.createElement("div");
      actions.className = "bank-actions";
      const xButton = document.createElement("button");
      xButton.className = "bank-x";
      xButton.textContent = "x";
      xButton.title = "store the code into bank " + L + " (x" + L + ")";
      const letterButton = document.createElement("button");
      letterButton.className = "bank-letter";
      letterButton.textContent = L;
      letterButton.title = "bank " + L + " — key " + JSON.stringify(L) +
        " (argument for +, m, /, |, f)";
      actions.appendChild(xButton);
      actions.appendChild(letterButton);
      wrap.appendChild(cv);
      wrap.appendChild(actions);
      bankEl.appendChild(wrap);
      const slot = { letter: L, wrap, canvas: cv, ctx: cv.getContext("2d") };
      bankSlots.push(slot);
      cv.addEventListener("click", () => runBank(L));
      xButton.addEventListener("click", () => copyToBank(L));
      // The letter button presses the bank letter as a key, so it can answer
      // a pending bank-operator prompt (+, m, /, |, f, x, v).
      letterButton.addEventListener("click", () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: L, bubbles: true, cancelable: true }));
        letterButton.blur();
      });
    }
  }

  // ---- Geometry selection ------------------------------------------
  // Euclidean by default; when the expert panel's "hyperbolic" checkbox is
  // on, the Poincare-disk HyperbolicGeometry is used instead; when the
  // "spherical" checkbox is on (they are mutually exclusive), the
  // SphericalGeometry is used and the model is the unit sphere in R^3. The
  // side length is set by the side-length controls. The seed line (the
  // default current) spans that side length: hyperbolically its endpoints sit
  // at disk coordinates +/- tanh(sideLength / 4); on the sphere they are two
  // equator points one side length apart in longitude.
  function makeGeometry() {
    if (sphericalCheckbox && sphericalCheckbox.checked) {
      return new T.SphericalGeometry();
    }
    return hyperbolicCheckbox && hyperbolicCheckbox.checked
      ? new T.HyperbolicGeometry()
      : new T.EuclideanGeometry();
  }
  function seedHalfLength() {
    if (hyperbolicCheckbox && hyperbolicCheckbox.checked) {
      return Math.tanh(hyperbolicSideLength / 4);
    }
    return 0.5;
  }
  // The seed line (default current) for the active geometry. Euclidean and
  // hyperbolic use 2-D half-lengths; the spherical seed is built from two
  // unit vectors on the equator, one side length apart.
  function seedCurrent(geometry) {
    const geom = geometry || makeGeometry();
    if (sphericalCheckbox && sphericalCheckbox.checked) {
      const s = hyperbolicSideLength;
      return new T.RegularPolygon(T.UNATTACHED_ID,
        { a: { x: Math.cos(s / 2), y: Math.sin(s / 2), z: 0 },
          b: { x: Math.cos(s / 2), y: -Math.sin(s / 2), z: 0 }, n: 2 },
        geom);
    }
    return T.defaultCurrent(geom, seedHalfLength());
  }

  // ---- Instrumented executor ---------------------------------------
  // A faithful re-implementation of the simple-language subset of
  // tileDrive's execute() over the editor's token stream: the tokens ARE
  // the instructions shown in the code panel. It records (a) which token
  // created each stored polygon and (b) the interpreter state before every
  // token, so the caret and a polygon click line up. The bank panel never
  // writes x/v into the stream; it edits it into plain instructions instead
  // (see copyToBank / runBank), so the stream stays simple here.
  function interpret(script) {
    const geometry = makeGeometry();
    const set = new T.PolygonSet(geometry);
    const srcOf = new Map();
    const tokenStates = [];

    let cur = seedCurrent(geometry);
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
      spec: { a: { ...p.spec.a }, b: { ...p.spec.b }, n: p.spec.n },
      geometry: p.geometry,
      id: p.id,
    });

    // carrySrc: the polygon is the stored one (a colour / trail change), so
    // the stored copy belongs to the SAME growth step (node) as before.
    // Without it (a fresh grow) the token's own index is the source.
    const persist = (poly, srcIndex, carrySrc) => {
      if (poly.spec.n === 2) return poly;
      for (const victim of set.findOverlapping(poly.spec)) set.remove(victim.id);
      const stored = set.addPolygon(poly);
      srcOf.set(stored.id, carrySrc && srcOf.has(poly.id) ? srcOf.get(poly.id) : srcIndex);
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
      // ":" is chunk glue for a later "m": inert when drawn (like whitespace),
      // but kept in the code so it survives into a bank.
      if (ch === ":") continue;
      if (ch === "t") { cur.leaveTrail = !cur.leaveTrail; continue; }
      const ci = COLOUR[ch];
      if (ci !== undefined) {
        cur.changeColour(ci);
        if (cur.leaveTrail) cur = persist(cur, i, true);
        continue;
      }
      if (ch === '"' || ch === "'") {
        cur.changeColour(ch === '"' ? T.COLOUR_STEP_UP[cur.colour] : T.COLOUR_STEP_DOWN[cur.colour]);
        if (cur.leaveTrail) cur = persist(cur, i, true);
        continue;
      }
      const ns = SIDES[ch];
      if (ns === undefined) throw new T.TileDriveError("unknown instruction '" + ch + "'");

      const [from, to] = cur.edge();
      const spec = { a: to, b: from, n: ns };
      const grown = new T.RegularPolygon(T.UNATTACHED_ID, spec, cur.geometry, {
        colour: cur.colour, leaveTrail: cur.leaveTrail,
      });
      if (grown.leaveTrail) cur = persist(grown, i, false);
      else cur = grown;
    }
    if (stack.length) throw new T.TileDriveError("unmatched '{'");

    // tokenStates has an entry per token; add one past the end for the
    // caret sitting after the last token.
    tokenStates[script.length] = { poly: snapshot(cur) };
    return { set, current: cur, srcOf, tokenStates, error: null, geometry, initial };
  }

  // The program to draw for the frame on screen. While an animation is
  // revealing a mix chunk by chunk, the visible prefix can end inside a
  // branch ("6i4p{" or "6i4p{6i4a"): its closing "}" rides on a later chunk.
  // Close the open "{"s for the render only, so a partial frame draws the
  // shapes revealed so far. The code panel still shows the real, unclosed
  // prefix (it reads visibleTokens()), and at rest the program is read as
  // written, so a genuinely unbalanced "{" still reports its error.
  function drawnScript() {
    // The test hook (globalThis.TilePaint.drawText) wins: it names the text
    // to draw, so a test can ask for any program's frame at rest.
    const forced = globalThis.TilePaint?.drawText;
    if (typeof forced === "string") return forced;
    return closeOpenBranches(visibleTokens().join(""), !!anim);
  }

  // Close the "{"s still open in "text", but only while an animation is
  // revealing it: at rest the program is read as written, so a genuine
  // mistake still errors. A visible stray "}" (depth below zero) is left
  // alone for the same reason — interpret() reports it.
  function closeOpenBranches(text, animating) {
    if (!animating) return text;
    let depth = 0;
    for (const ch of text) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    return depth > 0 ? text + "}".repeat(depth) : text;
  }

  // ---- Re-execute + redraw -----------------------------------------
  function refresh() {
    codeEl.innerHTML = "";
    statusEl.classList.remove("error");
    // Any edit or other action dismisses the gallery help overlay.
    galleryOverlay = false;
    try {
      model = interpret(drawnScript());
    } catch (err) {
      model.error = err;
    }
    prunePendingBranch();
    renderCanvas();
    renderCode();
    updateCodeCount();
    renderStatus();
    syncBanks();
    renderGallery();
    saveState();
  }

  // The quiet count beside the "code" title: how many instructions the
  // current code contains.
  function updateCodeCount() {
    if (!codeCount) return;
    const n = tokens.length;
    codeCount.textContent = n + (n === 1 ? " instruction" : " instructions");
  }

  // ---- Canvas ------------------------------------------------------
  let view = { scale: 100, ox: 0, oy: 0, w: 0, h: 0, minX: 0, maxY: 0 };

  // "follow cursor": when on (hyperbolic only), the disk is recentred on the
  // caret polygon by the unit-disk automorphism phi_c(z) = (z - c)/(1 - conj(c) z)
  // with c the polygon's hyperbolic circumcenter. This is a hyperbolic
  // isometry, so every tile keeps its shape and the unit circle is fixed;
  // drawing it as a coordinate change inside toScreen/toWorld keeps picking,
  // drags and the seed line correct (toWorld is the exact inverse). On the
  // default current (the n=2 seed line, centred at the origin) c = 0, so the
  // map is the identity and nothing moves.
  let followCursor = false;
  let followC = null; // the active centre, recomputed once per render

  // "straight": draw curved-geometry polygons as straight (Euclidean) chords
  // between their projected corners, instead of the geodesic arcs. The corners
  // are the polygon's endpoints pushed into the active geometry (its
  // "vertices"), so checking this only changes the RENDERING — the model, the
  // tiles, overlap tests and the code are untouched. It is a display toggle
  // for either curved geometry (it does nothing while Euclidean, whose edges
  // are already straight); like "follow cursor" it is inert when no curved
  // plane is on.
  let straightEdges = false;

  // Disk coordinates of the pointed polygon's circumcenter, or null when the
  // current polygon is the seed line / absent (there is nothing to recentre on).
  function followCentre() {
    const st = model.tokenStates && model.tokenStates[cursor];
    const p = st && st.poly;
    if (!p || !p.geometry || p.n <= 2) return null;
    const c = p.geometry.circumcenter(p.spec.a, p.spec.b, p.n);
    if (!isFinite(c.x) || !isFinite(c.y)) return null;
    // Treat the origin as exact identity (no 0/0 in the automorphism below).
    if (Math.hypot(c.x, c.y) < 1e-12) return null;
    return c;
  }

  // phi_c(z) = (z - c)/(1 - conj(c) z): sends c -> 0, the disk to itself.
  function followApply(z, c) {
    const nx = z.x - c.x, ny = z.y - c.y;
    const dr = 1 - (c.x * z.x + c.y * z.y);
    const di = -(c.x * z.y - c.y * z.x); // imag of -conj(c) z
    const den = dr * dr + di * di;
    return { x: (nx * dr + ny * di) / den, y: (ny * dr - nx * di) / den };
  }
  // Its inverse phi_c^{-1}(w) = (w + c)/(1 + conj(c) w): sends 0 -> c.
  function followApplyInverse(w, c) {
    const nx = w.x + c.x, ny = w.y + c.y;
    const dr = 1 + (c.x * w.x + c.y * w.y);
    const di = c.x * w.y - c.y * w.x; // imag of conj(c) w
    const den = dr * dr + di * di;
    return { x: (nx * dr + ny * di) / den, y: (ny * dr - nx * di) / den };
  }

  // ---- Spherical projection ----------------------------------------
  // The sphere is drawn orthographically: the model points are unit vectors
  // in R^3, rotated by a trackball orientation, then projected along the
  // view axis onto the unit disk (drop z). Dragging off a tile spins the
  // globe (see the pointer handlers); the seed line and every tile are
  // anchored in R^3 and re-projected each frame.
  //
  // rotation is the current trackball orientation as a 3x3 matrix (row-major
  // array of 9). The default is the cyclic permutation that turns the model's
  // +x axis (the seed line's midpoint — the model's origin, standing in for the
  // planar point (0,0)) to face the viewer and keeps the seed line horizontal:
  //   model +x (origin) -> view +z (front pole, the disk centre),
  //   model +y (line)   -> view +x (screen horizontal),
  //   model +z (pole)   -> view +y (screen vertical).
  // So the planar origin (0,0) starts centred on the front of the sphere
  // rather than on the far right, and a drag spins the globe from there.
  let rotation = [0, 1, 0, 0, 0, 1, 1, 0, 0];

  function rotMul(a, b) {
    const out = new Array(9);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        out[r * 3 + c] =
          a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
      }
    }
    return out;
  }

  // A rotation about a unit axis (ax, ay, az) by angle t (Rodrigues).
  function rotAxis(axis, t) {
    const [ax, ay, az] = axis;
    const c = Math.cos(t), s = Math.sin(t), k = 1 - c;
    return [
      c + ax * ax * k, ax * ay * k - az * s, ax * az * k + ay * s,
      ay * ax * k + az * s, c + ay * ay * k, ay * az * k - ax * s,
      az * ax * k - ay * s, az * ay * k + ax * s, c + az * az * k,
    ];
  }

  // Apply the current rotation to a sphere point.
  function rotApply(p) {
    const m = rotation;
    return {
      x: m[0] * p.x + m[1] * p.y + m[2] * p.z,
      y: m[3] * p.x + m[4] * p.y + m[5] * p.z,
      z: m[6] * p.x + m[7] * p.y + m[8] * p.z,
    };
  }

  // The sphere is "on" when the spherical checkbox is checked.
  function sphericalMode() {
    return !!(sphericalCheckbox && sphericalCheckbox.checked);
  }

  // Orthographic projection of a (rotated) sphere point to world 2-D coords
  // in the unit disk: the visible hemisphere is z >= 0.
  function projectSphere(p) {
    const q = rotApply(p);
    return { x: q.x, y: q.y, z: q.z };
  }

  // A world 2-D point on the visible hemisphere back to a sphere point
  // (the inverse orthographic map: z = +sqrt(1 - x^2 - y^2)), un-rotating.
  function unprojectSphere(x, y) {
    const r2 = Math.min(1, x * x + y * y);
    const z = Math.sqrt(Math.max(0, 1 - r2));
    return rotInverseApply({ x, y, z });
  }

  // Apply the transpose (inverse) of the rotation to a point.
  function rotInverseApply(p) {
    const m = rotation;
    return {
      x: m[0] * p.x + m[3] * p.y + m[6] * p.z,
      y: m[1] * p.x + m[4] * p.y + m[7] * p.z,
      z: m[2] * p.x + m[5] * p.y + m[8] * p.z,
    };
  }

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
    if (dragHover && !drag) {
      const seed = seedPoly();
      if (seed) { const b = seed.bbox; minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY); maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY); }
    }
    if (drag && drag.preview) {
      const b = drag.preview.bbox;
      minX = Math.min(minX, b.minX); minY = Math.min(minY, b.minY);
      maxX = Math.max(maxX, b.maxX); maxY = Math.max(maxY, b.maxY);
    }
    // Minimum window centred on the origin: 10x10 world units in the
    // Euclidean plane, or the whole unit disk when hyperbolic or spherical
    // (the disk is the model's image: the Poincare disk, or the orthographic
    // projection of the sphere).
    const hyperbolic = hyperbolicCheckbox && hyperbolicCheckbox.checked;
    const spherical = sphericalCheckbox && sphericalCheckbox.checked;
    const frameDisk = (hyperbolic && followCursor && followC) || spherical;
    if (frameDisk) { minX = -1.05; maxX = 1.05; minY = -1.05; maxY = 1.05; }
    const minHalf = hyperbolic || spherical ? 1.05 : 5;
    const halfX = Math.max(minHalf, -minX, maxX);
    const halfY = Math.max(minHalf, -minY, maxY);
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

  // The disk-automorphism centre for this frame: only meaningful in
  // hyperbolic mode with "follow cursor" on and a polygon to follow.
  function activeFollowCentre() {
    const hyperbolic = hyperbolicCheckbox && hyperbolicCheckbox.checked;
    if (!hyperbolic || !followCursor) return null;
    return followC;
  }

  const toScreen = (p) => {
    if (sphericalMode()) {
      // p is a sphere point (Vec3): rotate, project to the disk.
      const q = projectSphere(p);
      return [view.ox + q.x * view.scale, view.oy - q.y * view.scale];
    }
    const c = activeFollowCentre();
    const q = c ? followApply(p, c) : p;
    return [view.ox + q.x * view.scale, view.oy - q.y * view.scale];
  };
  const toWorld = (sx, sy) => {
    const wx = (sx - view.ox) / view.scale;
    const wy = (view.oy - sy) / view.scale;
    if (sphericalMode()) {
      // Return the sphere point under the cursor (on the visible hemisphere).
      return unprojectSphere(wx, wy);
    }
    const q = { x: wx, y: wy };
    const c = activeFollowCentre();
    return c ? followApplyInverse(q, c) : q;
  };

  function cssColour(index) {
    const c = T.TD_COLOURS[((index % 10) + 10) % 10];
    return "rgb(" + c.r + "," + c.g + "," + c.b + ")";
  }

  // The outline points of a polygon: its corner vertices, or — for a
  // curved geometry such as the hyperbolic plane — a dense sampling of its
  // geodesic boundary (so edges render as arcs, not chords). With "straight"
  // on, the sampled arc is skipped and the corners are joined directly, which
  // draws straight (Euclidean) chords between the endpoints projected into the
  // geometry. This is the single chokepoint every outline goes through (the
  // tiles, the caret highlight and the drag preview), so the toggle reaches
  // them all at once.
  function outlinePoints(poly) {
    const geom = poly.geometry;
    if (straightEdges) return poly.vertices;
    if (geom && typeof geom.boundary === "function") {
      return geom.boundary(poly.spec.a, poly.spec.b, poly.n);
    }
    return poly.vertices;
  }

  function tracePath(poly) {
    ctx.beginPath();
    const vs = outlinePoints(poly);
    const s0 = toScreen(vs[0]);
    ctx.moveTo(s0[0], s0[1]);
    for (let i = 1; i < vs.length; i++) {
      const s = toScreen(vs[i]);
      ctx.lineTo(s[0], s[1]);
    }
    if (poly.n > 2) ctx.closePath();
  }

  // True when a spherical polygon's outward centre faces away from the
  // viewer (rotated z < 0), so it should be dimmed. Uses the polygon's
  // circumcenter; the seed line (n === 2) and any degenerate polygon uses
  // the midpoint of its two endpoints.
  function sphereBackFace(poly) {
    let c;
    if (poly.n > 2 && poly.geometry && typeof poly.geometry.circumcenter === "function") {
      c = poly.geometry.circumcenter(poly.spec.a, poly.spec.b, poly.n);
    } else {
      c = {
        x: (poly.spec.a.x + poly.spec.b.x) / 2,
        y: (poly.spec.a.y + poly.spec.b.y) / 2,
        z: (poly.spec.a.z + poly.spec.b.z) / 2,
      };
    }
    if (!c || !isFinite(c.x) || !isFinite(c.y) || !isFinite(c.z)) return false;
    return rotApply(c).z < 0;
  }

  function renderCanvas() {
    const dpr = window.devicePixelRatio || 1;
    sizeCanvas();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // The recenter centre is fixed for the whole frame (before computeView
    // frames the disk and before any toScreen call).
    followC = followCursor ? followCentre() : null;
    computeView(dpr);

    // Background: a whisper of honey, just enough to warm the white.
    ctx.fillStyle = "#fdfaf1";
    ctx.fillRect(0, 0, view.w, view.h);
    drawGrid();

    const set = model.set;
    if (!set) {
      if (galleryOverlay) drawGalleryOverlay();
      emptyNote.style.opacity = tokens.length ? "0" : "1";
      return;
    }

    // Stored tiles.
    const spherical = sphericalMode();
    for (const poly of set) {
      // On the sphere, dim tiles whose centre faces away from the viewer so
      // the globe reads as solid (the near tiles stay full-colour).
      const backFace = spherical && sphereBackFace(poly);
      tracePath(poly);
      if (poly.n === 2) {
        ctx.strokeStyle = cssColour(poly.colour);
        ctx.lineWidth = 2;
        if (backFace) { ctx.save(); ctx.globalAlpha = BACK_FACE_ALPHA; ctx.stroke(); ctx.restore(); }
        else ctx.stroke();
      } else if (backFace) {
        ctx.save();
        ctx.globalAlpha = BACK_FACE_ALPHA;
        ctx.fillStyle = cssColour(poly.colour); ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 2; ctx.stroke();
        ctx.restore();
      } else {
        // On the sphere the near face is drawn with a translucent fill so
        // overlapping tiles' edges all show, and a stronger stroke so every
        // shared boundary stays crisp through its neighbours. In the plane
        // (Euclidean and hyperbolic) tiles keep their opaque fill.
        if (spherical) {
          ctx.save();
          ctx.globalAlpha = FRONT_FACE_ALPHA;
          ctx.fillStyle = cssColour(poly.colour); ctx.fill();
          ctx.restore();
          ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = 2; ctx.stroke();
        } else {
          ctx.fillStyle = cssColour(poly.colour);
          ctx.fill();
          ctx.strokeStyle = "rgba(0,0,0,0.3)"; ctx.lineWidth = 2; ctx.stroke();
        }
      }
    }

    // Gallery help: overlay the current example as white translucent
    // polygons on top of the main canvas so the user's own pattern shows
    // through. Cleared by the next keystroke or action.
    if (galleryOverlay) drawGalleryOverlay();

    // Seed line while hovering empty space: where a first-tile drag grows from.
    if (dragHover && !drag) drawSeedLine();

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

  // Draw the gallery's current example over the main canvas in white at
  // 0.6 opacity with a thick black border, using the main canvas's own
  // world-to-screen view so it lines up with the user's pattern and still
  // lets it show through.
  function drawGalleryOverlay() {
    if (!galleryList.length) return;
    const polys = galleryPolys(galleryList[galleryIndex] || "");
    if (!polys || !polys.length) return;
    ctx.save();
    ctx.globalAlpha = 0.6;
    for (const poly of polys) {
      tracePath(poly);
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#000000";
      if (poly.n > 2) ctx.fill();
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.restore();
  }

  // The model-space point of the k-th latitude-ish ring at angle step j.
  // Kept separate so a test can assert the grid is projected exactly once
  // (the same path the tiles take through toScreen/projectSphere).
  function sphereGridRingPoint(k, j) {
    const ang = (k * Math.PI) / 6; // latitude-ish rings via rotation of z
    const phi = (j / 48) * Math.PI * 2;
    const ring = { x: Math.cos(phi), y: Math.sin(phi), z: 0 };
    return { x: ring.x, y: ring.y * Math.cos(ang), z: ring.y * Math.sin(ang) };
  }
  // The model-space point of the k-th meridian at angle step j.
  function sphereGridMeridianPoint(k, j) {
    const lon = (k * Math.PI) / 6;
    const th = (j / 48) * Math.PI * 2;
    return {
      x: Math.cos(th) * Math.cos(lon),
      y: Math.cos(th) * Math.sin(lon),
      z: Math.sin(th),
    };
  }

  function drawGrid() {
    // Spherical: the globe. The whole sphere projects into the unit disk, so
    // draw its outline (the silhouette circle) and a faint equator/meridian
    // hint to read the rotation.
    if (sphericalMode()) {
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(view.ox, view.oy, view.scale, 0, Math.PI * 2);
      ctx.stroke();
      // Faint meridians/parallels (great and small circles), rotated.
      ctx.strokeStyle = "rgba(0,0,0,0.08)";
      ctx.lineWidth = 1;
      for (let k = 1; k < 6; k++) {
        const circ = [];
        for (let j = 0; j <= 48; j++) {
          // The ring lives in model space; projectSphere applies the trackball
          // rotation exactly once (rotating here too would double it and slide
          // the grid off the tiling).
          const s = projectSphere(sphereGridRingPoint(k, j));
          circ.push([view.ox + s.x * view.scale, view.oy - s.y * view.scale]);
        }
        ctx.beginPath();
        ctx.moveTo(circ[0][0], circ[0][1]);
        for (let j = 1; j < circ.length; j++) ctx.lineTo(circ[j][0], circ[j][1]);
        ctx.stroke();
      }
      for (let k = 0; k < 6; k++) {
        ctx.beginPath();
        for (let j = 0; j <= 48; j++) {
          // Model-space point; projectSphere applies the rotation once.
          const s = projectSphere(sphereGridMeridianPoint(k, j));
          const sx = view.ox + s.x * view.scale, sy = view.oy - s.y * view.scale;
          if (j === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    // Hyperbolic: the Poincare disk. The whole plane is the unit disk, so
    // mark its boundary instead of a Cartesian grid.
    if (hyperbolicCheckbox && hyperbolicCheckbox.checked) {
      ctx.save();
      ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(view.ox, view.oy, view.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }
    // Faint unit grid around the origin to keep orientation.
    const s = view.scale;
    if (s < 12) return;
    ctx.strokeStyle = "rgba(0,0,0,0.09)";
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
    ctx.strokeStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath();
    ctx.moveTo(Math.round(view.ox) + 0.5, 0); ctx.lineTo(Math.round(view.ox) + 0.5, view.h);
    ctx.moveTo(0, Math.round(view.oy) + 0.5); ctx.lineTo(view.w, Math.round(view.oy) + 0.5);
    ctx.stroke();
  }

  // Build a RegularPolygon from a tokenStates snapshot.
  function polyFromState(state) {
    return new T.RegularPolygon(T.UNATTACHED_ID, state.spec, state.geometry || makeGeometry(), {
      direction: state.direction, colour: state.colour, leaveTrail: state.leaveTrail,
    });
  }

  // The seed line (the default current 2-gon) drawn while hovering empty
  // space, so the "drag to paint the first tile" target is visible.
  function drawSeedLine() {
    const seed = seedPoly();
    if (!seed) return;
    const [a, b] = seed.vertices.map(toScreen);
    ctx.save();
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = cssColour(seed.colour); ctx.lineWidth = 3;
    ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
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

    // The active edge is marked by a thin racetrack: a stadium (obround)
    // outline straddling the edge, its rounded ends capped just past each
    // vertex. It shows WHICH side is active; being symmetric it does not
    // encode the direction along the edge.
    if (p.n > 2) {
      const [from, to] = poly.edge();
      const a = toScreen(from), b = toScreen(to);
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      dx /= len; dy /= len;
      const nx = -dy, ny = dx; // edge normal
      const hw = 5;             // half the band thickness
      const cap = 5;            // how far the rounded end reaches past a vertex
      // Straight runs: the edge extended by cap at each end, offset to
      // either side by hw. Semicircular caps join them at the ends.
      const ax = a[0] - dx * cap, ay = a[1] - dy * cap;
      const bx = b[0] + dx * cap, by = b[1] + dy * cap;
      const start = Math.atan2(dy, dx);
      ctx.save();
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 2;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(ax + nx * hw, ay + ny * hw);
      ctx.lineTo(bx + nx * hw, by + ny * hw);
      ctx.arc(bx, by, hw, start + Math.PI / 2, start - Math.PI / 2, true);
      ctx.lineTo(ax - nx * hw, ay - ny * hw);
      ctx.arc(ax, ay, hw, start - Math.PI / 2, start + Math.PI / 2, true);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---- Code panel --------------------------------------------------
  function tokenClass(ch) {
    if (ch === "{" || ch === "}") return "tk-brace";
    if (ch === ":") return "tk-glue";
    if (SIDES[ch] !== undefined) return "tk-dig";
    if (COLOUR[ch] !== undefined) return "tk-col";
    if (TURNS.indexOf(ch) >= 0) return "tk-trn";
    return "tk-other";
  }

  // ---- Animation: reveal "+" and "m" expansions chunk by chunk ---------
  // A bank command (+ or m) is expanded to plain tokens and inserted in one
  // go, so the code panel would normally jump by the whole program. Instead
  // the tokens are put in the stream right away, but for the duration of
  // the animation the panel shows only the chunks revealed so far and the
  // canvas is re-interpreted to match, one chunk per step. The step list
  // comes from the library's execute({ animate: true }) descriptor, which
  // chunks a bank's program the same way the language does (a chunk is one
  // polygon plus the colour / turn / trail instructions that follow it).
  //
  //   anim = { start, end, steps: [string], shown }
  // where [start, start + sum(steps[0..shown) lengths)) is the part of the
  // real token stream currently visible and end is where the expansion
  // stops. Space (or any other key) finishes the animation immediately; the
  // speed slider under the code panel sets the per-step delay.
  const animSpeed = document.getElementById("anim-speed");
  const animVal = document.getElementById("anim-val");
  let anim = null;
  let animTimer = null;

  // The slider's 0..100 maps to milliseconds logarithmically: 2000 ms at 0,
  // 1 ms at 100, so both slow and very fast settings are reachable.
  function animStepMs() {
    const v = animSpeed ? Number(animSpeed.value) : 55;
    const ms = Math.round(2000 * Math.pow(0.0005, v / 100));
    return Math.max(1, ms);
  }

  function updateAnimLabel() {
    if (!animVal) return;
    const ms = animStepMs();
    animVal.textContent = ms >= 1000 ? (ms / 1000).toFixed(2) + " s" : ms + " ms";
  }

  // Total characters the revealed steps contribute to the expansion,
  // kept running on the animation so each frame costs one addition.
  function animShownChars() {
    return anim.shownChars;
  }

  // The token stream the code panel and the canvas use right now: the real
  // tokens, cut back to the revealed part while an animation is running.
  function visibleTokens() {
    if (!anim) return tokens;
    const keep = anim.start + animShownChars();
    return keep >= anim.end ? tokens : tokens.slice(0, keep);
  }

  // True for a token inside the chunk revealed by the latest animation step
  // (the last steps[shown - 1] characters of the visible expansion).
  function freshToken(index) {
    if (!anim || anim.shown === 0) return false;
    const keep = anim.start + animShownChars();
    const chunk = anim.steps[anim.shown - 1].length;
    return index < keep && index >= keep - chunk;
  }

  if (animSpeed) {
    animSpeed.addEventListener("input", () => {
      updateAnimLabel();
      saveState();
      // Reschedule at the new speed if a step is pending.
      if (anim && !animTimer) animStep();
    });
    updateAnimLabel();
  }

  // Begin animating the tokens inserted at [start, end), stepping through
  // steps (one chunk per step). Returns true if an animation started.
  function startAnim(start, end, steps) {
    clearTimeout(animTimer);
    animTimer = null;
    if (!steps || !steps.length || steps.length < 2) {
      anim = null;
      return false;
    }
    anim = { start, end, steps, shown: 0, shownChars: 0 };
    animStep(); // reveal the first chunk right away
    return true;
  }

  // Reveal the next chunk, then schedule the one after; finish at the end.
  function animStep() {
    if (!anim) return;
    if (anim.shown < anim.steps.length) {
      anim.shown++;
      anim.shownChars += anim.steps[anim.shown - 1].length;
      animTimer = setTimeout(animStep, animStepMs());
      refresh();
    } else {
      finishAnim();
    }
  }

  // Jump to the end (Space) or settle after the last step.
  function finishAnim() {
    clearTimeout(animTimer);
    animTimer = null;
    if (!anim) return;
    anim = null;
    refresh();
    scrollCaretIntoView();
  }

  // Drop a running animation without re-rendering (the caller refreshes).
  function cancelAnim() {
    clearTimeout(animTimer);
    animTimer = null;
    anim = null;
  }

  // Lay the token stream out as indented, wrapped lines. Each "{" ends
  // its line and opens a deeper indent; each "}" begins a new line at the
  // shallower indent and keeps going (so a trailing sibling resumes the
  // parent). Returns [{ indent, items: [{ch, index}] }].
  function layout() {
    const lines = [];
    let cur = { indent: 0, items: [] };
    const push = () => { lines.push(cur); };
    const vis = visibleTokens();
    for (let i = 0; i < vis.length; i++) {
      const ch = vis[i];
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
        span.className = "tok clickable " + tokenClass(it.ch) + (freshToken(it.index) ? " anim-fresh" : "");
        span.textContent = it.ch;
        // Clicking a token moves the caret to just after it (the same
        // position a tile click lands on), so the highlight follows. Flag it
        // so the focusout handler does not later read this click as the user
        // clicking away from the editor.
        span.addEventListener("click", () => {
          keystroke = true;
          moveCaretTo(it.index + 1);
          refresh();
          scrollCaretIntoView();
        });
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
      stage.classList.add("has-error");
      statusEl.textContent = "ERROR: " + (model.error.message || String(model.error));
      readout.textContent = "";
      return;
    }
    statusEl.classList.remove("error");
    stage.classList.remove("has-error");
    const cur = model.current;
    statusEl.textContent =
      "tiles " + (set ? set.size : 0) +
      " · caret " + cursor + "/" + tokens.length +
      (cur ? " · current n=" + cur.n + " dir=" + cur.direction +
        " colour=" + cur.colour + " trail=" + cur.leaveTrail : "");
    readout.textContent = drag
      ? drag.seed
        ? "first tile: paint across the seed line"
        : "painting: " + drag.sides + " sides, edge " + drag.edge
      : "";
    updateToolbar();
  }

  // ---- Editing -----------------------------------------------------
  // A "{" inserts both brackets and the caret waits between them. That
  // pair is "pending": it may still be dropped, but ONLY while it is empty
  // AND the caret is not between the brackets (i.e. the caret has moved
  // away without filling it). While the caret sits between the brackets
  // the pair is kept — that is where the next growth goes.
  function pendingOpen() {
    const p = pendingBranch;
    if (!p) return -1;
    return tokens[p.open] === "{" && tokens[p.open + 1] === "}" ? p.open : -1;
  }

  // True when the caret is between a still-pending pair's brackets.
  function caretInsidePair() {
    const open = pendingOpen();
    return open >= 0 && cursor === open + 1;
  }

  // Drop the pending pair if it is still empty and the caret has LEFT it.
  // While the caret is between the brackets the pair is kept and stays
  // pending, so walking off later still cleans up an empty "{}".
  // abandoned: true when the action itself (a canvas click) rules the
  // still-empty pair out, even though the caret is between its brackets.
  function prunePendingBranch(abandoned) {
    const open = pendingOpen();
    if (open < 0) { pendingBranch = null; return; }
    if (cursor === open + 1 && !abandoned) return;
    pendingBranch = null;
    tokens.splice(open, 2);
    cursor = Math.max(0, Math.min(cursor > open + 1 ? cursor - 2 : cursor, tokens.length));
    // Dropping the pair can leave the code exactly as it was before the
    // "{" that opened it; drop that now-redundant undo snapshot too so the
    // next z undoes a real edit.
    const top = undoStack[undoStack.length - 1];
    if (top && top.cursor === cursor && top.tokens.length === tokens.length &&
        top.tokens.every((t, i) => t === tokens[i])) {
      undoStack.pop();
    }
  }

  // Take the pending, still-empty pair away and refresh.
  function dropPendingBranch() {
    const open = pendingOpen();
    pendingBranch = null;
    if (open < 0) { refresh(); return; }
    pushUndo();
    tokens.splice(open, 2);
    cursor = Math.max(0, Math.min(cursor > open + 1 ? cursor - 2 : cursor, tokens.length));
    refresh();
    scrollCaretIntoView();
  }

  // Empty the code (the clear button in the commands group, and the "c" key).
  function clearCode() {
    if (tokens.length || pendingBranch) pushUndo();
    tokens.length = 0;
    cursor = 0;
    pendingBranch = null;
    refresh();
  }

  // ---- Expert panel -------------------------------------------------
  // A full-language input, like TDTest's. Running it executes the whole
  // tileDrive language (including bank operators) on a fresh set; the run's
  // single-character HISTORY becomes the code shown as the "executed
  // instructions", so the canvas and the code panel both reflect the new
  // result. The banks are NOT reset first: any changes the script made to
  // them (xL stores, etc.) stick, and the bank previews are re-synced.
  const expertToggle = document.getElementById("expert-toggle");
  const expertPanel = document.getElementById("expert-panel");
  const expertRun = document.getElementById("expert-run");
  const expertPrev = document.getElementById("expert-prev");
  const expertNext = document.getElementById("expert-next");
  const expertNew = document.getElementById("expert-new");
  const expertAdd = document.getElementById("expert-add");
  const expertRemove = document.getElementById("expert-remove");
  const expertScript = document.getElementById("expert-script");
  const expertError = document.getElementById("expert-error");
  // Saved expert inputs (examples) and the selected index (-1 for an unsaved
  // new input). Persisted alongside the current textarea value.
  const expertList = [];
  let expertIndex = -1;

  function updateExpertListControls() {
    const empty = expertList.length === 0;
    if (expertPrev) expertPrev.disabled = empty;
    if (expertNext) expertNext.disabled = empty;
    if (expertRemove) expertRemove.disabled = empty || expertIndex < 0;
  }

  function selectExpert(index) {
    if (dismissGalleryOverlay()) renderCanvas();
    expertIndex = index;
    if (expertIndex >= 0 && expertIndex < expertList.length && expertScript) {
      expertScript.value = expertList[expertIndex];
    }
    clearError();
    updateExpertListControls();
    saveState();
  }

  function newExpert() {
    if (dismissGalleryOverlay()) renderCanvas();
    expertIndex = -1;
    if (expertScript) expertScript.value = "";
    clearError();
    updateExpertListControls();
    saveState();
  }

  function addExpert() {
    if (dismissGalleryOverlay()) renderCanvas();
    if (!expertScript) return;
    if (expertIndex >= 0 && expertIndex < expertList.length) {
      expertList[expertIndex] = expertScript.value;
    } else {
      expertList.push(expertScript.value);
      expertIndex = expertList.length - 1;
    }
    updateExpertListControls();
    saveState();
  }

  function removeExpert() {
    if (dismissGalleryOverlay()) renderCanvas();
    if (expertIndex < 0 || expertIndex >= expertList.length) return;
    expertList.splice(expertIndex, 1);
    if (expertList.length === 0) {
      expertIndex = -1;
      if (expertScript) expertScript.value = "";
    } else {
      if (expertIndex >= expertList.length) expertIndex = expertList.length - 1;
      if (expertScript) expertScript.value = expertList[expertIndex];
    }
    clearError();
    updateExpertListControls();
    saveState();
  }

  function prevExpert() {
    if (!expertList.length) return;
    const next = expertIndex < 0
      ? expertList.length - 1
      : (expertIndex - 1 + expertList.length) % expertList.length;
    selectExpert(next);
  }

  function nextExpert() {
    if (!expertList.length) return;
    const next = expertIndex < 0 ? 0 : (expertIndex + 1) % expertList.length;
    selectExpert(next);
  }

  // Show / hide a message in the expert panel's error line. Used by the
  // cycle box to report an invalid polygon set without disturbing the rest.
  function showError(msg) {
    if (!expertError) return;
    expertError.textContent = msg;
    expertError.hidden = false;
  }
  function clearError() {
    if (!expertError) return;
    expertError.textContent = "";
    expertError.hidden = true;
  }

  function toggleExpert() {
    if (dismissGalleryOverlay()) renderCanvas();
    const open = !expertPanel.classList.contains("is-open");
    expertPanel.classList.toggle("is-open", open);
    expertToggle.classList.toggle("is-on", open);
    if (open && expertScript.focus) expertScript.focus();
    saveState();
  }

  // The library's bank operands are upper-case A-Z, but typing Shift for
  // every label is a nuisance. Bank labels are contextual: a letter is a bank
  // only in an operand slot (after v, x, s, |, /, the two after m/f, the two
  // after ?'s test, and the one after +'s count). There a lower-case letter
  // is taken as its upper-case bank; everywhere else (colours, digits, the
  // "t" test, block text) it is left exactly as typed. [...] blocks are
  // copied verbatim.
  function normalizeExpertBanks(src) {
    const out = [];
    let i = 0;
    // Copy a [ ... ] block whole (depth-aware), or a single character.
    const skipBlock = (j) => {
      let d = 0;
      for (; j < src.length; j++) {
        if (src[j] === "[") d++;
        else if (src[j] === "]" && --d === 0) return j + 1;
      }
      return src.length;
    };
    // One operand: a [block] verbatim, or a single letter as a bank.
    const operand = () => {
      if (src[i] === "[") { const e = skipBlock(i); for (; i < e; i++) out.push(src[i]); return; }
      const ch = src[i];
      if (ch === undefined) return;
      out.push(/[a-z]/i.test(ch) ? ch.toUpperCase() : ch);
      i++;
    };
    // One plain character, unchanged (a + count, or a ? test).
    const plain = () => {
      if (src[i] === "[") { const e = skipBlock(i); for (; i < e; i++) out.push(src[i]); return; }
      if (src[i] !== undefined) { out.push(src[i]); i++; }
    };
    while (i < src.length) {
      const ch = src[i];
      if (ch === "[") { const e = skipBlock(i); for (; i < e; i++) out.push(src[i]); continue; }
      out.push(ch); i++;
      if (ch === "v" || ch === "x" || ch === "s") { operand(); }
      else if (ch === "+") { plain(); operand(); }
      else if (ch === "m" || ch === "f") { operand(); operand(); }
      else if (ch === "|" || ch === "/") { operand(); }
      else if (ch === "?") { plain(); operand(); operand(); }
    }
    return out.join("");
  }

  // URL arguments: ?gallery=... replaces and saves the example gallery,
  // and ?code=... puts the decoded script in the expert input and runs it.
  // Both arguments are dropped from the address bar without reloading so a
  // later reload restores the saved result instead of applying them again.
  function handleUrlParams() {
    const info = urlParamsInfo(["gallery", "code"]);
    if (!info) return false;
    replaceUrl(info.clean);
    if (info.values.gallery) applyGalleryParam(info.values.gallery);
    if (info.values.code) {
      if (expertScript) expertScript.value = info.values.code[info.values.code.length - 1];
      runExpert();
    }
    return true;
  }

  function runExpert() {
    expertError.hidden = true;
    expertError.textContent = "";
    let result;
    // Lower-case bank labels in operand slots become upper-case (vg -> vG).
    const script = normalizeExpertBanks(expertScript.value);
    expertScript.value = script;
    try {
      const geom = makeGeometry();
      const set = new T.PolygonSet(geom);
      result = T.execute(seedCurrent(geom), script, set, { animate: true });
    } catch (err) {
      expertError.textContent = "ERROR: " + (err && err.message ? err.message : String(err));
      expertError.hidden = false;
      return;
    }
    // The history is the instructions that actually ran, as single
    // characters, so it is exactly what the page's code panel shows and the
    // canvas re-renders to the same result.
    cancelAnim();
    undoStack.length = 0;
    const history = result.history;
    tokens = simpleTokens(history);
    cursor = tokens.length;
    pendingBranch = null;
    // Animate the first "+" / "m" expansion of the run and replay its
    // chunks; later expansions just appear with it. The descriptor's at
    // field indexes the script as written, but the run can skip characters
    // (a cancelled rotation pair), so map from the history text, whose
    // characters are exactly the tokens shown.
    const anims = result.animations || [];
    const a = anims.length ? anims[0] : null;
    if (a && a.steps.length > 1) {
      // Locate the expansion in the history by its written text: the
      // descriptor's at field indexes the script as written, not the tokens
      // shown (a cancelled rotation pair or a dropped "0" count shifts it).
      const at = locateHistory(history, a.program, a.at);
      const start = at < 0 ? -1 : tokenIndexForChar(history, at);
      const end = start + a.steps.reduce((n, st) => n + st.text.length, 0);
      if (start >= 0 && !(end > tokens.length) && startAnim(start, end, a.steps.map((st) => st.text))) {
        scrollCaretIntoView();
        return;
      }
    }
    refresh();
    scrollCaretIntoView();
  }

  // The history character index where an instruction's written text begins:
  // the splice point may be taken from the descriptor when nothing before it
  // was dropped, and locateHistory checks exactly that.
  function locateHistory(history, script, at) {
    const ranPrefix = history.slice(0, at);
    const writtenPrefix = script.slice(0, at);
    if (ranPrefix === writtenPrefix) return at;
    return -1;
  }

  // Index into simpleTokens(history) of the token that starts at character
  // pos of history (characters the editor drops are skipped).
  function tokenIndexForChar(history, pos) {
    let n = 0;
    for (let i = 0; i < history.length && i < pos; i++) {
      if (SINGLE.has(history[i])) n++;
    }
    return n;
  }

  expertToggle.addEventListener("click", () => toggleExpert());
  expertRun.addEventListener("click", () => runExpert());
  expertPrev.addEventListener("click", () => prevExpert());
  expertNext.addEventListener("click", () => nextExpert());
  expertNew.addEventListener("click", () => newExpert());
  expertAdd.addEventListener("click", () => addExpert());
  expertRemove.addEventListener("click", () => removeExpert());
  expertScript.addEventListener("input", () => {
    if (expertIndex >= 0 && expertIndex < expertList.length) {
      expertList[expertIndex] = expertScript.value;
    }
    saveState();
  });
  expertScript.addEventListener("change", () => saveState());
  expertScript.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+Enter runs, like TDTest's editor.
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      runExpert();
    }
  });

  function insertSiblings(chars) {
    tokens.splice(cursor, 0, ...chars);
    cursor += chars.length;
  }

  function insertToken(ch) {
    pushUndo();
    if (ch === "{") {
      // Insert both brackets and park the caret between them. The pair is
      // pending while the caret stays there; the next polygon grows
      // inside it. A second "{" just nests another pair.
      pendingBranch = null;
      tokens.splice(cursor, 0, "{", "}");
      pendingBranch = { open: cursor };
      cursor++;
      refresh();
      return;
    }
    insertSiblings(ch);
    refresh();
  }

  // Paste or drop several tokens: they land after the caret, so no pending
  // pair can span them. steps, when given, animates them in chunk by
  // chunk instead of showing them all at once (see startAnim).
  function insertTokens(chars, steps) {
    if (!chars.length) {
      pendingBranch = null;
      if (anim) finishAnim();
      return;
    }
    pushUndo();
    pendingBranch = null;
    // A new insertion supersedes a running one: settle it first so its
    // timer cannot fire over the new tokens.
    if (anim) finishAnim();
    const start = cursor;
    insertSiblings(chars);
    const end = cursor;
    if (!steps || !startAnim(start, end, steps)) refresh();
  }

  function moveCaretTo(pos) {
    cursor = Math.max(0, Math.min(tokens.length, pos));
  }

  function moveCursor(delta) {
    moveCaretTo(cursor + delta);
    refresh();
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
    // Topmost (last drawn) first.
    const list = storedPolys();
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i].poly;
      if (p.n === 2) continue;
      const geom = p.geometry;
      const verts = typeof geom.boundary === "function"
        ? geom.boundary(p.spec.a, p.spec.b, p.n)
        : p.vertices;
      if (geom.containsPoint(w, verts)) return { poly: p, src: list[i].src };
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
    // in reverse (exactly as a digit instruction would). The new polygon
    // keeps the colour of the tile it grows from, not the live colour the
    // code has reached when the drag starts.
    const vs = originPoly.vertices;
    const a = vs[edge], b = vs[(edge + 1) % vs.length];
    const spec = { a: { x: b.x, y: b.y }, b: { x: a.x, y: a.y }, n: sides };
    try {
      return new T.RegularPolygon(T.UNATTACHED_ID, spec, originPoly.geometry, {
        colour: originPoly.colour, leaveTrail: true,
      });
    } catch (e) { return null; }
  }

  // ---- Drag from empty space: seed the first tile -------------------
  // With no tile under the pointer, a drag paints a polygon across the
  // nearest edge of the current seed line — the default current polygon,
  // the 1-unit 2-gon centred at the origin. On release the line plus that
  // polygon are written to the code, so the first tile is one drag away.
  function seedPoly() {
    const st = model.tokenStates && model.tokenStates[0];
    return st && st.poly && st.poly.geometry ? polyFromState(st.poly) : null;
  }

  // Index of the line's side the pointer is nearest (0 or 1). A 2-gon's
  // "edges" both run the full length of the line, so pick the side the
  // pointer lies on; if the pointer is off the ends, the nearest end.
  function nearestLineEdge(line, world) {
    const vs = line.vertices;
    const a = vs[0], b = vs[1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = ((world.x - a.x) * dx + (world.y - a.y) * dy) / len2;
    // Which way the pointer lies across the line: the sign of the cross
    // product picks the side, so a pointer on one side always gets the
    // polygon grown toward it.
    const cross = dx * (world.y - a.y) - dy * (world.x - a.x);
    const side = cross >= 0 ? 0 : 1;
    if (t < 0 || t > 1) {
      const d0 = Math.hypot(world.x - a.x, world.y - a.y);
      const d1 = Math.hypot(world.x - b.x, world.y - b.y);
      return d0 <= d1 ? 0 : 1;
    }
    return side;
  }

  // A preview of the new polygon for a first-tile drag. The polygon grows
  // across a side of the seed line, so:
  //  - its centre lies on the line's perpendicular through the side's
  //    midpoint (the y-axis for the seed line), apothem a = R cos(pi/n)
  //    out from the side, R its circumradius;
  //  - the side it grows from is 2R sin(pi/n) long (R = half the line for a
  //    2-gon, whose ends are the line's);
  //  - its ring turns one way from that side, so a polygon built from that
  //    side with the seed's direction has a vertex on the same
  //    perpendicular: one end of the axis for odd n, the far apex for even.
  // The pointer only picks which side of the line the polygon goes to.
  function linePreview(line, sides, world) {
    const vs = line.vertices;
    const p0 = vs[0], p1 = vs[1];
    const mx = (p0.x + p1.x) / 2, my = (p0.y + p1.y) / 2;
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const half = len / 2;
    const n = sides;
    // The ring's turning side is fixed by the line's direction: with the
    // seed line that is the side away from the screen's up (-y).
    const nx = -uy, ny = ux;
    // Which side of the line the pointer is on: the polygon goes to that
    // side (the mirrored growth edge).
    const onPointerSide = (world.x - mx) * nx + (world.y - my) * ny >= 0;
    const sgn = onPointerSide ? 1 : -1;
    // Growth edge ends on the line, and the centre on the perpendicular.
    const a = half / (n === 2 ? 1 : Math.tan(Math.PI / n));
    const cx = mx + sgn * nx * a, cy = my + sgn * ny * a;
    const sx = sgn * ux * half, sy = sgn * uy * half;
    const endA = { x: cx + sx - sgn * nx * a, y: cy + sy - sgn * ny * a };
    const endB = { x: cx - sx - sgn * nx * a, y: cy - sy - sgn * ny * a };
    try {
      return new T.RegularPolygon(T.UNATTACHED_ID,
        { a: endA, b: endB, n }, line.geometry,
        { colour: line.colour, leaveTrail: true });
    } catch (e) { return null; }
  }

  // Side count for a first tile: the polygon whose centre sits near the
  // pointer, so a short reach is a triangle and a long one a many-sided
  // polygon. Growing across the 1-unit seed side puts the new polygon's
  // centre 1 / (2 sin(pi/n)) out from the side, so pick the n closest to
  // how far the pointer reaches from the line.
  function sidesForReach(line, world) {
    const p0 = line.vertices[0], p1 = line.vertices[1];
    const mx = (p0.x + p1.x) / 2, my = (p0.y + p1.y) / 2;
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const len = Math.hypot(dx, dy) || 1;
    const reach = Math.abs((world.x - mx) * (-dy / len) + (world.y - my) * (dx / len));
    let best = 3, bestD = Infinity;
    for (let n = 3; n <= 11; n++) {
      const centreDist = 1 / (2 * Math.sin(Math.PI / n));
      const d = Math.abs(centreDist - reach);
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  // Start a first-tile drag from empty space: aim it at the seed line's
  // side under the pointer.
  function startSeedDrag(sx, sy, pointerId) {
    if (model.error) return false;
    const seed = seedPoly();
    if (!seed) return false;
    const world = toWorld(sx, sy);
    const edge = nearestLineEdge(seed, world);
    const centre = seed.geometry.circumcenter(seed.spec.a, seed.spec.b, seed.n);
    drag = {
      seed: true, originPoly: seed, originToken: null, edge, sides: 2,
      preview: null, originCenter: centre, pointer: [sx, sy], moved: false, pointerId,
    };
    return true;
  }

  // Graft the seed line plus the painted polygon onto the code. The line
  // is written as "2" turned to the painted side, then the polygon is
  // grown from it; the rest of the code follows, unchanged.
  function commitSeedBranch(d) {
    const seed = d.originPoly;
    const n = d.sides;
    if (!(n >= 2)) { renderCanvas(); return; }
    const vs = seed.vertices;
    const a = vs[d.edge], b = vs[(d.edge + 1) % vs.length];
    // The polygon to grow across the chosen side (the instruction grows on
    // the active edge traversed in reverse).
    const grown = new T.RegularPolygon(T.UNATTACHED_ID,
      { a: { x: b.x, y: b.y }, b: { x: a.x, y: a.y }, n }, seed.geometry, {});
    // Which way the line must face to grow that polygon. The line has two
    // sides, one on each side of it; the direction that grows a polygon
    // whose centre lies on the painted side is the one to use.
    const mid = { x: (vs[0].x + vs[1].x) / 2, y: (vs[0].y + vs[1].y) / 2 };
    const c = grown.geometry.circumcenter(grown.spec.a, grown.spec.b, n);
    let dir = null;
    for (const cand of [0, 1]) {
      const line = new T.RegularPolygon(T.UNATTACHED_ID,
        { a: seed.spec.a, b: seed.spec.b, n: 2 }, seed.geometry, { direction: cand });
      const [from, to] = line.edge();
      const test = new T.RegularPolygon(T.UNATTACHED_ID,
        { a: to, b: from, n }, seed.geometry, {});
      const tc = test.geometry.circumcenter(test.spec.a, test.spec.b, n);
      // Same side of the line as the painted polygon's centre?
      if ((tc.y - mid.y > 0) === (c.y - mid.y > 0)) { dir = cand; break; }
    }
    if (dir === null) { renderCanvas(); return; }
    // "2" starts the line in the seed's direction (one of the two sides);
    // painting the other side needs one turn.
    const turn = dir === seed.direction ? "" : ">";
    const digit = n < 10 ? String(n) : String(n - 10);
    // The new polygon takes the colour of the tile (line) it was dragged
    // from, so set it before the digit (the seed starts out the default
    // red, so a red line needs no letter).
    const colour = colourInstruction(seed.colour);
    // Seed as a top-level branch: "2", the turn if needed, the colour, the
    // polygon. Existing code follows as siblings.
    pushUndo();
    tokens = ["2", turn, colour, digit, ...tokens].filter((t) => t !== "");
    cursor = 2 + (turn ? 1 : 0) + (colour ? 1 : 0);
    refresh();
    scrollCaretIntoView();
  }

  // The instruction that sets the current colour to "colour" from the
  // default the current polygon starts out with (red). Empty for red.
  function colourInstruction(colour) {
    for (const ch of COLOUR_CHARS) if (COLOUR[ch] === colour) return ch;
    return "";
  }

  // Instructions that take the current polygon from colour "from" to
  // colour "to": the shortest run of palette letters and colour steps
  // (which keep the trail). Empty when nothing changes.
  function colourPath(from, to) {
    if (from === to) return "";
    const stepUp = T.COLOUR_STEP_UP, stepDown = T.COLOUR_STEP_DOWN;
    const n = T.TD_COLOUR_COUNT;
    // Breadth-first over the colour indices, cheapest path first.
    const prev = new Array(n).fill(null);
    prev[from] = { ch: null, at: -1 };
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === to) break;
      for (const ch of [...COLOUR_CHARS, '"', "'"]) {
        const next = COLOUR[ch] !== undefined
          ? COLOUR[ch]
          : ch === '"' ? stepUp[cur] : stepDown[cur];
        if (prev[next]) continue;
        prev[next] = { ch, at: cur };
        queue.push(next);
      }
    }
    if (!prev[to]) return "";
    let out = "";
    for (let at = to; at !== from; at = prev[at].at) out = prev[at].ch + out;
    return out;
  }

  // The colour the code has reached just before token "at" executes: replay
  // the colour letters and colour steps from the start (the colour the
  // current polygon would be when the caret stands there).
  function liveColourAt(at) {
    let cur = model.initial ? model.initial.colour : 0;
    for (let i = 0; i < at && i < tokens.length; i++) {
      const ch = tokens[i];
      if (COLOUR[ch] !== undefined) cur = COLOUR[ch];
      else if (ch === '"') cur = T.COLOUR_STEP_UP[cur];
      else if (ch === "'") cur = T.COLOUR_STEP_DOWN[cur];
    }
    return cur;
  }

  // ---- Polygon tree (parse/serialize helpers) -----------------------
  // parseForest() and serialize() describe the code as a forest of polygon
  // nodes and can round-trip it canonically. They are kept for reference and
  // for other tools; a drag commit now edits the token stream directly (see
  // commitBranch), because re-serializing moved a source tile's leading
  // modifiers inside a brace and changed the colours of the tiles that
  // followed it.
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

  // ---- Instruction toolbar ------------------------------------------
  // Graphical buttons for every single-letter instruction, floating over
  // the canvas top-right. Polygon buttons are drawn as the polygon they
  // grow, colour buttons are tinted with their colour, the trail toggle
  // mirrors the canvas hatching for its live state, and the two colour
  // steps carry a rainbow. A press dispatches the matching keystroke, so
  // behaviour is exactly like typing the instruction. Every button shows
  // its keyboard shortcut.
  const toolbarEl = document.getElementById("toolbar");

  const COLOUR_NAMES = { r: "red", o: "orange", y: "yellow", g: "green", l: "olive",
    b: "blue", p: "purple", i: "pink", a: "light grey", k: "dark grey" };
  const POLY_NAMES = { 2: "digon", 3: "triangle", 4: "square", 5: "pentagon",
    6: "hexagon", 7: "heptagon", 8: "octagon", 9: "nonagon", 10: "decagon", 11: "hendecagon" };
  let rainbowlId = 0;
  const DQ = String.fromCharCode(34);   // "
  const SQ = String.fromCharCode(39);   // '

  function esc(ch) {
    return String(ch).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function svgWrap(inner) { return '<svg viewBox="0 0 28 28">' + inner + "</svg>"; }
  function ngonPoints(n, cx, cy, r) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n - Math.PI / 2;
      pts.push((cx + r * Math.cos(a)).toFixed(2) + "," + (cy + r * Math.sin(a)).toFixed(2));
    }
    return pts.join(" ");
  }
  function polyIcon(n, ch) {
    // The 2-gon (a line) is drawn as a plain red line; every true polygon
    // as its outlined shape.
    const shape = n === 2
      ? '<line x1="4.6" y1="12" x2="23.4" y2="12" stroke="var(--accent)" ' +
        'stroke-width="2.4" stroke-linecap="round"/>'
      : '<polygon points="' + ngonPoints(n, 14, 12, 9.6) + '" fill="rgba(225,29,72,0.10)" ' +
        'stroke="var(--accent)" stroke-width="1.7" stroke-linejoin="round"/>';
    // "0" grows a decagon and "1" a hendecagon: show the grey "1" in front
    // so the button reads 10 / 11, while the shortcut key stays dark.
    const label = n >= 10
      ? '<text x="11.6" y="15.4" font-size="8.4" font-weight="800" fill="#9ca3af" ' +
        'text-anchor="middle">1</text>'
      : "";
    // The digit label sits centred in the shape; the red line behind it is
    // thin enough to read the "2" cleanly.
    return svgWrap(shape + label +
      '<text x="' + (n >= 10 ? 16.4 : 14) + '" y="15.4" font-size="8.4" font-weight="800" fill="#374151" ' +
      'text-anchor="middle">' + esc(ch) + "</text>");
  }
  function colourIcon(ch, idx) {
    const c = T.TD_COLOURS[idx];
    return svgWrap('<circle cx="14" cy="12" r="9.6" fill="rgb(' + c.r + "," + c.g + "," + c.b + ')" ' +
      'stroke="rgba(0,0,0,0.35)" stroke-width="1"/>' +
      '<text x="14" y="15.6" font-size="10.5" font-weight="800" text-anchor="middle" fill="#fff" ' +
      'stroke="rgba(0,0,0,0.45)" stroke-width="2.4" paint-order="stroke">' + esc(ch) + "</text>");
  }
  function turnIcon(ch) {
    // Combined-caption button: shows both shortcut characters (">." or "<,")
    // in the middle of the rotation ring and dispatches the first one —
    // each pair shares one function.
    const cw = ch.charAt(0) === ">";
    const head = cw ? "rotate(0 14 12)" : "rotate(180 14 12)";
    return svgWrap('<circle cx="14" cy="12" r="10.4" fill="none" stroke="#7c3aed" stroke-width="1.9" ' +
      'stroke-dasharray="16 4" stroke-dashoffset="3"/>' +
      '<g transform="' + head + '"><path d="M20.6 4.2 l4 2.8 -4 3 z" fill="#7c3aed"/></g>' +
      '<text x="14" y="16.1" font-size="12.5" font-weight="800" text-anchor="middle" fill="#7c3aed">' +
      esc(ch) + "</text>");
  }
  function stepIcon(ch, rev) {
    const id = "tb-rainbow-" + (rainbowlId++);
    let stops = "";
    for (let i = 0; i <= 10; i++) {
      stops += '<stop offset="' + (i * 10) + '%" stop-color="hsl(' + (i * 36) + ',95%,55%)"/>';
    }
    // 'rev' mirrors the gradient so ' steps the colour back through a
    // rainbow running opposite to ".
    const axis = rev
      ? 'x1="1" y1="0" x2="0" y2="1"'
      : 'x1="0" y1="1" x2="1" y2="0"';
    // The caption is escaped for SVG, so show the apostrophe as a low
    // comma-like mark: the shared shortcut character, kept visible.
    const caption = ch === "'" ? "," : ch;
    return svgWrap('<defs><linearGradient id="' + id + '" ' + axis + ">" +
      stops + "</linearGradient></defs>" +
      '<circle cx="14" cy="12" r="9.4" fill="url(#' + id + ')" ' +
      'stroke="rgba(0,0,0,0.3)" stroke-width="1"/>' +
      '<text x="14" y="15.8" font-size="11" font-weight="800" text-anchor="middle" fill="#111827" ' +
      'stroke="rgba(255,255,255,0.85)" stroke-width="2.2" paint-order="stroke">' + esc(caption) + "</text>");
  }
  function braceIcon(ch) {
    return svgWrap('<text x="14" y="18.6" font-size="17" font-weight="800" text-anchor="middle" ' +
      'fill="#059669">' + esc(ch) + "</text>");
  }
  // The chunk-glue button: two polygons joined by a colon, vertically
  // centred in the icon box — the icon mirrors what the token does in a mix.
  function glueIcon() {
    return svgWrap('<rect x="3.5" y="10" width="8" height="8" rx="1.5" fill="none" stroke="#b45309" ' +
      'stroke-width="1.4"/><rect x="16.5" y="10" width="8" height="8" rx="1.5" fill="none" ' +
      'stroke="#b45309" stroke-width="1.4"/><text x="14" y="17.1" font-size="9" font-weight="800" ' +
      'text-anchor="middle" fill="#b45309">:</text>');
  }
  // The clear button: a dark "c" with the rest of the word in grey, like the
  // old bottom-bar button, sized to sit among the square toolbar icons.
  function clearIcon() {
    return svgWrap('<text x="2.4" y="17.2" font-size="10.5" font-weight="800" text-anchor="start" ' +
      'fill="#111827">c</text>' +
      '<text x="8.6" y="17.2" font-size="9" text-anchor="start" fill="#9ca3af">lear</text>');
  }
  // The backspace button: the classic "backspace" arrow (a pointer with an
  // x) in the same grey-on-white register as the other command icons.
  function backspaceIcon() {
    return svgWrap('<path d="M12.5 6.5 H25 V17.5 H12.5 L5 12 Z" ' +
      'fill="none" stroke="#374151" stroke-width="1.6" stroke-linejoin="round"/>' +
      '<path d="M15 9.6 L21.8 15.4 M21.8 9.6 L15 15.4" ' +
      'stroke="#374151" stroke-width="1.6" stroke-linecap="round"/>');
  }
  // The undo button: a curved arrow turning back, with the "z" shortcut.
  function undoIcon() {
    return svgWrap('<path d="M9 11 H17.5 A4.8 4.8 0 0 1 17.5 20.6 H11.5" ' +
      'fill="none" stroke="#9ca3af" stroke-width="1.6" stroke-linecap="round"/>' +
      '<path d="M12 7 L7.5 11 L12 15" fill="none" stroke="#9ca3af" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text x="21" y="18.5" font-size="13" font-weight="900" text-anchor="middle" ' +
      'fill="#374151">z</text>');
  }
  // Bank-operator buttons: a glyph in a rounded square, matching the
  // compact register of the other command icons.
  function operatorIcon(ch) {
    return svgWrap('<rect x="3.5" y="3.5" width="21" height="21" rx="5" ' +
      'fill="rgba(3,105,161,0.08)" stroke="#0369a1" stroke-width="1.4"/>' +
      '<text x="14" y="18" font-size="15" font-weight="800" text-anchor="middle" ' +
      'fill="#0369a1">' + esc(ch) + "</text>");
  }
  // The trail button is a piece of railway track, set at 45°, with the "t"
  // shortcut letter resting on top. The rails carry the on/off colour
  // (solid when the polygon leaves a trail, hatched when it does not), the
  // ties the hatched off-state.
  function trailIcon() {
    // Drawn horizontally about the centre, then the whole track rotated 45°.
    // Cross-ties stand just proud of the rails, top and bottom.
    let ties = "";
    for (const x of [-8, -3, 2, 7]) {
      ties += '<rect class="tb-hatchmark" x="' + x + '" y="-4.5" width="2.2" height="9" ' +
        'rx="0.8" fill="url(#tb-hatch)"/>';
    }
    // Two rails along the middle, in the on/off surface colour.
    const rails =
      '<rect class="tb-surf" x="-11" y="-3.2" width="22" height="2.2" rx="1.1"/>' +
      '<rect class="tb-surf" x="-11" y="1" width="22" height="2.2" rx="1.1"/>';
    return svgWrap('<defs><pattern id="tb-hatch" width="4" height="4" patternUnits="userSpaceOnUse" ' +
      'patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="4" stroke="rgba(0,0,0,0.4)" ' +
      'stroke-width="1.3"/></pattern></defs>' +
      '<g transform="translate(14 14) rotate(45)">' + ties + rails + '</g>' +
      // The "t" rides on top, unrotated so it stays readable.
      '<text class="tb-tglyph" x="14" y="17.4" font-size="11" font-weight="800" ' +
      'text-anchor="middle" stroke="rgba(255,255,255,0.9)" stroke-width="2.4" ' +
      'paint-order="stroke">t</text>');
  }

  // ---- Geometry group: hyperbolic / spherical toggles + side length ---
  // One checkbox per curved geometry shows the shared side-length controls:
  // a slider, an exact value box, and a cycle box. The side length is the
  // edge length of the regular tiling's polygons: 1 in the Euclidean plane,
  // and an arbitrary positive length in the hyperbolic plane or on the
  // sphere. The two checkboxes are mutually exclusive.
  const MANUAL_SIDE_LENGTH = 0.25;
  // The slider's range: the smallest usable side length up to a little past
  // the longest common configuration ({5,6} ~ 2.13). tanh(SIDE_MAX / 4)
  // stays well inside the unit disk, so any slider value is representable.
  const HYPERBOLIC_SIDE_MIN = 0.05;
  const HYPERBOLIC_SIDE_MAX = 2.5;
  const HYPERBOLIC_SIDE_STEP = 0.001;
  // The sphere's side-length range: up to just under pi (the antipodal
  // limit), since a great-circle edge may be at most half the circumference.
  const SPHERICAL_SIDE_MIN = 0.05;
  const SPHERICAL_SIDE_MAX = Math.PI;
  const SPHERICAL_SIDE_STEP = 0.001;
  // On the globe, tiles whose outward face points away from the viewer are
  // drawn at this alpha so the sphere reads as a solid ball (near tiles stay
  // full-colour). Lower -> the far side recedes; 0 -> it vanishes entirely.
  const BACK_FACE_ALPHA = 0.18;
  // Near-face tile fills are drawn at this alpha too, so that every tile's
  // outline shows through its neighbours: with opaque fills you would only
  // see the edges of whichever tile was painted last. The strokes stay opaque
  // so the whole tiling's lines remain legible.
  const FRONT_FACE_ALPHA = 0.45;

  function toolButton(spec) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tb" + (spec.cls ? " " + spec.cls : "");
    if (spec.title) b.title = spec.title;
    b.innerHTML = spec.icon;
    b.addEventListener("click", () => {
      // Fire the real keystroke path: same handler, same insertToken flow.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: spec.key, bubbles: true, cancelable: true }));
      b.blur();
    });
    spec.el = b;
    return b;
  }
  // A labelled group of buttons, laid out five per row. Optional extra rows
  // hold specs that must sit on their own dedicated rows under the first
  // (used by the commands group for the bank operators and clear/backspace).
  function toolGroup(label, specs, ...extraRows) {
    const g = document.createElement("div");
    g.className = "tb-group";
    const l = document.createElement("div");
    l.className = "tb-label";
    l.textContent = label;
    g.appendChild(l);
    // Rows hold up to five buttons in order.
    for (let i = 0; i < specs.length; i += 5) {
      const row = document.createElement("div");
      row.className = "tb-row";
      for (const s of specs.slice(i, i + 5)) row.appendChild(toolButton(s));
      g.appendChild(row);
    }
    for (const extra of extraRows) {
      if (!extra || !extra.length) continue;
      const row = document.createElement("div");
      row.className = "tb-row";
      for (const s of extra) row.appendChild(toolButton(s));
      g.appendChild(row);
    }
    return g;
  }

  // The geometry controls (a "hyperbolic" and a "spherical" checkbox, each
  // revealing the shared side-length slider, exact side-length box and cycle
  // box) live inside the expert panel, not the floating palette. The controls
  // are hidden until one of the boxes is checked (the two are mutually
  // exclusive); the page tracks the live side length (1 Euclidean; the box's
  // value in the curved planes).
  let hyperbolicCheckbox = null;
  let sphericalCheckbox = null;
  let hyperbolicRange = null;
  let hyperbolicBox = null;
  let hyperbolicCycle = null;
  let followCheckbox = null;
  let followLabel = null;
  let straightCheckbox = null;
  let straightLabel = null;
  let hyperbolicSideLength = 1;

  // The side length the geometry consumes: 1 in the Euclidean case, the
  // side-length box's value once a curved geometry is on.
  //
  // The BOX is the source of truth and holds an exact value at full
  // precision (a cycle length is an irrational such as
  // 1.0905499064817867 — it must not be rounded). Typing in the box sets the
  // value directly; a solved cycle writes its exact length into the box. The
  // SLIDER is a visual aid only: its thumb is positioned from the exact
  // value, and dragging it commits the slider's (coarse, stepped) value into
  // the box. Changing any control re-runs the code.

  // The active curved geometry: "spherical", "hyperbolic", or null (Euclidean).
  function geometryKind() {
    if (sphericalCheckbox && sphericalCheckbox.checked) return "spherical";
    if (hyperbolicCheckbox && hyperbolicCheckbox.checked) return "hyperbolic";
    return null;
  }

  // The slider's range for the active geometry.
  function sliderRange() {
    return geometryKind() === "spherical"
      ? { min: SPHERICAL_SIDE_MIN, max: SPHERICAL_SIDE_MAX, step: SPHERICAL_SIDE_STEP }
      : { min: HYPERBOLIC_SIDE_MIN, max: HYPERBOLIC_SIDE_MAX, step: HYPERBOLIC_SIDE_STEP };
  }

  // Position the slider thumb and the box text from the exact value, and
  // re-range the slider for the active geometry. Only done while a curved
  // geometry is on (in Euclidean mode the controls are hidden and keep their
  // last value, so re-checking a box restores it).
  function syncGeometryControls() {
    const { min, max, step } = sliderRange();
    if (hyperbolicRange) {
      hyperbolicRange.min = String(min);
      hyperbolicRange.max = String(max);
      hyperbolicRange.step = String(step);
      const v = Math.min(max, Math.max(min, hyperbolicSideLength));
      hyperbolicRange.value = String(v);
    }
    if (hyperbolicBox && hyperbolicBox !== document.activeElement) {
      hyperbolicBox.value = String(hyperbolicSideLength);
    }
  }

  // Parse a candidate side length; returns null for non-numbers or values
  // that are not strictly positive. The value box is the source of truth and
  // is NOT clamped to the slider's range: a solved cycle can legitimately
  // exceed it (the slider only clamps its own displayed thumb).
  function parseSideLength(raw) {
    const v = Number(raw);
    if (!isFinite(v) || v <= 0) return null;
    return v;
  }

  // Parse a cycle string ("4,4,4,4,4") into an integer side-count list.
  // Returns null when empty; otherwise an array that may include non-integer
  // or out-of-range entries (the solver rejects those with a reason).
  function parseCycle(raw) {
    const parts = String(raw)
      .split(",")
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (parts.length === 0) return null;
    return parts.map((t) => Number(t));
  }

  // Clear a cycle rejection (its red flag and its error message) once the
  // user abandons the cycle through another control.
  function resetCycleStatus() {
    if (hyperbolicCycle) hyperbolicCycle.classList.remove("is-invalid");
    clearError();
  }

  // Solve the cycle box for its common side length in the active curved
  // geometry. On success, switch that geometry on and write the exact length
  // into the value box. On failure, flag the box and surface the reason.
  // Either way the box keeps the user's text.
  function onGeometryCycle() {
    const sides = parseCycle(hyperbolicCycle ? hyperbolicCycle.value : "");
    if (sides === null) {
      if (hyperbolicCycle) hyperbolicCycle.classList.remove("is-invalid");
      return; // empty box: nothing to do
    }
    // A cycle solves the same way in either curved geometry, but the two
    // solvers differ (hyperbolic side length decreases the angle; spherical
    // increases it), so pick by the active (or spherical-by-default) mode.
    // The value box may carry a spherical length beyond the hyperbolic range.
    const kind = geometryKind() === "spherical" ? "spherical" : "hyperbolic";
    const result = kind === "spherical"
      ? T.sphericalCycleSideLength(sides)
      : T.hyperbolicCycleSideLength(sides);
    if (!result.ok) {
      if (hyperbolicCycle) hyperbolicCycle.classList.add("is-invalid");
      showError("cycle: " + (result.reason || "no side length"));
      return;
    }
    if (hyperbolicCycle) hyperbolicCycle.classList.remove("is-invalid");
    clearError();
    // The solved length is exact and may exceed the slider's range; the box
    // is authoritative, so it is used verbatim (the slider clamps only its
    // own thumb).
    if (hyperbolicBox) hyperbolicBox.value = String(result.sideLength);
    // A valid cycle implies the curved geometry; enable it if neither is on.
    if (kind === "spherical") {
      if (sphericalCheckbox && !sphericalCheckbox.checked) {
        sphericalCheckbox.checked = true;
        if (hyperbolicCheckbox) hyperbolicCheckbox.checked = false;
      }
    } else if (hyperbolicCheckbox && !hyperbolicCheckbox.checked) {
      hyperbolicCheckbox.checked = true;
      if (sphericalCheckbox) sphericalCheckbox.checked = false;
    }
    updateGeometryGroup(true);
  }

  // Refresh the geometry controls. The length is read from the value box
  // (authoritative, no clamp), falling back to the default.
  function updateGeometryGroup(rerun) {
    if (!hyperbolicBox) return;
    const kind = geometryKind();
    const on = kind !== null;
    if (hyperbolicRange) hyperbolicRange.hidden = !on;
    hyperbolicBox.hidden = !on;
    if (hyperbolicCycle) hyperbolicCycle.hidden = !on;
    // "follow cursor" recentres the Poincare disk; it has no meaning on the
    // sphere, so hide it there (and while Euclidean).
    if (followLabel) followLabel.hidden = kind !== "hyperbolic";
    // "straight" only affects the curved planes (Euclidean edges are already
    // straight), so hide it while Euclidean.
    if (straightLabel) straightLabel.hidden = !on;
    if (on) {
      hyperbolicSideLength = parseSideLength(hyperbolicBox.value) ?? MANUAL_SIDE_LENGTH;
      syncGeometryControls();
    } else {
      // Euclidean: the parameter is 1, but the controls keep their last value
      // so re-checking a box restores it.
      hyperbolicSideLength = 1;
    }
    if (rerun) { refresh(); scrollCaretIntoView(); }
  }

  // The slider moved (visual aid): commit its value into the box.
  function onGeometrySlider() {
    if (hyperbolicBox) hyperbolicBox.value = hyperbolicRange.value;
    resetCycleStatus();
    updateGeometryGroup(true);
  }

  // The box changed: the value is exact and hand-picked. A box value that is
  // not a valid positive length (junk, 0, negative) leaves the parameter at
  // its previous value; syncGeometryControls rewrites the box on blur.
  function onGeometryBox() {
    resetCycleStatus();
    updateGeometryGroup(true);
  }

  // The hyperbolic / spherical checkboxes are mutually exclusive: turning one
  // on turns the other off.
  function onGeometryToggle(which, on) {
    if (on) {
      if (which === "spherical" && hyperbolicCheckbox) hyperbolicCheckbox.checked = false;
      if (which === "hyperbolic" && sphericalCheckbox) sphericalCheckbox.checked = false;
    }
    resetCycleStatus();
    updateGeometryGroup(true);
  }

  function buildGeometryGroup() {
    const host = document.getElementById("expert-geometry");
    if (!host) return null;
    host.innerHTML = "";

    const label = document.createElement("label");
    label.className = "tb-check";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.id = "hyperbolic";
    const caption = document.createElement("span");
    caption.textContent = "hyperbolic";
    label.appendChild(box);
    label.appendChild(caption);
    host.appendChild(label);

    // The spherical geometry toggle, beside the hyperbolic one. The two are
    // mutually exclusive; checking either reveals the shared controls.
    const sphereLabel = document.createElement("label");
    sphereLabel.className = "tb-check";
    const sphereBox = document.createElement("input");
    sphereBox.type = "checkbox";
    sphereBox.id = "spherical";
    const sphereCaption = document.createElement("span");
    sphereCaption.textContent = "spherical";
    sphereLabel.appendChild(sphereBox);
    sphereLabel.appendChild(sphereCaption);
    host.appendChild(sphereLabel);

    // "follow cursor": recentre the disk on the caret polygon. Inert unless
    // the hyperbolic plane is on (the recentring is a disk automorphism).
    const fl = document.createElement("label");
    fl.className = "tb-check";
    const followBox = document.createElement("input");
    followBox.type = "checkbox";
    followBox.id = "follow-cursor";
    const followCaption = document.createElement("span");
    followCaption.textContent = "follow cursor";
    fl.appendChild(followBox);
    fl.appendChild(followCaption);
    host.appendChild(fl);

    // "straight": draw curved-geometry polygons as straight Euclidean chords
    // between their projected corners, instead of the geodesic arcs. It only
    // changes the RENDERING of the active curved plane (the model, the tiles
    // and the code are untouched); it does nothing while Euclidean (whose
    // edges are already straight).
    const sl = document.createElement("label");
    sl.className = "tb-check";
    const straightBox = document.createElement("input");
    straightBox.type = "checkbox";
    straightBox.id = "straight";
    const straightCaption = document.createElement("span");
    straightCaption.textContent = "straight";
    sl.appendChild(straightBox);
    sl.appendChild(straightCaption);
    host.appendChild(sl);

    // The visual slider: a coarse handle over the side-length range. Its
    // thumb reflects the exact value; dragging commits a coarse value. Its
    // range is re-set for the active geometry in syncGeometryControls.
    const range = document.createElement("input");
    range.type = "range";
    range.className = "geom-range";
    range.id = "geom-side-slider";
    range.min = String(HYPERBOLIC_SIDE_MIN);
    range.max = String(HYPERBOLIC_SIDE_MAX);
    range.step = String(HYPERBOLIC_SIDE_STEP);
    range.value = String(MANUAL_SIDE_LENGTH);
    range.hidden = true;
    host.appendChild(range);

    // The exact side-length box: the value the geometry consumes, at full
    // precision. A solved cycle lands here unrounded.
    const box2 = document.createElement("input");
    box2.type = "text";
    box2.className = "geom-value";
    box2.id = "geom-side";
    box2.value = String(MANUAL_SIDE_LENGTH);
    box2.hidden = true;
    box2.spellcheck = false;
    host.appendChild(box2);

    // The cycle box: a comma-separated list of polygon side counts whose
    // common side length is solved for and written into the value box above
    // (e.g. "4,4,4,4,4"). An invalid cycle flags the box red and reports why;
    // the value box is left untouched.
    const cyc = document.createElement("input");
    cyc.type = "text";
    cyc.className = "geom-cycle";
    cyc.id = "geom-cycle";
    cyc.placeholder = "cycle, e.g. 4,4,4,4,4";
    cyc.hidden = true;
    cyc.spellcheck = false;
    host.appendChild(cyc);

    box.addEventListener("change", () => onGeometryToggle("hyperbolic", box.checked));
    sphereBox.addEventListener("change", () => onGeometryToggle("spherical", sphereBox.checked));
    range.addEventListener("input", () => onGeometrySlider());
    box2.addEventListener("input", () => onGeometryBox());
    // "follow cursor": recentre the disk on the caret polygon and redraw.
    followBox.addEventListener("change", () => {
      followCursor = followBox.checked;
      renderCanvas();
      saveState();
    });
    // The checkbox reflects the live state (it defaults off).
    followBox.checked = followCursor;
    followCheckbox = followBox;
    followLabel = fl;
    // "straight": redraw the tiles with straight chords between the projected
    // corners (a display-only toggle for the active curved plane).
    straightBox.addEventListener("change", () => {
      straightEdges = straightBox.checked;
      renderCanvas();
      saveState();
    });
    straightBox.checked = straightEdges;
    straightCheckbox = straightBox;
    straightLabel = sl;
    // On commit (blur / Enter), snap an invalid box (junk, 0, negative) back
    // to the effective length so the text never diverges from the parameter.
    box2.addEventListener("change", () => {
      if (box2 && parseSideLength(box2.value) === null) {
        box2.value = String(hyperbolicSideLength);
      }
    });
    // The cycle box commits on change (blur / Enter), not on every keystroke:
    // a half-typed list would otherwise flash errors as it is entered.
    cyc.addEventListener("input", () => saveState());
    cyc.addEventListener("change", () => onGeometryCycle());
    cyc.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { onGeometryCycle(); cyc.blur(); }
    });

    hyperbolicCheckbox = box;
    sphericalCheckbox = sphereBox;
    hyperbolicRange = range;
    hyperbolicBox = box2;
    hyperbolicCycle = cyc;
    updateGeometryGroup();
    return host;
  }

  let trailButton = null;
  function buildToolbar() {
    toolbarEl.innerHTML = "";
    const polys = [];
    for (const ch of ["2", "3", "4", "5", "6", "7", "8", "9", "0", "1"]) {
      const n = SIDES[ch];
      polys.push({
        key: ch,
        title: POLY_NAMES[n] + " (" + n + " sides) grown across the active edge — key " + JSON.stringify(ch),
        icon: polyIcon(n, ch),
      });
    }
    toolbarEl.appendChild(toolGroup("polygons", polys));

    const turns = [
      { key: "<", title: "turn the active edge counter-clockwise — key " + JSON.stringify("<") + " or " + JSON.stringify(","),
        icon: turnIcon("<,") },
      { key: ">", title: "turn the active edge clockwise — key " + JSON.stringify(">") + " or " + JSON.stringify("."),
        icon: turnIcon(">.") },
    ];
    toolbarEl.appendChild(toolGroup("turns", turns));

    const cols = [];
    for (const ch of COLOUR_CHARS) {
      cols.push({
        key: ch,
        title: COLOUR_NAMES[ch] + " — set the current colour; key " + JSON.stringify(ch),
        icon: colourIcon(ch, COLOUR[ch]),
      });
    }
    toolbarEl.appendChild(toolGroup("colours", cols));

    const trailSpec = { key: "t", cls: "tb-trail", icon: trailIcon(),
      title: "toggle the trail of the current polygon — key " + JSON.stringify("t") };
    const cmds = [
      trailSpec,
      { key: '"', title: "step the colour forward through the rainbow — key " + JSON.stringify('"'),
        icon: stepIcon(DQ, false) },
      { key: "'", title: "step the colour back through the rainbow — key " + JSON.stringify("'"),
        icon: stepIcon(SQ, true) },
      { key: "{", title: "insert { } around the caret — key " + JSON.stringify("{"), icon: braceIcon("{") },
      { key: ":", title: "glue chunks: joins the polygon before it to the one after it when a bank is mixed with m — key " + JSON.stringify(":"),
        icon: glueIcon() },
    ];
    // Bank operators share a dedicated row before clear/backspace; each
    // button dispatches its key, so it opens the same operand prompt.
    const cmdsOps = [
      { key: "+", cls: "tb-op", icon: operatorIcon("+"),
        title: "repeat a bank N times — key " + JSON.stringify("+") },
      { key: "m", cls: "tb-op", icon: operatorIcon("m"),
        title: "mix two banks — key " + JSON.stringify("m") },
      { key: "/", cls: "tb-op", icon: operatorIcon("/"),
        title: "back up a bank (reverse it) — key " + JSON.stringify("/") },
      { key: "|", cls: "tb-op", icon: operatorIcon("|"),
        title: "mirror a bank — key " + JSON.stringify("|") },
      { key: "f", cls: "tb-op", icon: operatorIcon("f"),
        title: "format a bank — key " + JSON.stringify("f") },
    ];
    // Clear, backspace and undo share a dedicated third row: all edit what
    // is already in the code rather than inserting a new instruction.
    const cmdsRow3 = [
      { key: "c", cls: "tb-clear", icon: clearIcon(),
        title: "clear the code — key " + JSON.stringify("c") },
      { key: "Backspace", cls: "tb-backspace", icon: backspaceIcon(),
        title: "delete the character before the caret — key " + JSON.stringify("Backspace") },
      { key: "z", cls: "tb-undo", icon: undoIcon(),
        title: "undo the last interactive instruction — key " + JSON.stringify("z") },
    ];
    toolbarEl.appendChild(toolGroup("commands", cmds, cmdsOps, cmdsRow3));
    // Re-attach the static gallery markup after clearing the toolbar.
    if (galleryEl) toolbarEl.appendChild(galleryEl);
    trailButton = trailSpec.el;
    updateToolbar();
  }

  // The trail button mirrors the LIVE caret polygon: solid when it leaves a
  // trail, hatched when it does not (same encoding as the canvas highlight).
  function updateToolbar() {
    if (!trailButton) return;
    let on = true;
    if (model && !model.error && model.tokenStates) {
      const st = model.tokenStates[Math.min(cursor, model.tokenStates.length - 1)];
      if (st && st.poly) on = !!st.poly.leaveTrail;
    }
    trailButton.classList.toggle("is-off", !on);
  }

  // ---- Pointer handling --------------------------------------------
  function localPoint(ev) {
    const r = canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  // Only the primary mouse button (or a touch / pen) paints; a right or
  // middle click must not start a drag.
  function isPrimaryPointer(ev) {
    return ev.button === undefined || ev.button === 0 || ev.pointerType === "touch" || ev.pointerType === "pen";
  }

  // While a drag paints a branch, skip the hover work below: the drag owns
  // the pointer. The listeners sit on the drag layer (the clickable area
  // over the canvas); localPoint still measures from the canvas, which
  // shares its box.
  //
  // On the sphere, a drag spins the globe instead of painting: the pointer
  // down records the anchor, and each move applies an incremental trackball
  // rotation (horizontal drag -> yaw about the view's y axis, vertical drag
  // -> pitch about the view's x axis). A click that never moves still
  // navigates the caret to the picked tile.
  let rotate = null; // { x, y, pointerId, moved }
  dragLayer.addEventListener("pointermove", (ev) => {
    if (rotate) {
      const [sx, sy] = localPoint(ev);
      const dx = sx - rotate.x;
      const dy = sy - rotate.y;
      rotate.x = sx;
      rotate.y = sy;
      if (dx || dy) rotate.moved = true;
      // ~0.01 rad per pixel for a natural globe feel.
      const k = 0.01;
      // Left/right spins about the screen-vertical (world y) axis; up/down
      // about the screen-horizontal (world x) axis. Applied in the view
      // frame (before the existing rotation), so both compose naturally.
      rotation = rotMul(rotAxis([0, 1, 0], dx * k), rotation);
      rotation = rotMul(rotAxis([1, 0, 0], dy * k), rotation);
      renderCanvas();
      return;
    }
    if (drag) {
      if (model.error) return;
      const [sx, sy] = localPoint(ev);
      const world = toWorld(sx, sy);
      if (drag.seed) {
        drag.edge = nearestLineEdge(drag.originPoly, world);
        drag.sides = sidesForReach(drag.originPoly, world);
        drag.preview = linePreview(drag.originPoly, drag.sides, world);
      } else {
        drag.edge = nearestEdge(drag.originPoly, world);
        drag.sides = sideCountFor(drag.originPoly, drag.edge, world);
        drag.preview = previewPolygon(drag.originPoly, drag.edge, drag.sides);
      }
      drag.pointer = [sx, sy];
      drag.moved = true;
      renderCanvas();
      renderStatus();
      return;
    }
    if (model.error) return;
    const [sx, sy] = localPoint(ev);
    if (sphericalMode()) {
      // The whole globe is draggable to rotate.
      dragLayer.classList.toggle("grabbing", true);
      return;
    }
    // Hover feedback: grab a tile, or paint the first tile from the seed.
    const hit = hitTest(sx, sy);
    const seed = !hit && seedPoly();
    dragHover = seed;
    dragLayer.classList.toggle("grabbing", !!(hit || seed));
    return;
  });

  dragLayer.addEventListener("pointerdown", (ev) => {
    // A canvas press is an action: remove any gallery help overlay.
    if (dismissGalleryOverlay()) renderCanvas();
    // The click's default would take focus off the breadcrumb input; keep
    // it, so that a click or drag is the next action rather than a blur.
    if (ev.preventDefault) ev.preventDefault();
    // A canvas click abandons a pending x/v letter prompt.
    if (pendingBank) { cancelPendingBank(); refresh(); return; }
    // A click or drag is not a fill: a "{}" opened earlier and still
    // pending was not used, so it goes (the caret is about to leave it).
    if (pendingBranch) { prunePendingBranch(true); refresh(); }
    if (!isPrimaryPointer(ev)) return;
    const [sx, sy] = localPoint(ev);
    const hit = hitTest(sx, sy);
    // On the sphere, a drag spins the globe; a click (no move) still jumps
    // the caret to the picked tile. Paint-drag painting is not available on
    // the sphere yet (the edge/side-count math is 2-D).
    if (sphericalMode()) {
      if (dragLayer.setPointerCapture) dragLayer.setPointerCapture(ev.pointerId);
      rotate = { x: sx, y: sy, pointerId: ev.pointerId, moved: false, hit: hit };
      return;
    }
    if (!hit) {
      // Empty space: a drag paints the first tile from the seed line.
      if (!startSeedDrag(sx, sy, ev.pointerId)) { dragHover = false; return; }
      if (dragLayer.setPointerCapture) dragLayer.setPointerCapture(ev.pointerId);
      dragHover = false;
      renderCanvas();
      return;
    }
    if (model.error) return;
    if (dragLayer.setPointerCapture) dragLayer.setPointerCapture(ev.pointerId);
    const originPoly = hit.poly;
    const geom = originPoly.geometry;
    const world = toWorld(sx, sy);
    const edge = nearestEdge(originPoly, world);
    const sides = sideCountFor(originPoly, edge, world);
    const preview = previewPolygon(originPoly, edge, sides);
    const centre = geom.circumcenter(originPoly.spec.a, originPoly.spec.b, originPoly.n);
    drag = {
      originPoly, originToken: hit.src, edge, sides, preview,
      originCenter: centre, pointer: [sx, sy], moved: false, pointerId: ev.pointerId,
    };
    renderCanvas();
  });

  // A release that never reaches the drag layer (the pointer was captured,
  // or the browser cancelled it) must not leave a half-painted drag behind.
  window.addEventListener("pointerup", (ev) => {
    if (rotate && (ev.pointerId === undefined || ev.pointerId === rotate.pointerId)) {
      finishRotate();
      return;
    }
    if (!drag || (ev.pointerId !== undefined && ev.pointerId !== drag.pointerId)) return;
    finishDrag(ev);
  });
  window.addEventListener("pointercancel", () => { drag = null; rotate = null; renderCanvas(); });

  // The release that ends a paint arrives on the drag layer (pointer capture
  // keeps it there even off the element); take it from there too.
  dragLayer.addEventListener("pointerup", (ev) => {
    if (rotate) { finishRotate(); return; }
    finishDrag(ev);
  });
  dragLayer.addEventListener("pointercancel", () => { drag = null; rotate = null; renderCanvas(); });
  dragLayer.addEventListener("pointerleave", () => { if (!drag && !rotate) { dragHover = false; renderCanvas(); } });

  // End a globe rotation: a click that never moved jumps the caret to the
  // picked tile (if any); an actual drag just leaves the new orientation.
  function finishRotate() {
    const r = rotate;
    rotate = null;
    if (!r) return;
    if (!r.moved && r.hit) {
      const token = r.hit.src;
      if (token !== null && token !== undefined) {
        moveCaretTo(token + 1);
        refresh();
        scrollCaretIntoView();
        return;
      }
    }
    renderCanvas();
  }

  function finishDrag(ev) {
    if (!drag) return;
    const [sx, sy] = localPoint(ev);
    const d = drag; drag = null;
    if (!d.moved) {
      // A click: jump the code caret to just after the token that created
      // the tile, so the caret highlight shows that very polygon.
      if (d.originToken !== null && d.originToken !== undefined) {
        moveCaretTo(d.originToken + 1);
        refresh();
        scrollCaretIntoView();
      } else {
        renderCanvas();
      }
      return;
    }
    // A drag: commit the branch into the code and re-execute.
    if (d.seed) commitSeedBranch(d);
    else commitBranch(d);
  }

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
    // polygon as the code created it (its initial direction/colour). The
    // colour the code has reached at that point may differ (a colour or
    // step instruction since the digit), so remember the live one too.
    const after = model.tokenStates[k + 1] && model.tokenStates[k + 1].poly;
    if (!after) { renderCanvas(); return; }
    const originDir = after.direction;    // active edge right after creation
    const originN = after.n;              // sides of the origin polygon
    if (!(originN >= 2)) { renderCanvas(); return; }
    d.liveColour = liveColourAt(k + 1);
    // The source must be a digit token (the growth that made the tile). A
    // recoloured tile keeps its digit as its source, so this normally holds;
    // bail out rather than splice at a non-digit.
    if (SIDES[tokens[k]] === undefined) { renderCanvas(); return; }

    // The source's leading modifier letters (the run right after its digit,
    // before the next digit or brace) stay OUTSIDE the new brace. Turn
    // letters among them change the direction the brace will restore on
    // "}", so the new chunk's turns must be measured from the direction
    // AFTER those leading turns, not from the direction right after the
    // source's own digit.
    const leadEnd = leadingModsEnd(k);
    const lead = tokens.slice(k + 1, leadEnd);
    let refDir = originDir;
    for (const ch of lead) {
      if (ch === ">" || ch === ".") refDir = (refDir + 1) % originN;
      else if (ch === "<" || ch === ",") refDir = (refDir - 1 + originN) % originN;
    }

    // Desired absolute edge index on the origin polygon (as displayed).
    const targetEdge = ((d.edge % originN) + originN) % originN;

    // Turns to reach targetEdge from refDir, using the language's
    // convention (">" = +1 clockwise, "<" = -1). Pick the shorter way.
    let delta = ((targetEdge - refDir) % originN + originN) % originN;
    const turns = delta <= originN - delta ? ">".repeat(delta) : "<".repeat(originN - delta);

    // The branch carries the origin's colour: the drag paints in the colour
    // of the tile it was dragged from, so the new chunk is grown in the
    // origin's own colour, not whatever colour the code has reached at the
    // caret. The colour instructions to get there are added to the chunk.
    const originColour = after.colour === undefined ? d.originPoly.colour : after.colour;
    const liveColour = d.liveColour === undefined ? originColour : d.liveColour;
    const mods = colourPath(liveColour, originColour).split("");
    if (after.leaveTrail === false) mods.push("t");
    mods.push(...turns.split(""));
    // Side count -> instruction digit: "2".."9" for 2..9 sides, "0" for 10
    // (decagon) and "1" for 11 (hendecagon) — each a single character.
    const digit = d.sides < 10 ? String(d.sides) : String(d.sides - 10);

    // Splice the new chunk into the token stream so the source's EXISTING
    // continuation keeps its colour and runs first, then the new chunk runs
    // last (e.g. 4o4b4g with a pentagon from the first square becomes
    // 4o{4b4g}>5). The modifier letters right after the source's digit (its
    // leading colour/turn/trail, such as the "o") stay OUTSIDE the braces:
    // they set the colour and direction the brace restores to, so the new
    // chunk inherits the source tile's colour. Everything that follows goes
    // inside one brace, after which the new chunk is appended.
    const contEnd = continuationEnd(k);
    const rest = tokens.slice(leadEnd, contEnd);
    const chunk = [...mods, digit];
    const out = tokens.slice(0, k + 1).concat(lead);
    if (rest.length) out.push("{", ...rest, "}");
    const chunkStart = out.length;
    out.push(...chunk);
    out.push(...tokens.slice(contEnd));
    pushUndo();
    tokens = out;
    cursor = chunkStart + chunk.length;
    refresh();
    scrollCaretIntoView();
  }

  // First token index after the digit at "k" that is not a modifier letter
  // (i.e. just past the source's leading colour/turn/trail letters).
  function leadingModsEnd(k) {
    let i = k + 1;
    while (i < tokens.length) {
      const ch = tokens[i];
      if (ch === "{" || ch === "}" || SIDES[ch] !== undefined) break;
      i++;
    }
    return i;
  }

  // End (exclusive) of the source digit at "k"'s continuation: the index of
  // the "}" that closes the brace the source sits in, or the end of the
  // token stream when the source is on the top level.
  function continuationEnd(k) {
    let depth = 0;
    for (let i = 0; i < k; i++) {
      if (tokens[i] === "{") depth++;
      else if (tokens[i] === "}") depth = Math.max(0, depth - 1);
    }
    if (depth === 0) return tokens.length;
    let inner = 0;
    for (let i = k + 1; i < tokens.length; i++) {
      if (tokens[i] === "{") inner++;
      else if (tokens[i] === "}") {
        if (inner === 0) return i;
        inner--;
      }
    }
    return tokens.length;
  }


  // ---- Keyboard ----------------------------------------------------
  // Set for a user action that will blur the editor: a code keystroke or a
  // click on a code token. The focusout handler reads it to tell "the user
  // acted in the editor" from "the user clicked away". Lives out here so
  // the code-panel click handler (inside renderCode) can set it too.
  let keystroke = false;
  window.addEventListener("keydown", (e) => {
    // Any keystroke dismisses the gallery help overlay (the h key below
    // opens it again only when it was not already showing).
    const hadGalleryOverlay = galleryOverlay;
    if (hadGalleryOverlay) { galleryOverlay = false; renderCanvas(); }
    // Keys typed in the expert textarea (or any text field) belong to that
    // field, not the code editor.
    const t = e.target;
    if (t === expertScript || (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT"))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.isComposing) return;
    const k = e.key;
    keystroke = true;   // the focusout below must not read this as a blur
    // Space jumps to the end of a running animation (and is otherwise inert,
    // since the language ignores whitespace).
    if (k === " ") {
      e.preventDefault();
      if (anim) finishAnim();
      return;
    }
    // Any other key interrupts a running animation so editing is never raced
    // by the timer; the script is left fully expanded.
    if (anim) finishAnim();
    // A pending x/v prompt owns the keyboard until a letter is chosen or the
    // user cancels it.
    if (pendingBank) {
      e.preventDefault();
      if (e.repeat) return;
      pendingBankKey(k, e.code, e.shiftKey);
      return;
    }
    // Gallery controls: h toggles the help overlay, - / n step through the
    // saved examples. None of these characters is a simple-language token.
    if (k === "h" && !hadGalleryOverlay) { e.preventDefault(); showGalleryHelp(); return; }
    if (k === "-") { e.preventDefault(); if (!e.repeat) prevGallery(); return; }
    if (k === "n" || k === "N") { e.preventDefault(); if (!e.repeat) nextGallery(); return; }
    if (k === "ArrowLeft") { e.preventDefault(); moveCursor(-1); return; }
    if (k === "ArrowRight") { e.preventDefault(); moveCursor(1); return; }
    if (k === "ArrowUp") { e.preventDefault(); moveCursorUpDown(-1); return; }
    if (k === "ArrowDown") { e.preventDefault(); moveCursorUpDown(1); return; }
    if (k === "Home") { e.preventDefault(); moveCaretTo(0); refresh(); scrollCaretIntoView(); return; }
    if (k === "End") { e.preventDefault(); moveCaretTo(tokens.length); refresh(); scrollCaretIntoView(); return; }
    if (k === "Backspace") {
      e.preventDefault();
      // Inside a just-opened pair: one backspace takes the whole pair.
      if (caretInsidePair()) {
        dropPendingBranch();
        return;
      }
      if (cursor > 0) {
        pushUndo();
        tokens.splice(cursor - 1, 1);
        cursor--;
        refresh();
        scrollCaretIntoView();
      }
      return;
    }
    if (k === "Delete") {
      e.preventDefault();
      // The "}" right at the caret is a pending pair's close: this removes
      // that whole pair.
      if (caretInsidePair()) {
        dropPendingBranch();
        return;
      }
      if (cursor < tokens.length) {
        pushUndo();
        tokens.splice(cursor, 1);
        refresh();
        scrollCaretIntoView();
      }
      return;
    }
    // Fall back to the physical quote key before the single-character guard:
    // some layouts/IMEs report a multi-character (or "Unidentified") key.
    let tok = k;
    if (e.code === "Quote") tok = e.shiftKey ? '"' : "'";
    if (tok.length !== 1) return;
    if (tok === " " || tok === "\\t" || tok === "\\n" || tok === "\\r") { e.preventDefault(); return; }
    // "c" clears the code (the same as the clear button in the toolbar).
    if (tok === "c" || tok === "C") {
      if (!e.repeat) { e.preventDefault(); clearCode(); scrollCaretIntoView(); }
      return;
    }
    // "z" undoes the last interactive code edit.
    if (tok === "z" || tok === "Z") {
      if (!e.repeat) { e.preventDefault(); undoLast(); scrollCaretIntoView(); }
      return;
    }
    // Bank operators open a prompt for their operand(s); they are not code
    // tokens themselves. x/v take one bank letter; / (backup) and | (mirror)
    // take one; + takes a base-36 count then a letter; m (mix) and f (format)
    // take two letters. Only the operator's RESULT is added to the code.
    let bankCmd = "";
    if (tok === "x" || tok === "X") bankCmd = "x";
    else if (tok === "v" || tok === "V") bankCmd = "v";
    else if (tok === "m" || tok === "M") bankCmd = "m";
    else if (tok === "f" || tok === "F") bankCmd = "f";
    else if (tok === "/" || tok === "\\\\" || e.code === "Slash" || e.code === "Backslash") bankCmd = "/";
    else if (tok === "|" || e.code === "Backslash") bankCmd = tok === "|" ? "|" : "/";
    else if (tok === "+" || e.code === "Equal" || e.code === "NumpadAdd") bankCmd = "+";
    if (bankCmd) {
      // "|" is Shift+Backslash and "+" is Shift+Equal on common layouts, so
      // prefer the physical code to tell them from a plain "\" or "=".
      if (e.code === "Backslash" && e.shiftKey) bankCmd = "|";
      if (e.code === "Equal" && e.shiftKey) bankCmd = "+";
      if (!e.repeat) { e.preventDefault(); showPendingBank(bankCmd); }
      return;
    }
    if (!SINGLE.has(tok)) return;
    e.preventDefault();
    if (e.repeat) return;
    insertToken(tok);
    scrollCaretIntoView();
  });

  // Paste lands after the caret (it cannot fill a pair the caret is inside;
  // refresh() then cleans up a pair the paste started from, unless the
  // caret is between its brackets).
  function pastedTokens(text) {
    // Smart quotes and apostrophes pasted from a word processor stand for
    // the two colour-step keys. "," and "." are the unshifted turns, which
    // the page already executes. Braces are kept when balanced so a cut
    // program round-trips exactly; only a stray "}" with no open "{" is
    // dropped (typed "{" inserts both brackets). An unmatched "{" is left
    // alone so a genuinely broken paste still reports its error.
    const norm = text.replace(/[\\u2018\\u2019\\u02BC]/g, "'").replace(/[\\u201C\\u201D\\u2033]/g, '"');
    let ok = "";
    let depth = 0;
    for (const ch of norm) {
      if (!SINGLE.has(ch)) continue;
      if (ch === "}") {
        if (depth === 0) continue;
        depth--;
      } else if (ch === "{") {
        depth++;
      }
      ok += ch;
    }
    return ok;
  }
  window.addEventListener("paste", (e) => {
    // A paste into the expert textarea (or any text field) belongs to that
    // field: let the browser paste it and keep the code editor out of it.
    const t = e.target;
    if (t === expertScript || (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT"))) return;
    if (dismissGalleryOverlay()) renderCanvas();
    const text = (e.clipboardData || window.clipboardData).getData("text") || "";
    const ok = pastedTokens(text);
    if (!ok) return;
    e.preventDefault();
    insertTokens(ok.split(""));
    scrollCaretIntoView();
  });

  // ---- Code header: cut / paste / instruction count -----------------
  // The clipboard buttons move the whole code out to the clipboard (cut)
  // and insert filtered code from the clipboard after the caret (paste).
  function clipboardApi() {
    try {
      if (typeof window !== "undefined" && window.navigator && window.navigator.clipboard) {
        return window.navigator.clipboard;
      }
    } catch (e) {}
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard) return navigator.clipboard;
    } catch (e) {}
    return null;
  }

  function legacyCopy(text) {
    try {
      if (typeof document === "undefined" || !document.body ||
          typeof document.createElement !== "function") return false;
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      if (typeof ta.select === "function") ta.select();
      const ok = typeof document.execCommand === "function" && document.execCommand("copy");
      if (typeof document.body.removeChild === "function") document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function copyTextToClipboard(text) {
    const clip = clipboardApi();
    if (clip && typeof clip.writeText === "function") {
      try {
        const res = clip.writeText(text);
        if (res && typeof res.then === "function") {
          return res.then(() => true, () => legacyCopy(text));
        }
        return Promise.resolve(true);
      } catch (e) {
        return Promise.resolve(legacyCopy(text));
      }
    }
    return Promise.resolve(legacyCopy(text));
  }

  function cutCode() {
    if (dismissGalleryOverlay()) renderCanvas();
    if (!tokens.length) return;
    const text = tokens.join("");
    copyTextToClipboard(text).then((ok) => {
      if (!ok) return;
      // If the code changed while the clipboard write was pending, leave it.
      if (tokens.join("") !== text) return;
      if (anim) cancelAnim();
      pushUndo();
      tokens.length = 0;
      cursor = 0;
      pendingBranch = null;
      refresh();
    });
  }

  function pasteCode() {
    if (dismissGalleryOverlay()) renderCanvas();
    const clip = clipboardApi();
    if (!clip || typeof clip.readText !== "function") return;
    try {
      const res = clip.readText();
      if (!res || typeof res.then !== "function") return;
      res.then((text) => {
        const ok = pastedTokens(String(text || ""));
        if (!ok) return;
        insertTokens(ok.split(""));
        scrollCaretIntoView();
      }, () => {});
    } catch (e) {}
  }

  if (codeCut) codeCut.addEventListener("click", () => cutCode());
  if (codePaste) codePaste.addEventListener("click", () => pasteCode());

  // Focus only leaves when the user clicks away: a click that lands on the
  // canvas or the palette blurs the input first, so that blur is the
  // user's next action, not ours. Keystrokes never blur it.
  window.addEventListener("focusout", () => {
    if (keystroke) { keystroke = false; return; }
    // The page keeps focus on the input itself; losing it (e.g. the user
    // tabbed to the palette) is not a code edit, so never drop a pending
    // pair from here.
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
  // Expose the model for the page's DOM tests (npm test) to read; in the
  // browser this is just a harmless global.
  globalThis.TilePaint = {
    get tokens() { return tokens; },
    get cursor() { return cursor; },
    get pending() { return pendingBranch; },
    get error() { return model.error; },
    get scale() { return view.scale; },
    // Curved-geometry controls: the checkbox states and the resulting side
    // length (1 while Euclidean). The active geometry and the seed line's
    // disk half-length are exposed for tests.
    get hyperbolic() { return !!(hyperbolicCheckbox && hyperbolicCheckbox.checked); },
    get spherical() { return !!(sphericalCheckbox && sphericalCheckbox.checked); },
    get sideLength() { return hyperbolicSideLength; },
    // The slider's raw value (a string) and its range, for the DOM tests.
    get sideSlider() { return hyperbolicRange ? hyperbolicRange.value : null; },
    get sideSliderRange() {
      return hyperbolicRange
        ? { min: Number(hyperbolicRange.min), max: Number(hyperbolicRange.max), step: Number(hyperbolicRange.step) }
        : null;
    },
    // The exact side-length box's raw string value (full precision).
    get sideBox() { return hyperbolicBox ? hyperbolicBox.value : null; },
    // The cycle box's raw string value and whether it is flagged invalid.
    get sideCycle() { return hyperbolicCycle ? hyperbolicCycle.value : null; },
    get sideCycleInvalid() { return !!(hyperbolicCycle && hyperbolicCycle.classList.contains("is-invalid")); },
    get geometryName() { return makeGeometry().name; },
    get seedHalfLength() { return seedHalfLength(); },
    // The seed line's raw spec (its two endpoints a, b) for the active
    // geometry, so a test can verify the seed is actually built as claimed.
    get seedSpec() {
      const cur = seedCurrent(makeGeometry());
      return { a: { ...cur.spec.a }, b: { ...cur.spec.b }, n: cur.spec.n };
    },
    // "follow cursor": the checkbox state, the active recenter centre (disk
    // coords, or null), and the affine view for the tests.
    get followCursor() { return followCursor; },
    get followCentre() { return followC ? { x: followC.x, y: followC.y } : null; },
    // The raw recentre map (phi_c) applied to a disk point, independent of the
    // affine view — so a test can map a point through it exactly once.
    followMap: (x, y) => {
      const c = activeFollowCentre();
      const q = c ? followApply({ x, y }, c) : { x, y };
      return { x: q.x, y: q.y };
    },
    get view() { return { scale: view.scale, ox: view.ox, oy: view.oy, w: view.w, h: view.h }; },
    setFollowCursor: (on) => {
      // Drive the checkbox the way a user would.
      if (!followCheckbox) return;
      followCheckbox.checked = !!on;
      followCursor = !!on;
      renderCanvas();
      saveState();
    },
    // "straight": draw curved-geometry polygons as straight Euclidean chords
    // between their projected corners instead of the geodesic arcs.
    get straight() { return straightEdges; },
    setStraight: (on) => {
      // Drive the checkbox the way a user would.
      if (!straightCheckbox) return;
      straightCheckbox.checked = !!on;
      straightEdges = !!on;
      renderCanvas();
      saveState();
    },
    setHyperbolic: (on) => { if (hyperbolicCheckbox) { hyperbolicCheckbox.checked = !!on; onGeometryToggle("hyperbolic", !!on); } },
    setSpherical: (on) => { if (sphericalCheckbox) { sphericalCheckbox.checked = !!on; onGeometryToggle("spherical", !!on); } },
    // The globe orientation (the front-facing default) and its rotation,
    // exposed for the DOM tests: a 3x3 row-major matrix.
    get sphereRotation() { return rotation.slice(); },
    setSphereRotation: (m) => { rotation = m.slice(); renderCanvas(); },
    // Project a sphere point through the current rotation + orthographic map
    // to world 2-D (before the affine view), for the tests.
    projectSphere: (x, y, z) => projectSphere({ x, y, z }),
    // The inverse: a world 2-D point back to a sphere point.
    unprojectSphere: (x, y) => unprojectSphere(x, y),
    // A model point as a mini canvas plots it (the front view on the sphere,
    // the raw 2-D coordinates off it), for the minicanvas tests.
    miniProject: (x, y, z) => miniPoint({ x, y, z }),
    // Drive the slider the way a drag would and pick up the new geometry.
    setSideLength: (v) => {
      if (!hyperbolicRange) return;
      hyperbolicRange.value = String(v);
      onGeometrySlider();
    },
    // Type into the exact side-length box the way a user would.
    setSideBox: (v) => {
      if (!hyperbolicBox) return;
      hyperbolicBox.value = String(v);
      onGeometryBox();
    },
    // Type a cycle into the cycle box the way a user would.
    setSideCycle: (v) => {
      if (!hyperbolicCycle) return;
      hyperbolicCycle.value = String(v);
      onGeometryCycle();
    },
    // The library cycle solver the page would run for the active geometry
    // (spherical vs hyperbolic), exposed for the DOM tests.
    cycleSideLength: (sides) => geometryKind() === "spherical"
      ? T.sphericalCycleSideLength(sides)
      : T.hyperbolicCycleSideLength(sides),
    // The current polygon at the caret (the live one a drag colours from).
    get current() { return model && model.current ? { n: model.current.n, colour: model.current.colour } : null; },
    // Every stored tile: side count, colour and centre (world coords).
    tiles: () => model.set ? model.set.list().map((p) => ({
      n: p.n, colour: p.colour,
      centre: p.n > 2 ? p.geometry.circumcenter(p.spec.a, p.spec.b, p.n) : null,
    })) : [],
    // World -> screen pixels, as the canvas maps them.
    toScreen: (x, y) => toScreen({ x, y }),
    // Screen pixels -> world, as the canvas maps them (the inverse of
    // toScreen, recentring included).
    toWorld: (sx, sy) => toWorld(sx, sy),
    // The caret polygon's circumcenter in disk coords (the recentre target),
    // or null for the seed line / no polygon.
    get caretCentre() { const c = followCentre(); return c ? { x: c.x, y: c.y } : null; },
    // The colour the live code has reached at the caret (before the next
    // token executes), replayed from the start.
    liveColour: () => liveColourAt(cursor),
    refresh: () => refresh(),
    // Expert-panel helpers for the DOM tests.
    normalizeExpertBanks: (s) => normalizeExpertBanks(s),
    get expertList() { return expertList.slice(); },
    get expertIndex() { return expertIndex; },
    // Example-gallery helpers for the DOM tests.
    get galleryList() { return galleryList.slice(); },
    get galleryIndex() { return galleryIndex; },
    get galleryOverlay() { return galleryOverlay; },
    galleryPolys: (script) => galleryPolys(script),
    galleryItems: (raw) => parseGalleryItems(raw),
    // Bank panel hooks for the DOM tests.
    get bankCount() { return bankEl.children.length; },
    bankTitle: (L) => bankSlots[LETTERS.indexOf(L)].wrap.title,
    bankUnused: (L) => bankSlots[LETTERS.indexOf(L)].wrap.classList.contains("unused"),
    copyBank: (L) => copyToBank(L),
    runBank: (L) => runBank(L),
    // Pending x/v prompt state.
    get pendingBank() { return pendingBank ? pendingBank.cmd + pendingBank.parts.join("") : null; },
    // Animation hooks for the DOM tests: whether a +/m expansion is being
    // revealed, how many of its chunks are shown, and the visible program.
    get animating() { return !!anim; },
    get animShown() { return anim ? anim.shown : 0; },
    get animTotal() { return anim ? anim.steps.length : 0; },
    get visibleCode() { return visibleTokens().join(""); },
    // A test hook for the frame the page draws for an arbitrary program:
    // while set, refresh() reads it instead of the editor's tokens. It lets a
    // test see exactly what one text draws at rest (no repair, no animation);
    // the browser never sets it.
    drawText: null,
    // The partial-frame repair on its own (see closeOpenBranches), so the
    // tests can pin the "animating" guard exactly instead of only via the
    // editor's key path. The page never calls it with a false flag at rest.
    closeOpenBranches,
    // The per-step delay (ms) the speed slider currently selects.
    get animStepMs() { return animStepMs(); },
    // Step the animation immediately, as the pending timer would.
    animTick: () => { if (anim) { clearTimeout(animTimer); animTimer = null; animStep(); } },
    // The first-tile preview for a side count and a pointer height: where
    // its centre is, and whether one of its vertices is on the axis.
    previewCentre: (n, worldY) => {
      const p = linePreview(seedPoly(), n, { x: 0, y: worldY });
      if (!p) return null;
      const c = p.geometry.circumcenter(p.spec.a, p.spec.b, p.n);
      return { x: c.x, y: c.y };
    },
    previewOnAxis: (n, worldY) => {
      const p = linePreview(seedPoly(), n, { x: 0, y: worldY });
      if (!p) return false;
      const c = p.geometry.circumcenter(p.spec.a, p.spec.b, p.n);
      // Symmetric about the perpendicular through the centre: a vertex is
      // on it (odd n) or the midpoint of the opposite side is (even n).
      const onAxis = (v) => Math.abs(v.x - c.x) < 1e-6;
      if (p.vertices.some(onAxis)) return true;
      const vs = p.vertices;
      for (let i = 0; i < vs.length; i++) {
        const a = vs[i], b = vs[(i + 1) % vs.length];
        if (onAxis({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })) return true;
      }
      return false;
    },
  };
  buildToolbar();
  buildBanks();
  buildGeometryGroup();
  if (!resetRequested) restoreState();
  updateExpertListControls();
  storageReady = !resetRequested;
  buildGallery();
  refresh();
  if (!resetRequested) handleUrlParams();
  window.addEventListener("resize", () => { renderCanvas(); syncBanks(); renderGallery(); });
})();`;

const outPath = rootUrl("TilePaint.html");
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const html = page(pageScript());
  assertSelfContained(html);
  for (const name of ["insertTokens", "moveCaretTo", "prunePendingBranch"]) {
    if (!html.includes(name + "(")) throw new Error("TilePaint.html is missing " + name + "()");
  }
  if (html.includes('"restore the saved polygon')) throw new Error("TilePaint.html still has the } button");
  writeFileSync(outPath, html, "utf8");
  // The only test-only surface in the page is drawText; keep it inert and
  // visible, so it cannot silently grow into a live control.
  if (!html.includes("drawText: null")) throw new Error("the drawText test hook left the page");
  console.log(`wrote ${outPath.pathname} (${html.length} bytes, self-contained)`);
}
