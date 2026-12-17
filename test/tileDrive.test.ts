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
  splitChunks,
  mixChunkList,
  mixChunks,
  formatChunks,
  mirrorText,
  backupText,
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

  it('"2" creates a line that is never stored', () => {
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "4", set); // a square already stored
    const { current, updates } = execute(defaultCurrent(G), "2", set);
    assert.equal(current.n, 2);
    assert.equal(current.id, UNATTACHED_ID);
    assert.equal(updates.length, 0);
    assert.equal(set.size, 1); // square only; the line is not added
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

  it("v/x must be followed by a bank operand", () => {
    resetBank();
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "v", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "x", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "v!", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "x!", set), TileDriveError);
  });

  it("bank operands are one character: a letter in either case or a digit", () => {
    resetBank();
    bank[0] = "3";
    bank[1] = "4o";
    bank[10] = "5p";
    // With no trail, history tracks the run, so these read directly.
    execute(defaultCurrent(G), "vt", new PolygonSet(G));
    assert.equal(execute(defaultCurrent(G), "vA", new PolygonSet(G)).history, "3");
    assert.equal(execute(defaultCurrent(G), "va", new PolygonSet(G)).history, "3");
    assert.equal(execute(defaultCurrent(G), "v1", new PolygonSet(G)).history, "4o");
    // bank 0 is "3", bank 1 is "4o": the mix starts with the secondary
    // "4o" and ends with the primary "3", so it is 4o, 3.
    assert.equal(execute(defaultCurrent(G), "m01", new PolygonSet(G)).history, "4o3");
    assert.equal(execute(defaultCurrent(G), "f01", new PolygonSet(G)).history, "3");
    // A repeated digit-named bank: "+40" is bank 0 four times.
    assert.equal(execute(defaultCurrent(G), "+40", new PolygonSet(G)).history, "3333");
    resetBank();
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

  it("a [block] copy keeps its brackets, so a branch inside it runs per copy", () => {
    resetBank();
    // "+4[6{>444}]": the branch opens and closes within each copy, so the
    // text is four balanced copies rather than one long open branch.
    execute(defaultCurrent(G), "+4[6{>444}]xA", new PolygonSet(G));
    assert.equal(bank[0], "6{>444}6{>444}6{>444}6{>444}");
    // The same text stored and replayed through a bank behaves identically.
    resetBank();
    execute(defaultCurrent(G), "sA[+4[6{>444}]] vA xB", new PolygonSet(G));
    assert.equal(bank[1], "6{>444}6{>444}6{>444}6{>444}");
    // A copy that itself contains a polygon: the branch closes within each
    // copy, so the stored history repeats "4p{6o}" twice with no brackets.
    resetBank();
    execute(defaultCurrent(G), "+2[4p{6o}]xA", new PolygonSet(G));
    assert.equal(bank[0], "4p{6o}4p{6o}");
  });

  it("unbalanced braces in a +N[block] program are rejected", () => {
    resetBank();
    // The script's braces are checked up front, before any "+" expansion, so
    // a program whose braces do not balance as a whole throws.
    assert.throws(
      () => execute(defaultCurrent(G), "+2[6{]", new PolygonSet(G)),
      TileDriveError,
    );
    assert.throws(
      () => execute(defaultCurrent(G), "+2[6}]", new PolygonSet(G)),
      TileDriveError,
    );
    assert.throws(() => execute(defaultCurrent(G), "+2[6{]4o", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "+2[6}4o]", new PolygonSet(G)), TileDriveError);
  });

  it("mixChunkList counts +N[...] as the program it runs, not its brackets", () => {
    // The "+" and its count are one instruction: "4" after "+4" is a repeat
    // count, not a polygon, and the block is what runs (so its chunks are the
    // chunk list, with the "[" / "]" riding on the first and last of them).
    assert.deepEqual(mixChunkList("+4[6{>444}]"), ["+4[6{>", "4", "4", "4}]"]);
    assert.deepEqual(mixChunkList("+2[4o]"), ["+2[4o]"]);
    assert.deepEqual(mixChunkList("+4[4p{<+3[4o]}]"), ["+4[4p{<+3[4o]}]"]);
    // A "+NB" bank operand keeps its text; the bank itself is chunked when
    // it is replayed, so this is one chunk.
    assert.deepEqual(mixChunkList("+3A"), ["+3A"]);
    // A digit bank operand ("+34" repeats bank 4) is part of the instruction,
    // not a polygon: it must not be split off as a chunk of its own.
    assert.deepEqual(mixChunkList("5p+34"), ["5p+34"]);
    assert.equal(mixChunks(mixChunkList("5p+34"), mixChunkList("6i")), "6i5p+34");
    // A "+N[...]" chunk begins with "+", not a polygon, so it rides on the
    // chunk before it (as any prefix starting with an instruction does).
    assert.deepEqual(mixChunkList("4o+2[3i]"), ["4o+2[3i]"]);
    // Plain polygon programs are untouched.
    assert.deepEqual(mixChunkList("5p5p5p"), ["5p", "5p", "5p"]);
  });

  it("a repeated [block] leaves the animation's original index intact", () => {
    resetBank();
    // The descriptors locate their instruction in the script as written. A
    // repeated block inserts extra brackets, so the offset must grow by more
    // than the bare copies; if it does not, the "m" that follows points into
    // the earlier expansion instead of at itself. A copy with more than one
    // token is the case that catches a count which forgets the brackets the
    // copy's own "[" handling accounts for.
    const cases = [
      "sB[4o] +4[6{>444}] m[4o][3i]",
      "+4[6{>444}] m[4o][3i]",
      "+2[4o5b] m[4o][3i]",
      "+3[44>4] m[4o][3i]",
      "sB[+4[6{>444}]] vB m[4o][3i]",
      "m[4o][3i]",
    ];
    for (const script of cases) {
      const r = execute(defaultCurrent(G), script, new PolygonSet(G), { animate: true });
      const m = r.animations!.at(-1)!;
      assert.equal(
        m.program.slice(m.at, m.at + m.width),
        "m[4o][3i]",
        "descriptor points at the instruction itself: " + script,
      );
    }
    // A "+NB" bank operand: its copies are spliced whole, so the "m" after it
    // must still be found.
    const v = execute(defaultCurrent(G), "sA[4o] vA vA m[4o][3i]", new PolygonSet(G), { animate: true });
    const m3 = v.animations!.at(-1)!;
    assert.equal(m3.program.slice(m3.at, m3.at + m3.width), "m[4o][3i]");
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

describe("mix: chunking helpers", () => {
  it("splitChunks starts a chunk at each polygon", () => {
    assert.deepEqual(splitChunks("5p5p5p5p"), ["5p", "5p", "5p", "5p"]);
    assert.deepEqual(splitChunks("5p<5p>"), ["5p<", "5p>"]);
    assert.deepEqual(splitChunks("3r3<i"), ["3r", "3<i"]);
    assert.deepEqual(splitChunks(""), []);
  });

  it("mixChunks interleaves, starting with the secondary and ending with the primary", () => {
    assert.equal(
      mixChunks(splitChunks("5p5p5p5p"), splitChunks("4o")),
      "4o5p4o5p4o5p4o5p",
    );
    assert.equal(
      mixChunks(splitChunks("5p<5p>5p<5p>5p<5p>5p<5p>5p<5p>"), splitChunks("3r3<i")),
      "3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>",
    );
    // The primary fixes the length: N primary chunks make 2N chunks.
    assert.equal(mixChunks(splitChunks("5555"), splitChunks("4")), "45454545");
    assert.equal(mixChunks(["5p"], ["3", "4"]), "35p");
    // An empty primary returns the secondary's first chunk; with both
    // empty, nothing.
    assert.equal(mixChunks([], ["x"]), "x");
    assert.equal(mixChunks([], []), "");
    assert.equal(mixChunks([], ["3", "4"]), "3");
    assert.equal(mixChunks(["5p"], []), "5p");
  });
});

describe("execute: the m (mix) instruction", () => {
  it("your example (A=5555, B=4, mAB) yields 45454545", () => {
    resetBank();
    const set = new PolygonSet(G);
    // A is four squares, B one square. The mix pairs each B chunk with an
    // A chunk, so four A chunks give eight: B, A, B, A, B, A, B, A.
    const res = execute(defaultCurrent(G), "5555xA4xBmAB", set);
    assert.equal(res.history, "45454545");
  });

  it("your colon example (A=55:55, B=4:4, mAB) yields 4:454:45:54:45", () => {
    resetBank();
    const set = new PolygonSet(G);
    // A splits (on its unglued ':') into two chunks, 55:5 and 5; B into two,
    // 4:4 and 4. The mix is B1, A1, B2, A2.
    const res = execute(defaultCurrent(G), "55:55xA4:4xBmAB", set);
    assert.equal(res.history, "4:454:45:54:45");
  });

  it("mixes two named banks: +4[5p]xA 4oxB mAB", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "+4[5p]xA 4oxB mAB xC", set);
    assert.equal(bank[2], "4o5p4o5p4o5p4o5p");
  });

  it("starts with a chunk of the secondary (B) and ends with A", () => {
    resetBank();
    // A = three pentagons (from +3[5p]), B = one square (4o).
    bank[0] = "5p5p5p";
    bank[1] = "4o";
    const res = execute(defaultCurrent(G), "mAB", new PolygonSet(G));
    // B, A, B, A, B, A -> the square first (one per pentagon), pentagon last.
    assert.equal(res.history, "4o5p4o5p4o5p");
  });

  it("mixes two anonymous banks", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "m[+5[5p<5p>]][3r3<i] xA", set);
    assert.equal(
      bank[0],
      "3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>3r5p<3<i5p>",
    );
  });

  it("mix grows the expected polygons (4 pentagons + 4 squares)", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "+4[5p]xA 4oxB mAB", set);
    assert.equal(set.list().filter((p) => p.n === 5).length, 4);
    assert.equal(set.list().filter((p) => p.n === 4).length, 4);
  });

  it("m must be followed by two bank letters or blocks", () => {
    resetBank();
    const set = new PolygonSet(G);
    assert.throws(() => execute(defaultCurrent(G), "m", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "mA", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "mA!", set), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "m[4o", set), TileDriveError);
  });
});

