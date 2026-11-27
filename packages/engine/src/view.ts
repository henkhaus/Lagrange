import { distance } from "./universe.ts";
import { supplyCap } from "./ships.ts";
import { buildBudget } from "./rules.ts";
import type { FactionId, GameState, ShipType, Vec3 } from "./types.ts";

/**
 * What one faction can see. This is the only state an agent or AI faction
 * receives, so fog of war is enforced by the engine, never by the player.
 */
export interface FactionView {
  round: number;
  maxRounds: number;
  phase: GameState["phase"];
  you: FactionId;
  winner: FactionId | null;
  /** Industry available for builds this round. */
  budget: number;
  supply: { fielded: number; cap: number };
  systems: {
    id: string; name: string; pos: Vec3;
    owner: FactionId | null | "unknown";
    industry: number;
    shields: number | null;
    maxShields: number | null;
    visible: boolean;
  }[];
  yourShips: { id: string; type: ShipType; at: string | null; to?: string; remaining?: number }[];
  visibleEnemyShips: { id: string; owner: FactionId; type: ShipType; at: string }[];
  /** Battles at your systems waiting for your block declarations. */
  blocksNeeded: { system: string; attackers: { id: string; type: ShipType; owner: FactionId }[]; blockers: string[] }[];
  recentEvents: string[];
}

export function viewFor(state: GameState, factionId: FactionId): FactionView {
  const faction = state.factions[factionId];
  if (!faction) throw new Error(`Unknown faction ${factionId}`);

  // Sensor sources: owned systems and docked ships.
  const sources: Vec3[] = [];
  for (const s of Object.values(state.systems)) if (s.owner === factionId) sources.push(s.pos);
  for (const sh of Object.values(state.ships))
    if (sh.owner === factionId && sh.at) sources.push(state.systems[sh.at].pos);
  const seen = (p: Vec3) => sources.some((src) => distance(src, p) <= faction.sensorRange);

  const systems = Object.values(state.systems).map((s) => {
    const visible = seen(s.pos);
    return {
      id: s.id, name: s.name, pos: s.pos,
      owner: visible ? s.owner : "unknown" as const,
      industry: s.industry,
      shields: visible ? s.shields : null,
      maxShields: visible ? s.maxShields : null,
      visible,
    };
  });

  const mine = Object.values(state.ships).filter((s) => s.owner === factionId);
  const yourShips = mine.map((s) => s.transit
    ? { id: s.id, type: s.type, at: null, to: s.transit.to, remaining: Math.ceil(s.transit.remaining) }
    : { id: s.id, type: s.type, at: s.at });

  const visibleEnemyShips = Object.values(state.ships)
    .filter((s) => s.owner !== factionId && s.at && seen(state.systems[s.at].pos))
    .map((s) => ({ id: s.id, owner: s.owner, type: s.type, at: s.at as string }));

  const blocksNeeded = state.phase === "blocks"
    ? state.pendingBattles
      .filter((b) => b.defender === factionId && b.blockers.length)
      .map((b) => ({
        system: b.system,
        attackers: b.attackers.map((id) => ({ id, type: state.ships[id].type, owner: state.ships[id].owner })),
        blockers: b.blockers,
      }))
    : [];

  const recentEvents = state.events
    .filter((e) => e.round >= state.round - 1)
    .filter((e) => e.visibleTo.length === 0 || e.visibleTo.includes(factionId))
    .map((e) => `[round ${e.round}] ${e.text}`);

  const owned = Object.values(state.systems).filter((s) => s.owner === factionId).length;
  return {
    round: state.round, maxRounds: state.maxRounds, phase: state.phase, you: factionId, winner: state.winner,
    budget: buildBudget(state, factionId),
    supply: { fielded: mine.length, cap: supplyCap(owned) },
    systems, yourShips, visibleEnemyShips, blocksNeeded, recentEvents,
  };
}
