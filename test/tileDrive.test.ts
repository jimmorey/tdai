import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { EuclideanGeometry } from "../src/euclidean.js";
import { PolygonSet } from "../src/polygonSet.js";
import { RegularPolygon, UNATTACHED_ID } from "../src/polygon.js";
import {
  defaultCurrent,
  execute,
  undo,
  bank,
  resetBank,
  TileDriveError,
  type Update,
} from "../src/tileDrive.js";
import type { Vec2 } from "../src/types.js";
import type { PolygonRecord } from "../src/polygonSet.js";

const G = new EuclideanGeometry();

function bboxClose(
  actual: { minX: number; minY: number; maxX: number; maxY: number },
  expected: { minX: number; minY: number; maxX: number; maxY: number },
): void {
  for (const key of ["minX", "minY", "maxX", "maxY"] as const) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < 1e-6,
      `${key}: expected ~${expected[key]}, got ${actual[key]}`,
    );
  }
}

describe("defaultCurrent", () => {
  it("is the empty polygon (0.5,0) -> (-0.5,0), unattached", () => {
    const c = defaultCurrent(G);
    assert.equal(c.spec.n, 2);
    assert.deepEqual(c.vertices, [
      { x: 0.5, y: 0 },
      { x: -0.5, y: 0 },
    ]);
    assert.equal(c.id, UNATTACHED_ID);
    // n=2 is even -> default direction n/2 = 1 (the reversed edge)
    assert.equal(c.direction, 1);
  });
});

describe("execute: digits create polygons", () => {
  it('"3" adds a triangle grown from the active edge', () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "3", set);
    assert.equal(set.size, 1);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].kind, "add");
    assert.equal(current.id, 1);
    assert.equal(current.n, 3);
    // default direction 1 of the line is the reversed edge, so the
    // triangle's encoding edge runs (-0.5,0) -> (0.5,0) reversed: it grows upward
    assert.equal(current.direction, 2); // floor(3/2)+1, opposite the shared edge
    bboxClose(current.bbox, { minX: -0.5, minY: 0, maxX: 0.5, maxY: 0.8660254 });
    assert.equal(set.get(1), current);
  });

  it('"44" marches a strip outward without deletions', () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "44", set);
    assert.equal(set.size, 2);
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "add"],
    );
    bboxClose(current.bbox, { minX: -0.5, minY: 1, maxX: 0.5, maxY: 2 });
    assert.equal(current.n, 4);
    assert.equal(current.direction, 2); // opposite edge -> keeps marching
  });

  it('"0" and "1" create decagons and hendecagons', () => {
    const set = new PolygonSet(G);
    const a = execute(defaultCurrent(G), "0", set);
    assert.equal(a.current.n, 10);
    assert.equal(a.current.vertices.length, 10);
    const b = execute(defaultCurrent(G), "1", set);
    assert.equal(b.current.n, 11);
  });

  it('"2" adds a line that never triggers deletions', () => {
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4", set); // a square already stored
    const { current, updates } = execute(defaultCurrent(G), "2", set);
    assert.equal(current.n, 2);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].kind, "add");
    assert.equal(set.size, 2); // square + line
  });

  it("colour is carried from the current polygon", () => {
    const set = new PolygonSet(G);
    const start = defaultCurrent(G);
    start.changeColour(4);
    const { current } = execute(start, "46", set);
    assert.equal(current.colour, 4);
    assert.equal(set.get(1)!.colour, 4);
  });
});

describe("execute: rotations", () => {
  it('"<" and ">" step direction and are recorded for stored polygons', () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "4<<", set);
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "rotate", "rotate"],
    );
    assert.equal(current.direction, 0); // 2 -> 1 -> 0
    assert.deepEqual(
      updates.slice(1).map((u) => [u.kind, (u as { from: number }).from, (u as { to: number }).to]),
      [
        ["rotate", 2, 1],
        ["rotate", 1, 0],
      ],
    );
  });

  it("rotations of the unattached default current are not recorded", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), ">>3", set);
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add"],
    );
  });

  it("unknown characters throw TileDriveError", () => {
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "x", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "4!", set), TileDriveError);
  });
});

