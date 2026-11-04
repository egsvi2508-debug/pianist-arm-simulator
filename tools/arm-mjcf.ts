/**
 * Builds the arm scene MJCF: vendored MyoArm (torso scaffold + right arm, 63 muscles) placed on
 * the bench facing the keyboard, with config overrides (joint ranges, de Leva segment masses,
 * passive joint properties), pose-mode servos, and the keys within reach.
 */
import fs from 'node:fs';
import { DOMParser, XMLSerializer, Element as XElement } from '@xmldom/xmldom';
import { SIM } from '../config/sim.config';
import { pianoMjcf } from '../src/shared/piano-mjcf';
import { POSE_JOINTS } from '../src/shared/arm-joints';
export { POSE_JOINTS };

const PI = SIM.pianist;

const fmt = (x: number) => Number(x.toPrecision(7)).toString();

type V3 = [number, number, number];
function quatMul(a: number[], b: number[]) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
function rotate(q: number[], v: V3): V3 {
  const p = quatMul(quatMul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]);
  return [p[1], p[2], p[3]];
}

export interface CompiledInertia { mass: number; ipos: number[]; iquat: number[]; inertia: number[] }
/** compiled per-actuator muscle parameters (pass 1), keyed '@actuator:<name>' in the same map */
export interface CompiledMuscle { biasprm: number[]; gainprm: number[] }

/**
 * Two passes: call once without `compiled` (no mass scaling), compile that model in MuJoCo, then
 * call again with the compiled per-body inertias so masses can be scaled to de Leva exactly —
 * several MyoArm bodies have no <inertial> and get their mass from their bone mesh volume.
 */
/** documented peak force of a muscle (config muscleForce), or undefined to keep MyoArm's */
function muscleF0(name: string): number | undefined {
  if (SIM.muscles.muscleForceSource.v !== 'MoBL') return undefined;
  return SIM.muscles.muscleForce.v[name];
}

export interface HillSpec { name: string; tendon: string; F0: number; L0: number; alpha0: number; Ls: number; Lrange: [number, number] }

