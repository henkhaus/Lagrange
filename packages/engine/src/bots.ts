import { distance } from "./universe.ts";
import type { Order } from "./types.ts";
import type { FactionView } from "./view.ts";

/**
 * Baseline scripted opponent. It only sees a FactionView, exactly like an LLM
 * agent will, so it doubles as the benchmark agents have to beat.
 * Strategy: keep a garrison home, send the rest at the nearest system it can
 * plausibly take.
 */
export function greedyBot(view: FactionView): Order[] {
  const orders: Order[] = [];
  const byId = new Map(view.systems.map((s) => [s.id, s]));
  for (const fleet of view.yourFleets) {
    if (!fleet.at || fleet.ships < 4) continue;
    const here = byId.get(fleet.at)!;
    const targets = view.systems
      .filter((s) => s.owner !== view.you && s.id !== here.id)
      .map((s) => {
        const enemy = view.visibleEnemyFleets.filter((e) => e.at === s.id).reduce((n, e) => n + e.ships, 0);
        return { s, enemy, d: distance(here.pos, s.pos) };
      })
      .filter((t) => t.enemy < fleet.ships - 2)
      .sort((a, b) => a.d - b.d || a.s.id.localeCompare(b.s.id));
    const target = targets[0];
    if (target) {
      orders.push({ type: "move", fleet: fleet.id, to: target.s.id, ships: fleet.ships - 2 });
      continue;
    }
    // Nothing takeable: consolidate surplus at the owned system nearest a
    // non-owned one, so a strike force builds up on the front line.
    const staging = stagingPoint(view);
    if (staging && staging !== here.id)
      orders.push({ type: "move", fleet: fleet.id, to: staging, ships: fleet.ships - 2 });
  }
  return orders;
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
