import { ID_PREFIX, SHIPS, supplyCap, maxShieldsFor, describeShip } from "./ships.ts";
import { distance } from "./universe.ts";
import type {
  Block, FactionId, GameEvent, GameState, PendingBattle, RoundBlocks, RoundOrders, Ship, ShipId,
} from "./types.ts";

type Log = (kind: GameEvent["kind"], text: string, visibleTo?: FactionId[]) => void;

function logger(state: GameState): Log {
  return (kind, text, visibleTo = []) => state.events.push({ round: state.round, kind, text, visibleTo });
}

/**
 * Phase 1 of a round. All factions' orders apply simultaneously, fleets move,
 * and battles are detected. If any defender has ships able to block, the round
 * pauses in the "blocks" phase and resolveBlocks must be called. Otherwise the
 * round finishes here.
 */
export function resolveRound(prev: GameState, orders: RoundOrders): GameState {
  if (prev.winner) return prev;
  if (prev.phase !== "orders") throw new Error("Round is waiting for blocks; call resolveBlocks");
  const state: GameState = structuredClone(prev);
  state.round += 1;
  const log = logger(state);

  applyOrders(state, orders, log);
  advanceTransit(state, log);
  state.pendingBattles = detectBattles(state);

  if (state.pendingBattles.some((b) => b.blockers.length > 0)) {
    state.phase = "blocks";
    for (const b of state.pendingBattles) {
      const attackers = b.attackers.map((id) => state.ships[id]);
      const parties = [...new Set([...(b.defender ? [b.defender] : []), ...attackers.map((s) => s.owner)])];
      log("battle", `${state.systems[b.system].name} is under attack by ${summarize(attackers)}`, parties);
    }
    return state;
  }
  finishRound(state, {}, log);
  return state;
}

/** Phase 2: defenders' blocks are in; fight, capture, build, and score. */
export function resolveBlocks(prev: GameState, blocks: RoundBlocks): GameState {
  if (prev.phase !== "blocks") throw new Error("No battle is waiting for blocks");
  const state: GameState = structuredClone(prev);
  finishRound(state, blocks, logger(state));
  return state;
}

function finishRound(state: GameState, blocks: RoundBlocks, log: Log) {
  const fought = new Set<string>();
  for (const battle of state.pendingBattles) {
    fight(state, battle, validBlocks(state, battle, blocks[battle.defender ?? ""] ?? [], log), log);
    fought.add(battle.system);
  }
  for (const sys of Object.values(state.systems))
    if (!fought.has(sys.id)) sys.shields = Math.min(sys.maxShields, sys.shields + 1);
  build(state, log);
  checkEnd(state, log);
  state.pendingBattles = [];
  state.pendingBuilds = [];
  state.phase = "orders";
}

// ---------------------------------------------------------------- orders

function shipsOf(state: GameState, faction: FactionId): Ship[] {
  return Object.values(state.ships).filter((s) => s.owner === faction);
}

function ownedSystems(state: GameState, faction: FactionId) {
  return Object.values(state.systems).filter((s) => s.owner === faction);
}

export function buildBudget(state: GameState, faction: FactionId): number {
  return ownedSystems(state, faction).reduce((n, s) => n + s.industry, 0);
}

function applyOrders(state: GameState, orders: RoundOrders, log: Log) {
  for (const factionId of Object.keys(orders).sort()) {
    const faction = state.factions[factionId];
    if (!faction || faction.eliminated) continue;
    let budget = buildBudget(state, factionId);
    let fielded = shipsOf(state, factionId).length;
    const cap = supplyCap(ownedSystems(state, factionId).length);
    const moved = new Set<ShipId>();

    for (const order of orders[factionId]) {
      const reject = (why: string) => log("rejected", `${order.type}: ${why}`, [factionId]);
      if (order.type === "build") {
        const stats = SHIPS[order.ship];
        const sys = state.systems[order.at];
        if (!stats) { reject(`unknown ship type "${order.ship}"`); continue; }
        if (!sys || sys.owner !== factionId) { reject("you can only build at your own systems"); continue; }
        if (stats.cost > budget) { reject(`${order.ship} costs ${stats.cost}, ${budget} industry left`); continue; }
        if (fielded >= cap) { reject(`supply cap of ${cap} ships reached`); continue; }
        budget -= stats.cost;
        fielded += 1;
        state.pendingBuilds.push({ owner: factionId, at: sys.id, type: order.ship });
        continue;
      }
      const group = order.ships.map((id) => state.ships[id]);
      const dest = state.systems[order.to];
      if (!group.length) { reject("no ships listed"); continue; }
      if (group.some((s) => !s || s.owner !== factionId)) { reject("not all of those ships are yours"); continue; }
      if (group.some((s) => moved.has(s.id))) { reject("a ship was given two move orders"); continue; }
      if (group.some((s) => !s.at)) { reject("ships in transit cannot be redirected"); continue; }
      if (new Set(group.map((s) => s.at)).size > 1) { reject("ships in one move must start at the same system"); continue; }
      if (!dest) { reject("unknown destination"); continue; }
      const from = group[0].at!;
      if (dest.id === from) { reject("ships are already there"); continue; }
      const speed = Math.min(...group.map((s) => SHIPS[s.type].speed));
      const remaining = distance(state.systems[from].pos, dest.pos);
      for (const s of group) {
        s.at = null;
        s.transit = { from, to: dest.id, remaining, speed };
        moved.add(s.id);
      }
    }
  }
}

