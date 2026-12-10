/* Renders the FORE MAN icon to the PNG sizes the PWA manifest and iOS need, and the share card.
 * One master: public/favicon.svg (the flag on the pin is a house). The share card adds the
 * lockup from src/brand/wordmark.svg. Uses the Chromium that Playwright ships with. Run: pnpm icons */
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'public', 'favicon.svg'), 'utf8');
const wordmark = readFileSync(join(root, 'src', 'brand', 'wordmark.svg'), 'utf8');
const outDir = join(root, 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const TILE = /<rect id="tile"[^>]*\/>/;
const ART = /<g id="art">[\s\S]*?<\/g>/;
if (!TILE.test(svg) || !ART.test(svg)) throw new Error('favicon.svg needs <rect id="tile"> and <g id="art">');
const art = svg.match(ART)[0];
const fullBleed = (scale) =>
  svg.replace(TILE, '<rect width="512" height="512" fill="#131416"/>').replace(ART, `<g transform="translate(256 256) scale(${scale}) translate(-256 -256)">${art}</g>`);

// Maskable icons must survive a circular crop: no rounded corners, artwork inside the
// central 80% safe zone. iOS rounds the corners itself and shows black behind
// transparency, so the touch icon is full-bleed at the tile's own scale.
const maskable = fullBleed(0.82);
const apple = fullBleed(1);

// Social share card: the mark, the lockup and one line, on the app's graphite.
const lockup = wordmark.replace('<svg ', '<svg x="518" y="150" height="276" width="331" ').replace('currentColor', '#efe8da');
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#131416"/>
  <g transform="translate(68 70) scale(0.95)">${art}</g>
  ${lockup}
  <text x="518" y="500" font-family="'Liberation Sans', Arial, sans-serif" font-size="34" fill="#a39d92">A demolition puzzle for your phone.</text>
</svg>`;

const targets = [
  { file: 'icon-512.png', size: 512, source: svg },
  { file: 'icon-192.png', size: 192, source: svg },
  { file: 'icon-maskable-512.png', size: 512, source: maskable },
  { file: 'apple-touch-icon.png', size: 180, source: apple },
  { file: 'favicon-32.png', size: 32, source: svg },
  { file: 'og-image.png', size: 1200, height: 630, source: og },
];

function pageHtml(source, size, height = size) {
  return `<!doctype html><html><body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${height}px">${source.replace('<svg ', `<svg width="${size}" height="${height}" `)}</div>
  </body></html>`;
}

async function main() {
  const candidates = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].filter(Boolean);
  let launchOptions = {};
  for (const c of candidates) {
    if (existsSync(c)) {
      launchOptions = { executablePath: c };
      break;
    }
  }
  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  for (const t of targets) {
    const h = t.height ?? t.size;
    await page.setViewportSize({ width: t.size, height: h });
    await page.setContent(pageHtml(t.source, t.size, h));
    const buffer = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: t.size, height: h } });
    writeFileSync(join(outDir, t.file), buffer);
    console.log(`wrote icons/${t.file} (${t.size}px)`);
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
