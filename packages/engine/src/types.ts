// Core game types. The engine is pure: (state, orders) -> new state.
// Everything an agent, AI faction, or game master does goes through Orders.

export type FactionId = string;
export type SystemId = string;
export type FleetId = string;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface StarSystem {
  id: SystemId;
  name: string;
  pos: Vec3;
  owner: FactionId | null;
  /** Ships produced per round for the owner. */
  industry: number;
}

export interface Fleet {
  id: FleetId;
  owner: FactionId;
  ships: number;
  /** System the fleet is at, or null while in transit. */
  at: SystemId | null;
  /** Set while travelling. */
  transit: { from: SystemId; to: SystemId; remaining: number } | null;
}

export interface Faction {
  id: FactionId;
  name: string;
  /** Distance a fleet covers per round. */
  speed: number;
  /** Sensor range for fog of war. */
  sensorRange: number;
  eliminated: boolean;
}

export interface GameEvent {
  round: number;
  kind: "arrived" | "battle" | "captured" | "produced" | "eliminated" | "rejected";
  text: string;
  /** Factions allowed to see this event. Empty means public. */
  visibleTo: FactionId[];
}

export interface GameState {
  seed: number;
  round: number;
  diameter: number;
  systems: Record<SystemId, StarSystem>;
  fleets: Record<FleetId, Fleet>;
  factions: Record<FactionId, Faction>;
  events: GameEvent[];
  nextFleetSeq: number;
  winner: FactionId | null;
  /** Game ends after this round; winner decided by score. */
  maxRounds: number;
}

export type Order =
  | { type: "move"; fleet: FleetId; to: SystemId; ships?: number }
  | { type: "hold"; fleet: FleetId };

/** Orders submitted simultaneously by every faction for one round. */
export type RoundOrders = Record<FactionId, Order[]>;