describe("execute: overlap deletions", () => {
  it("a polygon grown back over an existing one deletes it first", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "44<<4", set);
    // add C1, add C2, rot, rot, remove C1, add C3
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "add", "rotate", "rotate", "remove", "add"],
    );
    const removeIdx = updates.findIndex((u) => u.kind === "remove");
    const lastAddIdx = updates.length - 1;
    assert.ok(removeIdx < lastAddIdx, "deletions precede additions");
    const removed = updates[removeIdx] as Extract<Update<Vec2>, { kind: "remove" }>;
    assert.equal(removed.polygon.id, 1); // C1 was rebuilt over
    assert.equal(set.size, 2); // C2 + C3
    assert.equal(set.has(1), false);
  });

  it("touching growth deletes nothing", () => {
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "444", set);
    assert.equal(set.size, 3);
    assert.equal(set.allOverlappingPairs().length, 0);
  });
});

describe("execute: colour instructions", () => {
  it("colour chars set the current colour index", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "5g", set);
    assert.equal(current.colour, 3); // green
    const s2 = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "5k", s2).current.colour, 9);
  });

  it("all ten colour characters map to distinct indices 0..9", () => {
    const seen = new Set<number>();
    for (const ch of "royglbpiak") {
      const set = new PolygonSet(G);
      const { current } = execute(defaultCurrent(G), `5${ch}`, set);
      seen.add(current.colour);
    }
    assert.equal(seen.size, 10);
  });

  it("recolouring a stored polygon: deletes old copy, adds new (55g5)", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "55g5", set);
    // add P1 red, add P2 red, [g] remove P2 + add P2 green, add P3 green
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "add", "remove", "add", "add"],
    );
    assert.equal(set.size, 3);
    assert.deepEqual(set.list().map((p) => p.colour), [0, 3, 3]);
  });

  it("recolouring an unattached trail-less current does not add it", () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "t5r", set);
    assert.equal(updates.length, 0);
    assert.equal(set.size, 0);
    assert.equal(current.leaveTrail, false);
  });

  it("recolouring an unattached current with trail persists it", () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "t5tr", set);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].kind, "add");
    assert.equal(set.size, 1);
    assert.equal(current.id, 1);
  });
});

describe("execute: leaveTrail", () => {
  it("defaults to true and is inherited by grown polygons", () => {
    const c = defaultCurrent(G);
    assert.equal(c.leaveTrail, true);
    const set = new PolygonSet(G);
    const { current } = execute(c, "46", set);
    assert.equal(current.leaveTrail, true);
  });

  it('"t" toggles it; trail-less digits leave gaps (5t55tg)', () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "5t55tg", set);
    // red pentagon, a missing (trail-less) pentagon, green pentagon
    assert.equal(set.size, 2);
    assert.deepEqual(set.list().map((p) => p.colour), [0, 3]);
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "add"],
    );
    assert.equal(current.n, 5);
    assert.equal(current.leaveTrail, true);
  });

  it("trail is inherited while off, then re-enabled", () => {
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4t44", set); // one square, two skipped
    assert.equal(set.size, 1);
  });

  it("unknown characters still throw TileDriveError", () => {
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "z", set), TileDriveError);
  });

  it("undo reverses colour re-adds exactly", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "55g5", set);
    undo(set, updates);
    assert.equal(set.size, 0);
    // re-running produces the same scene
    const set2 = new PolygonSet(G);
    execute(defaultCurrent(G), "55g5", set2);
    assert.deepEqual(set2.toRecords().map((r) => [r.spec.n, r.colour]), [
      [5, 0],
      [5, 3],
      [5, 3],
    ]);
  });
});

describe("undo", () => {
  it("restores an empty set after a full script", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "44<<4", set);
    assert.ok(set.size > 0);
    undo(set, updates);
    assert.equal(set.size, 0);
  });

  it("restores the exact prior state (ids, directions, colours)", () => {
    const set = new PolygonSet(G);
    const seed = set.add(
      { a: { x: 100, y: 101 }, b: { x: 102, y: 101 }, n: 5 },
      { direction: 3, colour: 6 },
    );
    const before: PolygonRecord<Vec2>[] = set.toRecords();

    const { updates } = execute(defaultCurrent(G), "44<<4", set);
    assert.notEqual(set.size, 1);
    undo(set, updates);

    const after = set.toRecords();
    assert.deepEqual(after, before);
    assert.equal(set.has(seed.id), true);
  });

  it("restored polygons keep their original objects", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "44<<4", set);
    const removed = updates.find((u) => u.kind === "remove")! as Extract<
      Update<Vec2>,
      { kind: "remove" }
    >;
    const victim = removed.polygon;
    undo(set, updates.map((u) => u)); // full undo
    // After undo, C1 (the victim) was restored then its add undone -> gone.
    assert.equal(set.has(victim.id), false);

    // restore() refuses ids already in use
    const p = set.add({ a: { x: 0, y: 1 }, b: { x: 1, y: 1 }, n: 4 });
    assert.throws(() => set.restore(p), /already in the set/);
  });
});

