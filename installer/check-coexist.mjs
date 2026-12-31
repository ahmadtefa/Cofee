// CI guard: Almarwa must be installable next to KAYAN ERP without sharing anything.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)); // works from any working directory
const read = f => readFileSync(f, 'utf8');
// الملف اسمه almarwa-restaurants.iss بعد ما المنتج بقى «Almarwa Restaurants»، وبنقبل الاسم القديم كمان
const issFile = readdirSync(here).find(f => f.endsWith('.iss'));
if (!issFile) throw new Error('installer: مفيش ملف .iss');
const iss = read(join(here, issFile));
const scripts = readdirSync(join(here, 'server')).map(f => [f, read(join(here, 'server', f))]);
const all = [[issFile, iss], ...scripts];
const bad = [];
const KAYAN_GUID = 'D1B6074C-12D1-4B4A-9F2C-650A53F15D91';
for (const [f, t] of all) {
  if (/kayan/i.test(t)) bad.push(`${f}: mentions KAYAN (must not touch its folders/services)`);
  if (/\/IM\s+node\.exe/i.test(t)) bad.push(`${f}: kills every node.exe (would stop KAYAN); use almrest-node.exe`);
  if (/\b5432\b/.test(t)) bad.push(`${f}: uses PostgreSQL port 5432`);
  if (/localport=3000\b/.test(t) || /PORT=3000\b/.test(t)) bad.push(`${f}: uses port 3000 (KAYAN backend)`);
  if (t.toUpperCase().includes(KAYAN_GUID)) bad.push(`${f}: uses KAYAN's AppId`);
}
if (!/AppId=\{\{7B1E6C0A/.test(iss)) bad.push(`${issFile}: AppId changed (must stay unique and stable)`);
if (!/DefaultDirName=\{autopf\}\\AlmarwaRestaurants/.test(iss)) bad.push(`${issFile}: install dir must be AlmarwaRestaurants`);
if (!/almrest-node\.exe/.test(iss)) bad.push('almarwa.iss: stop-server step must target almrest-node.exe only');
if (!/start-server\.vbs[^\n]*runasoriginaluser/.test(iss)) bad.push('almarwa.iss: the post-install server start must use runasoriginaluser (PostgreSQL refuses an administrator token)');
if (bad.length) { console.error('Coexistence check FAILED:\n- ' + bad.join('\n- ')); process.exit(1); }
console.log('Coexistence check OK');
