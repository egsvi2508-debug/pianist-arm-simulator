/** Readiness is deliberately separate from numerical/regression test success. */
export interface StageBInputs {
  evidenceCurrent: boolean;
  geometryError: number;
  springGradientError: number;
  forearmSamples: { pronation_deg: number; torque_arm_mm_positive_pronation: Record<string, number> }[];
  unverifiedMuscles: string[];
  completedSensitivityCases: number;
  expectedSensitivityCases: number;
}
export function assessStageB(x: StageBInputs) {
  const playing = x.forearmSamples.filter(s => s.pronation_deg >= 0 && s.pronation_deg <= 80);
  const forearmFailures = playing.filter(s => {
    const r = s.torque_arm_mm_positive_pronation;
    return !(r.PT > 0 && r.BIClong < 0 && r.BICshort < 0);
  }).map(s => s.pronation_deg);
  const checks = {
    evidence_current: x.evidenceCurrent,
    B1_forearm_direction_screen: new Set(playing.map(s => s.pronation_deg)).size >= 5 && forearmFailures.length === 0,
    B2_parameter_provenance: x.unverifiedMuscles.length === 0,
    B3_transmission_consistency: Number.isFinite(x.geometryError) && Number.isFinite(x.springGradientError) && x.geometryError < 1e-8 && x.springGradientError < 1e-7,
    B4_sensitivity_experiments: x.expectedSensitivityCases > 0 && x.completedSensitivityCases === x.expectedSensitivityCases,
  };
  return { status: Object.values(checks).every(Boolean) ? 'ready-for-review' : 'blocked', checks, forearmFailures, unverifiedMuscles: x.unverifiedMuscles };
}
