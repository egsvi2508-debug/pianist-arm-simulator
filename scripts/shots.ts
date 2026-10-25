/**
 * npm run shots [phaseN] — headless Chrome (SwiftShader WebGL) screenshots of fixed states.
 * Each shot: URL params + a list of window.sim calls, then waits for rendered frames.
 */
import { chromium, Page } from 'playwright';
import { createServer } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

interface Shot { name: string; query?: string; steps?: (p: Page) => Promise<void>; size?: [number, number] }

const sim = (p: Page, code: string) => p.evaluate(code);
const waitFrames = async (p: Page, n: number) => {
  const f0 = (await p.evaluate('window.sim.frames()')) as number;
  await p.waitForFunction(`window.sim.frames() >= ${f0 + n}`, null, { timeout: 120000 });
};

declare global { interface Window { __pose: unknown } }
const PHASES: Record<string, Shot[]> = {
  phase1: [
    { name: '01_pianist_view', query: 'view=pianist&ui=0' },
    { name: '02_overview', query: 'view=overview&ui=0' },
    { name: '03_side', query: 'view=side&ui=0' },
    { name: '04_top', query: 'view=top&ui=0' },
    { name: '05_under_keys', query: 'view=under&ui=0' },
    { name: '06_keys_closeup', query: 'view=hand&ui=0' },
    {
      name: '07_keys_pressed', query: 'view=hand&ui=0', steps: async (p) => {
        await sim(p, 'window.sim.pause(true)');
        await sim(p, 'window.sim.keyForce(60, 6); window.sim.keyForce(64, 6); window.sim.keyForce(66, 6); window.sim.keyForce(67, 6)');
        const t = (await p.evaluate('window.sim.time()')) as number;
        await p.evaluate(`window.sim.seek(${t + 0.5})`);
      },
    },
    { name: '08_front', query: 'view=front&ui=0' },
    { name: '11_interior', query: 'view=interior&ui=0' },
    {
      name: '12_action_section', query: 'view=action&ui=0', steps: async (p) => {
        await p.evaluate('window.sim.pause(true)');
        await p.evaluate('window.sim.keyForce(76, 4)');
        const t = (await p.evaluate('window.sim.time()')) as number;
        await p.evaluate(`window.sim.seek(${t + 0.6})`);
      },
    },
    { name: '13_action_rest', query: 'view=action&ui=0' },
    {
      name: '10_under_pressed', query: 'view=under&ui=0', steps: async (p) => {
        await p.evaluate('window.sim.pause(true)');
        await p.evaluate('window.sim.keyForce(60, 6); window.sim.keyForce(62, 3); window.sim.keyForce(61, 6)');
        const t = (await p.evaluate('window.sim.time()')) as number;
        await p.evaluate(`window.sim.seek(${t + 0.5})`);
      },
    },
    { name: '09_with_ui', query: 'view=pianist' },
  ],
};

const pose = (p: Page, preset: string) => p.evaluate(`(async () => {
  const P = window.__pose; const btn = [...document.querySelectorAll('button')].find((b) => b.textContent === '${preset}');
  btn.click();
})()`);
const armShot = (name: string, view: string, preset: string): Shot => ({
  name, query: `view=${view}&ui=0`, steps: async (p) => { await pose(p, preset); await p.waitForTimeout(400); const t = (await p.evaluate('window.sim.time()')) as number; await p.evaluate(`window.sim.pause(true)`); await p.evaluate(`window.sim.seek(${t + 1.2})`); },
});
PHASES.phase2 = [
  armShot('01_cg_front', 'arm-front', 'C–G position'),
  armShot('02_cg_side', 'arm-side', 'C–G position'),
  armShot('03_cg_top', 'arm-top', 'C–G position'),
  armShot('04_cg_hand', 'hand', 'C–G position'),
  armShot('05_cg_pianist', 'pianist', 'C–G position'),
  armShot('06_pronation_front', 'arm-front', 'full pronation'),
  armShot('07_supination_front', 'arm-front', 'full supination'),
  armShot('08_supination_hand', 'hand', 'full supination'),
  armShot('09_fist_hand', 'hand', 'fist'),
  armShot('10_spread_hand', 'arm-top', 'spread hand'),
  armShot('11_neutral_side', 'arm-side', 'neutral (anatomical)'),
  { name: '12_with_ui', query: 'view=arm-front' },
  {
    name: '13_shrug_front', query: 'view=arm-front&ui=0', steps: async (p) => {
      await p.evaluate('window.sim.cmd("girdle", 0.2, 0)');
      const t = (await p.evaluate('window.sim.time()')) as number; await p.evaluate('window.sim.pause(true)'); await p.evaluate(`window.sim.seek(${t + 1.0})`);
    },
  },
  armShot('14_cg_side_close', 'arm-side', 'C–G position'),
];

