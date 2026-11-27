// Game sessions for agent and human players. This layer owns persistence and
// translates friendly references ("Vega", "frigate") into engine ids. It never
// touches rules: every state change goes through resolveRound/resolveBlocks.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  createGame, resolveRound, resolveBlocks, viewFor, greedyBot, greedyBlocks, score, distance,
  SHIPS, SHIP_TYPES, describeShip,
  type GameState, type Order, type RoundOrders, type RoundBlocks, type Block, type FactionView, type ShipType,
} from "../../engine/src/index.ts";

export interface GameRecord {
  id: string;
  you: string;
  bots: string[];
  state: GameState;
  /** Every round's orders and blocks, so any game can be replayed from its seed. */
  history: { orders: RoundOrders; blocks?: RoundBlocks }[];
}

/** Orders as a player writes them: names instead of engine ids. */
export type PlayerOrder =
  | { action: "move"; from: string; to: string; ships?: string[] }
  | { action: "build"; at: string; ship: string };

export class GameStore {
  private readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
  }

  private path(id: string) {
    if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Invalid game id "${id}"`);
    return join(this.dir, `${id}.json`);
  }

  load(id: string): GameRecord {
    const p = this.path(id);
    if (!existsSync(p)) throw new Error(`No game "${id}". Use list_games or new_game.`);
    return JSON.parse(readFileSync(p, "utf8"));
  }

  save(rec: GameRecord) {
    writeFileSync(this.path(rec.id), JSON.stringify(rec));
  }

  list() {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.load(f.slice(0, -5)))
      .map((r) => ({ id: r.id, round: r.state.round, phase: r.state.phase, winner: r.state.winner }));
  }

  newGame(opts: { seed?: number; maxRounds?: number; id?: string }): GameRecord {
    const seed = opts.seed ?? Math.floor(Math.random() * 2 ** 31);
    const id = opts.id ?? `game-${seed}`;
    if (existsSync(this.path(id))) throw new Error(`Game "${id}" already exists`);
    const state = createGame({
      seed,
      maxRounds: opts.maxRounds,
      factions: [{ id: "you", name: "Concord" }, { id: "rival", name: "Hegemony" }],
    });
    const rec: GameRecord = { id, you: "you", bots: ["rival"], state, history: [] };
    this.save(rec);
    return rec;
  }

  submit(id: string, orders: PlayerOrder[]): { rec: GameRecord; rejected: string[] } {
    const rec = this.load(id);
    if (rec.state.winner) throw new Error("This game is over. Start a new one with new_game.");
    if (rec.state.phase === "blocks") throw new Error("A battle is waiting for your blocks. Call declare_blocks first.");
    const view = viewFor(rec.state, rec.you);
    const rejected: string[] = [];
    const engineOrders: Order[] = [];
    for (const o of orders) {
      try { engineOrders.push(toEngineOrder(view, o)); }
      catch (e) { rejected.push(`${describeOrder(o)}: ${(e as Error).message}`); }
    }
    const round: RoundOrders = { [rec.you]: engineOrders };
    for (const bot of rec.bots) round[bot] = greedyBot(viewFor(rec.state, bot));
    rec.state = resolveRound(rec.state, round);
    rec.history.push({ orders: round });
    // Pause for the player only if they have a block decision to make.
    if (rec.state.phase === "blocks" && !viewFor(rec.state, rec.you).blocksNeeded.length) finishBlocks(rec, []);
    this.save(rec);
    return { rec, rejected };
  }

  declareBlocks(id: string, blocks: Block[]): GameRecord {
    const rec = this.load(id);
    if (rec.state.phase !== "blocks") throw new Error("No battle is waiting for blocks. Use submit_orders.");
    finishBlocks(rec, blocks.map((b) => ({ blocker: b.blocker.toUpperCase(), attacker: b.attacker.toUpperCase() })));
    this.save(rec);
    return rec;
  }
}

function finishBlocks(rec: GameRecord, yours: Block[]) {
  const blocks: RoundBlocks = { [rec.you]: yours };
  for (const bot of rec.bots) blocks[bot] = greedyBlocks(viewFor(rec.state, bot));
  rec.state = resolveBlocks(rec.state, blocks);
  rec.history[rec.history.length - 1].blocks = blocks;
}

export function findSystem(view: FactionView, ref: string) {
  const key = ref.trim().toLowerCase();
  const sys = view.systems.find((s) => s.id === key || s.name.toLowerCase() === key);
  if (!sys) throw new Error(`Unknown system "${ref}"`);
  return sys;
}

function asShipType(ref: string): ShipType | null {
  const key = ref.trim().toLowerCase().replace(/s$/, "");
  return (SHIP_TYPES as string[]).includes(key) ? (key as ShipType) : null;
}

function toEngineOrder(view: FactionView, o: PlayerOrder): Order {
  if (o.action === "build") {
    const ship = asShipType(o.ship);
    if (!ship) throw new Error(`Unknown ship type "${o.ship}". Types: ${SHIP_TYPES.join(", ")}`);
    return { type: "build", at: findSystem(view, o.at).id, ship };
  }
  const from = findSystem(view, o.from);
  const to = findSystem(view, o.to);
  const docked = view.yourShips.filter((s) => s.at === from.id);
  if (!docked.length) throw new Error(`You have no ships docked at ${from.name}`);
  if (!o.ships?.length) return { type: "move", ships: docked.map((s) => s.id), to: to.id };
  const pool = [...docked];
  const picked: string[] = [];
  for (const ref of o.ships) {
    const type = asShipType(ref);
    const i = pool.findIndex((s) => (type ? s.type === type : s.id === ref.trim().toUpperCase()));
    if (i === -1) throw new Error(`No ${ref} available at ${from.name}`);
    picked.push(pool.splice(i, 1)[0].id);
  }
  return { type: "move", ships: picked, to: to.id };
}

function describeOrder(o: PlayerOrder) {
  return o.action === "build" ? `build ${o.ship} at ${o.at}` : `move ${o.from} -> ${o.to}`;
}

const stat = (type: ShipType) => {
  const s = SHIPS[type];
  return `${s.power}/${s.toughness}${s.keywords.length ? " " + s.keywords.join(" ").replace(/_/g, " ") : ""}`;
};

/** Compact, readable view for an LLM or a human. */
export function renderView(rec: GameRecord): string {
  const { state } = rec;
  const v = viewFor(state, rec.you);
  const name = (id: string) => v.systems.find((s) => s.id === id)?.name ?? id;
  const mine = v.systems.filter((s) => s.owner === rec.you);
  const nearest = (p: { x: number; y: number; z: number }) => Math.min(...mine.map((m) => distance(m.pos, p)));
  const shipList = (ships: { id: string; type: ShipType }[]) =>
    ships.length ? ships.map((s) => `${s.id} ${s.type} ${stat(s.type)}`).join(", ") : "none";
  const lines: string[] = [];

  lines.push(`Game ${rec.id}, round ${v.round} of ${v.maxRounds}. You command the Concord against the Hegemony (the Rival).`);
  lines.push(`Score: you ${score(state, rec.you)}, rival ${score(state, rec.bots[0])}.`);
  if (v.winner) lines.push(`GAME OVER. Winner: ${v.winner === rec.you ? "you" : "Rival"}.`);
  lines.push(`Industry to spend this round: ${v.budget}. Supply: ${v.supply.fielded}/${v.supply.cap} ships.`);

  if (v.blocksNeeded.length) {
    lines.push("", "*** BATTLE: declare blocks with declare_blocks ***");
    for (const b of v.blocksNeeded) {
      const sys = v.systems.find((s) => s.id === b.system)!;
      lines.push(`${sys.name} (shields ${sys.shields}/${sys.maxShields}) is attacked by: ${shipList(b.attackers)}`);
      lines.push(`  Your available blockers: ${shipList(b.blockers.map((id) => v.yourShips.find((s) => s.id === id)!))}`);
    }
  }

  lines.push("", "Your systems:");
  for (const s of mine) {
    const ships = v.yourShips.filter((x) => x.at === s.id);
    const enemy = v.visibleEnemyShips.filter((e) => e.at === s.id);
    lines.push(`  ${s.name}: industry ${s.industry}, shields ${s.shields}/${s.maxShields}. Ships: ${shipList(ships)}` +
      (enemy.length ? `. UNDER SIEGE by ${shipList(enemy)}` : ""));
  }
  const away = v.yourShips.filter((s) => s.at && !mine.some((m) => m.id === s.at));
  if (away.length) {
    lines.push("", "Your ships at other systems (attacking each round):");
    for (const at of [...new Set(away.map((s) => s.at!))])
      lines.push(`  ${name(at)}: ${shipList(away.filter((s) => s.at === at))}`);
  }
  const moving = v.yourShips.filter((s) => !s.at);
  if (moving.length) {
    lines.push("", "Your ships in transit:");
    for (const to of [...new Set(moving.map((s) => s.to!))]) {
      const group = moving.filter((s) => s.to === to);
      lines.push(`  -> ${name(to)} (${group[0].remaining} units to go): ${shipList(group)}`);
    }
  }

  lines.push("", "Other systems (distance from your nearest system):");
  const others = v.systems
    .filter((s) => s.owner !== rec.you)
    .map((s) => ({ s, d: mine.length ? nearest(s.pos) : 0 }))
    .sort((a, b) => a.d - b.d);
  for (const { s, d } of others) {
    const owner = !s.visible ? "unseen" : s.owner === null ? "neutral" : "RIVAL";
    const shields = s.visible ? `, shields ${s.shields}/${s.maxShields}` : "";
    const enemy = v.visibleEnemyShips.filter((e) => e.at === s.id);
    lines.push(`  ${s.name}: ${owner}, industry ${s.industry}${shields}, ${d.toFixed(1)} away` +
      (enemy.length ? `. Rival ships: ${shipList(enemy)}` : ""));
  }

  if (v.recentEvents.length) {
    lines.push("", "Recent events:");
    for (const e of v.recentEvents) lines.push(`  ${e}`);
  }
  return lines.join("\n");
}

export const RULES = `Lagrange rules (engine v0.2)

Goal: eliminate the Rival, or have the higher score at the round limit.
Score = 100 per system + 20 per point of industry + build cost of your fleet.

SHIPS (power/toughness, cost, speed)
${SHIP_TYPES.map((t) => `  ${describeShip(t).padEnd(34)} cost ${SHIPS[t].cost}, speed ${SHIPS[t].speed}`).join("\n")}
Keywords:
  first strike: deals its combat damage before ships without first strike.
  deathtouch: any damage it deals destroys the target.
  trample: damage beyond what is lethal to its blockers hits the shields.

EACH ROUND
  1. Orders, submitted simultaneously by you and the Rival:
     move: send docked ships from one system to another. A group travels at its
           slowest ship's speed. Ships in transit cannot be redirected.
     build: spend industry (the total of your systems' industry, use it or lose it)
           on new ships at one of your systems. They appear at the end of the round.
           Supply cap: 6 + 3 per system you own.
  2. Ships travel. Ships at a system you do not own attack it, every round they stay.
  3. Combat. If you defend a system with ships there, the round pauses and you
     declare blocks: each of your ships may block one attacker; several may block
     the same attacker. Blocked pairs trade damage. Unblocked attackers hit the
     system's shields. Attackers damage blockers in the order you listed them.
     Damage clears after combat.
  4. A system at 0 shields with attackers still present is captured, with shields
     reset to half. Systems not attacked regain 1 shield per round.
  5. Builds arrive.

Shields: owned systems 2 + 2 x industry, neutral systems 2 x industry.
Fog of war: you see within 6 units of your systems and docked ships.
Ship ids (like F3 or C12) identify ships for moves and blocks. In moves you may
also name a type ("cruiser") to send one of that type; omit ships to send all.`;
