import { distance } from "./universe.ts";
import { SHIPS } from "./ships.ts";
import type { Block, Order, ShipType } from "./types.ts";
import type { FactionView } from "./view.ts";

/**
 * Baseline scripted opponent. It only sees a FactionView, exactly like an LLM
 * agent, so it doubles as the benchmark agents have to beat.
 */
export function greedyBot(view: FactionView): Order[] {
  const orders: Order[] = [];
  const byId = new Map(view.systems.map((s) => [s.id, s]));
  const mine = view.systems.filter((s) => s.owner === view.you);
  const staging = stagingPoint(view);

  // Builds: biggest affordable hull first, at the staging point.
  let budget = view.budget;
  let room = view.supply.cap - view.supply.fielded;
  const buildAt = staging ?? mine[0]?.id;
  for (const type of ["cruiser", "frigate", "interceptor"] as ShipType[]) {
    while (buildAt && room > 0 && budget >= SHIPS[type].cost) {
      orders.push({ type: "build", at: buildAt, ship: type });
      budget -= SHIPS[type].cost;
      room -= 1;
    }
  }

  // Moves: from each owned system, keep one defender and strike with the rest.
  for (const sys of mine) {
    const docked = view.yourShips.filter((s) => s.at === sys.id)
      .sort((a, b) => SHIPS[a.type].toughness - SHIPS[b.type].toughness);
    if (docked.length < 2) continue;
    const group = docked.slice(1);
    const power = group.reduce((n, s) => n + SHIPS[s.type].power, 0);
    const target = view.systems
      .filter((t) => t.owner !== view.you && t.id !== sys.id)
      .map((t) => {
        const enemy = view.visibleEnemyShips.filter((e) => e.at === t.id);
        const defense = (t.shields ?? 2 * t.industry + 2) + enemy.reduce((n, e) => n + SHIPS[e.type].toughness, 0);
        return { t, defense, d: distance(sys.pos, t.pos) };
      })
      .filter((x) => power >= x.defense)
      .sort((a, b) => a.d - b.d || a.t.id.localeCompare(b.t.id))[0];
    if (target) orders.push({ type: "move", ships: group.map((s) => s.id), to: target.t.id });
    else if (staging && staging !== sys.id && byId.get(staging))
      orders.push({ type: "move", ships: group.map((s) => s.id), to: staging });
  }
  return orders;
}

/** Baseline blocking: favorable trades first, chump blocks only to save the system. */
export function greedyBlocks(view: FactionView): Block[] {
  const blocks: Block[] = [];
  for (const battle of view.blocksNeeded) {
    const shields = view.systems.find((s) => s.id === battle.system)?.shields ?? 0;
    const free = battle.blockers
      .map((id) => ({ id, ...SHIPS[view.yourShips.find((s) => s.id === id)!.type] }))
      .sort((a, b) => a.cost - b.cost);
    const attackers = battle.attackers
      .map((a) => ({ ...a, ...SHIPS[a.type] }))
      .sort((a, b) => b.power - a.power || a.id.localeCompare(b.id));
    const take = (pred: (b: (typeof free)[number]) => boolean) => {
      const i = free.findIndex(pred);
      return i === -1 ? null : free.splice(i, 1)[0];
    };
    let unblocked = 0;
    const leftover: typeof attackers = [];
    for (const a of attackers) {
      const lethalTo = (b: (typeof free)[number]) => a.keywords.includes("deathtouch") || a.power >= b.toughness;
      const kills = (b: (typeof free)[number]) => b.keywords.includes("deathtouch") || b.power >= a.toughness;
      const pick = take((b) => !lethalTo(b) && kills(b)) ?? take((b) => !lethalTo(b)) ?? take((b) => kills(b) && b.cost <= a.cost);
      if (pick) blocks.push({ blocker: pick.id, attacker: a.id });
      else { unblocked += a.power; leftover.push(a); }
    }
    // Gang blocks: two or more blockers whose combined power kills an attacker.
    for (const a of [...leftover]) {
      const gang: (typeof free)[number][] = [];
      let power = 0;
      for (const b of [...free].sort((x, y) => y.power - x.power)) {
        if (power >= a.toughness) break;
        gang.push(b);
        power += b.keywords.includes("deathtouch") ? a.toughness : b.power;
      }
      if (gang.length < 2 || power < a.toughness) continue;
      for (const b of gang) {
        free.splice(free.indexOf(b), 1);
        blocks.push({ blocker: b.id, attacker: a.id });
      }
      leftover.splice(leftover.indexOf(a), 1);
      unblocked -= a.power;
    }
    // Chump block the biggest remaining hits if the system would otherwise fall.
    for (const a of leftover) {
      if (unblocked < shields) break;
      const chump = free.shift();
      if (!chump) break;
      blocks.push({ blocker: chump.id, attacker: a.id });
      unblocked -= a.power;
    }
  }
  return blocks;
}

function stagingPoint(view: FactionView): string | null {
  const mine = view.systems.filter((s) => s.owner === view.you);
  const others = view.systems.filter((s) => s.owner !== view.you);
  let best: { id: string; d: number } | null = null;
  for (const m of mine)
    for (const o of others) {
      const d = distance(m.pos, o.pos);
      if (!best || d < best.d || (d === best.d && m.id < best.id)) best = { id: m.id, d };
    }
  return best?.id ?? null;
}