describe("chunk glue: the : instruction", () => {
  it("splitChunks merges chunks joined by a colon", () => {
    assert.deepEqual(splitChunks("5>r:5p5i<:5r"), ["5>r:5p", "5i<:5r"]);
    assert.deepEqual(splitChunks("4o<:5<<i:4r"), ["4o<:5<<i:4r"]);
  });

  it("mixChunkList glues polygons joined by a colon", () => {
    // Plain polygons are one chunk each.
    assert.deepEqual(mixChunkList("5p5p5p"), ["5p", "5p", "5p"]);
    // A ":" makes the polygon after it part of the chunk before it.
    assert.deepEqual(mixChunkList("3:3"), ["3:3"]);
    assert.deepEqual(mixChunkList("3:3:3"), ["3:3:3"]);
    assert.deepEqual(mixChunkList("4r:6{4o5b:3:3}"), ["4r:6{", "4o", "5b:3:3}"]);
    assert.deepEqual(mixChunkList("5p<5p>"), ["5p<", "5p>"]);
    // A leading ":" has no polygon before it to join: unlike splitChunks it
    // rides with the polygon after it as one chunk.
    assert.deepEqual(mixChunkList(":4"), [":4"]);
    assert.deepEqual(splitChunks("4:"), ["4:"]);
    assert.deepEqual(mixChunkList("4o:4"), ["4o:4"]);
    // A symbolic ^ (the "'" key) starts no polygon, so it does not
    // interrupt a colon-joined run: this whole program is one chunk.
    assert.deepEqual(mixChunkList("4':4{<:4:4:6}:3:3"), ["4':4{<:4:4:6}:3:3"]);
  });

  it("mix honours the glue to alter the interleave", () => {
    assert.equal(
      mixChunks(splitChunks("5>r:5p5i<:5r"), splitChunks("4o")),
      "4o5>r:5p4o5i<:5r",
    );
    // Colons in both operands: two chunks in each, mixed B1 A1 B2 A2.
    assert.equal(
      mixChunks(mixChunkList("55:55"), mixChunkList("4:4")),
      "4:454:45:54:45",
    );
  });

  it("colon is inert for drawing but kept in history", () => {
    resetBank();
    const set = new PolygonSet(G);
    const a = new PolygonSet(G);
    execute(defaultCurrent(G), "5:5", set); // glued markers ignored by draw
    execute(defaultCurrent(G), "55", a);
    assert.deepEqual(set.toSpecs(), a.toSpecs());
    resetBank();
    const set2 = new PolygonSet(G);
    execute(defaultCurrent(G), "5:5xA", set2);
    assert.equal(bank[0], "5:5"); // colon survives into the bank
  });

  it("a { branch forks the mix, which resumes after the }", () => {
    // A = "5p{6b}7o": the branch 6b pairs from the point the forking chunk
    // reached (after 5p took 4:4), then 7o pairs afresh with 4:4.
    assert.equal(
      mixChunks(mixChunkList("5p{6b}7o"), mixChunkList("4:4")),
      "4:45p{4:46b}4:47o",
    );
    // A branch with two chunks: both pair from the parent's point.
    assert.equal(
      mixChunks(mixChunkList("5p{6b7o}8i"), mixChunkList("4:4")),
      "4:45p{4:46b4:47o}4:48i",
    );
    // Nested branches fork again from each parent's point.
    assert.equal(
      mixChunks(mixChunkList("5p{6b{7o8l}}9p"), mixChunkList("4:4")),
      "4:45p{4:46b{4:47o4:48l}}4:49p",
    );
  });

  it("a branch's copy continues the secondary from the fork cursor", () => {
    // Three secondary chunks: the branch takes 3g, and after "}" the parent
    // resumes the same position, taking 3g again.
    assert.equal(
      mixChunks(mixChunkList("5p{6b}7o"), mixChunkList("3r3g3b")),
      "3r5p{3g6b}3g7o",
    );
  });

  it("chunks only begin at a polygon; braces and leading runs ride", () => {
    // A leading run of non-polygon instructions attaches to the first chunk.
    assert.deepEqual(mixChunkList(">4o"), [">4o"]);
    assert.deepEqual(mixChunkList("{5p}4o"), ["{5p}", "4o"]);
    // Neither "{" nor "}" starts a chunk.
    assert.deepEqual(mixChunkList("5p{6b7o}8i"), ["5p{", "6b", "7o}", "8i"]);
    assert.equal(
      mixChunks(mixChunkList("5p{6b7o}8i"), mixChunkList("4:4")),
      "4:45p{4:46b4:47o}4:48i",
    );
    // The user's example: 5p{> and 6b}>r are the chunks that hold the braces.
    assert.equal(
      mixChunks(mixChunkList("5p{>6b}>r4"), mixChunkList("08")),
      "05p{>86b}>r84",
    );
  });

  it("a : is ignored unless a polygon follows it", () => {
    // "5:k>4": the ":" is followed by a colour, not a polygon, so it glues
    // nothing and 4 starts a new chunk.
    assert.deepEqual(mixChunkList("5:k>4"), ["5:k>", "4"]);
    // "5p:{6b}": same for ":{" — the ":" is ignored, "{" rides on 5p, and
    // 6b starts a new chunk.
    assert.deepEqual(mixChunkList("5p:{6b}"), ["5p:{", "6b}"]);
    assert.equal(
      mixChunks(mixChunkList("5p:{6b}"), mixChunkList("4o")),
      "4o5p:{4o6b}",
    );
  });

  it("a secondary branch is closed before the primary's }", () => {
    // The secondary 4:{3g opens a brace that is still open when the primary
    // closes its branch, so the repair closes it first.
    assert.equal(
      mixChunks(mixChunkList("5p{6b}"), mixChunkList("4:{3g4h}")),
      "4:{5p{3g6b}}",
    );
    // The secondary 4{ opens a brace that its taken chunks never close, so
    // the repair inserts a "}" just ahead of the primary's "}".
    assert.equal(
      mixChunks(mixChunkList("5p{6b}"), mixChunkList("4{56}")),
      "4{5p{56b}}",
    );
  });

  it("unbalanced braces in a mix operand throw", () => {
    assert.throws(() => mixChunks(["5p{6b"], ["4o"]), TileDriveError);
    assert.throws(() => mixChunks(["5p6b}"], ["4o"]), TileDriveError);
    assert.throws(() => mixChunks(["5p"], ["4{5"]), TileDriveError);
    assert.throws(() => mixChunks(["5p"], ["4}5"]), TileDriveError);
  });

  it("named-bank mix with glue", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "5>r:5p5i<:5r xA 4o xB mAB xC", set);
    assert.equal(bank[2], "4o5>r:5p4o5i<:5r");
  });
});

