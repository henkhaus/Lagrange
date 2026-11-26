// Seeded RNG (mulberry32) so every game is reproducible from its seed.
// Replays and agent evaluations depend on this being deterministic.

export interface Rng {
  next(): number;
  int(maxExclusive: number): number;
}

export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (max) => Math.floor(next() * max) };
}

/** Derive a per-round RNG so resolution order never shifts randomness. */
export function roundRng(seed: number, round: number): Rng {
  return createRng((seed ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0);
}
