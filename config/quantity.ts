/**
 * A number with a unit and a provenance. Every physical value in the project is one of these,
 * so tests can check that nothing is unsourced and the UI can show where a number came from.
 * `src` is a citation, a standard, a measurement, or "ESTIMATE: <reason>".
 */
export interface Q<T = number> {
  v: T;
  unit: string;
  src: string;
}

export function q<T = number>(v: T, unit: string, src: string): Q<T> {
  return { v, unit, src };
}

/** Walks a config object and returns the dotted paths of every Q leaf. */
export function listQuantities(obj: unknown, prefix = ''): { path: string; q: Q<unknown> }[] {
  const out: { path: string; q: Q<unknown> }[] = [];
  if (obj && typeof obj === 'object') {
    const o = obj as Record<string, unknown>;
    if ('v' in o && 'unit' in o && 'src' in o) return [{ path: prefix, q: o as unknown as Q<unknown> }];
    for (const [k, val] of Object.entries(o)) out.push(...listQuantities(val, prefix ? `${prefix}.${k}` : k));
  }
  return out;
}