describe("colour step: the \" and ' instructions", () => {
  const UP = '"';
  const DOWN = "'";

  it("increments via (01234567)(89)", () => {
    const got: number[] = [];
    for (let c = 0; c < 10; c++) {
      const start = defaultCurrent(G);
      start.changeColour(c);
      got.push(execute(start, UP, new PolygonSet(G)).current.colour);
    }
    assert.deepEqual(got, [1, 2, 3, 4, 5, 6, 7, 0, 9, 8]);
  });

  it("decrements via (07654321)(89)", () => {
    const got: number[] = [];
    for (let c = 0; c < 10; c++) {
      const start = defaultCurrent(G);
      start.changeColour(c);
      got.push(execute(start, DOWN, new PolygonSet(G)).current.colour);
    }
    assert.deepEqual(got, [7, 0, 1, 2, 3, 4, 5, 6, 9, 8]);
  });

  it("are inverses: up then down (and down then up) restore the colour", () => {
    for (let c = 0; c < 10; c++) {
      const a = defaultCurrent(G);
      a.changeColour(c);
      assert.equal(execute(a, UP + DOWN, new PolygonSet(G)).current.colour, c);
      const b = defaultCurrent(G);
      b.changeColour(c);
      assert.equal(execute(b, DOWN + UP, new PolygonSet(G)).current.colour, c);
    }
  });

  it("persist a stored polygon as remove-then-add like a recolour", () => {
    const set = new PolygonSet(G);
    const { updates } = execute(defaultCurrent(G), `5${UP}`, set);
    assert.deepEqual(updates.map((u) => u.kind), ["add", "remove", "add"]);
    assert.equal(set.list()[0].colour, 1);
  });
});

