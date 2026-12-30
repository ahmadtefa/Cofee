/**
 * قائمة أصناف جاهزة للمطعم والكافيه: مواد خام بوحدات الشراء (كجم/لتر/قطعة)،
 * وأصناف بيع بأسعار السوق المصري، ووصفات بالجرام/المل مع سماحية هالك لكل مكوّن.
 *
 * الوحدات: المادة الخام الوزنية بتتخزن بالجرام (الكيلو = ١٠٠٠) والسائلة بالمل (اللتر = ١٠٠٠)،
 * والكمية في الوصفة بنفس الوحدة الأساسية، فالخصم بيتحسب بالتحويل مش بالتقريب.
 */

export interface SeedRaw { name: string; unit: string; weight: boolean; costPiasters: number; category: string }
export interface SeedItem { name: string; pricePiasters: number; category: string; station: 'KITCHEN' | 'DRINKS' | 'NONE'; kind?: 'SOLD' | 'PLAY_TICKET' }
export interface SeedRecipe { item: string; parts: { component: string; qtyPerUnit: number; wastePct: number }[] }

export const RESTAURANT_CATEGORIES = ['مشروبات ساخنة', 'مشروبات باردة', 'أكل', 'حلويات', 'تذاكر لعب', 'مواد خام'];

/** المواد الخام: التكلفة لكل وحدة شراء (كجم/لتر) أو للقطعة. */
export const RESTAURANT_RAW: SeedRaw[] = [
  { name: 'بن مطحون', unit: 'كجم', weight: true, costPiasters: 60000, category: 'مواد خام' },
  { name: 'سكر', unit: 'كجم', weight: true, costPiasters: 3000, category: 'مواد خام' },
  { name: 'لبن', unit: 'لتر', weight: true, costPiasters: 3500, category: 'مواد خام' },
  { name: 'شاي', unit: 'كجم', weight: true, costPiasters: 15000, category: 'مواد خام' },
  { name: 'قرفة', unit: 'كجم', weight: true, costPiasters: 20000, category: 'مواد خام' },
  { name: 'كاكاو', unit: 'كجم', weight: true, costPiasters: 40000, category: 'مواد خام' },
  { name: 'كاتشب', unit: 'كجم', weight: true, costPiasters: 6000, category: 'مواد خام' },
  { name: 'ميونيز', unit: 'كجم', weight: true, costPiasters: 8000, category: 'مواد خام' },
  { name: 'لحم مفروم', unit: 'كجم', weight: true, costPiasters: 30000, category: 'مواد خام' },
  { name: 'فراخ شيش', unit: 'كجم', weight: true, costPiasters: 20000, category: 'مواد خام' },
  { name: 'جبنة شيدر', unit: 'كجم', weight: true, costPiasters: 25000, category: 'مواد خام' },
  { name: 'عجين بيتزا', unit: 'كجم', weight: true, costPiasters: 4000, category: 'مواد خام' },
  { name: 'صلصة طماطم', unit: 'كجم', weight: true, costPiasters: 5000, category: 'مواد خام' },
  { name: 'خس', unit: 'كجم', weight: true, costPiasters: 3000, category: 'مواد خام' },
  { name: 'طماطم', unit: 'كجم', weight: true, costPiasters: 2500, category: 'مواد خام' },
  { name: 'خيار', unit: 'كجم', weight: true, costPiasters: 2500, category: 'مواد خام' },
  { name: 'بطاطس', unit: 'كجم', weight: true, costPiasters: 2500, category: 'مواد خام' },
  { name: 'مانجو مركز', unit: 'لتر', weight: true, costPiasters: 9000, category: 'مواد خام' },
  { name: 'برتقال', unit: 'كجم', weight: true, costPiasters: 2000, category: 'مواد خام' },
  { name: 'ليمون', unit: 'كجم', weight: true, costPiasters: 3000, category: 'مواد خام' },
  { name: 'دقيق', unit: 'كجم', weight: true, costPiasters: 1500, category: 'مواد خام' },
  { name: 'زبدة', unit: 'كجم', weight: true, costPiasters: 20000, category: 'مواد خام' },
  { name: 'عيش برجر', unit: 'قطعة', weight: false, costPiasters: 300, category: 'مواد خام' },
  { name: 'بيض', unit: 'قطعة', weight: false, costPiasters: 250, category: 'مواد خام' },
  { name: 'كوب ورقي', unit: 'قطعة', weight: false, costPiasters: 150, category: 'مواد خام' },
  { name: 'غطاء كوب', unit: 'قطعة', weight: false, costPiasters: 50, category: 'مواد خام' },
  { name: 'زجاجة مياه', unit: 'زجاجة', weight: false, costPiasters: 200, category: 'مواد خام' },
  { name: 'زجاجة صودا', unit: 'زجاجة', weight: false, costPiasters: 400, category: 'مواد خام' },
];