function advanceTransit(state: GameState, log: Log) {
  const arrivals = new Map<string, Ship[]>();
  for (const ship of Object.values(state.ships)) {
    if (!ship.transit) continue;
    ship.transit.remaining -= ship.transit.speed;
    if (ship.transit.remaining > 0) continue;
    ship.at = ship.transit.to;
    ship.transit = null;
    const key = `${ship.owner}:${ship.at}`;
    arrivals.set(key, [...(arrivals.get(key) ?? []), ship]);
  }
  for (const group of arrivals.values())
    log("arrived", `${summarize(group)} arrived at ${state.systems[group[0].at!].name}`, [group[0].owner]);
}

function detectBattles(state: GameState): PendingBattle[] {
  const battles: PendingBattle[] = [];
  for (const sys of Object.values(state.systems)) {
    const here = Object.values(state.ships).filter((s) => s.at === sys.id);
    const attackers = here.filter((s) => s.owner !== sys.owner).map((s) => s.id).sort();
    if (!attackers.length) continue;
    const blockers = sys.owner ? here.filter((s) => s.owner === sys.owner).map((s) => s.id).sort() : [];
    battles.push({ system: sys.id, defender: sys.owner, attackers, blockers });
  }
  return battles;
}

// ---------------------------------------------------------------- combat

function validBlocks(state: GameState, battle: PendingBattle, blocks: Block[], log: Log): Block[] {
  const used = new Set<ShipId>();
  const ok: Block[] = [];
  for (const b of blocks) {
    const why = !battle.blockers.includes(b.blocker) ? `${b.blocker} cannot block here`
      : !battle.attackers.includes(b.attacker) ? `${b.attacker} is not attacking here`
      : used.has(b.blocker) ? `${b.blocker} is already blocking` : null;
    if (why) { if (battle.defender) log("rejected", `block: ${why}`, [battle.defender]); continue; }
    used.add(b.blocker);
    ok.push(b);
  }
  return ok;
}

/**
 * Magic-style combat. Blocked attackers and their blockers trade damage;
 * unblocked attackers hit the system's shields. First strike deals damage in
 * an earlier step, deathtouch makes any damage lethal, and trample carries
 * excess damage past blockers into the shields. Damage clears after combat.
 */