describe("store: the s instruction", () => {
  it("dumps verbatim text into a bank without running it", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "sA[+5[5<5>i]]", set);
    assert.equal(bank[0], "+5[5<5>i]");
    assert.equal(set.size, 0); // nothing executed
    assert.equal(current.spec.n, 2); // current untouched
  });

  it("leaves the history untouched", () => {
    resetBank();
    const set = new PolygonSet(G);
    execute(defaultCurrent(G), "5 sA[x] 5 xB", set);
    assert.equal(bank[1], "55"); // sA contributed nothing to history
    assert.equal(bank[0], "x");
  });

  it("replaces the slot and accepts balanced braces", () => {
    resetBank();
    bank[1] = "old";
    execute(defaultCurrent(G), "sB[{4o}]", new PolygonSet(G));
    assert.equal(bank[1], "{4o}");
  });

  it("rejects unbalanced brackets in the stored text", () => {
    resetBank();
    assert.throws(() => execute(defaultCurrent(G), "sA[5{]5}", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "sA[5[", new PolygonSet(G)), TileDriveError);
  });

  it("rejects malformed s", () => {
    resetBank();
    assert.throws(() => execute(defaultCurrent(G), "s", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "s1[5]", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "sA", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "sA5]", new PolygonSet(G)), TileDriveError);
  });
});

describe("conditional: the ? instruction", () => {
  it("digit test picks first bank when growth would not collide", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "4?4[5][3]", set);
    assert.equal(current.n, 5);
  });

  it("digit test picks second bank when growth would collide", () => {
    const set = new PolygonSet(G);
    const { current } = execute(defaultCurrent(G), "44<<?4[5][3]", set);
    assert.equal(current.n, 3);
  });

  it("t test branches on the trail flag", () => {
    const a = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "4?t[5][3]", a).current.n, 5);
    const b = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "4t?t[5][3]", b).current.n, 3);
  });

  it("?t[][t] forces the trail on either way", () => {
    const on = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "?t[][t]", on).current.leaveTrail, true);
    const off = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "t?t[][t]", off).current.leaveTrail, true);
  });

  it("colour test branches on overlapping colour", () => {
    const set = new PolygonSet(G);
    set.add({ a: { x: 0, y: 1 }, b: { x: 1, y: 1 }, n: 4 }, { colour: 0 }); // red
    const mk = () =>
      new RegularPolygon(
        UNATTACHED_ID,
        { a: { x: 0.5, y: 0.5 }, b: { x: 1.5, y: 0.5 }, n: 4 },
        G,
        { colour: 1, leaveTrail: false },
      );
    assert.equal(execute(mk(), "?r[5][3]", set).current.n, 5); // red overlaps
    assert.equal(execute(mk(), "?b[5][3]", set).current.n, 3); // no blue
  });

  it("colour test is false for the empty polygon", () => {
    const set = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "?r[5][3]", set).current.n, 3);
  });

  it("runs nothing for the test and records only the chosen bank", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "4?4[5][3]", set);
    assert.equal(history, "45"); // the ? and its banks are not recorded
    assert.equal(set.size, 2); // square + pentagon, not the triangle
  });

  it("supports letter banks and malformed input throws", () => {
    resetBank();
    bank[0] = "5";
    bank[1] = "3";
    const set = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "4?4AB", set).current.n, 5);
    assert.throws(() => execute(defaultCurrent(G), "?2[A][B]", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "?", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "?x[A][B]", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "?3[A]", new PolygonSet(G)), TileDriveError);
  });
});

