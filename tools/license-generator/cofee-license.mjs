#!/usr/bin/env node
/**
 * مولّد مفاتيح «المروه للمطاعم والكافيهات» — نفس مولّد KAYAN، ببادئات المنتج جاهزة.
 *
 * بيشغّل المولّد الأصلي (kayan-license.mjs) بنفس المعاملات، بس بعد ما يظبط:
 *   - بادئة مفتاح التفعيل: COF1
 *   - بادئة كود الطلب:    COFREQ1
 *   - بصمة المفتاح العام اللي البرنامج بيقبلها: F932-38B0-CDC0-A81D-345F-160C-F8DC-DBB7
 * المولّد نفسه بيمنع إصدار أي مفتاح لو زوج المفاتيح مش بتاع المنتج، وبيقول للمشغّل
 * يرجّعه من النسخة الاحتياطية بدل ما يعمل init (زوج جديد = كل المفاتيح تترفض).
 *
 *   node cofee-license.mjs gui
 *   node cofee-license.mjs licence create --ref "اسم العميل" --seats 5 --term 1y
 *   node cofee-license.mjs issue activation --licence L --request COFREQ1...
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const child = spawn(process.execPath, [join(here, 'kayan-license.mjs'), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    KAYAN_KEY_PREFIX: process.env.KAYAN_KEY_PREFIX || 'COF1',
    KAYAN_REQUEST_PREFIX: process.env.KAYAN_REQUEST_PREFIX || 'COFREQ1',
    KAYAN_EXPECT_PUBLIC_FINGERPRINT: process.env.KAYAN_EXPECT_PUBLIC_FINGERPRINT || 'F932-38B0-CDC0-A81D-345F-160C-F8DC-DBB7',
  },
});
child.on('exit', (code) => process.exit(code ?? 0));
