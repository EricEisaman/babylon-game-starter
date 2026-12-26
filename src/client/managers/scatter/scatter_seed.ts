// ============================================================================
// SIGMA SCATTERING ALGORITHM SEEDS
// Seed 1 is the legacy Forest placement. Other seeds derive independent
// streams per placement system so changing one kind does not reshuffle the
// random sequence consumed by another kind.
// ============================================================================

export function mixScatterSeed(seed: number, salt: number): number {
  let h = (seed | 0) ^ salt;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) | 0;
}

export function scatterStreamSeed(seed: number, legacySeed: number): number {
  return seed === 1 ? legacySeed : mixScatterSeed(seed, legacySeed);
}