describe("format: the f instruction", () => {
  it("applies the secondary colon pattern cyclically", () => {
    assert.equal(formatChunks("5555555555", "3:3"), "5:55:55:55:55:5");
  });

  it("cycles multiple format units", () => {
    assert.equal(formatChunks("555555", "3:33"), "5:555:55");
  });

  it("strips the primary's own colons", () => {
    assert.equal(formatChunks("5:5:5", "3"), "555");
  });

  it("handles empty primary and empty format", () => {
    assert.equal(formatChunks("", "3:3"), "");
    assert.equal(formatChunks("555", ""), "555");
  });

  it("execute: anonymous banks", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "f[+a[5]][3:3]", set);
    assert.equal(history, "5:55:55:55:55:5");
  });

  it("execute: named banks", () => {
    resetBank();
    bank[0] = "5555555555";
    bank[1] = "3:3";
    const set = new PolygonSet(G);
    assert.equal(execute(defaultCurrent(G), "fAB", set).history, "5:55:55:55:55:5");
  });

  it("malformed f throws", () => {
    resetBank();
    assert.throws(() => execute(defaultCurrent(G), "f", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "fA", new PolygonSet(G)), TileDriveError);
    assert.throws(() => execute(defaultCurrent(G), "fA!", new PolygonSet(G)), TileDriveError);
  });
});

describe("mirror: the | instruction", () => {
  it("mirrorText swaps turns and compensates odd digits", () => {
    assert.equal(mirrorText("46>46<"), "46<46>");
    assert.equal(mirrorText("454>5<"), "45<4<5");
    assert.equal(mirrorText("444"), "444");
    // Turns are gathered within a polygon unit, so an odd polygon's
    // compensating "<" cancels the swapped turn even with a colour between.
    assert.equal(mirrorText("5i<"), "5i");
    assert.equal(mirrorText("5i>"), "5i<<");
    assert.equal(mirrorText("4o<r>"), "4or");
    // Branches are mirrored recursively.
    assert.equal(mirrorText("5{:3}<"), "5{:3<}");
    assert.equal(mirrorText("5{:3}>"), "5{:3<}<<");
  });

  it("even-only bank mirrors by swapping turns", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "46>46< xA |A", set);
    assert.equal(history, "46<46>");
  });

  it("odd bank mirrors with the default-direction correction", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "454>5< xA |A", set);
    assert.equal(history, "45<4<5"); // trailing <> cancels during execution
  });

  it("accepts an anonymous block operand", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "|[46>46<]", set);
    assert.equal(history, "46<46>");
  });

  it("produces a geometric reflection of the original", () => {
    const a = new PolygonSet(G);
    execute(defaultCurrent(G), "44<44", a);
    const b = new PolygonSet(G);
    execute(defaultCurrent(G), "|[44<44]", b);
    const refl = (polys: { bbox: { minX: number; minY: number; maxX: number; maxY: number }; n: number }[]) =>
      polys
        .map((r) => [-r.bbox.maxX, r.bbox.minY, -r.bbox.minX, r.bbox.maxY, r.n])
        .map((v) => v.map((x) => Math.round(x * 1000) / 1000))
        .sort();
    // b equals a reflected across the y-axis (x -> -x)
    assert.deepEqual(b.list().map((p) => [p.bbox.minX, p.bbox.minY, p.bbox.maxX, p.bbox.maxY, p.n]).map((v) => v.map((x) => Math.round(x * 1000) / 1000)).sort(), refl(a.list()));
  });

  it("malformed | throws", () => {
    resetBank();
    assert.throws(() => execute(defaultCurrent(G), "|", new PolygonSet(G)), TileDriveError);
    // "1" is a bank operand now (bank 1); anything else is malformed.
    assert.throws(() => execute(defaultCurrent(G), "|!", new PolygonSet(G)), TileDriveError);
  });
});

