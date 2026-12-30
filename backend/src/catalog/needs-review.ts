import { RESTAURANT_ITEMS, RESTAURANT_RAW, RESTAURANT_RECIPES } from './catalog-data';

/**
 * «أسعار وبيانات تحتاج تأكيد»: القائمة الافتراضية معتمدة، لكن الأسعار وتقديرات الجرام
 * اللي مش من ملف أحمد محتاجة تأكيده. الشاشة دي بتجيبها من ملف القائمة نفسه عشان تتعدل
 * من شاشة الأصناف بعد كده، ومش محتاج حد يفتح ملف بره البرنامج.
 */
export function catalogNeedsReview() {
  const prices = RESTAURANT_RAW.map(r => ({
    name: r.name, unit: r.unit, costPiasters: r.costPiasters, openingStock: r.openingStock,
    note: 'سعر شراء تقديري — يتعدل من شاشة الأصناف',
  }));
  const decided: { item: string; component: string; qty: number }[] = [];
  const proposed: { item: string; pricePiasters: number; costPiasters: number }[] = [];
  for (const it of RESTAURANT_ITEMS) {
    const rec = RESTAURANT_RECIPES.find(r => r.item === it.name);
    if (rec && rec.parts.every(p => p.basis === 'N')) {
      proposed.push({ item: it.name, pricePiasters: it.pricePiasters, costPiasters: it.costPiasters });
      continue;
    }
    for (const p of rec?.parts ?? []) if (p.basis === 'D') decided.push({ item: it.name, component: p.component, qty: p.qtyPerUnit });
  }
  return {
    note: 'القائمة الافتراضية معتمدة من أحمد ٣١ ديسمبر ٢٠٢٦. السطور دي أرقام تقديرية مش من ملفه: صحّحها من شاشة الأصناف وقت ما تحب.',
    counts: { priceRows: prices.length, decidedRows: decided.length, proposedItems: proposed.length },
    prices, decided, proposed,
  };
}
