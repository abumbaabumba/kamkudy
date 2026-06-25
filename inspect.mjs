import { chromium } from 'playwright';

const url = process.argv[2] || 'http://localhost:8787/mapova-sbirka.html';
const browser = await chromium.launch();
const page = await browser.newPage();

const logs = [];
page.on('console', msg => logs.push(`[${msg.type()}] ${msg.text()}`));
page.on('pageerror', err => logs.push(`[pageerror] ${err.message}`));

await page.goto(url, { waitUntil: 'networkidle' });

// Existující výlet s jedním úsekem bez médií
await page.evaluate(() => {
  localStorage.setItem('mapovaSbirka3', JSON.stringify([{
    id: 1, name: 'Výlet', desc: '', date: '1. dubna 2026',
    transportThere: [], transportBack: [], overviewSrc: '',
    legs: [{ name: 'Úsek 1', desc: '', media: [] }]
  }]));
});
await page.reload({ waitUntil: 'networkidle' });

await page.click('.card-body');
await page.waitForTimeout(400);
await page.click('button:has-text("Upravit")');
await page.waitForTimeout(400);

await page.screenshot({ path: '/tmp/01-modal.png', fullPage: true });
console.log('=== 01-modal.png ===');

// Přidat mapu
await page.click('button:has-text("+ Mapa")');
await page.waitForTimeout(200);

const mapInput = await page.$('#mrow-0-0 input.form-input');
await mapInput.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); },
  'https://mapy.com/s/deledatoza');

const s1 = await page.evaluate(() => JSON.stringify(editingTrip.legs[0].media));
console.log('Po přidání mapy:', s1);

// Přidat fotku
await page.click('button:has-text("+ Fotka")');
await page.waitForTimeout(200);

const photoInput = await page.$('#mrow-0-1 input.form-input');
await photoInput.evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); },
  'https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/280px-PNG_transparency_demonstration_1.png');

const s2 = await page.evaluate(() => JSON.stringify(editingTrip.legs[0].media));
console.log('Po přidání fotky:', s2);

await page.screenshot({ path: '/tmp/02-pred-ulozenim.png', fullPage: true });
console.log('=== 02-pred-ulozenim.png ===');

await page.click('button:has-text("Uložit výlet")');
await page.waitForTimeout(600);

const saved = await page.evaluate(() => JSON.stringify(trips[0].legs[0].media));
console.log('Uložená media:', saved);

await page.screenshot({ path: '/tmp/03-detail.png', fullPage: true });
console.log('=== 03-detail.png ===');

console.log('\n=== CONSOLE LOGS ===');
if (logs.length === 0) console.log('(žádné)');
else logs.forEach(l => console.log(l));

await browser.close();
