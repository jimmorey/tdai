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
import { defaultCurrent, execute, toSVG } from "../src/tileDrive.js";
import type { Update } from "../src/tileDrive.js";
import type { Vec2 } from "../src/types.js";

interface Group {
  title: string;
  scripts: string[];
}

const GROUPS: Group[] = [
  {
    title: "Pure growth",
    scripts: ["4684", "55555", "33333", "53535", "54377634"],
  },
  {
    title: "Rotation-stepped growth",
    scripts: [
      "4>6>4>4",
      "7>5<<4>638",
      "4>4>4>4>",
      "5>5>5>5>",
      "6>>6>>6>>",
      "7>>7>>7>>",
    ],
  },
  {
    title: "Alternating rotations",
    scripts: ["5<5>5<5>5<5>5<5>5<5>", "7>77>7>77>"],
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
  const set = new PolygonSet<Vec2>(G);
  try {
    const { current, updates } = execute(defaultCurrent(G), script, set);
    const counts = {
      add: 0,
      remove: 0,
      rotate: 0,
    } as Record<Update["kind"], number>;
    for (const u of updates) counts[u.kind]++;
    const svg = toSVG(set, current, { scale: 60 });
    const stats =
      `tiles: ${set.size} | adds: ${counts.add} | deletes: ${counts.remove} | ` +
      `rotates: ${counts.rotate} | current: n=${current.n} dir=${current.direction} ` +
      `colour=${current.colour}`;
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
edge is highlighted in red. Colours come from <code>TD_COLOURS</code>
(all scripts start at colour 0).</p>
${sections.join("\n")}
</body>
</html>
`;

const outPath = new URL("../../SimpleTests.html", import.meta.url);
writeFileSync(outPath, html, "utf8");

console.log(consoleLines.join("\n"));
console.log(`\nwrote ${outPath.pathname} (${html.length} bytes)`);
