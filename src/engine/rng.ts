/**
 * Seeded random number generation.
 *
 * Every simulated run gets its own independent streams (returns, inflation,
 * catastrophes), each seeded from (scenario seed, run index, stream id). Each
 * stream consumes a fixed number of draws per period no matter what the inputs
 * are, so two strategies simulated with the same seed see the *same* markets,
 * inflation and life events ("common random numbers"). Differences between
 * strategies then reflect the strategy, not luck.
 */

/** Mix several integers into one well-scrambled 32-bit seed. */
export function hashSeed(...parts: number[]): number {
  let h = 0x811c9dc5;
  for (const p of parts) {
    h ^= p >>> 0;
    h = Math.imul(h, 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
  }
  return h >>> 0;
}

/** Mulberry32 PRNG: small, fast, and good enough for Monte Carlo of this size. */
export class Rng {
  private state: number;
  private spareNormal: number | null = null;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Uniform in the open interval (0, 1); never returns exactly 0 or 1. */
  uniform(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  }

  /** Standard normal (mean 0, sd 1) via Box-Muller. */
  normal(): number {
    if (this.spareNormal !== null) {
      const z = this.spareNormal;
      this.spareNormal = null;
      return z;
    }
    const [z0, z1] = boxMuller(this.uniform(), this.uniform());
    this.spareNormal = z1;
    return z0;
  }
}

/** Two independent standard normals from two uniforms in (0, 1). */
export function boxMuller(u1: number, u2: number): [number, number] {
  const r = Math.sqrt(-2 * Math.log(u1));
  const theta = 2 * Math.PI * u2;
  return [r * Math.cos(theta), r * Math.sin(theta)];
}

/**
 * Geometric duration (number of periods, at least 1) with the given mean,
 * from a uniform in (0, 1). Models "each period, a fixed chance it ends".
 */
export function geometricFromUniform(u: number, mean: number): number {
  if (mean <= 1) return 1;
  const p = 1 / mean;
  return Math.max(1, Math.ceil(Math.log(u) / Math.log(1 - p)));
}
