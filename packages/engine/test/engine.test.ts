import { test } from "node:test";
import assert from "node:assert/strict";
import { createGame, resolveRound, viewFor, greedyBot, distance, type GameState, type RoundOrders } from "../src/index.ts";

const twoFactions = [{ id: "red", name: "Red" }, { id: "blue", name: "Blue" }];

function playOut(seed: number, maxRounds = 300): GameState {
  let s = createGame({ seed, factions: twoFactions });
  while (!s.winner && s.round < maxRounds) {
    const orders: RoundOrders = {};
    for (const id of Object.keys(s.factions)) orders[id] = greedyBot(viewFor(s, id));
    s = resolveRound(s, orders);
  }
  return s;
}

test("same seed produces the same universe", () => {
  const a = createGame({ seed: 42, factions: twoFactions });
  const b = createGame({ seed: 42, factions: twoFactions });
  assert.deepEqual(a, b);
});

test("systems respect minimum spacing", () => {
  const g = createGame({ seed: 7, factions: twoFactions, minSpacing: 3 });
  const sys = Object.values(g.systems);
  for (let i = 0; i < sys.length; i++)
    for (let j = i + 1; j < sys.length; j++)
      assert.ok(distance(sys[i].pos, sys[j].pos) >= 3);
});

test("every faction's pieces are tracked (old Actors-list bug)", () => {
  const g = createGame({ seed: 1, factions: [...twoFactions, { id: "green", name: "Green" }] });
  const owners = new Set(Object.values(g.fleets).map((f) => f.owner));
  assert.equal(owners.size, 3);
});

test("rejects orders for other factions' fleets and same-system moves", () => {
  const g = createGame({ seed: 3, factions: twoFactions });
  const blueFleet = Object.values(g.fleets).find((f) => f.owner === "blue")!;
  const next = resolveRound(g, {
    red: [{ type: "move", fleet: blueFleet.id, to: "s0" }],
    blue: [{ type: "move", fleet: blueFleet.id, to: blueFleet.at! }],
  });
  assert.equal(next.events.filter((e) => e.kind === "rejected").length, 2);
});

test("moving to your own location does not crash (old divide-by-zero)", () => {
  const g = createGame({ seed: 5, factions: twoFactions });
  const f = Object.values(g.fleets)[0];
  assert.doesNotThrow(() => resolveRound(g, { [f.owner]: [{ type: "move", fleet: f.id, to: f.at! }] }));
});

test("resolveRound does not mutate its input", () => {
  const g = createGame({ seed: 9, factions: twoFactions });
  const snapshot = structuredClone(g);
  resolveRound(g, { red: greedyBot(viewFor(g, "red")), blue: greedyBot(viewFor(g, "blue")) });
  assert.deepEqual(g, snapshot);
});

test("fog of war hides distant ownership", () => {
  const g = createGame({ seed: 11, factions: twoFactions, diameter: 40, systemCount: 20 });
  const v = viewFor(g, "red");
  assert.ok(v.systems.some((s) => !s.visible && s.owner === "unknown"));
});

test("bot games terminate with a winner and replay identically", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const a = playOut(seed);
    assert.ok(a.winner, `seed ${seed} had no winner by round ${a.round}`);
    assert.deepEqual(playOut(seed), a);
  }
});