describe("backup: the / instruction", () => {
  const atOrigin = (cur: RegularPolygon<Vec2>): boolean => {
    if (cur.spec.n !== 2) return false;
    const pts = cur.vertices
      .map((p) => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4])
      .sort();
    return JSON.stringify(pts) === JSON.stringify([[-0.5, 0], [0.5, 0]]);
  };

  it("reverses chunks and swaps turns", () => {
    assert.equal(backupText("44>44>4<46<4"), "46>44>4<44<4");
  });

  it("honours the : glue instead of stripping it", () => {
    // A colon-joined run is one chunk: reversed, it stays glued and the
    // odd-sided 3 gains the compensating "<" after its polygon ("3<").
    assert.equal(backupText("3i:4"), "4:3<i");
    // The glue makes 5p:5p one chunk: its two pentagons are backed up
    // within it (each odd-sided, so each gains "<"), then 6b goes first.
    assert.equal(backupText("5p:5p6b"), "6b5<p:5<p");
    // ":" on both sides joins all three polygons into one chunk; backed up
    // inside it, 4r goes last and the turns swap. The turns of 5<<i are
    // gathered: its compensating "<" and the two swapped ">>" leave one ">".
    assert.equal(backupText("4o<:5<<i:4r"), "4r:5>i:4o>");
  });

  it("backs up branches, reversing each branch with its fork polygon", () => {
    // The main path 5 -> 4 -> 3 backs up to 3 -> 4 -> 5; the branch off 5
    // moves with 5 to the end and its own polygon backs up inside it.
    assert.equal(backupText("5{:3}<:4:3"), "3<:4:5{:3<}");
    // A turn after the branch stays outside it, gathered with 5's
    // compensating "<": both are "<", so neither cancels.
    assert.equal(backupText("5{:3}>:4:3"), "3<:4:5{:3<}<<");
    // A branch spanning several polygons reverses their order too.
    assert.equal(backupText("5{6b7o}8i"), "8i5<{7<o6b}");
    // Nested branches and colon glue inside a branch.
    assert.equal(backupText("5{:3:4}6"), "65<{:4:3<}");
    // Colours travel with their polygon; turns gather around them.
    assert.equal(backupText("5i<"), "5i");
    assert.equal(backupText("5i>"), "5i<<");
  });

  it("execute: branched anonymous block", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "/[5{:3}<:4:3]", set);
    assert.equal(history, "3<:4:5{:3<}");
  });

  it("backupText rejects unbalanced braces", () => {
    assert.throws(() => backupText("5{3"), TileDriveError);
    assert.throws(() => backupText("5}3"), TileDriveError);
  });

  it("execute: anonymous block", () => {
    resetBank();
    const set = new PolygonSet(G);
    const { history } = execute(defaultCurrent(G), "/[44>44>4<46<4]", set);
    assert.equal(history, "46>44>4<44<4");
  });

  it("satisfies the identity /A 2> vA 2> -> origin (even and odd banks)", () => {
    for (const A of [
      "44>44>4<46<4",
      "5",
      "454>5<",
      "3<3<3",
      "5>5>5>5",
      "4<4<4",
      "6<6<6<6",
      "44<<44",
      "3i:4", // a colon-joined bank backs up to the origin too
      "4>5<:3i6", // glue in the middle of a longer bank
      "5:5", // a ":" between two identical polygons (no boundary at all)
      "4<:4>", // a colon-joined run that turns
      "5{:3}<:4:3", // a branch in the middle of a colon-joined path
      "5{:3}>:4:3", // the same with a turn after the branch
      "5{6b7o}8i", // a branch spanning several polygons
      "5{3}4", // a plain branch
      "5{3}>4", // a branch followed by a turn
      "5i{:3}<:4:3", // a branch with a colour
    ]) {
      resetBank();
      bank[0] = A;
      const set = new PolygonSet(G);
      const { current } = execute(defaultCurrent(G), "/A 2> vA 2>", set);
      assert.ok(atOrigin(current), `identity failed for ${JSON.stringify(A)}`);
    }
  });

  it("malformed / throws", () => {
    resetBank();
    assert.throws(() => execute(defaultCurrent(G), "/", new PolygonSet(G)), TileDriveError);
    // "1" is a bank operand now (bank 1); anything else is malformed.
    assert.throws(() => execute(defaultCurrent(G), "/!", new PolygonSet(G)), TileDriveError);
  });
});

