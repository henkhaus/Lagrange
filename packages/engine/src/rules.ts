import { roundRng, type Rng } from "./rng.ts";
import { distance } from "./universe.ts";
import type { FactionId, Fleet, GameEvent, GameState, RoundOrders } from "./types.ts";

/**
 * Resolve one round. All factions' orders are applied simultaneously, so turn
 * order never gives anyone an advantage (this replaces the old per-player
 * turn counter and its round-sync bug).
 */
export function resolveRound(prev: GameState, orders: RoundOrders): GameState {
  if (prev.winner) return prev;
  const state: GameState = structuredClone(prev);
  state.round += 1;
  const rng = roundRng(state.seed, state.round);
  const log = (kind: GameEvent["kind"], text: string, visibleTo: FactionId[] = []) =>
    state.events.push({ round: state.round, kind, text, visibleTo });

  applyOrders(state, orders, log);
  advanceTransit(state, log);
  mergeFleets(state);
  resolveBattles(state, rng, log);
  captureSystems(state, log);
  produce(state);
  checkElimination(state, log);
  return state;
}

type Log = (kind: GameEvent["kind"], text: string, visibleTo?: FactionId[]) => void;

function applyOrders(state: GameState, orders: RoundOrders, log: Log) {
  // Sort faction ids so resolution is deterministic regardless of input order.
  for (const factionId of Object.keys(orders).sort()) {
    const faction = state.factions[factionId];
    if (!faction || faction.eliminated) continue;
    for (const order of orders[factionId]) {
      const fleet = state.fleets[order.fleet];
      const reject = (why: string) => log("rejected", `${order.type} ${order.fleet}: ${why}`, [factionId]);
      if (!fleet || fleet.owner !== factionId) { reject("not your fleet"); continue; }
      if (order.type === "hold") continue;
      if (!fleet.at) { reject("fleet is in transit"); continue; }
      const dest = state.systems[order.to];
      if (!dest) { reject("unknown system"); continue; }
      if (dest.id === fleet.at) { reject("already there"); continue; }
      const ships = order.ships ?? fleet.ships;
      if (!Number.isInteger(ships) || ships < 1 || ships > fleet.ships) { reject("bad ship count"); continue; }

      let mover: Fleet = fleet;
      if (ships < fleet.ships) {
        fleet.ships -= ships;
        mover = { id: `f${state.nextFleetSeq++}`, owner: factionId, ships, at: fleet.at, transit: null };
        state.fleets[mover.id] = mover;
      }
      const dist = distance(state.systems[fleet.at].pos, dest.pos);
      mover.transit = { from: fleet.at, to: dest.id, remaining: dist };
      mover.at = null;
    }
  }
}

function advanceTransit(state: GameState, log: Log) {
  for (const fleet of Object.values(state.fleets)) {
    if (!fleet.transit) continue;
    fleet.transit.remaining -= state.factions[fleet.owner].speed;
    if (fleet.transit.remaining <= 0) {
      fleet.at = fleet.transit.to;
      fleet.transit = null;
      log("arrived", `${fleet.ships} ships arrived at ${state.systems[fleet.at].name}`, [fleet.owner]);
    }
  }
}

function fleetsAt(state: GameState, systemId: string): Fleet[] {
  return Object.values(state.fleets).filter((f) => f.at === systemId);
}

function mergeFleets(state: GameState) {
  for (const sysId of Object.keys(state.systems)) {
    const byOwner = new Map<string, Fleet>();
    for (const f of fleetsAt(state, sysId)) {
      const keep = byOwner.get(f.owner);
      if (keep) {
        keep.ships += f.ships;
        delete state.fleets[f.id];
      } else byOwner.set(f.owner, f);
    }
  }
}

function resolveBattles(state: GameState, rng: Rng, log: Log) {
  for (const sys of Object.values(state.systems)) {
    let sides = fleetsAt(state, sys.id);
    if (sides.length < 2) continue;
    const parties = sides.map((f) => f.owner);
    const before = sides.map((f) => `${state.factions[f.owner].name} ${f.ships}`).join(" vs ");
    // Attrition volleys: each side loses ships proportional to enemy strength.
    while (sides.length > 1) {
      const total = sides.reduce((n, f) => n + f.ships, 0);
      const losses = sides.map((f) => {
        const enemy = total - f.ships;
        return Math.max(1, Math.round(enemy * 0.25 * (0.75 + rng.next() * 0.5)));
      });
      sides.forEach((f, i) => (f.ships -= losses[i]));
      for (const f of sides) if (f.ships <= 0) delete state.fleets[f.id];
      sides = sides.filter((f) => f.ships > 0);
    }
    const victor = sides[0];
    const result = victor ? `${state.factions[victor.owner].name} holds with ${victor.ships}` : "mutual destruction";
    log("battle", `Battle at ${sys.name}: ${before}. ${result}.`, parties);
  }
}

function captureSystems(state: GameState, log: Log) {
  for (const sys of Object.values(state.systems)) {
    const here = fleetsAt(state, sys.id);
    if (here.length !== 1 || here[0].owner === sys.owner) continue;
    const prevOwner = sys.owner;
    sys.owner = here[0].owner;
    log("captured", `${state.factions[sys.owner].name} captured ${sys.name}`,
      prevOwner ? [sys.owner, prevOwner] : [sys.owner]);
  }
}

function produce(state: GameState) {
  for (const sys of Object.values(state.systems)) {
    if (!sys.owner) continue;
    const garrison = fleetsAt(state, sys.id).find((f) => f.owner === sys.owner);
    if (garrison) garrison.ships += sys.industry;
    else {
      const id = `f${state.nextFleetSeq++}`;
      state.fleets[id] = { id, owner: sys.owner, ships: sys.industry, at: sys.id, transit: null };
    }
  }
}

function checkElimination(state: GameState, log: Log) {
  for (const faction of Object.values(state.factions)) {
    if (faction.eliminated) continue;
    const hasSystem = Object.values(state.systems).some((s) => s.owner === faction.id);
    const hasFleet = Object.values(state.fleets).some((f) => f.owner === faction.id);
    if (!hasSystem && !hasFleet) {
      faction.eliminated = true;
      log("eliminated", `${faction.name} has been eliminated`);
    }
  }
  const alive = Object.values(state.factions).filter((f) => !f.eliminated);
  if (alive.length === 1) state.winner = alive[0].id;
  else if (state.round >= state.maxRounds) {
    const ranked = alive
      .map((f) => ({ id: f.id, score: score(state, f.id) }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    state.winner = ranked[0].id;
    log("eliminated", `Round limit reached. ${state.factions[ranked[0].id].name} wins on score ${ranked[0].score}`);
  }
}

/** Systems weigh most; ships break ties between equal territory. */
export function score(state: GameState, factionId: FactionId): number {
  const systems = Object.values(state.systems).filter((s) => s.owner === factionId);
  const industry = systems.reduce((n, s) => n + s.industry, 0);
  const ships = Object.values(state.fleets).filter((f) => f.owner === factionId).reduce((n, f) => n + f.ships, 0);
  return systems.length * 100 + industry * 20 + ships;
}
