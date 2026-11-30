// Makes every icon the app needs from one picture, tools/icon-source.png: a
// square image of the mark on a plain white background. Run after replacing
// that file:
//   node tools/make-icons.mjs
//
// It uses the browser that the tests already install, as an image editor.
//
//   favicon.ico                  16, 32 and 48 px, transparent, cropped close
//                                to the mark: browser tabs
//   icons/icon-192.png, -512     transparent: the installed app
//   icons/icon-maskable-512.png  on white, with a margin: Android crops these
//                                to a circle or rounded square, and only the
//                                middle 80% is sure to be kept
//   icons/icon-180.png           on white: iOS home screen (it cannot be
//                                transparent, and iOS rounds the corners)
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = await readFile(`${root}tools/icon-source.png`);

// [file, size in px, transparent?, scale of the picture within the icon]
// 'tight' crops the picture's own margins away, so that the mark fills the
// icon: at tab size every pixel counts.
const outputs = [
  ['ico-16', 16, true, 'tight'],
  ['ico-32', 32, true, 'tight'],
  ['ico-48', 48, true, 'tight'],
  ['icons/icon-192.png', 192, true, 1],
  ['icons/icon-512.png', 512, true, 1],
  ['icons/icon-maskable-512.png', 512, false, 0.8],
  ['icons/icon-180.png', 180, false, 1],
];

const browser = await chromium.launch();
const page = await browser.newPage();
const rendered = await page.evaluate(async ({ dataUrl, outputs }) => {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  if (img.width !== img.height) throw new Error(`The source must be square; it is ${img.width} x ${img.height}`);

  // Lift the mark off its white background: treat each pixel as the mark's
  // colour laid over white with some opacity, and keep the opacity.
  const full = new OffscreenCanvas(img.width, img.height);
  const ctx = full.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, img.width, img.height);
  const d = pixels.data;
  let darkest = 3 * 255;
  for (let i = 0; i < d.length; i += 4) darkest = Math.min(darkest, d[i] + d[i + 1] + d[i + 2]);
  const ink = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] + d[i + 1] + d[i + 2] > darkest + 12) continue;
    count++;
    for (let c = 0; c < 3; c++) ink[c] += d[i + c];
  }
  for (let c = 0; c < 3; c++) ink[c] = Math.round(ink[c] / count);
  // Opacity from whichever channel of the ink is furthest from white.
  const ch = ink.indexOf(Math.min(...ink));
  for (let i = 0; i < d.length; i += 4) {
    const alpha = Math.max(0, Math.min(1, (255 - d[i + ch]) / (255 - ink[ch])));
    d[i] = ink[0];
    d[i + 1] = ink[1];
    d[i + 2] = ink[2];
    d[i + 3] = Math.round(alpha * 255);
  }
  ctx.putImageData(pixels, 0, 0);

  // The smallest centred square that holds the mark, with a little room.
  let reach = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (d[4 * (y * img.width + x) + 3] > 16) reach = Math.max(reach, Math.abs(x - img.width / 2), Math.abs(y - img.height / 2));
    }
  }
  const half = Math.min(img.width / 2, Math.ceil(reach * 1.06));
  const tight = await createImageBitmap(full, img.width / 2 - half, img.height / 2 - half, 2 * half, 2 * half);

  const out = {};
  for (const [name, size, transparent, scale] of outputs) {
    const canvas = new OffscreenCanvas(size, size);
    const c = canvas.getContext('2d');
    if (!transparent) {
      c.fillStyle = '#fff';
      c.fillRect(0, 0, size, size);
    }
    const inner = scale === 'tight' ? size : Math.round(size * scale);
    const bitmap = await createImageBitmap(scale === 'tight' ? tight : full, { resizeWidth: inner, resizeHeight: inner, resizeQuality: 'high' });
    c.drawImage(bitmap, Math.round((size - inner) / 2), Math.round((size - inner) / 2));
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    out[name] = btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
  }
  return { out, ink };
}, { dataUrl: `data:image/png;base64,${source.toString('base64')}`, outputs });
await browser.close();

const png = (name) => Buffer.from(rendered.out[name], 'base64');
for (const [name] of outputs) {
  if (name.startsWith('ico-')) continue;
  await writeFile(root + name, png(name));
  console.log(name);
}

// An .ico file is a small directory followed by the images, which may be PNGs.
const sizes = [16, 32, 48];
const images = sizes.map((s) => png(`ico-${s}`));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2); // type: icon
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
sizes.forEach((size, i) => {
  const at = 6 + 16 * i;
  header.writeUInt8(size, at); // width
  header.writeUInt8(size, at + 1); // height
  header.writeUInt16LE(1, at + 4); // colour planes
  header.writeUInt16LE(32, at + 6); // bits per pixel
  header.writeUInt32LE(images[i].length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
await writeFile(`${root}favicon.ico`, Buffer.concat([header, ...images]));
console.log(`favicon.ico (mark colour rgb(${rendered.ink.join(', ')}))`);