describe("expandForAnimation", () => {
  /**
   * The script the Drive page shows when each expansion has shown
   * `frames[k]` of its steps. Splices run right to left through the
   * original script (so earlier ones do not shift later ones). Character
   * arrays are used throughout and reduced once at the end.
   */
  function frameProgram(
    anims: NonNullable<ReturnType<typeof execute>["animations"]>,
    frames: number[],
  ): string {
    const chars = Array.from(anims[0].program);
    for (let k = anims.length - 1; k >= 0; k--) {
      const a = anims[k];
      const take = frames[k] ?? 0;
      const charsShown = a.steps
        .slice(0, take)
        .reduce((all, s) => all.concat(Array.from(s.text)), [] as string[]);
      chars.splice(a.at, a.width, ...charsShown);
    }
    return chars.reduce((all, c) => all.concat(c), "");
  }

  /** Total number of characters across a step list's texts. */
  function charLength(steps: { text: string }[]): number {
    let n = 0;
    for (const s of steps) n = n + s.text.length;
    return n;
  }

  function setBanks(banks: Record<number, string>): void {
    resetBank();
    for (const [k, v] of Object.entries(banks)) bank[Number(k)] = v;
  }

  it("reports no animations unless requested", () => {
    setBanks({ 0: "4" });
    const r = execute(defaultCurrent(G), "+4A", new PolygonSet(G));
    assert.equal(r.animations, undefined);
  });

  it("+4A with A='4' shows one A per step", () => {
    setBanks({ 0: "4" });
    const { animations } = execute(defaultCurrent(G), "+4A", new PolygonSet(G), {
      animate: true,
    });
    assert.equal(animations?.length, 1);
    assert.ok(animations);
    const a = animations[0];
    assert.equal(a.at, 0);
    assert.equal(a.width, 3);
    assert.equal(a.text, "4444");
    assert.deepEqual(a.steps.map((s) => s.text), ["4", "4", "4", "4"]);
    assert.deepEqual(a.steps.map((s) => s.from), ["A", "A", "A", "A"]);
  });

  it("+5A with multi-polygon A adds the whole of A per step (not per chunk)", () => {
    // Repetition is not chunked: each step is one copy of the bank.
    // Bank A as "+a[4o5b] > xA" would store it: the ten copies, inline.
    setBanks({ 0: "4o5b".repeat(10) });
    const { animations } = execute(defaultCurrent(G), "+5A", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    const a = animations[0];
    assert.equal(a.steps.length, 5, "five copies, five steps");
    const ten = "4o5b".repeat(10);
    assert.deepEqual(a.steps.map((s) => s.text), [ten, ten, ten, ten, ten]);
    assert.equal(a.text, ten.repeat(5));
  });

  it("+3A with A='{4o5b}' adds the group once per step", () => {
    setBanks({ 0: "{4o5b}" });
    const { animations } = execute(defaultCurrent(G), "+3A", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    const a = animations[0];
    assert.equal(a.text, "{4o5b}{4o5b}{4o5b}");
    assert.deepEqual(a.steps.map((s) => s.text), ["{4o5b}", "{4o5b}", "{4o5b}"]);
  });

  it("+2[4o5b] splices two copies and adds one per step", () => {
    setBanks({ 0: "4o5b" });
    const { animations } = execute(defaultCurrent(G), "+2[4o5b]", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    assert.deepEqual(animations[0].steps.map((s) => s.text), ["4o5b", "4o5b"]);
  });

  it("mAB alternates chunks from B and A, starting with B and ending with A", () => {
    setBanks({ 0: "5p5p5p5p", 1: "4o" });
    const { animations } = execute(defaultCurrent(G), "mAB", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    const a = animations[0];
    assert.equal(a.text, "4o5p4o5p4o5p4o5p");
    assert.deepEqual(
      a.steps.map((s) => [s.text, s.from]),
      [
        ["4o", "B"], ["5p", "A"],
        ["4o", "B"], ["5p", "A"],
        ["4o", "B"], ["5p", "A"],
        ["4o", "B"], ["5p", "A"],
      ],
    );
  });

  it("mDC with a one-chunk C is 20 steps", () => {
    // C := 4':4{,:4:4:6}:3:3 (stored with sC). It is a single colon-joined
    // run — polygons, braces, turns and ":" only — so it is one chunk. D :=
    // +a[5] is ten squares, ten chunks. The mix pairs each D chunk with a C
    // chunk, so two per D chunk: 20 steps.
    const cText = "4':4{,:4:4:6}:3:3";
    const cStored = execute(defaultCurrent(G), "sC[" + cText + "]", new PolygonSet(G));
    assert.equal(cStored.history, "");
    // Stored text has "," normalised to "<" (both are a left turn).
    assert.equal(bank[2], "4':4{<:4:4:6}:3:3");
    assert.deepEqual(mixChunkList(bank[2]), ["4':4{<:4:4:6}:3:3"], "C is one chunk");
    const cNorm = cText.replace(/,/g, "<").replace(/\./g, ">");
    assert.equal(mixChunkList(cNorm).length, 1, "C is one chunk");
    // Built the way the installed build does it: run it, its history is C.
    const builtC = execute(defaultCurrent(G), cText, new PolygonSet(G));
    assert.equal(mixChunkList(builtC.history).length, 1, "C history is one chunk");
    // Note: in this build "," arrives un-normalised in the history, so
    // re-running that history as a bank throws; the mix reads C's stored
    // text, which is checked above.

    const built = execute(defaultCurrent(G), "+a[5]", new PolygonSet(G));
    const dText = built.history;
    assert.equal(dText, "5".repeat(10), "D is one square ten times");
    assert.equal(mixChunkList(dText).length, 10, "D is ten chunks");

    setBanks({ 2: cNorm, 3: dText });
    const { animations } = execute(defaultCurrent(G), "mDC", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    const a = animations[0];
    // Hand-computed: each pair is all of C then one square of D.
    assert.equal(a.text, ("4':4{<:4:4:6}:3:3" + "5").repeat(10));
    assert.equal(a.steps.length, 20, "ten C chunks and ten D chunks");
    // Hand-listed: C, D, C, D, ... for ten pairs, with the actual texts.
    const expected: [string, string][] = [];
    for (let k = 0; k < 10; k++) {
      expected.push(["4':4{<:4:4:6}:3:3", "C"]);
      expected.push(["5", "D"]);
    }
    assert.deepEqual(a.steps.map((st) => [st.text, st.from]), expected);
  });

  it("the steps cover exactly the program the instruction splices in", () => {
    const cases: [Record<number, string>, string][] = [
      [{ 0: "4" }, "+4A"],
      [{ 0: "4o5b" }, "+3A"],
      [{ 0: "4", 1: "3" }, "fAB +2B"],
      [{ 0: "5p5p5p5p", 1: "4o" }, "mAB"],
      [{ 0: "4:4" }, "+2A"],
      [{ 0: ":4" }, "+3A"],
      [{ 0: "4" }, "44+4A2"],
      [{ 0: "" }, "+4A"],
      [{ 0: "4", 1: "5p5p" }, "mAB"],
      [{ 0: "4" }, "+3[4o5b]"],
      [{ 0: "4" }, "+1A"],
      [{ 0: "4", 1: "5p" }, "mAB+2B"],
      [{ 0: "{4o5b}" }, "+2A"],
      [{ 0: "5p{4o5b}6b" }, "+2A"],
      [{ 0: "5p{4o5b}", 1: "{3r}6b" }, "mAB"],
      [{ 0: "5p{6b}7o", 1: "4:4" }, "mAB"],
      [{ 0: "5p{6b7o}8i", 1: "4:4" }, "mAB"],
      [{ 0: "5p{6b{7o8l}}9p", 1: "4:4" }, "mAB"],
      [{ 0: "5p{6b}", 1: "4:{3g4i}" }, "mAB"],
      [{ 0: "5p{>6b}>r4", 1: "08" }, "mAB"],
      [{ 0: "5p{6b}7o", 1: "3r3g3b" }, "mAB"],
      // A branch opened inside the secondary: the animation must splice the
      // same repaired text the runtime does.
      [{ 0: "5p{6b}", 1: "4{5}" }, "mAB"],
      [{ 0: "5p{6b}", 1: "4{56}" }, "mAB"],
      [{ 0: "4o5b" }, "+4A"],
    ];
    for (const [banks, script] of cases) {
      setBanks(banks);
      const plainSet = new PolygonSet(G);
      const plain = execute(defaultCurrent(G), script, plainSet);

      setBanks(banks);
      const res = execute(defaultCurrent(G), script, new PolygonSet(G), {
        animate: true,
      });
      const anims = res.animations!;

      for (const a of anims) {
        // The steps add up, character for character, to the spliced text
        // (a "+" step is one whole copy; an "m" step is one chunk).
        assert.ok(a.steps.length > 0, "every expansion has at least one step");
        assert.equal(charLength(a.steps), a.text.length, script);
        assert.equal(a.steps.map((s) => s.text).join(""), a.text, script);
        if (script.startsWith("+")) {
          assert.equal(a.steps.length, Number(script[1]), "one step per copy");
        }
        // `program` holds the instruction as written, at `at`/`width`, even
        // when another splice ran before it (the case with a trailing "+").
        assert.equal(
          a.program.slice(a.at, a.at + a.width),
          script.slice(a.at, a.at + a.width),
        );
        assert.match(a.program.slice(a.at, a.at + a.width), /^[+m]/, script);
      }

      // The finished animation is a valid script with the same effect. The
      // UI splices the same steps, so the steps must reassemble the very
      // text the instruction splices in.
      const rebuilt = frameProgram(anims, anims.map((a) => a.steps.length));
      setBanks(banks);
      const rebuiltSet = new PolygonSet(G);
      let rebuiltRes;
      try {
        rebuiltRes = execute(defaultCurrent(G), rebuilt, rebuiltSet);
      } catch (e) {
        throw new Error(`rebuilt "${rebuilt}" for ${script}: ${(e as Error).message}`);
      }
      assert.deepEqual(rebuiltRes.history, plain.history, `history for ${script}`);
      assert.equal(rebuiltSet.size, plainSet.size, `set size for ${script}`);
      assert.equal(rebuiltRes.updates.length, plain.updates.length, `updates for ${script}`);
    }
  });

  it("every partial frame runs and grows the history towards the end", () => {
    setBanks({ 0: "5p5p5p", 1: "4o" });
    const { animations } = execute(defaultCurrent(G), "3mAB+3A", new PolygonSet(G), {
      animate: true,
    });
    assert.ok(animations);
    assert.equal(animations.length, 2);
    // First expansion ("mAB") animated to the end, second ("+3A") not yet.
    setBanks({ 0: "5p5p5p", 1: "4o" });
    const mixOnly = execute(defaultCurrent(G), "3mAB", new PolygonSet(G));
    let prev = 0;
    for (let k = 1; k <= animations[0].steps.length; k++) {
      const partial = frameProgram(animations, [k, 0]);
      setBanks({ 0: "5p5p5p", 1: "4o" });
      const r = execute(defaultCurrent(G), partial, new PolygonSet(G));
      assert.ok(
        mixOnly.history.slice(0, r.history.length) === r.history,
        `frame "${partial}" history "${r.history}" should extend "${mixOnly.history}"`,
      );
      assert.ok(r.history.length > prev, "history grows each frame");
      prev = r.history.length;
    }
    // The second expansion shown one step at a time after the first is done.
    setBanks({ 0: "5p5p5p", 1: "4o" });
    const all = execute(defaultCurrent(G), "3mAB+3A", new PolygonSet(G));
    prev = 0;
    for (let k = 1; k <= animations[1].steps.length; k++) {
      const partial = frameProgram(animations, [animations[0].steps.length, k]);
      setBanks({ 0: "5p5p5p", 1: "4o" });
      const r = execute(defaultCurrent(G), partial, new PolygonSet(G));
      assert.ok(
        all.history.slice(0, r.history.length) === r.history,
        `frame "${partial}" should extend "${all.history}"`,
      );
      assert.ok(r.history.length > prev, "history grows each frame");
      prev = r.history.length;
    }
  });
});
