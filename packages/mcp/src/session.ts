// Game sessions for agent and human players. This layer owns persistence and
// translates friendly references ("Vega") into engine ids. It never touches
// rules: every state change goes through resolveRound.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  createGame, resolveRound, viewFor, greedyBot, score, distance,
  type GameState, type Order, type RoundOrders, type FactionView,
} from "../../engine/src/index.ts";

export interface GameRecord {
  id: string;
  you: string;
  bots: string[];
  state: GameState;
  /** Every round's orders, so any game can be replayed from its seed. */
  history: RoundOrders[];
}

/** An order as a player writes it: system names or ids. */
export interface PlayerOrder {
  from: string;
  to: string;
  ships?: number;
}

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

  list(): { id: string; round: number; winner: string | null }[] {
    return readdirSync(this.dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.load(f.slice(0, -5)))
      .map((r) => ({ id: r.id, round: r.state.round, winner: r.state.winner }));
  }

  newGame(opts: { seed?: number; maxRounds?: number; id?: string }): GameRecord {
    const seed = opts.seed ?? (Math.floor(Math.random() * 2 ** 31));
    const id = opts.id ?? `game-${seed}`;
    if (existsSync(this.path(id))) throw new Error(`Game "${id}" already exists`);
    const state = createGame({
      seed,
      maxRounds: opts.maxRounds,
      factions: [{ id: "you", name: "You" }, { id: "rival", name: "Rival" }],
    });
    const rec: GameRecord = { id, you: "you", bots: ["rival"], state, history: [] };
    this.save(rec);
    return rec;
  }

  submit(id: string, orders: PlayerOrder[]): { rec: GameRecord; rejected: string[] } {
    const rec = this.load(id);
    if (rec.state.winner) throw new Error("This game is over. Start a new one with new_game.");
    const view = viewFor(rec.state, rec.you);
    const rejected: string[] = [];
    const engineOrders: Order[] = [];
    for (const o of orders) {
      try {
        engineOrders.push(toEngineOrder(view, o));
      } catch (e) {
        rejected.push(`${o.from} -> ${o.to}: ${(e as Error).message}`);
      }
    }
    const round: RoundOrders = { [rec.you]: engineOrders };
    for (const bot of rec.bots) round[bot] = greedyBot(viewFor(rec.state, bot));
    rec.state = resolveRound(rec.state, round);
    rec.history.push(round);
    this.save(rec);
    return { rec, rejected };
  }
}

export function findSystem(view: FactionView, ref: string) {
  const key = ref.trim().toLowerCase();
  const sys = view.systems.find((s) => s.id === key || s.name.toLowerCase() === key);
  if (!sys) throw new Error(`Unknown system "${ref}"`);
  return sys;
}

function toEngineOrder(view: FactionView, o: PlayerOrder): Order {
  const from = findSystem(view, o.from);
  const to = findSystem(view, o.to);
  const fleet = view.yourFleets.find((f) => f.at === from.id);
  if (!fleet) throw new Error(`You have no docked fleet at ${from.name}`);
  return { type: "move", fleet: fleet.id, to: to.id, ships: o.ships };
}

/** Compact, readable view for an LLM or a human. */
export function renderView(rec: GameRecord): string {
  const { state } = rec;
  const v = viewFor(state, rec.you);
  const name = (id: string) => v.systems.find((s) => s.id === id)?.name ?? id;
  const mine = v.systems.filter((s) => s.owner === rec.you);
  const nearest = (p: { x: number; y: number; z: number }) =>
    Math.min(...mine.map((m) => distance(m.pos, p)));
  const lines: string[] = [];

  lines.push(`Game ${rec.id}, round ${v.round} of ${state.maxRounds}. Your score ${score(state, rec.you)}.`);
  if (v.winner) lines.push(`GAME OVER. Winner: ${v.winner === rec.you ? "you" : "Rival"}.`);

  lines.push("", "Your systems (industry, ships docked):");
  for (const s of mine) {
    const ships = v.yourFleets.find((f) => f.at === s.id)?.ships ?? 0;
    lines.push(`  ${s.name}: industry ${s.industry}, ${ships} ships`);
  }
  const moving = v.yourFleets.filter((f) => !f.at);
  if (moving.length) {
    lines.push("", "Your fleets in transit:");
    for (const f of moving) lines.push(`  ${f.ships} ships -> ${name(f.to!)}, ${f.remaining} units to go`);
  }

  lines.push("", "Other systems (distance from your nearest system):");
  const others = v.systems
    .filter((s) => s.owner !== rec.you)
    .map((s) => ({ s, d: mine.length ? nearest(s.pos) : 0 }))
    .sort((a, b) => a.d - b.d);
  for (const { s, d } of others) {
    const owner = !s.visible ? "unseen" : s.owner === null ? "neutral" : "RIVAL";
    const enemy = v.visibleEnemyFleets.filter((e) => e.at === s.id).reduce((n, e) => n + e.ships, 0);
    lines.push(`  ${s.name}: ${owner}, industry ${s.industry}, ${d.toFixed(1)} away${enemy ? `, ${enemy} rival ships` : ""}`);
  }

  if (v.recentEvents.length) {
    lines.push("", "Recent events:");
    for (const e of v.recentEvents) lines.push(`  ${e}`);
  }
  return lines.join("\n");
}

export const RULES = `Lagrange rules (engine v0.1)

Goal: eliminate the Rival, or have the higher score when the round limit is reached.
Score = 100 per system + 20 per point of industry + 1 per ship.

Universe: star systems in a 3D cube. Distances are straight-line.
Each round:
  1. You and the Rival submit orders at the same time.
  2. Fleets in transit move 2 units of distance.
  3. Arriving fleets merge with friendly fleets at the same system.
  4. Battles: opposing fleets at one system fight in volleys. Each volley, each side
     loses about 25% of the enemy's ship count (randomized +/-25%, minimum 1).
     Volleys repeat until one side is gone. Larger fleets win decisively.
  5. A system holding only your ships becomes yours.
  6. Every owned system adds ships equal to its industry (1-3).
Orders: move ships from a system where you have a docked fleet to any system.
  Omit "ships" to send the whole fleet. Fleets in transit cannot be redirected.
  Moving empties a system's defenses; production still adds new ships there.
Fog of war: you see ownership and enemy fleets within 6 units of your systems
  and docked fleets. Beyond that, systems show as "unseen".
Submitting an empty order list passes the round.`;