/** أصناف البيع. */
export const RESTAURANT_ITEMS: SeedItem[] = [
  { name: 'قهوة تركي', pricePiasters: 2500, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'أمريكان كوفي', pricePiasters: 3000, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'كابتشينو', pricePiasters: 4500, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'لاتيه', pricePiasters: 4500, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'نسكافيه باللبن', pricePiasters: 3000, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'شاي', pricePiasters: 1500, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'قرفة باللبن', pricePiasters: 3500, category: 'مشروبات ساخنة', station: 'DRINKS' },
  { name: 'عصير مانجو', pricePiasters: 4000, category: 'مشروبات باردة', station: 'DRINKS' },
  { name: 'عصير برتقال', pricePiasters: 3500, category: 'مشروبات باردة', station: 'DRINKS' },
  { name: 'عصير ليمون', pricePiasters: 3000, category: 'مشروبات باردة', station: 'DRINKS' },
  { name: 'آيس كوفي', pricePiasters: 4500, category: 'مشروبات باردة', station: 'DRINKS' },
  { name: 'مياه معدنية', pricePiasters: 500, category: 'مشروبات باردة', station: 'NONE' },
  { name: 'صودا', pricePiasters: 1000, category: 'مشروبات باردة', station: 'NONE' },
  { name: 'شيش طاووق', pricePiasters: 12000, category: 'أكل', station: 'KITCHEN' },
  { name: 'برجر لحم', pricePiasters: 9000, category: 'أكل', station: 'KITCHEN' },
  { name: 'بيتزا مارجريتا', pricePiasters: 10000, category: 'أكل', station: 'KITCHEN' },
  { name: 'سلطة خضراء', pricePiasters: 5000, category: 'أكل', station: 'KITCHEN' },
  { name: 'بطاطس مقلية', pricePiasters: 3000, category: 'أكل', station: 'KITCHEN' },
  { name: 'ساندوتش جبنة', pricePiasters: 4000, category: 'أكل', station: 'KITCHEN' },
  { name: 'كيك شوكولاتة', pricePiasters: 5000, category: 'حلويات', station: 'KITCHEN' },
  { name: 'كرواسون', pricePiasters: 3500, category: 'حلويات', station: 'KITCHEN' },
  { name: 'تذكرة لعب ٣٠ دقيقة', pricePiasters: 2000, category: 'تذاكر لعب', station: 'NONE', kind: 'PLAY_TICKET' },
  { name: 'تذكرة لعب ٦٠ دقيقة', pricePiasters: 3500, category: 'تذاكر لعب', station: 'NONE', kind: 'PLAY_TICKET' },
];

