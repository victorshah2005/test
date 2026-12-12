/**
 * Seeded pseudo-random numbers.
 *
 * Everything random in the simulator (the synthetic catalogue, break-up debris,
 * Monte Carlo runs) flows from a seed, so a given build always draws the same sky
 * and tests can assert exact values.
 */

/**
 * Mulberry32: a tiny, fast 32-bit generator with good statistical quality for
 * visualisation work (not for cryptography).
 * @param {number} seed any 32-bit integer
 * @returns {() => number} function returning floats in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Standard normal deviates via the Box-Muller transform.
 * @param {() => number} rng uniform [0, 1) source
 * @returns {() => number} function returning N(0, 1) samples
 */
export function gaussian(rng) {
  return () => {
    let u = 0;
    while (!u) u = rng(); // log(0) is -Infinity, so reject exact zero
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}