describe("execute: branching and whitespace", () => {
  it("skips whitespace between instructions", () => {
    const a = new PolygonSet(G);
    const b = new PolygonSet(G);
    execute(defaultCurrent(G), "5 5\t5\n", a);
    execute(defaultCurrent(G), "555", b);
    assert.equal(a.size, 3);
    assert.deepEqual(a.toSpecs(), b.toSpecs());
  });

  it("'{...}' branches growth from the saved polygon", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "4{>4}4", set);
    assert.equal(set.size, 3); // base square, branch square, resumed square
    // branch grew from edge 3 (right of base); resume grew from edge 2 (above)
    bboxClose(current.bbox, { minX: -0.5, minY: 1, maxX: 0.5, maxY: 2 });
  });

  it("'}' restores direction, colour and trail", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "4{>>}4", set);
    assert.equal(current.direction, 2); // the '>>' inside the branch was undone
    assert.equal(set.size, 2);
    const branched = new PolygonSet(G);
    const r = execute(defaultCurrent(G), "4{t}4", branched);
    assert.equal(r.current.leaveTrail, true);
  });

  it("unmatched braces throw before touching the set", () => {
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "5}", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "{5", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "{5}5}", set), TileDriveError);
    assert.equal(set.size, 0);
  });

  it("',' and '.' alias '<' and '>'", () => {
    const a = new PolygonSet(G);
    const b = new PolygonSet(G);
    execute(defaultCurrent(G), "4,4.4", a);
    execute(defaultCurrent(G), "4<4>4", b);
    assert.deepEqual(a.toSpecs(), b.toSpecs());
    assert.deepEqual(
      a.toRecords().map((r) => r.direction),
      b.toRecords().map((r) => r.direction),
    );
  });

  it("'<>' and '><' cancel and leave no trace", () => {
    const a = new PolygonSet(G);
    const b = new PolygonSet(G);
    const ra = execute(defaultCurrent(G), "4<>5><4", a);
    const rb = execute(defaultCurrent(G), "454", b);
    assert.deepEqual(a.toSpecs(), b.toSpecs());
    assert.equal(
      ra.updates.filter((u) => u.kind === "rotate").length,
      0,
    );
    assert.equal(
      rb.updates.filter((u) => u.kind === "rotate").length,
      0,
    );
  });

  it("cancelled rotations are eliminated from bank history", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4<>><xA", set);
    assert.equal(bank[0], "4");
  });

  it("pairs formed by bank splicing also cancel", () => {
    resetBank();
    bank[0] = "<";
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "4vA>", set);
    assert.equal(
      updates.filter((u) => u.kind === "rotate").length,
      0,
    );
    assert.equal(current.direction, 2); // unchanged
    assert.equal(set.size, 1);
  });

  it("nested branches work", () => {
    const set = new PolygonSet(G);
    const { current, updates } = execute(defaultCurrent(G), "{>{>4}}", set);
    // one square grown deep in nested branches; current restored to the line
    assert.equal(set.size, 1);
    assert.equal(current.spec.n, 2);
    assert.equal(current.direction, 1); // both rotations undone by the pops
    assert.ok(updates.every((u) => u.kind === "add"));
  });
});

