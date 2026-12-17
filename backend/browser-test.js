'use strict';

const http = require('node:http');
const { chromium } = require('playwright');

async function testBrowser() {
  let browser;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><title>Opera Cloud Browser runtime test</title><main>local runtime test</main>');
  });
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Could not allocate a local test port.');
    const url = `http://127.0.0.1:${address.port}/`;

    console.log('Launching headless Chromium…');
    browser = await chromium.launch({ headless: true });
    const profileA = await browser.newContext();
    const profileB = await browser.newContext();
    const pageA = await profileA.newPage();
    const pageB = await profileB.newPage();

    await pageA.goto(url, { waitUntil: 'domcontentloaded' });
    await pageB.goto(url, { waitUntil: 'domcontentloaded' });
    await pageA.evaluate(() => {
      localStorage.setItem('opera-profile-marker', 'profile-A');
      document.cookie = 'opera_profile=profile-A; path=/; SameSite=Lax';
    });
    await pageB.evaluate(() => {
      localStorage.setItem('opera-profile-marker', 'profile-B');
      document.cookie = 'opera_profile=profile-B; path=/; SameSite=Lax';
    });

    const a = await pageA.evaluate(() => ({ local: localStorage.getItem('opera-profile-marker'), cookie: document.cookie }));
    const b = await pageB.evaluate(() => ({ local: localStorage.getItem('opera-profile-marker'), cookie: document.cookie }));
    if (a.local !== 'profile-A' || !a.cookie.includes('profile-A')) throw new Error('Profile A storage marker was not retained.');
    if (b.local !== 'profile-B' || !b.cookie.includes('profile-B')) throw new Error('Profile B storage marker was not retained.');
    if (a.local === b.local || a.cookie === b.cookie) throw new Error('Browser contexts shared profile storage unexpectedly.');

    const stateA = await profileA.storageState();
    const stateB = await profileB.storageState();
    if (!stateA.cookies.some((cookie) => cookie.value === 'profile-A') || !stateB.cookies.some((cookie) => cookie.value === 'profile-B')) throw new Error('Profile storageState snapshots were not isolated.');

    console.log('PASS Chromium launch');
    console.log('PASS local browser navigation');
    console.log('PASS isolated localStorage and cookies across two BrowserContexts');
    console.log('PASS separate Playwright storageState snapshots');
    console.log('Browser runtime and profile-context isolation checks passed.');
  } catch (error) {
    console.error('Browser runtime test failed:', error.message);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }
}

testBrowser();
