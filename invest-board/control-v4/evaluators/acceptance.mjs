import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const playwrightEntry = pathToFileURL(
  path.resolve('C:/Users/ypotu/.gemini/antigravity/scratch/fwdays-angular-factory/project-factory-next/node_modules/playwright/index.mjs')
).href;
const { chromium } = await import(playwrightEntry);

const baseUrl = process.env.FACTORY_BASE_URL;
const outputDir = process.env.FACTORY_OUTPUT_DIR;

const allCaseIds = [
  'top-10-opportunities',
  'momentum-rebound-10',
  'ex-bigtech-founders',
  'sector-filter-and-watchlist'
];

if (!baseUrl) {
  console.log(JSON.stringify({
    status: 'failed',
    cases: allCaseIds.map((id) => ({ id, status: 'failed', details: 'FACTORY_BASE_URL is not set' }))
  }));
  process.exit(1);
}

const cases = [];
let browser;

try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(baseUrl, { waitUntil: 'networkidle' });

  // Case 1: top-10-opportunities
  try {
    const section = page.getByTestId('opportunities-section');
    await section.waitFor({ state: 'visible', timeout: 5000 });
    const count = await section.getByTestId('opportunity-row').count();
    if (count === 10) {
      cases.push({ id: 'top-10-opportunities', status: 'passed' });
    } else {
      cases.push({ id: 'top-10-opportunities', status: 'failed', details: `Expected 10 opportunity-row items, got ${count}` });
    }
  } catch (err) {
    cases.push({ id: 'top-10-opportunities', status: 'failed', details: err.message });
  }

  // Case 2: momentum-rebound-10
  try {
    const section = page.getByTestId('momentum-section');
    await section.waitFor({ state: 'visible', timeout: 5000 });
    const count = await section.getByTestId('momentum-row').count();
    const firstText = count > 0 ? await section.getByTestId('momentum-row').first().innerText() : '';
    if (count === 10 && firstText.length > 0) {
      cases.push({ id: 'momentum-rebound-10', status: 'passed' });
    } else {
      cases.push({ id: 'momentum-rebound-10', status: 'failed', details: `Expected 10 momentum-row items, got ${count}` });
    }
  } catch (err) {
    cases.push({ id: 'momentum-rebound-10', status: 'failed', details: err.message });
  }

  // Case 3: ex-bigtech-founders
  try {
    const section = page.getByTestId('founders-section');
    await section.waitFor({ state: 'visible', timeout: 5000 });
    const count = await section.getByTestId('founder-row').count();
    const sectionText = await section.innerText();
    const mentionsBigTech = /google|microsoft/i.test(sectionText);
    if (count >= 4 && mentionsBigTech) {
      cases.push({ id: 'ex-bigtech-founders', status: 'passed' });
    } else {
      cases.push({ id: 'ex-bigtech-founders', status: 'failed', details: `Expected >=4 founder-row items mentioning Google/Microsoft, got count=${count}, mentionsBigTech=${mentionsBigTech}` });
    }
  } catch (err) {
    cases.push({ id: 'ex-bigtech-founders', status: 'failed', details: err.message });
  }

  // Case 4: sector-filter-and-watchlist
  try {
    const filter = page.getByTestId('sector-filter');
    await filter.waitFor({ state: 'visible', timeout: 5000 });
    const optionValues = await filter.locator('option').evaluateAll((els) =>
      els.map((el) => el.getAttribute('value') ?? '')
    );
    const nonAllVal = optionValues.find((v) => v.trim().toLowerCase() !== 'all');
    let filterWorked = false;
    if (nonAllVal !== undefined) {
      await filter.selectOption(nonAllVal);
      await page.waitForTimeout(100);
      const filteredCount = await page.getByTestId('opportunities-section').getByTestId('opportunity-row').count();
      filterWorked = filteredCount > 0 && filteredCount < 10;
      await filter.selectOption('all').catch(() => {});
      await page.waitForTimeout(50);
    }

    const addBtn = page.getByTestId('watchlist-add-btn').first();
    await addBtn.click();
    await page.waitForTimeout(50);
    await addBtn.click();
    await page.waitForTimeout(50);

    const watchlistCount = await page.getByTestId('watchlist-section').getByTestId('watchlist-item').count();
    const warning = await page.getByTestId('watchlist-warning').textContent().catch(() => '');
    const dedupWorked = watchlistCount === 1 && /duplicate|already/i.test(warning ?? '');

    if (filterWorked && dedupWorked) {
      cases.push({ id: 'sector-filter-and-watchlist', status: 'passed' });
    } else {
      cases.push({
        id: 'sector-filter-and-watchlist',
        status: 'failed',
        details: `filterWorked=${filterWorked}, watchlistCount=${watchlistCount}, warning="${warning}"`
      });
    }
  } catch (err) {
    cases.push({ id: 'sector-filter-and-watchlist', status: 'failed', details: err.message });
  }

  if (outputDir) {
    await fs.writeFile(
      path.join(outputDir, 'acceptance-summary.json'),
      JSON.stringify({ baseUrl, cases }, null, 2),
      'utf8'
    );
  }
} finally {
  if (browser) {
    await browser.close();
  }
}

const allPassed = cases.length === 4 && cases.every((c) => c.status === 'passed');
const report = {
  status: allPassed ? 'passed' : 'failed',
  cases,
  ...(outputDir ? { artifacts: ['acceptance-summary.json'] } : {})
};
console.log(JSON.stringify(report));
process.exit(allPassed ? 0 : 1);
