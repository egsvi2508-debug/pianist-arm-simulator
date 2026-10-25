/**
 * npm run perf [quality...] — real-hardware performance in headless Chrome (GPU via ANGLE/GL):
 * render frame rate, physics cost per step and the fraction of real time the physics keeps up,
 * measured over 10 s after warm-up, for each quality level.
 */
import { chromium } from 'playwright';
import { createServer } from 'vite';
import fs from 'node:fs';

const qualities = process.argv.slice(2).length ? process.argv.slice(2) : ['low', 'medium', 'high'];
const view = process.env.VIEW ?? 'pianist';
const server = await createServer({ server: { port: 5198, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch({
  executablePath: fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined,
  args: ['--use-angle=gl', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
for (const q of qualities) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', (e) => console.log(`  [pageerror] ${e.message}`));
  await page.goto(`http://127.0.0.1:5198/?view=${view}&quality=${q}`);
  await page.waitForFunction('window.sim && window.sim.ready()', null, { timeout: 240000 });
  await page.waitForTimeout(6000);
  const r = await page.evaluate(async () => {
    const s = (window as unknown as { sim: { frames(): number; stats(): { stepMs: number; realtime: number }; time(): Promise<number> } }).sim;
    const f0 = s.frames(), t0 = await s.time(), w0 = performance.now();
    (s as unknown as { perf(): unknown }).perf();
    await new Promise((res) => setTimeout(res, 10000));
    const f1 = s.frames(), t1 = await s.time(), w1 = performance.now();
    const P = (s as unknown as { perf(): Record<string, number> }).perf();
    const R = (window as unknown as { sim: { three: { R: { renderer: { info: { render: { triangles: number; calls: number } }; getPixelRatio(): number }; renderScale: number } } } }).sim.three.R;
    return { fps: ((f1 - f0) * 1000) / (w1 - w0), simPerWall: (t1 - t0) / ((w1 - w0) / 1000), stepMs: s.stats().stepMs, tris: R.renderer.info.render.triangles, calls: R.renderer.info.render.calls, pr: R.renderer.getPixelRatio(), P };
  });
  console.log(`${q.padEnd(7)} render ${r.fps.toFixed(1)} fps | physics ${r.stepMs.toFixed(2)} ms/step | simulated/real time ${(r.simPerWall * 100).toFixed(0)} % | ${(r.tris / 1e6).toFixed(2)} M triangles, ${r.calls} draw calls, pixel ratio ${r.pr.toFixed(2)} | main thread: render() ${r.P.renderCpuMs.toFixed(1)} ms/frame, frame msg ${r.P.applyFrameMs.toFixed(1)} ms × ${r.P.frameMsgs}`);
  await page.close();
}
await browser.close();
await server.close();
