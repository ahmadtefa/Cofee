#!/usr/bin/env node
/**
 * ملفات ثابتة جنب الكود بعد البناء: `tsc` بينقل JavaScript بس، فمكتبة الـQR (`src/assets/qr.js`)
 * كانت بتفضل في src و`dist/assets` يطلع فاضي — صفحة الكروت بتطلب `/cards/qr.js` وترجع 500،
 * فالكروت تطبع من غير QR خالص. البناء بقى بينسخ assets معاه (postbuild).
 */
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, '..', 'src', 'assets');
const out = join(here, '..', 'dist', 'assets');

if (!existsSync(src)) {
  console.error('مفيش مجلد src/assets — البناء ناقص');
  process.exit(1);
}
cpSync(src, out, { recursive: true });
const files = readdirSync(out);
if (!files.length) {
  console.error('dist/assets طلع فاضي');
  process.exit(1);
}
console.log(`assets -> dist/assets (${files.join(', ')})`);