describe("bank: v and x instructions", () => {
  it("bank is 26 empty strings initially", () => {
    resetBank();
    assert.equal(bank.length, 26);
    assert.ok(bank.every((s) => s === ""));
  });

  it("the spec example: '55xA77vAvA' -> 2 heptagons + 4 pentagons", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "55xA77vAvA", set);
    assert.equal(bank[0], "55"); // bank A
    assert.deepEqual(
      set.list().map((p) => p.n),
      [7, 7, 5, 5, 5, 5],
    );
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "add", "remove", "remove", "add", "add", "add", "add", "add", "add"],
    );
  });

  it("x resets current to the initial empty polygon at the origin", () => {
    resetBank();
    const set = new PolygonSet(G);
    const r = execute(defaultCurrent(G), "55xA", set);
    assert.equal(r.current.id, UNATTACHED_ID);
    assert.equal(r.current.spec.n, 2);
    assert.deepEqual(r.current.vertices.map((p) => [p.x, p.y]), [
      [0.5, 0],
      [-0.5, 0],
    ]);
    assert.equal(r.current.leaveTrail, true);
    // growth after the reset resumes from the origin line, not the
    // pentagon chain that x erased
    const set2 = new PolygonSet(G);
    const r2 = execute(defaultCurrent(G), "55xA5", set2);
    assert.ok(Math.abs(r2.current.bbox.minY) < 1e-9, "pentagon sits on the seed line");
  });

  it("x reset restores initial colour and trail", () => {
    resetBank();
    const set = new PolygonSet(G);
    const start = defaultCurrent(G);
    const r = execute(start, "5t5r5xA", set);
    assert.equal(r.current.colour, 0); // back to the initial red
    assert.equal(r.current.leaveTrail, true); // trail restored
  });

  it("xA erases the set as reversible removals", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "44xA", set);
    assert.equal(set.size, 0);
    assert.equal(bank[0], "44");
    undo(set, updates.slice(2)); // rewind just the xA removals
    assert.equal(set.size, 2);
    undo(set, updates.slice(0, 2)); // and the original adds
    assert.equal(set.size, 0);
  });

  it("v with an empty bank is a no-op", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "vC", set);
    assert.equal(updates.length, 0);
    assert.equal(set.size, 0);
  });

  it("bank persists across execute calls", () => {
    resetBank();
    const s1 = new PolygonSet(G);
    execute(defaultCurrent(G), "33xA", s1);
    const s2 = new PolygonSet(G);
    execute(defaultCurrent(G), "vA", s2);
    assert.deepEqual(s2.list().map((p) => p.n), [3, 3]);
    assert.equal(bank[0], "33");
  });

  it("v/x must be followed by A-Z", () => {
    resetBank();
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "v", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "x", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "v1", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "xa", set), TileDriveError);
  });

  it("history resets after x, so later x captures only new instructions", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "5xA6xB", set);
    assert.equal(bank[0], "5");
    assert.equal(bank[1], "6");
  });

  it("nested v inside a bank program works", () => {
    resetBank();
    const set = new PolygonSet(G);
    // A = "44"; vA splices "44" into history, "4" grows one more, so
    // xB captures the expanded "444" and clears; vB replays it.
    execute(defaultCurrent(G), "44xAvA4xBvB", set);
    assert.equal(bank[0], "44");
    assert.equal(bank[1], "444");
    assert.equal(set.list().filter((p) => p.n === 4).length, 3);
  });

  it("+N repeats a bank: '+7A' runs bank A seven times", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4xA+7A", set);
    assert.equal(bank[0], "4");
    assert.equal(set.list().filter((p) => p.n === 4).length, 7);
  });

  it("+ uses base-36 counts: '+cB' repeats twelve times", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4xB+cB", set);
    assert.equal(set.list().filter((p) => p.n === 4).length, 12);
  });

  it("'+0A' splices nothing", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), "4xA+0A", set);
    assert.equal(set.size, 0); // xA erased it; +0 adds nothing back
    assert.deepEqual(
      updates.map((u) => u.kind),
      ["add", "remove"],
    );
  });

  it("anonymous bank '[...]' executes once", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "xA[4o5b]xB", set);
    assert.equal(bank[1], "4o5b");
  });

  it("'+5[4o5b]' splices the block five times", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "xA+5[4o5b]xB", set);
    assert.equal(bank[1], "4o5b4o5b4o5b4o5b4o5b");
  });

  it("the self-growing bank example", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "xA xB +4[vB 4r> vA xB vA 4o xA] vB", set);
    assert.equal(bank[1], "4r>4r>4o4r>4o4o4r>4o4o4o");
  });

  it("malformed + and [ raise TileDriveError", () => {
    resetBank();
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "+", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "+!", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "+5!", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "+5[4o", set), TileDriveError);
    assert.equal(set.size, 0);
  });
});
