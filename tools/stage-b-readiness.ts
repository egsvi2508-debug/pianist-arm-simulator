/** Reports the gate honestly; exit 2 means outstanding Stage B evidence/mechanics. */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { assessStageB } from '../src/shared/stage-b-readiness';
import { CASES, TASKS } from './stage-b-sensitivity-cases';
const m = JSON.parse(fs.readFileSync('docs/stageB-mechanics.json', 'utf8'));
const s = JSON.parse(fs.readFileSync('docs/stageB-sensitivity.json', 'utf8'));
const staleEvidence = [m, s].flatMap(r => Object.entries(r.sha256 as Record<string, string>).filter(([p, hash]) => !fs.existsSync(p) || createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== hash).map(([p]) => p));
const expected = TASKS.flatMap(task => CASES.map(name => `${task}/${name}`));
const completed = new Set(s.results.filter((r: any) => r.completed).map((r: any) => `${r.task}/${r.name}`));
const result = assessStageB({
  evidenceCurrent: staleEvidence.length === 0,
  geometryError: Math.max(...[...m.muscle_geometry, ...(m.restored_path?.geometry ?? [])].flatMap((r: any) => r.axes.map((a: any) => Math.abs(a.mismatch)))),
  springGradientError: Math.max(...m.spring_energy_checks.map((r: any) => r.max_gradient_error_Nm)),
  forearmSamples: m.forearm,
  unverifiedMuscles: m.compliant_parameter_inventory.filter((p: any) => !p.author_measurement).map((p: any) => p.muscle),
  completedSensitivityCases: expected.filter(k => completed.has(k)).length, expectedSensitivityCases: CASES.length * TASKS.length,
});
const report = { ...result, staleEvidence,
  gateMeaning: 'Ready-for-review is an engineering/evidence screen, NOT biological validation. Known discrepancies cannot be erased by regression-test success.',
  scope: 'B1 checks model-slip directions over 0–80 degrees pronation at elbow 90 degrees; this is a preliminary screen motivated by the whole-muscle cadaver study, not a fitted curve or validation of separate biceps heads.',
  source: 'Haugstvedt, Berger & Berglund 2001, DOI 10.1080/000164701317269076, elbow fixed 90 degrees; author muscle compilation details in src/shared/muscle-architecture.ts.',
  sensitivity_priority_flags: s.materially_changed,
  sha256: Object.fromEntries(['docs/stageB-mechanics.json','docs/stageB-sensitivity.json'].map(p => [p,createHash('sha256').update(fs.readFileSync(p)).digest('hex')])),
};
fs.writeFileSync('docs/stageB-readiness.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
process.exit(result.status === 'blocked' ? 2 : 0);
