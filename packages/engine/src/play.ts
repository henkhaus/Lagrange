import { resolveBlocks, resolveRound } from "./rules.ts";
import { viewFor, type FactionView } from "./view.ts";
import type { Block, GameState, Order, RoundBlocks, RoundOrders } from "./types.ts";

export interface Player {
  orders(view: FactionView): Order[];
  blocks(view: FactionView): Block[];
}

/** Run one full round (orders, then blocks if a battle pauses it) for a set of players. */
export function playRound(state: GameState, players: Record<string, Player>): GameState {
  const orders: RoundOrders = {};
  for (const id of Object.keys(state.factions)) orders[id] = players[id]?.orders(viewFor(state, id)) ?? [];
  let next = resolveRound(state, orders);
  if (next.phase === "blocks") {
    const blocks: RoundBlocks = {};
    for (const id of Object.keys(next.factions)) blocks[id] = players[id]?.blocks(viewFor(next, id)) ?? [];
    next = resolveBlocks(next, blocks);
  }
  return next;
}