export function buildArmScene(compiled?: Map<string, CompiledInertia>, muscles?: Map<string, CompiledMuscle>, mtuRange?: Map<string, [number, number]>): { xml: string; meshes: string[]; hill: HillSpec[] } {
  const src = fs.readFileSync('vendor/myoarm/myoarm_r.xml', 'utf8');
  const doc = new DOMParser().parseFromString(src, 'text/xml');
  const root = doc.documentElement as unknown as XElement;
  const all = (tag: string) => Array.from(root.getElementsByTagName(tag)) as unknown as XElement[];
  const byName = (tag: string, name: string) => all(tag).find((e) => e.getAttribute('name') === name);

  // ---------------------------------------------------------------- place the pianist
  // Full Body frame: turn 180° about z (face +y, toward the keys), then lean the trunk forward.
  const qz = [0, 0, 0, 1];
  const lean = PI.trunkLean.v;
  const qx = [Math.cos(-lean / 2), Math.sin(-lean / 2), 0, 0];
  const q = quatMul(qx, qz);
  // humerus (glenohumeral) origin relative to the Full Body origin, measured on the vendored model
  const shoulderLocal: V3 = [-0.17, 0.1, 0.474];
  const rs = rotate(q, shoulderLocal);
  const target: V3 = [PI.shoulderX.v, -PI.shoulderBehindKeys.v, PI.shoulderHeight.v];
  const pos: V3 = [target[0] - rs[0], target[1] - rs[1], target[2] - rs[2]];
  const fb = byName('body', 'Full Body')!;
  fb.setAttribute('pos', pos.map(fmt).join(' '));
  fb.setAttribute('quat', q.map(fmt).join(' '));

  // ---------------------------------------------------------------- joint overrides
  const setJ = (name: string, attrs: Record<string, string>) => {
    const j = byName('joint', name);
    if (!j) throw new Error(`joint ${name} not found`);
    for (const [k, v] of Object.entries(attrs)) j.setAttribute(k, v);
  };
  const r2 = (r: [number, number]) => `${fmt(r[0])} ${fmt(r[1])}`;
  setJ('flexion_r', { range: r2(PI.wristFlexionRange.v), damping: fmt(PI.wristDamping.v), armature: fmt(PI.wristArmature.v) });
  setJ('deviation_r', { range: r2(PI.wristDeviationRange.v), damping: fmt(PI.wristDamping.v), armature: fmt(PI.wristArmature.v) });
  setJ('pro_sup_r', { damping: fmt(PI.wristDamping.v * 2), armature: fmt(PI.wristArmature.v) });
  setJ('elbow_flexion_r', { damping: fmt(PI.elbowDamping.v) });
  for (const j of ['elv_angle_r', 'shoulder_elv_r', 'shoulder_rot_r', 'shoulder1_r2_r']) setJ(j, { damping: fmt(PI.shoulderDamping.v) });
  const fingerJ = { damping: fmt(PI.fingerDamping.v), armature: fmt(PI.fingerArmature.v) };
  for (const d of [2, 3, 4, 5]) {
    // passive joint (capsule/ligament) elasticity toward the relaxed-hand cascade
    const js = PI.fingerJointStiffness.v, jr = PI.fingerJointRest.v;
    setJ(`mcp${d}_flexion_r`, { ...fingerJ, range: `${fmt(PI.mcpExtension.v)} 1.5708`, stiffness: fmt(js.mcp), springref: fmt(jr.mcp) });
    setJ(`mcp${d}_abduction_r`, { ...fingerJ, range: r2(PI.mcpAbductionRange.v), stiffness: fmt(js.mcp) });
    setJ(d === 4 ? 'pm4_flexion' : `pm${d}_flexion_r`, { ...fingerJ, range: `0 ${fmt(PI.pipFlexionMax.v)}`, stiffness: fmt(js.pip), springref: fmt(jr.pip) });
    setJ(d === 3 ? 'md3_flexion' : `md${d}_flexion_r`, { ...fingerJ, range: `-0.17 ${fmt(PI.dipFlexionMax.v)}`, stiffness: fmt(js.dip), springref: fmt(jr.dip) });
  }
  for (const j of ['cmc_flexion', 'cmc_abduction']) setJ(j, fingerJ);
  {
    const js = PI.fingerJointStiffness.v, jr = PI.fingerJointRest.v;
    setJ('mp_flexion_r', { ...fingerJ, stiffness: fmt(js.mcp), springref: fmt(jr.thumbMp) });
    setJ('ip_flexion_r', { ...fingerJ, stiffness: fmt(js.pip), springref: fmt(jr.thumbIp) });
  }

  // ---------------------------------------------------------------- segment masses (de Leva 1996)
  const M = PI.bodyMass.v;
  const handBodies: string[] = [];
  const lunate = byName('body', 'lunate_r')!;
  const collect = (e: XElement) => { if (e.tagName === 'body') handBodies.push(e.getAttribute('name')!); for (const c of Array.from(e.childNodes)) if ((c as XElement).tagName) collect(c as XElement); };
  collect(lunate);
  if (compiled) {
    const massOf = (names: string[]) => names.reduce((a, n) => a + (compiled.get(n)?.mass ?? 0), 0);
    const setInertial = (name: string, f: number) => {
      const c = compiled.get(name); if (!c) return;
      const b = byName('body', name)!;
      for (const ch of Array.from(b.childNodes)) if ((ch as XElement).tagName === 'inertial') b.removeChild(ch);
      const inn = doc.createElement('inertial');
      inn.setAttribute('pos', c.ipos.map(fmt).join(' '));
      inn.setAttribute('quat', c.iquat.map(fmt).join(' '));
      inn.setAttribute('mass', fmt(c.mass * f));
      inn.setAttribute('diaginertia', c.inertia.map((x) => fmt(Math.max(x * f, 1e-9))).join(' '));
      b.insertBefore(inn, b.firstChild);
    };
    const fU = (PI.upperArmMassFraction.v * M) / massOf(['humerus_r']);
    const fF = (PI.forearmMassFraction.v * M) / massOf(['ulna_r', 'radius_r']);
    const fH = (PI.handMassFraction.v * M) / massOf(handBodies);
    setInertial('humerus_r', fU);
    setInertial('ulna_r', fF); setInertial('radius_r', fF);
    for (const n of handBodies) setInertial(n, fH);
    // Replace MyoArm's 1e-4 kg·m² inertia floor (centre of mass at the joint) by uniform-cylinder
    // segments: CoM at 45 % of the segment, inertia from mass, length and radius.
    const segRadius = (n: string) => /distph|distal_thumb/.test(n) ? PI.fingerSegmentRadius.v[2] : /midph|proximal_thumb/.test(n) ? PI.fingerSegmentRadius.v[1] : /proxph/.test(n) ? PI.fingerSegmentRadius.v[0] : /mc_r$/.test(n) ? PI.metacarpalRadius.v : 0;
    for (const n of handBodies) {
      const r = segRadius(n);
      const b = byName('body', n)!;
      const inn = Array.from(b.childNodes).find((ch) => (ch as XElement).tagName === 'inertial') as XElement | undefined;
      if (!inn) continue;
      const mass = Number(inn.getAttribute('mass'));
      if (r === 0) { // carpal bones: small spheres
        const I = 0.4 * mass * 0.008 ** 2;
        inn.setAttribute('diaginertia', [I, I, I].map(fmt).join(' '));
        continue;
      }
      // segment vector: to the child body, or to the fingertip site for distal phalanges
      const childBody = Array.from(b.childNodes).find((ch) => (ch as XElement).tagName === 'body') as XElement | undefined;
      const tipSite = Array.from(b.childNodes).find((ch) => (ch as XElement).tagName === 'site' && /tip/.test((ch as XElement).getAttribute('name') ?? '')) as XElement | undefined;
      let v = childBody ? childBody.getAttribute('pos')!.split(' ').map(Number) : tipSite ? tipSite.getAttribute('pos')!.split(' ').map((x) => Number(x) * 1.15) : [0, -0.02, 0];
      const L = Math.hypot(...v);
      v = v.map((x) => x / L);
      const It = (mass * (3 * r * r + L * L)) / 12, Ia = (mass * r * r) / 2;
      // full inertia about the CoM in the body frame: Ia·uuᵀ + It·(I − uuᵀ)
      const I = (a: number, c: number) => (a === c ? It : 0) + (Ia - It) * v[a] * v[c];
      inn.removeAttribute('quat');
      inn.removeAttribute('diaginertia');
      inn.setAttribute('pos', v.map((x) => fmt(x * L * 0.45)).join(' '));
      inn.setAttribute('fullinertia', [I(0, 0), I(1, 1), I(2, 2), I(0, 1), I(0, 2), I(1, 2)].map(fmt).join(' '));
    }
  }

  // ---------------------------------------------------------------- soft trunk–arm contact
  for (const pr of all('pair')) {
    pr.setAttribute('solref', `${fmt(PI.trunkArmContact.v[0])} ${fmt(PI.trunkArmContact.v[1])}`);
    pr.setAttribute('friction', '0.6 0.6 0.005 0.0001 0.0001');
  }
  // ---------------------------------------------------------------- segment lengths (Buchholz 1992)
  /** Lengthens a bone along its own frame: child body/site/geom positions, collision capsule
   *  half-lengths and the bone mesh scale. Wrap surfaces keep their shape. */
  const scaleSegment = (bodyName: string, sc: number, meshName: string) => {
    const b = byName('body', bodyName)!;
    const scalePos = (e: XElement) => { const p = e.getAttribute('pos'); if (p) e.setAttribute('pos', p.split(' ').map((x) => fmt(Number(x) * sc)).join(' ')); };
    for (const ch of Array.from(b.childNodes)) {
      const e = ch as XElement;
      if (!e.tagName || e.tagName === 'joint' || e.tagName === 'inertial') continue;
      scalePos(e);
      if (e.tagName === 'geom' && /coll/.test(e.getAttribute('class') ?? '') && !e.getAttribute('type')) {
        const sz = e.getAttribute('size'); if (sz) { const v = sz.split(' ').map(Number); if (v.length >= 2) v[1] *= sc; e.setAttribute('size', v.map(fmt).join(' ')); }
      }
    }
    const mesh = all('mesh').find((m) => m.getAttribute('name') === meshName);
    if (mesh) mesh.setAttribute('scale', `${fmt(sc)} ${fmt(sc)} ${fmt(sc)}`);
  };
  scaleSegment('firstmc_r', PI.thumbMetacarpalScale.v, '1mc_r');
  scaleSegment('proximal_thumb_r', PI.thumbProximalScale.v, 'thumbprox_r');
  for (const d of [2, 3, 4, 5]) {
    scaleSegment(`${d}proxph_r`, PI.fingerPhalanxScale.v, `${d}proxph_r`);
    scaleSegment(`midph${d}_r`, PI.fingerPhalanxScale.v, `${d}midph_r`);
  }
  // thumb opposition: the metacarpal rotates about its own axis as the CMC flexes
  {
    const b = byName('body', 'firstmc_r')!;
    const prox = byName('body', 'proximal_thumb_r')!.getAttribute('pos')!.split(' ').map(Number);
    const n = Math.hypot(...prox);
    const j = doc.createElement('joint');
    j.setAttribute('name', 'cmc_rotation');
    j.setAttribute('type', 'hinge');
    j.setAttribute('axis', prox.map((x) => fmt(x / n)).join(' '));
    j.setAttribute('range', '-0.5 0.5');
    j.setAttribute('limited', 'true');
    j.setAttribute('damping', fmt(PI.fingerDamping.v));
    j.setAttribute('armature', fmt(PI.fingerArmature.v));
    const abd = byName('joint', 'cmc_abduction')!;
    b.insertBefore(j, abd.nextSibling);
  }

  // ---------------------------------------------------------------- hand arch: 4th/5th CMC flexion
  for (const [bodyName, jname, rng] of [['fourthmc_r', 'cmc4_flexion_r', PI.cmc4Range.v], ['fifthmc_r', 'cmc5_flexion_r', PI.cmc5Range.v]] as const) {
    const b = byName('body', bodyName)!;
    const j = doc.createElement('joint');
    j.setAttribute('name', jname);
    j.setAttribute('type', 'hinge');
    j.setAttribute('axis', '1 0 0'); // flexion about the metacarpal base (body x ≈ radio-ulnar axis)
    j.setAttribute('range', r2(rng as [number, number]));
    j.setAttribute('limited', 'true');
    j.setAttribute('stiffness', fmt(PI.cmcStiffness.v));
    j.setAttribute('damping', fmt(PI.fingerDamping.v));
    j.setAttribute('armature', fmt(PI.fingerArmature.v));
    const first = Array.from(b.childNodes).find((n) => (n as XElement).tagName && (n as XElement).tagName !== 'inertial');
    b.insertBefore(j, first ?? null);
  }
  // thumb CMC: shift the flexion–extension axis proximally so the two saddle axes do not intersect
  {
    const prox = byName('body', 'proximal_thumb_r')!.getAttribute('pos')!.split(' ').map(Number);
    const n = Math.hypot(...prox);
    const off = prox.map((x) => (-x / n) * PI.thumbCmcAxisOffset.v);
    byName('joint', 'cmc_flexion')!.setAttribute('pos', off.map(fmt).join(' '));
  }

  // ---------------------------------------------------------------- passive muscle force calibration
  if (muscles) {
    const sc = SIM.muscles.passiveForceScale.v;
    const widened: string[] = [];
    for (const g of all('general')) {
      const mm = muscles.get(g.getAttribute('name') ?? '');
      if (!mm) continue;
      const b = [...mm.biasprm]; b[7] *= sc;
      const gp = [...mm.gainprm];
      // peak force from the documented source (config muscleForce, Stage B); MuJoCo's muscle model
      // reads it from gainprm[2] and biasprm[2]
      const F0src = muscleF0(g.getAttribute('name') ?? '');
      if (F0src !== undefined) { gp[2] = F0src; b[2] = F0src; }
      g.setAttribute('biasprm', b.slice(0, 9).map(fmt).join(' '));
      g.setAttribute('gainprm', gp.slice(0, 9).map(fmt).join(' '));
      // MuJoCo normalises muscle length by the actuator length range. MyoArm's ranges were computed
      // for its own hand geometry; after the segment scaling and the added CMC joints some muscles
      // (notably the lumbricals: 3.4 mm range) leave them and their passive force saturates. The range
      // is widened to cover the length envelope sampled on THIS model (union with MyoArm's range).
      const name = g.getAttribute('name') ?? '';
      const smp = mtuRange?.get(name), lr = (g.getAttribute('lengthrange') ?? '').split(' ').map(Number);
      // (hand intrinsics only: the upper-arm sampling envelope includes non-physiological combined
      // extremes, and MyoArm's shoulder/elbow ranges match its validated geometry)
      if (smp && lr.length === 2 && /^(RI|LU_RB|UI_UB|OP)/.test(name)) {
        const nl = [Math.min(lr[0], smp[0]), Math.max(lr[1], smp[1])];
        if (nl[0] < lr[0] - 1e-4 || nl[1] > lr[1] + 1e-4) {
          widened.push(`${name} ${(1000 * (lr[1] - lr[0])).toFixed(1)}→${(1000 * (nl[1] - nl[0])).toFixed(1)} mm`);
          g.setAttribute('lengthrange', nl.map(fmt).join(' '));
          // gainprm/biasprm[2] (peak force) stay; MuJoCo's L0 follows the new range
        }
      }
    }
    if (widened.length) console.log(`muscle length ranges widened: ${widened.join(', ')}`);
  }

  // ---------------------------------------------------------------- forearm-rotator wrapping (Stage B)
  // The biceps tendons wrap around the radial neck as the radius rotates (cylinder taken from the
  // bone mesh, config radiusWraps); without it the biceps loses and reverses its supination moment
  // arm at the pianist's ≈ 70° of pronation. (Pronator teres: see config — not fixable this way.)
  {
    const W = SIM.muscles.radiusWraps.v;
    const radius = byName('body', 'radius_r')!, ulna = byName('body', 'ulna_r')!;
    const quatZto = (a: number[]) => { const n = Math.hypot(...a), x = a[0] / n, y = a[1] / n, z = a[2] / n; const w = 1 + z; if (w < 1e-9) return [0, 1, 0, 0]; const q = [w, -y, x, 0]; const m = Math.hypot(...q); return q.map((v) => v / m); };
    const addCyl = (name: string, c: { pos: number[]; axis: number[]; radius: number; halfLength: number }) => {
      const g = doc.createElement('geom');
      g.setAttribute('name', name); g.setAttribute('class', 'myoarm_wrap'); g.setAttribute('type', 'cylinder');
      g.setAttribute('size', `${fmt(c.radius)} ${fmt(c.halfLength)}`); g.setAttribute('pos', c.pos.map(fmt).join(' '));
      g.setAttribute('quat', quatZto(c.axis).map(fmt).join(' ')); g.setAttribute('contype', '0'); g.setAttribute('conaffinity', '0');
      radius.appendChild(g);
    };
    addCyl('radius_BIC_wrap', W.BIC);
    // side site: the tendons wind around the anteromedial side of the radial neck
    const side = doc.createElement('site');
    side.setAttribute('name', 'radius_BIC_wrap_side_r');
    side.setAttribute('pos', W.BIC.pos.map((c, i) => fmt(c + (W.BIC.radius + 0.006) * W.bicSide[i])).join(' '));
    radius.appendChild(side);
    const tendon = (n: string) => all('spatial').find((e) => e.getAttribute('name') === n)!;
    const insertBefore = (t: XElement, siteName: string, nodes: XElement[]) => {
      const ref = (Array.from(t.childNodes) as XElement[]).find((c) => c.tagName === 'site' && c.getAttribute('site') === siteName)!;
      for (const nd of nodes) t.insertBefore(nd, ref);
    };
    const pathSite = (name: string) => { const e = doc.createElement('site'); e.setAttribute('site', name); return e; };
    const pathGeom = (name: string, sidesite?: string) => { const e = doc.createElement('geom'); e.setAttribute('geom', name); if (sidesite) e.setAttribute('sidesite', sidesite); return e; };
    for (const [mus, ins] of [['BIClong', 'BIClong_BIClong-P10_r'], ['BICshort', 'BICshort_BICshort-P6_r']] as [string, string][]) {
      const s = doc.createElement('site');
      s.setAttribute('name', `${mus}_radius_via_r`); s.setAttribute('pos', W.bicVia[mus].map(fmt).join(' '));
      ulna.appendChild(s);
      insertBefore(tendon(`${mus}_tendon`), ins, [pathSite(`${mus}_radius_via_r`), pathGeom('radius_BIC_wrap', 'radius_BIC_wrap_side_r')]);
    }
  }

  // ---------------------------------------------------------------- extensor routing at the DIP
  // MyoHand's terminal-tendon path gives some fingers twice the DIP extension moment arm measured
  // by An et al. 1983; the path points around the DIP (wrap cylinder, its side site, and the
  // extensor via-points on the middle/distal phalanx next to the joint) are moved toward the bone
  // axis by a per-finger factor.
  {
    const ord = ['', '', 'Second', 'Third', 'Fourth', 'Fifth'];
    const fac = PI.extensorDipRoutingScale.v;
    const v3 = (e: XElement, a: string) => (e.getAttribute(a) ?? '0 0 0').split(' ').map(Number);
    for (const dg of [2, 3, 4, 5]) {
      const sc = fac[dg];
      const dist = byName('body', `distph${dg}_r`)!;
      const jp = v3(dist, 'pos'); // DIP position in the middle-phalanx frame
      const n = Math.hypot(...jp), ax = jp.map((x) => x / n);
      // scale the component perpendicular to the bone axis through point o
      const squeeze = (e: XElement, o: number[]) => {
        const p = v3(e, 'pos'), rel = p.map((x, i) => x - o[i]);
        const along = rel[0] * ax[0] + rel[1] * ax[1] + rel[2] * ax[2];
        e.setAttribute('pos', rel.map((x, i) => o[i] + ax[i] * along + (x - ax[i] * along) * sc).map(fmt).join(' '));
      };
      const wrap = byName('geom', `${ord[dg]}md_wrap`)!;
      squeeze(wrap, jp);
      const sz = v3(wrap, 'size'); wrap.setAttribute('size', `${fmt(sz[0] * sc)} ${fmt(sz[1])}`);
      const tendons = dg === 5 ? ['EDC5', 'EDM'] : dg === 2 ? ['EDC2', 'EIP'] : [`EDC${dg}`];
      const done = new Set<XElement>();
      for (const t of tendons) {
        const ten = byName('spatial', `${t}_tendon`)!;
        const kids = Array.from(ten.childNodes).filter((c) => (c as XElement).tagName) as XElement[];
        const wi = kids.findIndex((c) => c.getAttribute('geom') === `${ord[dg]}md_wrap`);
        const side = kids[wi]?.getAttribute('sidesite');
        // the via-point just before the wrap (middle phalanx) and every point after it (distal phalanx)
        const pts = [kids[wi - 1], ...kids.slice(wi + 1)].map((c) => c?.getAttribute('site')).filter(Boolean) as string[];
        if (side) pts.push(side);
        for (const sn of pts) {
          const se = byName('site', sn)!;
          if (done.has(se)) continue; done.add(se);
          const body = (se.parentNode as XElement).getAttribute('name');
          squeeze(se, body === `distph${dg}_r` ? [0, 0, 0] : jp);
        }
      }
    }
  }

  // ---------------------------------------------------------------- omitted vendor via points (Stage C)
  // MyoArm defines these path sites next to the finger joints (as for the neighbouring digits) but
  // leaves them out of their own tendon paths; the tendons then bowstring across the joint.
  for (const { tendon, site, after } of PI.omittedViaPoints.v) {
    const ten = byName('spatial', tendon), anchor = ten && (Array.from(ten.childNodes) as XElement[]).find((c) => c.tagName === 'site' && c.getAttribute('site') === after);
    if (!ten || !anchor || !byName('site', site)) throw new Error(`omitted via point ${site}: ${tendon} or ${after} not found`);
    if ((Array.from(ten.childNodes) as XElement[]).some((c) => c.tagName === 'site' && c.getAttribute('site') === site)) throw new Error(`${site} is already in ${tendon}`);
    const e = doc.createElement('site'); e.setAttribute('site', site);
    ten.insertBefore(e, anchor.nextSibling);
  }

  // ---------------------------------------------------------------- flexor / lumbrical routing
  // Via-points next to a finger joint moved toward (factor < 1) or away from (> 1) the bone axis, to
  // bring MyoHand's moment arms to An et al. 1983: FDP at the PIP (too large) and the lumbricals at
  // the MCP (too small: their path ran almost through the joint instead of palmar to the deep
  // transverse metacarpal ligament).
  {
    const v3 = (e: XElement, a: string) => (e.getAttribute(a) ?? '0 0 0').split(' ').map(Number);
    const mcName = ['', '', 'secondmc_r', 'thirdmc_r', 'fourthmc_r', 'fifthmc_r'];
    for (const corr of PI.fingerRoutingCorrections.v) {
      for (const [dgS, fac] of Object.entries(corr.factors)) {
        const dg = Number(dgS);
        const parent = corr.joint === 'pip' ? `${dg}proxph_r` : mcName[dg];
        const child = corr.joint === 'pip' ? `midph${dg}_r` : `${dg}proxph_r`;
        const jp = v3(byName('body', child)!, 'pos');
        const n = Math.hypot(...jp), ax = jp.map((x) => x / n);
        const ten = byName('spatial', `${corr.muscle}${dg}_tendon`)!;
        const sites = (Array.from(ten.childNodes).filter((c) => (c as XElement).tagName === 'site') as XElement[]).map((c) => byName('site', c.getAttribute('site')!)!);
        for (const se of sites) {
          const body = (se.parentNode as XElement).getAttribute('name');
          const o = body === parent ? jp : body === child ? [0, 0, 0] : null;
          if (!o) continue;
          const p = v3(se, 'pos'), rel = p.map((x, i) => x - o[i]);
          if (Math.hypot(...rel) > corr.radius) continue;
          const along = rel[0] * ax[0] + rel[1] * ax[1] + rel[2] * ax[2];
          se.setAttribute('pos', rel.map((x, i) => o[i] + ax[i] * along + (x - ax[i] * along) * fac).map(fmt).join(' '));
        }
      }
    }
  }

  // Conservative intrinsic terminal branches and finger-only juncturae coordinates.
  // These are simplified pulley transmissions, not reconstructed anatomical bands.
  // Reuse the already corrected EDC distal geometry rather than inventing attachments.
  for (const digit of [2, 3, 4, 5]) {
    const edc = byName('spatial', `EDC${digit}_tendon`)!;
    const path = Array.from(edc.childNodes).filter(n => (n as XElement).tagName) as XElement[];
    const terminal = path.slice(-3); // middle-phalanx site, DIP wrap, distal site
    if (terminal.map(e => e.tagName).join(',') !== 'site,geom,site') throw new Error('Unexpected EDC terminal path');
    const share = SIM.muscles.extensorHood.v.lateralBandShare;
    if (!(share >= 0 && share <= 1)) throw new Error('Intrinsic terminal share must be in [0,1]');
    for (const name of [`LU_RB${digit}`, `RI${digit}`, `UI_UB${digit}`]) {
      if (share === 0) continue;
      const tendon = byName('spatial', `${name}_tendon`)!;
      const pulley = doc.createElement('pulley'); pulley.setAttribute('divisor', fmt(1 / share));
      tendon.appendChild(pulley);
      for (const e of terminal) tendon.appendChild(e.cloneNode(true));
    }
    const start = path.findIndex(e => e.tagName === 'site' && /mc_r$/.test((byName('site', e.getAttribute('site')!)!.parentNode as XElement).getAttribute('name') ?? ''));
    if (start < 0) throw new Error('No metacarpal anchor for juncturae coordinate');
    const finger = doc.createElement('spatial');
    finger.setAttribute('name', `EDC${digit}_finger_excursion`);
    for (const e of path.slice(start)) finger.appendChild(e.cloneNode(true));
    edc.parentNode!.appendChild(finger);
  }

  // ---------------------------------------------------------------- joint end stops
  // MuJoCo's default soft limits (20 ms time constant) let strong muscles drive joints far past
  // their range (e.g. 95° beyond full pronation under random co-activation): every arm joint gets a
  // stiff end stop, still ≥ 2 time steps.
  {
    const L = PI.jointLimitSoftness.v;
    const armRoot = byName('body', 'clavicle_r')!;
    const visit = (e: XElement) => {
      for (const c of Array.from(e.childNodes) as XElement[]) {
        if (!c.tagName) continue;
        if (c.tagName === 'joint') { c.setAttribute('solreflimit', `${fmt(L.timeconst)} ${fmt(L.dampratio)}`); c.setAttribute('solimplimit', `${fmt(L.d0)} ${fmt(L.dmax)} ${fmt(L.width)}`); }
        if (c.tagName === 'body') visit(c);
      }
    };
    visit(armRoot);
    // the arm is always driven (muscles, posture control): it must never be put to sleep
    armRoot.setAttribute('sleep', 'never');
  }

  // ---------------------------------------------------------------- fingertip pulp pads
  // The distal-phalanx collision capsules (and the thumb's) become soft pulp pads: direct stiffness /
  // damping (negative solref) with a position-dependent impedance (solimp) for the stiffening pulp,
  // pulp-on-key friction, and a higher priority than the key surfaces so these parameters govern
  // fingertip–key contact.
  {
    const P = PI.fingertipPad.v;
    // the capsule over the distal phalanx and the small ellipsoid at the very tip (what usually meets the key)
    const pads = ['distph2_coll_r', 'distph3_coll_r', 'distph4_coll_r', '5distph_coll_r', 'distal_thumb_coll_r', 'distph2_coll_2_r', 'distph3_coll_2_r', 'distph4_coll_2_r', '5distph_coll_2_r', 'distal_thumb_coll_2_r'];
    for (const n of pads) {
      const g = byName('geom', n);
      if (!g) throw new Error(`pad geom ${n} not found`);
      g.setAttribute('solref', `${fmt(-P.stiffness)} ${fmt(-P.damping)}`);
      g.setAttribute('solimp', `${fmt(P.d0)} ${fmt(P.dmax)} ${fmt(P.width)} 0.5 2`);
      g.setAttribute('friction', `${fmt(P.friction)} 0.005 0.0001`);
      g.setAttribute('priority', '2');
      g.setAttribute('condim', '3');
    }
  }

  // ---------------------------------------------------------------- compliant-tendon muscles
  // The long-tendon wrist/finger muscles become plain force actuators along their (wrapped) MyoArm
  // tendon paths; the force comes from the Hill model with an elastic tendon (src/physics/hill.ts).
  const hill: HillSpec[] = [];
  const comp = SIM.muscles.compliant.v;
  for (const g of all('general')) {
    const name = g.getAttribute('name') ?? '';
    if (!(name in comp)) continue;
    const [L0, alpha0] = comp[name];
    const mm = muscles?.get(name);
    const F0 = muscleF0(name) ?? (mm ? mm.gainprm[2] : Number((g.getAttribute('gainprm') ?? '0 0 100').split(' ')[2]));
    // muscle–tendon length range sampled on THIS model's geometry and joint ranges (pass 1)
    const lr = mtuRange?.get(name) ?? (g.getAttribute('lengthrange') ?? '0.3 0.35').split(' ').map(Number);
    // tendon slack length: fibres at optimal length at a set fraction of the MTU excursion
    const fr = SIM.muscles.optimalAtExcursion.v;
    const Ls = lr[0] + fr * (lr[1] - lr[0]) - L0 * Math.cos(alpha0);
    hill.push({ name, tendon: g.getAttribute('tendon')!, F0, L0, alpha0, Ls, Lrange: [lr[0], lr[1]] });
    for (const a of ['gainprm', 'biasprm', 'lengthrange', 'dynprm']) g.removeAttribute(a);
    g.setAttribute('dyntype', 'none'); g.setAttribute('gaintype', 'fixed'); g.setAttribute('biastype', 'none');
    g.setAttribute('gainprm', '1'); g.setAttribute('ctrllimited', 'true'); g.setAttribute('ctrlrange', `${fmt(-4 * F0)} 0`);
  }
  // juncturae tendinum: springs between EDC tendon excursions, applied in src/physics/muscles.ts

  // ---------------------------------------------------------------- pose-mode servos
  const act = Array.from(root.childNodes).find((n) => (n as XElement).tagName === 'actuator') as XElement;
  const stiff = { shoulder: PI.servoStiffnessShoulder.v, elbow: PI.servoStiffnessElbow.v, wrist: PI.servoStiffnessWrist.v, finger: PI.servoStiffnessFinger.v, thumb: PI.servoStiffnessThumb.v };
  for (const pj of POSE_JOINTS) {
    const j = byName('joint', pj.joint)!;
    const kp = stiff[pj.group];
    const e = doc.createElement('position');
    e.setAttribute('name', `servo_${pj.joint}`);
    e.setAttribute('joint', pj.joint);
    e.setAttribute('kp', fmt(kp));
    e.setAttribute('kv', fmt(kp * 0.06));
    e.setAttribute('ctrlrange', j.getAttribute('range') ?? '-3 3');
    e.setAttribute('ctrllimited', 'true');
    act.appendChild(e);
  }

  // ---------------------------------------------------------------- couplings
  {
    const eqEl = Array.from(root.childNodes).find((n) => (n as XElement).tagName === 'equality') as XElement;
    const addEq = (name: string, j1: string, j2: string, coef: number, solref?: [number, number]) => {
      const e = doc.createElement('joint');
      e.setAttribute('name', name); e.setAttribute('joint1', j1); e.setAttribute('joint2', j2);
      e.setAttribute('polycoef', `0 ${fmt(coef)} 0 0 0`);
      if (solref) e.setAttribute('solref', `${fmt(solref[0])} ${fmt(solref[1])}`);
      eqEl.appendChild(e);
    };
    // sign: with MyoArm's CMC flexion convention and the axis pointing distally, pronation of the
    // metacarpal is negative (verified: only this sign lets the thumb tip oppose the little fingertip)
    addEq('thumb_opposition_rotation', 'cmc_rotation', 'cmc_flexion', -PI.thumbOppositionRotation.v);
    for (const d of [2, 3, 4, 5]) addEq(`dip_pip_coupling_${d}`, d === 3 ? 'md3_flexion' : `md${d}_flexion_r`, d === 4 ? 'pm4_flexion' : `pm${d}_flexion_r`, PI.dipPipCoupling.v, PI.dipPipCouplingSoftness.v);
  }

  // ---------------------------------------------------------------- strip vendor header parts we replace
  for (const tag of ['compiler', 'statistic', 'visual', 'option', 'size']) for (const e of all(tag)) e.parentNode?.removeChild(e);

  // ---------------------------------------------------------------- piano keys within reach + bench
  const piano = pianoMjcf(SIM.piano.armSimulatedLowMidi.v, SIM.piano.armSimulatedHighMidi.v);
  const ser = new XMLSerializer();
  const top = (tag: string) => Array.from(root.childNodes).find((n) => (n as XElement).tagName === tag) as XElement | undefined;
  const inner = (tag: string) => {
    const e = top(tag);
    return e ? Array.from(e.childNodes).map((n) => ser.serializeToString(n)).join('') : '';
  };
  const benchTop = PI.benchHeight.v;
  const bench = `
    <body name="bench" pos="0 ${fmt(pos[1] - 0.09)} 0">
      <geom name="bench_top" type="box" size="0.3 0.17 0.04" pos="0 0 ${fmt(benchTop - 0.04)}" contype="0" conaffinity="0" group="1" rgba="0.05 0.05 0.05 1"/>
    </body>`;
  const meshes = Array.from(new Set(all('mesh').map((m) => m.getAttribute('file')).filter((f): f is string => !!f && f.endsWith('.stl'))));
  const xml = `<mujoco model="arm_scene">
  <!-- GENERATED by tools/build-model.ts from config/sim.config.ts + vendor/myoarm (Apache-2.0) — do not edit -->
  <compiler angle="radian" meshdir="." autolimits="true"/>
  <option timestep="${SIM.physics.timestep.v}" integrator="${SIM.physics.integrator.v}" jacobian="sparse" gravity="0 0 ${-SIM.physics.gravity.v}" sleep_tolerance="${SIM.physics.sleepTolerance.v}"><flag sleep="enable"/></option>
  <size memory="256M"/>
  <default>${inner('default')}${piano.defaults}
  </default>
  <asset>${inner('asset')}
    ${piano.asset}
  </asset>
  <worldbody>${inner('worldbody')}${bench}${piano.worldbody}
  </worldbody>
  <contact>${inner('contact')}
  </contact>
  <tendon>${inner('tendon')}
    ${piano.tendon}
  </tendon>
  <equality>${inner('equality')}
  </equality>
  <actuator>${inner('actuator')}
  </actuator>
</mujoco>
`;
  return { xml, meshes, hill };
}

