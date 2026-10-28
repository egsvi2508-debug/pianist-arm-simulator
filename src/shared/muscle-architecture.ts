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

export const authorArchitectureParameters = (): Record<string, [number, number]> =>
  Object.fromEntries(Object.entries(AUTHOR_ARCHITECTURE).map(([name, d]) => [name, [d.fiberMm / 1000, d.angleDeg * Math.PI / 180] as [number, number]]));
