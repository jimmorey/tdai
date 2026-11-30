/**
 * Builds TDTest.html: a self-contained tester environment for the
 * tileDrive language. Because the page must work from file:// (where
 * ES modules and bare imports like "rbush" cannot load), everything is
 * inlined into classic scripts: the rbush UMD bundle plus the compiled
 * ESM sources converted to IIFE scope.
 *
 * Run with: npm run tester  (or node dist/test/buildTester.js)
 */
import { writeFileSync } from "node:fs";
import { assertSelfContained, bundle, rootUrl } from "./bundle.js";

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>TDTest — tileDrive tester</title>
<style>
  html, body { height: 100%; margin: 0; }
  body { display: flex; flex-direction: column; font-family: system-ui, sans-serif; background: #f5f5f7; }
  header { padding: 10px 16px; background: #fff; border-bottom: 1px solid #ddd; display: flex; gap: 12px; align-items: flex-start; }
  #script { flex: 1; min-height: 72px; font-family: ui-monospace, monospace; font-size: 14px; padding: 8px; border: 1px solid #bbb; border-radius: 6px; resize: vertical; }
  #run { align-self: stretch; padding: 0 22px; font-size: 15px; font-weight: 600; border: 0; border-radius: 6px; background: #e11d48; color: #fff; cursor: pointer; }
  #run:hover { background: #be123c; }
  #help { padding: 4px 16px; font-size: 12px; color: #555; background: #fafafa; border-bottom: 1px solid #eee; }
  #help code { background: #eee; padding: 1px 4px; border-radius: 3px; }
  #stats { padding: 4px 16px; font-size: 12px; color: #333; background: #fff; border-bottom: 1px solid #eee; min-height: 16px; }
  #stats.error { color: #b00020; font-weight: 600; }
  #viewport { flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 8px; }
  #viewport svg { max-width: 100%; max-height: 100%; background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.15); }
</style>
</head>
<body>
<header>
  <textarea id="script" spellcheck="false" placeholder="type a tileDrive script...">4444</textarea>
  <button id="run">Run</button>
</header>
<div id="help">
  <code>3-9 0 1</code> sides · <code>&lt; &gt;</code> (or <code>, .</code>) rotate ·
  <code>r o y g l b p i a k</code> colours · <code>" '</code> step colour · <code>t</code> trail ·
  <code>{ }</code> branch ·   <code>vA xA</code> banks · <code>+7A +5[..] [..]</code> repeats ·   <code>sA[..]</code> store · <code>?3[..][..]</code> conditional ·
  <code>mAB</code> mix ·   <code>fAB</code> format ·   <code>|A</code> mirror · <code>/A</code> backup · <code>:</code> glue chunks ·
  <code>2</code> line
</div>
<div id="stats"></div>
<div id="viewport"></div>
<script>
${bundle}
</script>
<script>
(function () {
  const T = globalThis.TDAI;
  const ta = document.getElementById("script");
  const btn = document.getElementById("run");
  const stats = document.getElementById("stats");
  const viewport = document.getElementById("viewport");

  function run() {
    const script = ta.value;
    stats.classList.remove("error");
    T.resetBank();
    try {
      const set = new T.PolygonSet(new T.EuclideanGeometry());
      const { current, updates } = T.execute(T.defaultCurrent(), script, set);
      const counts = { add: 0, remove: 0, rotate: 0 };
      for (const u of updates) counts[u.kind]++;
      let svg = T.toSVG(set, current, { seed: T.defaultCurrent(), scale: 80 });
      // let the SVG fill the viewport (viewBox keeps the aspect ratio)
      svg = svg.replace('width="' + svg.match(/width="(\\d+)"/)[1] + '"', 'width="100%"');
      svg = svg.replace('height="' + svg.match(/height="(\\d+)"/)[1] + '"', 'height="100%"');
      viewport.innerHTML = svg;
      const filledBanks = T.bank
        .map((s, i) => (s ? String.fromCharCode(65 + i) : null))
        .filter((x) => x !== null)
        .join("");
      stats.textContent =
        'tiles: ' + set.size +
        ' | adds: ' + counts.add +
        ' | deletes: ' + counts.remove +
        ' | rotates: ' + counts.rotate +
        ' | current: n=' + current.n + ' dir=' + current.direction +
        ' colour=' + current.colour + ' trail=' + current.leaveTrail +
        (filledBanks ? ' | banks filled: ' + filledBanks : '');
    } catch (err) {
      viewport.innerHTML = "";
      stats.classList.add("error");
      stats.textContent = "ERROR: " + (err && err.message ? err.message : String(err));
    }
  }

  btn.addEventListener("click", run);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run();
  });
  run();
})();
</script>
</body>
</html>
`;

const outPath = rootUrl("TDTest.html");

assertSelfContained(page);

writeFileSync(outPath, page, "utf8");
console.log(`wrote ${outPath.pathname} (${page.length} bytes, self-contained)`);
