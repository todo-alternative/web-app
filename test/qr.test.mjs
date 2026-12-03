import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { qrCode, qrCapacity, qrSvg } from '../js/qr.js';
import { makeVectors, serialize, file } from '../tools/make-qr-vectors.mjs';

// Whether a phone can read these codes is checked where there is a decoder:
// android-app's tests read every code in test/qr-vectors.json with ZXing.
// Here: that the file is what the code draws now, and the code's shape.
test('the QR vectors match the code', async () => {
  assert.equal(await readFile(file, 'utf8'), serialize(makeVectors()), 'Regenerate with: node tools/make-qr-vectors.mjs (and update android-app\'s copy)');
});

test('a code is as big as its text needs, and no bigger', () => {
  // Byte capacities at level L, from the standard.
  assert.deepEqual([1, 2, 9, 10, 25, 26, 40].map(qrCapacity), [17, 32, 230, 271, 1273, 1367, 2953]);
  assert.equal(qrCode('a'.repeat(17)).version, 1);
  assert.equal(qrCode('a'.repeat(18)).version, 2);
  assert.equal(qrCode('é'.repeat(9)).version, 2, 'counted in bytes, not characters');
  assert.equal(qrCode('a'.repeat(2953)).version, 40);
  assert.throws(() => qrCode('a'.repeat(2954)), RangeError);
  const { size, dark } = qrCode('a'.repeat(1250));
  assert.equal(size, 117);
  assert.equal(dark.length, size);
  assert.ok(dark.every((row) => row.length === size));
});

test('every code has its fixed patterns', () => {
  for (const text of ['a', 'a'.repeat(300), 'a'.repeat(2000)]) {
    const { size, dark } = qrCode(text);
    const finder = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
    for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      finder.forEach((row, y) => assert.equal([...dark[y0 + y].subarray(x0, x0 + 7)].join(''), row));
    }
    for (let i = 8; i < size - 8; i++) {
      assert.equal(dark[6][i], i % 2 === 0 ? 1 : 0, 'timing row');
      assert.equal(dark[i][6], i % 2 === 0 ? 1 : 0, 'timing column');
    }
    assert.equal(dark[size - 8][8], 1, 'the square that is always dark');
  }
});

test('the picture is dark on light with a margin, whatever the page looks like', () => {
  const svg = qrSvg('hello');
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29"/);
  assert.match(svg, /<rect width="29" height="29" fill="#fff"\/><path fill="#000" d="M4 4h7v1h-7z/);
});
