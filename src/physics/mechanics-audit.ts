/** Independent numerical checks of a muscle's length/force geometry. No simulation stepping.
 * Coordinates must be independent scalar joint angles, in radians. `row` means dL/dq,
 * so a positive tensile force F applies torque -F*row.
 */
export interface GeometrySample { length: number; row: number[] }
export type GeometryEvaluator = (q: number[]) => GeometrySample;

export function auditGeometry(evaluate: GeometryEvaluator, q: number[], h = 1e-5) {
  if (!(h > 0) || !Number.isFinite(h) || q.some(x => !Number.isFinite(x))) throw new Error('Invalid audit coordinates or step');
  const sample = (x: number[]) => {
    const s = evaluate([...x]);
    if (!Number.isFinite(s.length) || s.row.length !== q.length || s.row.some(v => !Number.isFinite(v))) throw new Error('Invalid geometry sample');
    return s;
  };
  const center = sample(q);
  const derivative = (i: number, step: number) => {
    const plus = [...q], minus = [...q]; plus[i] += step; minus[i] -= step;
    return (sample(plus).length - sample(minus).length) / (2 * step);
  };
  const axes = q.map((_, i) => {
    const coarse = derivative(i, h), fine = derivative(i, h / 2);
    return { row: center.row[i], derivative: fine, mismatch: center.row[i] - fine, convergence: fine - coarse };
  });
  // For a gradient, mixed partials commute. This catches force rows for which no
  // scalar musculotendon length exists, even if one candidate length is replaced.
  const curl: { i: number; j: number; value: number }[] = [];
  for (let i = 0; i < q.length; i++) for (let j = i + 1; j < q.length; j++) {
    const partial = (component: number, axis: number) => {
      const plus = [...q], minus = [...q]; plus[axis] += h; minus[axis] -= h;
      return (sample(plus).row[component] - sample(minus).row[component]) / (2 * h);
    };
    curl.push({ i, j, value: partial(j, i) - partial(i, j) });
  }
  return { axes, curl };
}

/** Work around a rectangular joint loop, per newton of constant tendon tension.
 * Closed-loop work must vanish for a conservative transmission; units m (= J/N).
 */
export function loopWork(evaluate: GeometryEvaluator, q: number[], i: number, j: number, width = 0.1, segments = 100): number {
  if (i === j || i < 0 || j < 0 || i >= q.length || j >= q.length || !Number.isInteger(segments) || segments < 1 || !(width > 0)) throw new Error('Invalid audit loop');
  let work = 0;
  const x = [...q];
  for (const [axis, sign] of [[i, 1], [j, 1], [i, -1], [j, -1]]) {
    const dq = sign * width / segments;
    for (let n = 0; n < segments; n++) {
      x[axis] += dq / 2;
      work -= evaluate([...x]).row[axis] * dq;
      x[axis] += dq / 2;
    }
  }
  if (!Number.isFinite(work)) throw new Error('Invalid loop work');
  return work;
}
