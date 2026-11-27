import { createRng } from "./rng.ts";
import { ID_PREFIX, maxShieldsFor } from "./ships.ts";
import type { Faction, GameState, Ship, ShipType, StarSystem, Vec3 } from "./types.ts";

const NAMES = [
  "Achernar", "Alcor", "Aldebaran", "Algol", "Altair", "Antares", "Arcturus",
  "Bellatrix", "Betelgeuse", "Canopus", "Capella", "Castor", "Deneb", "Diphda",
  "Enif", "Fomalhaut", "Hadar", "Izar", "Kochab", "Markab", "Merak", "Mira",
  "Mizar", "Nunki", "Peacock", "Polaris", "Pollux", "Procyon", "Rasalhague",
  "Regulus", "Rigel", "Sabik", "Sadr", "Saiph", "Scheat", "Shaula", "Sirius",
  "Spica", "Suhail", "Thuban", "Vega", "Wezen", "Zaurak", "Zosma",
];

export function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export interface NewGameOptions {
  seed: number;
  factions: { id: string; name: string }[];
  /** Edge length of the cubic universe. */
  diameter?: number;
  systemCount?: number;
  /** Minimum distance between systems (the old TODO). */
  minSpacing?: number;
  maxRounds?: number;
}

export function createGame(opts: NewGameOptions): GameState {
  const diameter = opts.diameter ?? 20;
  const count = opts.systemCount ?? 24;
  const minSpacing = opts.minSpacing ?? 3;
  if (opts.factions.length < 2) throw new Error("Need at least two factions");
  if (count < opts.factions.length) throw new Error("Not enough systems for factions");

  const rng = createRng(opts.seed);
  const names = [...NAMES];
  const systems: Record<string, StarSystem> = {};
  const placed: StarSystem[] = [];

  let attempts = 0;
  while (placed.length < count) {
    if (++attempts > count * 500) throw new Error("Could not place systems; lower minSpacing");
    const pos = {
      x: rng.int(diameter),
      y: rng.int(diameter),
      z: rng.int(diameter),
    };
    if (placed.some((s) => distance(s.pos, pos) < minSpacing)) continue;
    const name = names.length
      ? names.splice(rng.int(names.length), 1)[0]
      : `System-${placed.length}`;
    const industry = 1 + rng.int(3);
    const sys: StarSystem = {
      id: `s${placed.length}`,
      name,
      pos,
      owner: null,
      industry,
      shields: maxShieldsFor(industry, false),
      maxShields: maxShieldsFor(industry, false),
    };
    placed.push(sys);
    systems[sys.id] = sys;
  }

  // Homeworlds: greedily pick systems far apart from each other.
  const homes: StarSystem[] = [placed[rng.int(placed.length)]];
  while (homes.length < opts.factions.length) {
    let best = placed[0];
    let bestScore = -1;
    for (const s of placed) {
      if (homes.includes(s)) continue;
      const score = Math.min(...homes.map((h) => distance(h.pos, s.pos)));
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    homes.push(best);
  }

  const factions: Record<string, Faction> = {};
  const ships: Record<string, Ship> = {};
  let seq = 0;
  const starting: ShipType[] = ["cruiser", "frigate", "frigate", "interceptor", "interceptor"];
  opts.factions.forEach((f, i) => {
    factions[f.id] = { id: f.id, name: f.name, sensorRange: 6, eliminated: false };
    const home = homes[i];
    home.owner = f.id;
    home.industry = 3;
    home.maxShields = maxShieldsFor(3, true);
    home.shields = home.maxShields;
    for (const type of starting) {
      const id = `${ID_PREFIX[type]}${seq++}`;
      ships[id] = { id, type, owner: f.id, at: home.id, transit: null };
    }
  });

  return {
    seed: opts.seed,
    round: 0,
    diameter,
    phase: "orders",
    systems,
    ships,
    factions,
    pendingBattles: [],
    pendingBuilds: [],
    events: [],
    nextShipSeq: seq,
    winner: null,
    maxRounds: opts.maxRounds ?? 150,
  };
}
