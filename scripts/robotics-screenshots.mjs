/**
 * One-off helper: logs into the local NovaArc dev server and captures
 * screenshots of the Robotics feature into ./robotics/screenshots/.
 *
 * Usage: node scripts/robotics-screenshots.mjs
 * Requires the dev server running on http://localhost:5173 and the
 * superadmin credentials in the `credentials` file.
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'robotics', 'screenshots');
const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const PROJECT = process.env.ROBOTICS_PROJECT ?? 'rob_Rr7Pd2MouRkODczm';
// Active superadmin session id from local D1 (na_session cookie value).
const SESSION_ID = process.env.NA_SESSION ?? '';

mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
  console.log('captured', name);
}

async function main() {
  if (!SESSION_ID) throw new Error('Set NA_SESSION to a valid local session id');

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([
    {
      name: 'na_session',
      value: SESSION_ID,
      domain: 'localhost',
      path: '/',
      httpOnly: true,
      sameSite: 'Lax',
    },
  ]);
  const page = await context.newPage();

  // ── Robotics hub ─────────────────────────────────────────────────────
  await page.goto(`${BASE}/robotics`, { waitUntil: 'networkidle' });
  await sleep(1200);
  await shot(page, '01-robotics-hub');

  // ── Intake / new build ───────────────────────────────────────────────
  await page.goto(`${BASE}/robotics/new`, { waitUntil: 'networkidle' });
  await sleep(1000);
  await shot(page, '02-new-build-intake');

  // ── Workspace: full view (chat + timeline + visual) ──────────────────
  await page.goto(`${BASE}/robotics/${PROJECT}`, { waitUntil: 'networkidle' });
  await sleep(2500);
  await shot(page, '03-workspace-overview');

  // Scroll the chat to the interactive question cards / diagrams.
  const chat = page.locator('main').first();
  await chat.evaluate((el) => {
    const scroller = el.querySelector('[class*="overflow"]') ?? el;
    scroller.scrollTop = 0;
  }).catch(() => {});
  await sleep(800);
  await shot(page, '04-chat-questions');

  // ── Right panel tabs: visual, components, wiring, firmware ───────────
  for (const tab of ['visual', 'components', 'wiring', 'firmware']) {
    const btn = page.getByRole('button', { name: tab, exact: true }).first();
    if (await btn.count()) {
      await btn.click().catch(() => {});
      await sleep(tab === 'wiring' ? 3500 : 1500);
      await shot(page, `05-panel-${tab}`);
    }
  }

  await browser.close();
  console.log('DONE →', OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
