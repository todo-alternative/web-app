// Writes test/qr-vectors.json: texts and the QR codes js/qr.js makes for them.
//
//   node tools/make-qr-vectors.mjs            write the file
//   node tools/make-qr-vectors.mjs --check    fail if the file is out of date
//   node tools/make-qr-vectors.mjs --all F    write every version, 1 to 40, to file F
//
// The codes are what a phone has to read, so the file is checked by a decoder
// we did not write: android-app keeps a copy and its tests read every code in
// it with ZXing, the library its scanner uses. Run its
// tools/update-vectors.sh after changing this file.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { qrCode, qrCapacity } from '../js/qr.js';

const file = fileURLToPath(new URL('../test/qr-vectors.json', import.meta.url));

// Versions where something changes: the first alignment pattern (2), more
// than one block (6), the version drawn in the code (7), a longer length
// field (10), the one irregular alignment spacing (32), and the largest.
// And 24, 33 and 34, whose codes here happen to have in their data a
// look-alike of a corner pattern that misleads ZXing (see android-app's
// QrReader).
const VERSIONS = [1, 2, 6, 7, 9, 10, 14, 21, 24, 25, 32, 33, 34, 36, 40];
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Text of exactly `length` characters that starts like a setup code.
function textOf(length, seed) {
  let text = 'todo-alternative-sync-2.'.slice(0, length);
  let s = seed;
  while (text.length < length) {
    s = (s * 1664525 + 1013904223) >>> 0;
    text += ALPHABET[s >>> 26];
  }
  return text;
}

const hex = (row) => {
  let out = '';
  for (let i = 0; i < row.length; i += 4) out += ((row[i] << 3) | ((row[i + 1] ?? 0) << 2) | ((row[i + 2] ?? 0) << 1) | (row[i + 3] ?? 0)).toString(16);
  return out;
};

function entry(about, text) {
  const { version, size, dark } = qrCode(text);
  return { about, text, version, size, rows: dark.map(hex) };
}

export function makeVectors(versions = VERSIONS) {
  const codes = [];
  for (const v of versions) {
    codes.push(entry(`version ${v}, full`, textOf(qrCapacity(v), v)));
    if (v > 1) codes.push(entry(`version ${v}, the shortest text that needs it`, textOf(qrCapacity(v - 1) + 1, v + 100)));
  }
  codes.push(entry('one character', 'a'));
  codes.push(entry('text that is not ASCII, as UTF-8', 'Zürich ✓ 東京'));
  codes.push(entry('the length of a setup code', textOf(1250, 7)));
  return {
    about: 'QR codes as js/qr.js draws them (byte mode, error correction level L). `rows` are the rows of the code, top to bottom, without the light margin: each is its squares left to right as bits (1 is dark), in hex, padded with zero bits at the end. A decoder must read `text` from each.',
    codes,
  };
}

const serialize = (value) => `${JSON.stringify(value, null, 1)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = process.argv.indexOf('--all');
  if (all > 0) {
    await writeFile(process.argv[all + 1], serialize(makeVectors(Array.from({ length: 40 }, (_, i) => i + 1))));
  } else if (process.argv.includes('--check')) {
    if ((await readFile(file, 'utf8').catch(() => '')) !== serialize(makeVectors())) {
      console.error('test/qr-vectors.json is out of date. Run node tools/make-qr-vectors.mjs');
      process.exit(1);
    }
  } else {
    await writeFile(file, serialize(makeVectors()));
  }
}

export { serialize, file };
