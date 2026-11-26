/**
 * SimpleTests: runs a fixed list of tileDrive scripts, each on a fresh
 * PolygonSet, and writes the resulting scenes (as SVG) plus run stats to
 * SimpleTests.html in the project root.
 *
 * Run with: npm run simple   (or node dist/test/simpleTests.js)
 */
import { writeFileSync } from "node:fs";
import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet } from "../src/polygonSet.js";
import { defaultCurrent, execute, toSVG, resetBank, bank } from "../src/tileDrive.js";
import type { Update } from "../src/tileDrive.js";
import type { Vec2 } from "../src/types.js";

interface Group {
  title: string;
  scripts: string[];
}

const GROUPS: Group[] = [
  {
    title: "Growth with colours and trail toggles",
    scripts: ["4r6i8p4o", "55t5t55", "3it33t3b3", "53535", "54377634"],
  },
  {
    title: "Rotation-stepped growth",
    scripts: [
      "4>6>4>4",
      "7>b5p<<4a>6k38",
      "4>4>4>4>",
      "5>5>5>5>",
      "6>>6>>6>>",
      "7>>7>>7>>",
    ],
  },
  {
    title: "Alternating rotations with colour and trail edits",
    scripts: ["5<5>5y<t5>5t<5>5<5b>5<5>", "7>77>7>77>"],
  },
  {
    title: "Branching and banked replays",
    scripts: [
      "{555{>5}555}> xA5 vA vA vA vA vA",
      "4p5o xA vA vA i xB vBvBvBvBvB > xC vCvCvCvCvC",
    ],
  },
  {
    title: "Repetition and anonymous banks",
    scripts: [
      "+5[4o5b]",
      "xA xB +4[vB 4r> vA xB vA 4o xA] vB",
      "4xA +6A i +2A",
    ],
  },
  {
    title: "Punctuation aliases (',' = '<', '.' = '>')",
    scripts: [
      ",,,,xI xJ xA +7[vI . xI vJ 3o,3oxJ vA {vJ 8ivI3r}. xA ] 7a vA",
      "<5t>34a< xB\n+5Bb xA\n4b{+4[+3B{<4p3}] } { +3A < 4a4b4a4b8t<<<2>4b} < 4a4b4a4b",
    ],
  },
];

const G = new EuclideanGeometry();

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

interface CardResult {
  script: string;
  svg: string;
  stats: string;
  error?: string;
}

function runScript(script: string): CardResult {
  resetBank(); // each scene starts with a clean bank
  const set = new PolygonSet<Vec2>(G);
  try {
    const { current, updates } = execute(defaultCurrent(G), script, set);
    const counts = {
      add: 0,
      remove: 0,
      rotate: 0,
    } as Record<Update["kind"], number>;
    for (const u of updates) counts[u.kind]++;
    // The seed line only means something while the scene has never been
    // erased: after an xL, growth continues from the moved-on current,
    // so rendering the seed would show a dashed line stranded in a gap.
    const erased = /x[A-Z]/.test(script);
    const svg = toSVG(set, current, {
      scale: 60,
      seed: erased ? undefined : defaultCurrent(G),
    });
    const filledBanks = bank
      .map((s, i) => (s ? `${String.fromCharCode(65 + i)}="${s}"` : null))
      .filter((x) => x !== null)
      .join(" ");
    const stats =
      `tiles: ${set.size} | adds: ${counts.add} | deletes: ${counts.remove} | ` +
      `rotates: ${counts.rotate} | current: n=${current.n} dir=${current.direction} ` +
      `colour=${current.colour} trail=${current.leaveTrail}` +
      (filledBanks ? ` | bank: ${filledBanks}` : "");
    return { script, svg, stats };
  } catch (err) {
    return {
      script,
      svg: "",
      stats: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const sections: string[] = [];
const consoleLines: string[] = [];

for (const group of GROUPS) {
  const cards: string[] = [];
  for (const raw of group.scripts) {
    const script = raw.trim();
    const r = runScript(script);
    consoleLines.push(
      `${r.error ? "FAIL" : "ok  "} "${script}" -> ${r.error ?? r.stats}`,
    );
    cards.push(
      `<div class="card">
<h3><code>${escapeHtml(script)}</code></h3>
${r.error ? `<p class="error">ERROR: ${escapeHtml(r.error)}</p>` : r.svg}
<p class="stats">${escapeHtml(r.stats)}</p>
</div>`,
    );
  }
  sections.push(`<section>\n<h2>${escapeHtml(group.title)}</h2>\n<div class="grid">${cards.join("\n")}</div>\n</section>`);
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>tileDrive SimpleTests</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px; background: #f5f5f7; color: #111; }
  h1 { font-size: 1.4rem; }
  h2 { font-size: 1.1rem; margin-top: 32px; border-bottom: 2px solid #ccc; padding-bottom: 4px; }
  .grid { display: flex; flex-wrap: wrap; gap: 16px; }
  .card { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 12px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .card h3 { margin: 0 0 8px; font-size: 1rem; }
  .card svg { display: block; border: 1px solid #eee; }
  .stats { font-size: 0.75rem; color: #555; margin: 8px 0 0; }
  .error { color: #b00020; font-weight: 600; }
</style>
</head>
<body>
<h1>tileDrive SimpleTests</h1>
<p>Each scene is produced by <code>execute(defaultCurrent(), script, set)</code>
on a fresh PolygonSet. The current polygon is outlined in black; its active
edge is highlighted in red; the dashed grey line is the initial current
polygon (omitted in scenes that erase the set with <code>x</code>, where it
would sit in a gap). Colours come from <code>TD_COLOURS</code> via the
<code>r o y g l b p i a k</code> instructions; <code>t</code> toggles the
trail (trail-less digits move the current polygon without storing it).</p>
${sections.join("\n")}
</body>
</html>
`;

const outPath = new URL("../../SimpleTests.html", import.meta.url);
writeFileSync(outPath, html, "utf8");

console.log(consoleLines.join("\n"));
console.log(`\nwrote ${outPath.pathname} (${html.length} bytes)`);