/** الوصفات: الجرام للموزون، المل للسائل، القطعة للقطعة. السماحية حسب طبيعة المكوّن. */
export const RESTAURANT_RECIPES: SeedRecipe[] = [
  { item: 'شاي', parts: [{ component: 'شاي', qtyPerUnit: 2, wastePct: 5 }, { component: 'سكر', qtyPerUnit: 7, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'قهوة تركي', parts: [{ component: 'بن مطحون', qtyPerUnit: 7, wastePct: 3 }, { component: 'سكر', qtyPerUnit: 5, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'أمريكان كوفي', parts: [{ component: 'بن مطحون', qtyPerUnit: 9, wastePct: 3 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'كابتشينو', parts: [{ component: 'بن مطحون', qtyPerUnit: 8, wastePct: 3 }, { component: 'لبن', qtyPerUnit: 120, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'لاتيه', parts: [{ component: 'بن مطحون', qtyPerUnit: 8, wastePct: 3 }, { component: 'لبن', qtyPerUnit: 150, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'نسكافيه باللبن', parts: [{ component: 'بن مطحون', qtyPerUnit: 5, wastePct: 3 }, { component: 'لبن', qtyPerUnit: 100, wastePct: 2 }, { component: 'سكر', qtyPerUnit: 5, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'قرفة باللبن', parts: [{ component: 'لبن', qtyPerUnit: 200, wastePct: 2 }, { component: 'سكر', qtyPerUnit: 8, wastePct: 2 }, { component: 'قرفة', qtyPerUnit: 2, wastePct: 5 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'عصير مانجو', parts: [{ component: 'مانجو مركز', qtyPerUnit: 120, wastePct: 5 }, { component: 'سكر', qtyPerUnit: 10, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'عصير برتقال', parts: [{ component: 'برتقال', qtyPerUnit: 300, wastePct: 8 }, { component: 'سكر', qtyPerUnit: 5, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'عصير ليمون', parts: [{ component: 'ليمون', qtyPerUnit: 100, wastePct: 8 }, { component: 'سكر', qtyPerUnit: 15, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'آيس كوفي', parts: [{ component: 'بن مطحون', qtyPerUnit: 9, wastePct: 3 }, { component: 'لبن', qtyPerUnit: 100, wastePct: 2 }, { component: 'سكر', qtyPerUnit: 5, wastePct: 2 }, { component: 'كوب ورقي', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'مياه معدنية', parts: [{ component: 'زجاجة مياه', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'صودا', parts: [{ component: 'زجاجة صودا', qtyPerUnit: 1, wastePct: 0 }] },
  { item: 'برجر لحم', parts: [{ component: 'عيش برجر', qtyPerUnit: 1, wastePct: 1 }, { component: 'لحم مفروم', qtyPerUnit: 120, wastePct: 6 }, { component: 'جبنة شيدر', qtyPerUnit: 20, wastePct: 3 }, { component: 'كاتشب', qtyPerUnit: 15, wastePct: 2 }, { component: 'ميونيز', qtyPerUnit: 15, wastePct: 2 }] },
  { item: 'شيش طاووق', parts: [{ component: 'فراخ شيش', qtyPerUnit: 200, wastePct: 6 }, { component: 'عيش برجر', qtyPerUnit: 1, wastePct: 1 }, { component: 'ميونيز', qtyPerUnit: 20, wastePct: 2 }, { component: 'كاتشب', qtyPerUnit: 10, wastePct: 2 }] },
  { item: 'بيتزا مارجريتا', parts: [{ component: 'عجين بيتزا', qtyPerUnit: 180, wastePct: 3 }, { component: 'صلصة طماطم', qtyPerUnit: 60, wastePct: 3 }, { component: 'جبنة شيدر', qtyPerUnit: 80, wastePct: 4 }] },
  { item: 'سلطة خضراء', parts: [{ component: 'خس', qtyPerUnit: 100, wastePct: 10 }, { component: 'طماطم', qtyPerUnit: 80, wastePct: 8 }, { component: 'خيار', qtyPerUnit: 60, wastePct: 8 }] },
  { item: 'بطاطس مقلية', parts: [{ component: 'بطاطس', qtyPerUnit: 200, wastePct: 12 }] },
  { item: 'ساندوتش جبنة', parts: [{ component: 'عيش برجر', qtyPerUnit: 1, wastePct: 1 }, { component: 'جبنة شيدر', qtyPerUnit: 40, wastePct: 4 }] },
  { item: 'كيك شوكولاتة', parts: [{ component: 'دقيق', qtyPerUnit: 60, wastePct: 3 }, { component: 'زبدة', qtyPerUnit: 30, wastePct: 4 }, { component: 'بيض', qtyPerUnit: 1, wastePct: 2 }, { component: 'كاكاو', qtyPerUnit: 10, wastePct: 5 }, { component: 'سكر', qtyPerUnit: 30, wastePct: 2 }] },
  { item: 'كرواسون', parts: [{ component: 'دقيق', qtyPerUnit: 70, wastePct: 3 }, { component: 'زبدة', qtyPerUnit: 25, wastePct: 4 }] },
];

/** قوالب أنشطة تانية (مختصرة، وبتتحمّل بنفس الزرار). */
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