const clickBtn = (p: Page, text: string) => p.evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
const settle = async (p: Page, sec: number) => { const t = (await p.evaluate('window.sim.time()')) as number; await p.evaluate('window.sim.pause(true)'); await p.evaluate(`window.sim.seek(${t + sec})`); };
const muscleShot = (name: string, view: string, preset: string | null, sec = 1.0, ui = false): Shot => ({
  name, query: `view=${view}${ui ? '' : '&ui=0'}`, steps: async (p) => { if (preset) await clickBtn(p, preset); await settle(p, sec); },
});
PHASES.phase3 = [
  muscleShot('01_hold_front', 'arm-front', null, 1.5),
  muscleShot('02_hold_side', 'arm-side', null, 1.5),
  muscleShot('03_hold_hand', 'hand', null, 1.5),
  muscleShot('04_biceps20_side', 'arm-side', 'biceps 20 %', 0.8),
  muscleShot('05_edc4_hand', 'hand', 'lift finger 4 (EDC4)', 0.6),
  muscleShot('06_claw_hand', 'hand', 'claw (EDC + FDP)', 0.6),
  muscleShot('07_intrinsic_plus_hand', 'hand', 'intrinsic plus (lumbricals)', 0.6),
  muscleShot('08_pianist', 'pianist', null, 1.0),
  { name: '09_limp_front', query: 'view=arm-front&ui=0', steps: async (p) => { await clickBtn(p, 'limp'); await settle(p, 2.0); } },
  muscleShot('10_with_ui', 'arm-front', 'wrist co-contraction', 0.6, true),
];

const presetShot = (name: string, view: string, preset: string, atAfterStart: number, ui = false): Shot => ({
  name, query: `view=${view}${ui ? '' : '&ui=0'}`, steps: async (p) => {
    await p.evaluate('window.sim.pause(true)');
    const t = (await p.evaluate('window.sim.time()')) as number;
    await p.evaluate(`window.sim.cmd('preset', '${preset}')`);
    await p.evaluate(`window.sim.seek(${t + atAfterStart})`);
    if (ui) await p.evaluate(`(() => { const el = document.querySelector('.panel.technique'); if (el) el.classList.remove('collapsed'); })()`);
  },
});
PHASES.phase4 = [
  presetShot('01_finger_strike_impact', 'hand', 'fingerStrike', 0.4 + 0.47),
  presetShot('02_finger_strike_raised', 'hand', 'fingerStrike', 0.4 + 0.38),
  presetShot('03_arm_drop_landing', 'hand', 'armDrop', 0.4 + 0.51),
  presetShot('04_arm_drop_side', 'arm-side', 'armDrop', 0.4 + 0.51),
  presetShot('05_rotation_thumb', 'hand', 'rotation', 0.4 + 0.40),
  presetShot('06_five_finger_thumb', 'hand', 'fiveFinger', 0.4 + 1.03),
  presetShot('07_five_finger_middle', 'hand', 'fiveFinger', 0.4 + 3.59),
  presetShot('08_five_finger_little', 'hand', 'fiveFinger', 0.4 + 6.18),
  presetShot('09_chart_after_finger_strike', 'hand', 'fingerStrike', 0.4 + 1.6, true),
];

async function main() {
  const phase = process.argv[2] ?? 'phase1';
  const shots = PHASES[phase];
  if (!shots) throw new Error(`unknown phase ${phase}`);
  const outDir = path.resolve('shots', phase);
  fs.mkdirSync(outDir, { recursive: true });
  const server = await createServer({ server: { port: 5199, host: '127.0.0.1' }, logLevel: 'error' });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
    args: ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu', '--autoplay-policy=no-user-gesture-required'],
  });
  const only = process.argv[3];
  for (const s of shots) {
    if (only && !s.name.includes(only)) continue;
    const page = await browser.newPage({ viewport: { width: s.size?.[0] ?? 1600, height: s.size?.[1] ?? 900 } });
    page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') console.log(`  [console] ${m.text()}`); });
    const t0 = Date.now();
    await page.goto(`http://127.0.0.1:5199/?${s.query ?? ''}&quality=${process.env.Q ?? 'high'}`);
    await page.waitForFunction('window.sim && window.sim.ready()', null, { timeout: 240000 });
    await waitFrames(page, 3);
    if (s.steps) await s.steps(page);
    await page.waitForTimeout(500);
    await waitFrames(page, 4);
    await page.screenshot({ path: path.join(outDir, `${s.name}.png`) });
    console.log(`  ${s.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    await page.close();
  }
  await browser.close();
  await server.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
