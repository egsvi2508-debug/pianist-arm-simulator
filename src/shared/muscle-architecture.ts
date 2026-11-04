/** Visually checked author-reported measurements, NOT a claim of subject-specific
 * optimal fibre length. Lieber, Skeletal Muscle Structure and Function, Table 1.3,
 * printed pp.34–35 (PDF p.8). Edition/year not independently established.
 * https://courses.washington.edu/bioen520/notes/Lieber-Muscle_%281992%29.pdf
 * The table footnote on printed p.36 cites extrinsic data from Lieber et al.
 * 1990/1991; these have NOT been checked against the final 1992 journal tables.
 * Mapping the measured fibre length to Hill L0 remains a modelling assumption.
 */
export const AUTHOR_ARCHITECTURE: Record<string, { row: string; n: number; fiberMm: number; fiberSdMm: number; angleDeg: number; angleSdDeg: number }> = {
  APL: { row: 'AbPL', n: 9, fiberMm: 58.1, fiberSdMm: 7.4, angleDeg: 7.5, angleSdDeg: 2.0 },
  PL: { row: 'PL', n: 6, fiberMm: 52.3, fiberSdMm: 3.1, angleDeg: 3.5, angleSdDeg: 1.2 },
  EDC2: { row: 'EDC I', n: 8, fiberMm: 56.9, fiberSdMm: 3.6, angleDeg: 3.1, angleSdDeg: 0.5 },
  EDC3: { row: 'EDC M', n: 5, fiberMm: 58.8, fiberSdMm: 3.5, angleDeg: 3.2, angleSdDeg: 1.0 },
  EDC4: { row: 'EDC R', n: 7, fiberMm: 51.2, fiberSdMm: 1.8, angleDeg: 3.2, angleSdDeg: 0.54 },
  EDC5: { row: 'EDC S', n: 6, fiberMm: 52.9, fiberSdMm: 5.2, angleDeg: 2.4, angleSdDeg: 0.7 },
  EDM: { row: 'EDQ', n: 7, fiberMm: 55.3, fiberSdMm: 3.7, angleDeg: 2.6, angleSdDeg: 0.6 },
  EIP: { row: 'EIP', n: 6, fiberMm: 48.4, fiberSdMm: 2.3, angleDeg: 6.3, angleSdDeg: 0.8 },
  EPB: { row: 'EPB', n: 9, fiberMm: 55.0, fiberSdMm: 7.5, angleDeg: 7.2, angleSdDeg: 4.4 },
  EPL: { row: 'EPL', n: 7, fiberMm: 43.6, fiberSdMm: 2.6, angleDeg: 5.6, angleSdDeg: 1.3 },
  FDP2: { row: 'FDP I', n: 9, fiberMm: 61.4, fiberSdMm: 2.4, angleDeg: 7.2, angleSdDeg: 0.7 },
  FDP3: { row: 'FDP M', n: 9, fiberMm: 68.4, fiberSdMm: 2.7, angleDeg: 5.7, angleSdDeg: 0.3 },
  FDP4: { row: 'FDP R', n: 9, fiberMm: 64.6, fiberSdMm: 2.6, angleDeg: 6.8, angleSdDeg: 0.5 },
  FDP5: { row: 'FDP S', n: 9, fiberMm: 60.7, fiberSdMm: 3.9, angleDeg: 7.8, angleSdDeg: 0.9 },
  FDS2: { row: 'FDS I (C): combined bellies, not either individual belly', n: 6, fiberMm: 67.6, fiberSdMm: 2.8, angleDeg: 5.7, angleSdDeg: 0.2 },
  FDS3: { row: 'FDS M', n: 9, fiberMm: 60.8, fiberSdMm: 3.9, angleDeg: 6.9, angleSdDeg: 0.7 },
  FDS4: { row: 'FDS R', n: 9, fiberMm: 60.1, fiberSdMm: 2.7, angleDeg: 4.3, angleSdDeg: 0.6 },
  FDS5: { row: 'FDS S', n: 9, fiberMm: 42.4, fiberSdMm: 2.2, angleDeg: 4.9, angleSdDeg: 0.7 },
  FPL: { row: 'FPL', n: 9, fiberMm: 45.1, fiberSdMm: 2.1, angleDeg: 6.9, angleSdDeg: 0.2 },
};

