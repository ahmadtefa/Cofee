/**
 * قوالب أنشطة تانية (بقالة، ملابس، قطع غيار): أصناف بسيطة بتتحمّل بنفس زرار التحميل.
 *
 * قائمة المطعم والكافيه نفسها اتقلت لملف مولّد: `catalog-data.ts` (مصدرها docs/catalog.json
 * والسكريبت scripts/build_catalog.py). ما ترجّعش تعدّل القائمة هنا.
 */

export const OTHER_TEMPLATES: Record<string, { label: string; categories: string[]; items: { name: string; price: number; cost: number }[] }> = {
  GROCERY: { label: 'بقالة', categories: ['بقالة', 'مشروبات', 'منظفات'], items: [
    { name: 'أرز ١ كجم', price: 3500, cost: 2800 }, { name: 'سكر ١ كجم', price: 4000, cost: 3200 }, { name: 'زيت ١ لتر', price: 8000, cost: 7000 },
    { name: 'مكرونة ٤٠٠ جم', price: 2500, cost: 2000 }, { name: 'شاي ٢٥٠ جم', price: 6000, cost: 5000 }, { name: 'لبن ١ لتر', price: 4000, cost: 3500 },
    { name: 'مياه ١.٥ لتر', price: 1000, cost: 700 }, { name: 'بيبسي ١ لتر', price: 2000, cost: 1500 }, { name: 'صابون غسيل', price: 3000, cost: 2400 }, { name: 'كلور', price: 1500, cost: 1100 }] },
  CLOTHES: { label: 'ملابس', categories: ['رجالي', 'حريمي', 'أطفال'], items: [
    { name: 'تيشيرت رجالي', price: 25000, cost: 15000 }, { name: 'قميص رجالي', price: 40000, cost: 25000 }, { name: 'بنطلون جينز', price: 55000, cost: 35000 },
    { name: 'بلوزة حريمي', price: 30000, cost: 18000 }, { name: 'فستان', price: 65000, cost: 40000 }, { name: 'تيشيرت أطفال', price: 15000, cost: 9000 }] },
  SPARE_PARTS: { label: 'قطع غيار', categories: ['زيوت', 'فلاتر', 'كهرباء'], items: [
    { name: 'زيت موتور ٤ لتر', price: 95000, cost: 80000 }, { name: 'فلتر زيت', price: 15000, cost: 11000 }, { name: 'فلتر هواء', price: 20000, cost: 15000 },
    { name: 'بوجيهات طقم', price: 35000, cost: 26000 }, { name: 'لمبة هالوجين', price: 8000, cost: 5500 }] },
};
