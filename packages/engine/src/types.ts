// Core game types. The engine is pure: (state, orders) -> new state.
// Everything an agent, AI faction, or game master does goes through orders.

export type FactionId = string;
export type SystemId = string;
export type ShipId = string;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type ShipType = "interceptor" | "frigate" | "torpedo" | "cruiser" | "dreadnought";
export type Keyword = "first_strike" | "deathtouch" | "trample";

export interface ShipStats {
  type: ShipType;
  /** Industry spent to build it. */
  cost: number;
  power: number;
  toughness: number;
  /** Distance covered per round. A group moves at its slowest ship's speed. */
  speed: number;
  keywords: Keyword[];
}

export interface StarSystem {
  id: SystemId;
  name: string;
  pos: Vec3;
  owner: FactionId | null;
  /** Industry this system adds to its owner's build budget each round. */
  industry: number;
  /** Like a life total. Unblocked attackers damage shields; at 0 the system falls. */
  shields: number;
  maxShields: number;
}

export interface Ship {
  id: ShipId;
  type: ShipType;
  owner: FactionId;
  /** System the ship is at, or null while in transit. */
  at: SystemId | null;
  transit: { from: SystemId; to: SystemId; remaining: number; speed: number } | null;
}

export interface Faction {
  id: FactionId;
  name: string;
  sensorRange: number;
  eliminated: boolean;
}

export interface GameEvent {
  round: number;
  kind: "arrived" | "battle" | "captured" | "built" | "eliminated" | "rejected" | "game_over";
  text: string;
  /** Factions allowed to see this event. Empty means public. */
  visibleTo: FactionId[];
}

/** A battle waiting on the defender's block declarations. */
export interface PendingBattle {
  system: SystemId;
  defender: FactionId | null;
  attackers: ShipId[];
  /** Defending ships able to block. */
  blockers: ShipId[];
}

export interface GameState {
  seed: number;
  round: number;
  diameter: number;
  /** "orders": waiting for orders. "blocks": combat paused for block declarations. */
  phase: "orders" | "blocks";
  systems: Record<SystemId, StarSystem>;
  ships: Record<ShipId, Ship>;
  factions: Record<FactionId, Faction>;
  pendingBattles: PendingBattle[];
  /** Builds ordered this round, applied after combat. */
  pendingBuilds: { owner: FactionId; at: SystemId; type: ShipType }[];
  events: GameEvent[];
  nextShipSeq: number;
  winner: FactionId | null;
  /** Game ends after this round; winner decided by score. */
  maxRounds: number;
}

export type Order =
  | { type: "move"; ships: ShipId[]; to: SystemId }
  | { type: "build"; at: SystemId; ship: ShipType };

/** One defending ship blocking one attacker. Several blockers may block the same attacker. */
export interface Block {
  blocker: ShipId;
  attacker: ShipId;
}

/** Orders submitted simultaneously by every faction for one round. */
export type RoundOrders = Record<FactionId, Order[]>;
export type RoundBlocks = Record<FactionId, Block[]>;