/**
 * Wrist muscles from the ORIGINAL journal table: Lieber RL, Fazeli BM, Botte MJ (1990), Architecture of
 * selected wrist flexor and extensor muscles, J Hand Surg 15A:244–250, Table I (p. 246; scanned PDF,
 * read directly 4 Nov 2026). n = 5 cadavers, values mean ± SEM; SD = SEM·√5. The paper states (p. 246):
 * "ML and FL were normalized to SL = 2.2 µm". ECRL: Holzbaur et al. 2005 took ECRL from Murray et al.
 * (8.1 cm at 2.7 µm) instead; the original Lieber 1990 value is used here (93.6 mm at 2.7 µm).
 */
export const LIEBER_1990_WRIST: Record<string, { row: string; n: number; fiberMm: number; fiberSemMm: number; angleDeg: number; angleSemDeg: number; csaMm2: number }> = {
  FCR: { row: 'FCR', n: 5, fiberMm: 51.2, fiberSemMm: 1.9, angleDeg: 3.1, angleSemDeg: 1.2, csaMm2: 199 },
  FCU: { row: 'FCU', n: 5, fiberMm: 41.5, fiberSemMm: 2.3, angleDeg: 12.1, angleSemDeg: 0.6, csaMm2: 342 },
  ECRB: { row: 'ECRB', n: 5, fiberMm: 47.7, fiberSemMm: 3.7, angleDeg: 8.9, angleSemDeg: 2.0, csaMm2: 273 },
  ECRL: { row: 'ECRL', n: 5, fiberMm: 76.3, fiberSemMm: 5.9, angleDeg: 2.5, angleSemDeg: 0.7, csaMm2: 146 },
  ECU: { row: 'ECU', n: 5, fiberMm: 50.7, fiberSemMm: 2.5, angleDeg: 3.5, angleSemDeg: 0.3, csaMm2: 260 },
};

/**
 * Sarcomere-length convention. Lieber's fibre lengths (both the author compilation and the 1990
 * table) are normalised to a sarcomere length of 2.2 µm. Hill's optimal fibre length L0 is the fibre
 * length at the OPTIMAL sarcomere length, taken as 2.7 µm following Holzbaur, Murray & Delp 2005
 * ("the published optimal fiber lengths are renormalized to an optimal sarcomere length of 2.7 µm, the
 * optimal sarcomere length for mammalian muscle"). L0 = measured × 2.7/2.2. This reproduces Holzbaur's
 * Table 1 (e.g. EDC2 56.9 mm → 69.8 mm vs 7.0 cm; FCR 51.2 → 62.8 mm vs 6.3 cm).
 */
export const MEASURED_SARCOMERE_UM = 2.2;
export const OPTIMAL_SARCOMERE_UM = 2.7;
export const L0_FROM_MEASURED = OPTIMAL_SARCOMERE_UM / MEASURED_SARCOMERE_UM;

/** Pronator teres: Holzbaur, Murray & Delp 2005, Ann Biomed Eng 33:829, Table 1 (read directly), footnote d:
 *  fibre length, PCSA and pennation from Murray et al. 2000; fibre length ALREADY normalised to 2.7 µm
 *  (footnote a), so no 2.7/2.2 renormalisation is applied. Murray et al. 2000 itself was not inspected. */
export const HOLZBAUR_2005_PT = { row: 'Pronator teres (footnote d: Murray et al. 2000)', fiberMmAt27um: 49, angleDeg: 10, pcsaCm2: 4.0, tendonSlackMm: 98 };

/** [L0 m, pennation rad] for all 25 compliant muscles: 19 from the author compilation, 5 from Lieber 1990, PT from Holzbaur 2005 */
export const authorArchitectureParameters = (): Record<string, [number, number]> => Object.fromEntries([
  ...Object.entries(AUTHOR_ARCHITECTURE).map(([name, d]) => [name, [L0_FROM_MEASURED * d.fiberMm / 1000, d.angleDeg * Math.PI / 180]]),
  ...Object.entries(LIEBER_1990_WRIST).map(([name, d]) => [name, [L0_FROM_MEASURED * d.fiberMm / 1000, d.angleDeg * Math.PI / 180]]),
  ['PT', [HOLZBAUR_2005_PT.fiberMmAt27um / 1000, HOLZBAUR_2005_PT.angleDeg * Math.PI / 180]],
] as [string, [number, number]][]);
