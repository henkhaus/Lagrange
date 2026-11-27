import type { ShipStats, ShipType } from "./types.ts";

export const SHIPS: Record<ShipType, ShipStats> = {
  interceptor: { type: "interceptor", cost: 1, power: 1, toughness: 1, speed: 3, keywords: ["first_strike"] },
  frigate: { type: "frigate", cost: 2, power: 2, toughness: 2, speed: 2, keywords: [] },
  torpedo: { type: "torpedo", cost: 2, power: 1, toughness: 1, speed: 2, keywords: ["deathtouch"] },
  cruiser: { type: "cruiser", cost: 4, power: 3, toughness: 4, speed: 2, keywords: [] },
  dreadnought: { type: "dreadnought", cost: 7, power: 5, toughness: 6, speed: 1, keywords: ["trample"] },
};

export const SHIP_TYPES = Object.keys(SHIPS) as ShipType[];

export const ID_PREFIX: Record<ShipType, string> = {
  interceptor: "I", frigate: "F", torpedo: "T", cruiser: "C", dreadnought: "D",
};

export function describeShip(type: ShipType): string {
  const s = SHIPS[type];
  const kw = s.keywords.length ? `, ${s.keywords.join(", ").replace(/_/g, " ")}` : "";
  return `${type} ${s.power}/${s.toughness}${kw}`;
}

/** Max ships a faction may field: 6 plus 3 per system owned. */
export function supplyCap(systemsOwned: number): number {
  return 6 + 3 * systemsOwned;
}

export function maxShieldsFor(industry: number, owned: boolean): number {
  return owned ? 2 + 2 * industry : 2 * industry;
}