function fight(state: GameState, battle: PendingBattle, blocks: Block[], log: Log) {
  const sys = state.systems[battle.system];
  const ship = (id: ShipId) => state.ships[id];
  const stats = (id: ShipId) => SHIPS[ship(id).type];
  const damage = new Map<ShipId, number>();
  const deathtouched = new Set<ShipId>();
  const dead = (id: ShipId) => deathtouched.has(id) || (damage.get(id) ?? 0) >= stats(id).toughness;
  const hurt = (target: ShipId, amount: number, source: ShipId) => {
    if (amount <= 0) return;
    damage.set(target, (damage.get(target) ?? 0) + amount);
    if (stats(source).keywords.includes("deathtouch")) deathtouched.add(target);
  };
  const blockersOf = new Map<ShipId, ShipId[]>();
  for (const b of blocks) blockersOf.set(b.attacker, [...(blockersOf.get(b.attacker) ?? []), b.blocker]);

  const visible = [...new Set([...(battle.defender ? [battle.defender] : []), ...battle.attackers.map((id) => ship(id).owner)])];
  const shieldsBefore = sys.shields;
  const unblockedHits: string[] = [];
  const trampleHits: string[] = [];
  let shieldDamage = 0;

  for (const step of ["first_strike", "regular"] as const) {
    const acts = (id: ShipId) => !dead(id) && (stats(id).keywords.includes("first_strike") === (step === "first_strike"));
    const hits: (() => void)[] = []; // simultaneous within a step
    for (const a of battle.attackers) {
      if (!acts(a)) continue;
      const blockers = blockersOf.get(a);
      const st = stats(a);
      if (!blockers) {
        hits.push(() => { shieldDamage += st.power; });
        unblockedHits.push(`${label(state, a)} (${st.power})`);
        continue;
      }
      let left = st.power;
      for (const bl of blockers) {
        if (dead(bl) || left <= 0) continue;
        const lethal = st.keywords.includes("deathtouch") ? 1
          : Math.max(0, stats(bl).toughness - (damage.get(bl) ?? 0));
        const amount = Math.min(left, lethal);
        left -= amount;
        hits.push(() => hurt(bl, amount, a));
      }
      const living = blockers.filter((b) => !dead(b));
      if (left > 0 && st.keywords.includes("trample")) {
        const t = left;
        hits.push(() => { shieldDamage += t; });
        trampleHits.push(`${label(state, a)} carries ${t} past its blockers`);
      } else if (left > 0 && living.length) {
        const last = living[living.length - 1];
        const extra = left;
        hits.push(() => hurt(last, extra, a));
      }
    }
    for (const [a, blockers] of blockersOf) {
      for (const bl of blockers) {
        if (!acts(bl) || dead(a)) continue;
        hits.push(() => hurt(a, stats(bl).power, bl));
      }
    }
    hits.forEach((h) => h());
  }

  const blockLines = [...blockersOf].map(([a, blockers]) =>
    `${blockers.map((b) => label(state, b)).join(" + ")} ${blockers.length > 1 ? "block" : "blocks"} ${label(state, a)}`);
  const losses = [...battle.attackers, ...battle.blockers].filter(dead);
  const lossLabels = losses.map((id) => label(state, id));
  for (const id of losses) delete state.ships[id];

  sys.shields = Math.max(0, sys.shields - shieldDamage);
  const survivors = battle.attackers.filter((id) => state.ships[id]);

  let result = "";
  let captured: (() => void) | null = null;
  if (sys.shields === 0 && survivors.length) {
    const power = new Map<FactionId, number>();
    for (const id of survivors) power.set(state.ships[id].owner, (power.get(state.ships[id].owner) ?? 0) + SHIPS[state.ships[id].type].power);
    const winner = [...power.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
    const previous = sys.owner;
    sys.owner = winner;
    sys.maxShields = maxShieldsFor(sys.industry, true);
    sys.shields = Math.ceil(sys.maxShields / 2);
    result = `${state.factions[winner].name} captures ${sys.name}`;
    captured = () => log("captured", result, previous ? [winner, previous] : [winner]);
  }
  const defenderName = battle.defender ? state.factions[battle.defender].name : "neutral";
  const card = [`Battle at ${sys.name} (${defenderName} defends)`];
  if (blockLines.length) card.push(`  Blocks: ${blockLines.join("; ")}`);
  if (unblockedHits.length) card.push(`  Unblocked: ${unblockedHits.join(", ")}`);
  if (trampleHits.length) card.push(`  Trample: ${trampleHits.join("; ")}`);
  if (lossLabels.length) card.push(`  Destroyed: ${lossLabels.join(", ")}`);
  card.push(`  Shields: ${shieldsBefore} -> ${result ? 0 : sys.shields} of ${result ? maxShieldsFor(sys.industry, battle.defender !== null) : sys.maxShields}`);
  if (result) card.push(`  Result: ${result}`);
  log("battle", card.join("\n"), visible);
  captured?.();
}

// ---------------------------------------------------------------- end of round

function build(state: GameState, log: Log) {
  const built = new Map<FactionId, string[]>();
  for (const b of state.pendingBuilds) {
    const sys = state.systems[b.at];
    if (sys.owner !== b.owner) continue; // lost the system during combat
    if (shipsOf(state, b.owner).length >= supplyCap(ownedSystems(state, b.owner).length)) continue;
    const id = `${ID_PREFIX[b.type]}${state.nextShipSeq++}`;
    state.ships[id] = { id, type: b.type, owner: b.owner, at: b.at, transit: null };
    built.set(b.owner, [...(built.get(b.owner) ?? []), `${describeShip(b.type)} ${id} at ${sys.name}`]);
  }
  for (const [owner, list] of built) log("built", `Built ${list.join(", ")}`, [owner]);
}

function checkEnd(state: GameState, log: Log) {
  for (const faction of Object.values(state.factions)) {
    if (faction.eliminated) continue;
    if (!ownedSystems(state, faction.id).length && !shipsOf(state, faction.id).length) {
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
    log("game_over", `Round limit reached. ${state.factions[ranked[0].id].name} wins on score ${ranked[0].score}`);
  }
}

/** Systems weigh most, then industry, then the build value of the fleet. */
export function score(state: GameState, factionId: FactionId): number {
  const systems = ownedSystems(state, factionId);
  const industry = systems.reduce((n, s) => n + s.industry, 0);
  const fleet = shipsOf(state, factionId).reduce((n, s) => n + SHIPS[s.type].cost, 0);
  return systems.length * 100 + industry * 20 + fleet;
}

function label(state: GameState, id: ShipId): string {
  const s = state.ships[id];
  return `${state.factions[s.owner].name}'s ${s.type} ${id} ${SHIPS[s.type].power}/${SHIPS[s.type].toughness}`;
}

function summarize(ships: Ship[]): string {
  const counts = new Map<string, number>();
  for (const s of ships) counts.set(s.type, (counts.get(s.type) ?? 0) + 1);
  return [...counts].map(([t, n]) => `${n} ${t}${n > 1 ? "s" : ""}`).join(", ");
}
