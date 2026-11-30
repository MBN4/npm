const { chromium, devices } = require('playwright');
// Browser smoke test for the NMWA portal. Usage: start the API (seeded, synthetic DB) and 'npx vite' in client/, then
// node scripts/welfare-e2e.cjs <output-dir>   (screenshots are written to <output-dir>/e2e/)
const S = process.argv[2]; const R = String(Date.now()).slice(-6); const B = 'http://localhost:5173';
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watch = p => { p.on('pageerror', e => errors.push('pageerror: ' + e.message)); p.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); }); };
  // ---------- Mobile public flow
  const mctx = await browser.newContext({ ...devices['iPhone 13'] });
  const m = await mctx.newPage(); watch(m);
  await m.goto(B + '/'); await m.click('text=Blood Donor Portal >> nth=0'); await m.waitForURL(/\/blood\//);
  await m.screenshot({ path: S + '/e2e/m1-hub.png', fullPage: true });
  await m.click('a.p-action.is-blood');
  await m.click('label.w-group-opt:has-text("O+")');
  await m.fill('input[type=tel]', '0300 1' + R);
  await m.click('summary'); await m.fill('input[placeholder^="e.g. Mayo"]', 'Mayo Hospital'); await m.locator('.p-urgency label', { hasText: 'Emergency' }).click();
  await m.screenshot({ path: S + '/e2e/m2-request.png', fullPage: true });
  await m.click('button:has-text("Submit request")');
  await m.waitForSelector('.p-ref');
  const ref = await m.textContent('.p-ref'); const code = await m.textContent('.w-code strong');
  await m.screenshot({ path: S + '/e2e/m3-confirm.png', fullPage: true });
  await m.click('text=Track this request'); await m.fill('input[placeholder="8 characters"]', code); await m.click('button:has-text("Track request")');
  await m.waitForSelector('.p-timeline'); await m.screenshot({ path: S + '/e2e/m4-track.png', fullPage: true });
  // donor registration
  await m.goto(B + '/blood/#/donor');
  await m.fill('#' + await m.locator('label:has-text("Full name")').getAttribute('for'), 'Ayesha Synthetic ' + R);
  await m.click('label.w-group-opt:has-text("O+")');
  await m.fill('input[aria-label="Age in years"]', '29');
  await m.locator('input[type=tel]').first().fill('0301 7' + R);
  await m.fill('input[placeholder="e.g. Islampura"]', 'Islampura');
  await m.locator('label.w-check', { hasText: 'may store these details' }).click();
  await m.click('button:has-text("Register as donor")'); await m.waitForSelector('.p-ref');
  const donorCode = await m.textContent('.p-ref');
  await m.screenshot({ path: S + '/e2e/m5-donor-done.png', fullPage: true });
  // ---------- Desktop staff flow
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage(); watch(p);
  await p.goto(B + '/welfare/'); await p.fill('input[autocomplete=username]', 'admin'); await p.fill('input[type=password]', 'admin123'); await p.click('button:has-text("Sign in")');
  await p.waitForSelector('.a-stats'); await p.waitForTimeout(400);
  await p.screenshot({ path: S + '/e2e/d1-dashboard.png', fullPage: true });
  await p.goto(B + '/welfare/#/requests'); await p.waitForSelector('table'); await p.screenshot({ path: S + '/e2e/d2-requests.png' });
  await p.click(`text=${ref}`); await p.waitForSelector('text=Suggested donors'); await p.waitForTimeout(500);
  await p.screenshot({ path: S + '/e2e/d3-request.png', fullPage: true });
  await p.locator('input[aria-label="Select Ayesha Synthetic ' + R + '"]').check(); await p.click('button:has-text("Shortlist")'); await p.waitForSelector('.a-match');
  await p.click('button:has-text("Contacted")'); await p.waitForTimeout(400);
  await p.click('.a-match button:has-text("Confirmed")'); await p.waitForTimeout(400);
  await p.click('.a-match button:has-text("Share consent")'); await p.click('.w-modal button:has-text("Record consent")'); await p.waitForTimeout(500);
  await p.click('.a-match button:has-text("Share contacts")'); await p.waitForSelector('text=Contacts released');
  await p.screenshot({ path: S + '/e2e/d4-shared.png', fullPage: true });
  await p.click('.w-modal button[aria-label=Close]');
  await p.goto(B + '/welfare/#/donors'); await p.waitForSelector('table'); await p.screenshot({ path: S + '/e2e/d5-donors.png' });
  await p.goto(B + '/welfare/#/camps'); await p.click('button:has-text("New camp")');
  await p.fill('input[placeholder^="e.g. Islampura"]', 'Islampura Blood Drive'); 
  const venue = await p.locator('label:has-text("Venue")').getAttribute('for'); await p.fill('#' + venue, 'Naveed Medical Complex');
  const st = await p.locator('label:has-text("Starts")').getAttribute('for'); await p.fill('#' + st, new Date(Date.now()+5*864e5).toISOString().slice(0,16));
  await p.click('button:has-text("Create camp")'); await p.waitForSelector('text=Camp desk');
  await p.click('button:has-text("Register new donor")');
  const fn = await p.locator('.w-modal label:has-text("Full name")').getAttribute('for'); await p.fill('#' + fn, 'Camp Synthetic Donor');
  await p.click('.w-modal label.w-group-opt:has-text("B+")'); await p.locator('.w-modal input[type=tel]').first().fill('0333 1' + R);
  await p.locator('.w-modal input[type=number]').first().fill('35');
  await p.click('.w-modal button:has-text("Register donor")'); await p.waitForSelector('text=Donor registered');
  await p.click('.w-modal button:has-text("Open donor record")'); await p.waitForTimeout(300);
  await p.goto(B + '/welfare/#/reports'); await p.waitForSelector('h2:has-text("Camp performance")'); await p.waitForTimeout(300);
  await p.screenshot({ path: S + '/e2e/d6-reports.png', fullPage: true });
  // public camps
  await m.goto(B + '/blood/#/camps'); await m.waitForSelector('.p-camp'); await m.screenshot({ path: S + '/e2e/m6-camps.png', fullPage: true });
  // mobile staff
  const mp = await mctx.newPage(); watch(mp); await mp.goto(B + '/welfare/'); await mp.fill('input[autocomplete=username]', 'admin'); await mp.fill('input[type=password]', 'admin123'); await mp.click('button:has-text("Sign in")'); await mp.waitForSelector('.a-stats'); await mp.screenshot({ path: S + '/e2e/m7-staff.png', fullPage: true });
  const overflowStaff = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log(JSON.stringify({ ref, code, donorCode, overflow, overflowStaff, errors }, null, 1));
  await browser.close();
})().catch(e => { console.error('FAILED', e); process.exit(1); });
