// Renders the PNG icons from the SVG sources, using the browser that the
// tests already install. Run after changing icons/*.svg:
//   node tools/make-icons.mjs
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../icons/', import.meta.url));
const outputs = [
  ['icon.svg', 192, 'icon-192.png', true],
  ['icon.svg', 512, 'icon-512.png', true],
  ['icon-maskable.svg', 512, 'icon-maskable-512.png', false],
  ['icon-maskable.svg', 180, 'icon-180.png', false], // iOS adds its own rounded corners
];

const browser = await chromium.launch();
for (const [source, size, name, transparent] of outputs) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const svg = await readFile(dir + source, 'utf8');
  await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: dir + name, omitBackground: transparent });
  await page.close();
  console.log(name);
}
await browser.close();
