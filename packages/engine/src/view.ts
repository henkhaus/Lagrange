import { distance } from "./universe.ts";
import type { FactionId, GameState, Vec3 } from "./types.ts";

/**
 * What one faction can see. This is the only state an agent or AI faction
 * receives, so fog of war is enforced by the engine, never by the player.
 */
export interface FactionView {
  round: number;
  you: FactionId;
  winner: FactionId | null;
  systems: {
    id: string; name: string; pos: Vec3;
    owner: FactionId | null | "unknown";
    industry: number;
    visible: boolean;
  }[];
  yourFleets: { id: string; ships: number; at: string | null; to?: string; remaining?: number }[];
  visibleEnemyFleets: { owner: FactionId; ships: number; at: string }[];
  recentEvents: string[];
}

export function viewFor(state: GameState, factionId: FactionId): FactionView {
  const faction = state.factions[factionId];
  if (!faction) throw new Error(`Unknown faction ${factionId}`);

  // Sensor sources: owned systems and own fleets that are docked.
  const sources: Vec3[] = [];
  for (const s of Object.values(state.systems)) if (s.owner === factionId) sources.push(s.pos);
  for (const f of Object.values(state.fleets))
    if (f.owner === factionId && f.at) sources.push(state.systems[f.at].pos);
  const seen = (p: Vec3) => sources.some((src) => distance(src, p) <= faction.sensorRange);

  const systems = Object.values(state.systems).map((s) => {
    const visible = seen(s.pos);
    return { id: s.id, name: s.name, pos: s.pos, owner: visible ? s.owner : "unknown" as const, industry: s.industry, visible };
  });

  const yourFleets = Object.values(state.fleets)
    .filter((f) => f.owner === factionId)
    .map((f) => f.transit
      ? { id: f.id, ships: f.ships, at: null, to: f.transit.to, remaining: Math.ceil(f.transit.remaining) }
      : { id: f.id, ships: f.ships, at: f.at });

  const visibleEnemyFleets = Object.values(state.fleets)
    .filter((f) => f.owner !== factionId && f.at && seen(state.systems[f.at].pos))
    .map((f) => ({ owner: f.owner, ships: f.ships, at: f.at as string }));

  const recentEvents = state.events
    .filter((e) => e.round >= state.round - 2)
    .filter((e) => e.visibleTo.length === 0 || e.visibleTo.includes(factionId))
    .map((e) => `[round ${e.round}] ${e.text}`);

  return { round: state.round, you: factionId, winner: state.winner, systems, yourFleets, visibleEnemyFleets, recentEvents };
}
