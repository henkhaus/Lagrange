import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createGame, resolveRound, resolveBlocks, viewFor, greedyBot, greedyBlocks, playRound, distance,
  type GameState, type ShipType, type Block,
} from "../src/index.ts";

const twoFactions = [{ id: "red", name: "Red" }, { id: "blue", name: "Blue" }];
const bots = { orders: greedyBot, blocks: greedyBlocks };

function playOut(seed: number): GameState {
  let s = createGame({ seed, factions: twoFactions });
  while (!s.winner) s = playRound(s, { red: bots, blue: bots });
  return s;
}

/**
 * Battle lab: blue owns a system with `defenders`; red `attackers` are already
 * there. Returns the state paused for blocks (or finished if no defenders).
 */
function lab(attackers: ShipType[], defenders: ShipType[], shields = 6) {
  const g = createGame({ seed: 1, factions: twoFactions });
  g.ships = {};
  const sys = Object.values(g.systems).find((s) => s.owner === "blue")!;
  sys.shields = shields;
  sys.maxShields = Math.max(shields, sys.maxShields);
  const add = (owner: string, type: ShipType, id: string) =>
    (g.ships[id] = { id, type, owner, at: sys.id, transit: null });
  attackers.forEach((t, i) => add("red", t, `a${i}`));
  defenders.forEach((t, i) => add("blue", t, `d${i}`));
  // Red keeps a ship at home so it is not eliminated.
  const home = Object.values(g.systems).find((s) => s.owner === "red")!;
  g.ships.home = { id: "home", type: "frigate", owner: "red", at: home.id, transit: null };
  return { state: resolveRound(g, {}), sys: sys.id };
}

const fight = (attackers: ShipType[], defenders: ShipType[], blocks: Block[], shields = 6) => {
  const { state, sys } = lab(attackers, defenders, shields);
  const after = state.phase === "blocks" ? resolveBlocks(state, { blue: blocks }) : state;
  return { after, sys: after.systems[sys], alive: (id: string) => id in after.ships };
};

test("same seed produces the same universe", () => {
  assert.deepEqual(createGame({ seed: 42, factions: twoFactions }), createGame({ seed: 42, factions: twoFactions }));
});

test("systems respect minimum spacing", () => {
  const sys = Object.values(createGame({ seed: 7, factions: twoFactions, minSpacing: 3 }).systems);
  for (let i = 0; i < sys.length; i++)
    for (let j = i + 1; j < sys.length; j++) assert.ok(distance(sys[i].pos, sys[j].pos) >= 3);
});

test("every faction starts with a fleet", () => {
  const g = createGame({ seed: 1, factions: [...twoFactions, { id: "green", name: "Green" }] });
  assert.equal(new Set(Object.values(g.ships).map((s) => s.owner)).size, 3);
});

test("round pauses for blocks only when the defender has ships", () => {
  assert.equal(lab(["frigate"], ["frigate"]).state.phase, "blocks");
  assert.equal(lab(["frigate"], []).state.phase, "orders");
});

test("blocked trade: frigate blocks frigate, both die, shields untouched", () => {
  const { sys, alive } = fight(["frigate"], ["frigate"], [{ blocker: "d0", attacker: "a0" }]);
  assert.ok(!alive("a0") && !alive("d0"));
  assert.equal(sys.shields, 6);
});

test("unblocked attackers hit shields and capture at zero", () => {
  const { sys } = fight(["cruiser", "frigate"], ["frigate"], [], 5);
  assert.equal(sys.owner, "red");
});

test("first strike kills a deathtouch attacker before it hits", () => {
  const { alive } = fight(["torpedo"], ["interceptor"], [{ blocker: "d0", attacker: "a0" }]);
  assert.ok(!alive("a0"));
  assert.ok(alive("d0"));
});

test("deathtouch kills a dreadnought", () => {
  const { alive } = fight(["dreadnought"], ["torpedo"], [{ blocker: "d0", attacker: "a0" }]);
  assert.ok(!alive("a0") && !alive("d0"));
});

test("trample carries excess damage into shields", () => {
  const { sys, alive } = fight(["dreadnought"], ["frigate"], [{ blocker: "d0", attacker: "a0" }], 8);
  assert.ok(!alive("d0"));
  assert.equal(sys.shields, 5);
});

test("double block kills a cruiser", () => {
  const { alive } = fight(["cruiser"], ["frigate", "frigate"], [
    { blocker: "d0", attacker: "a0" }, { blocker: "d1", attacker: "a0" },
  ]);
  assert.ok(!alive("a0"));
  assert.equal([alive("d0"), alive("d1")].filter(Boolean).length, 1);
});

test("invalid blocks are rejected and ignored", () => {
  const { after } = fight(["frigate"], ["frigate"], [{ blocker: "a0", attacker: "a0" }]);
  assert.ok(after.events.some((e) => e.kind === "rejected"));
});

test("builds respect the industry budget", () => {
  const g = createGame({ seed: 3, factions: twoFactions });
  const home = Object.values(g.systems).find((s) => s.owner === "red")!;
  const next = resolveRound(g, { red: [
    { type: "build", at: home.id, ship: "frigate" },
    { type: "build", at: home.id, ship: "cruiser" },
  ] });
  assert.equal(next.events.filter((e) => e.kind === "rejected").length, 1);
  assert.equal(Object.values(next.ships).filter((s) => s.owner === "red").length, 6);
});

test("moves reject foreign ships and same-system moves", () => {
  const g = createGame({ seed: 3, factions: twoFactions });
  const blue = Object.values(g.ships).find((s) => s.owner === "blue")!;
  const next = resolveRound(g, {
    red: [{ type: "move", ships: [blue.id], to: "s0" }],
    blue: [{ type: "move", ships: [blue.id], to: blue.at! }],
  });
  assert.equal(next.events.filter((e) => e.kind === "rejected").length, 2);
});

test("resolveRound does not mutate its input", () => {
  const g = createGame({ seed: 9, factions: twoFactions });
  const snapshot = structuredClone(g);
  playRound(g, { red: bots, blue: bots });
  assert.deepEqual(g, snapshot);
});

test("fog of war hides distant ownership", () => {
  const g = createGame({ seed: 11, factions: twoFactions, diameter: 40, systemCount: 20 });
  assert.ok(viewFor(g, "red").systems.some((s) => !s.visible && s.owner === "unknown"));
});

test("bot games terminate with a winner and replay identically", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const a = playOut(seed);
    assert.ok(a.winner);
    assert.deepEqual(playOut(seed), a);
  }
});
