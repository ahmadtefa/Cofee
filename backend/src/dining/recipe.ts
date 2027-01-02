import { fail } from '../common/errors';
/**
 * وصفة الصنف: كل وحدة من الصنف بتاكل كمية من المواد الخام.
 * الكمية بالوحدة الأساسية للمادة (جرام للموزون، قطعة للقطعة)، والتكلفة بتتحسب من تكلفة المادة.
 */

export interface RecipePart { componentId: number; qtyPerUnit: number }

/**
 * المكونات اللي بتتخصم لوحدة واحدة من الصنف — مفكوكة لآخر مستوى.
 *
 * مكوّن ليه وصفة بيتحوّل لمكوناته (بكميته × كمية الوصفة)، لحد ما نوصل لمواد خام.
 * ولو الوصفة بتلف على نفسها (مكوّن بيرجع للصنف الأصلي أو دورة مقفولة) بنرفض برسالة واضحة
 * بدل ما نلف في حلقة لا نهائية.
 */
export async function recipeParts(tx: any, itemId: number): Promise<RecipePart[]> {
  const out = new Map<number, number>();
  const hasRecipe = async (id: number) => (await tx.recipeComponent.count({ where: { itemId: id } })) > 0;
  const walk = async (id: number, factor: number, path: number[]): Promise<void> => {
    const rows = await tx.recipeComponent.findMany({ where: { itemId: id }, select: { componentId: true, qtyPerUnit: true } });
    for (const r of rows) {
      const qty = r.qtyPerUnit * factor;
      if (await hasRecipe(r.componentId)) {
        if (path.includes(r.componentId))
          fail('فيه وصفة بتلف على نفسها: مكوّن بيرجع لنفس الصنف أو لدورة مقفولة.', 'شيل المكوّن اللي بيلف من الوصفة، وبعدين احفظ.');
        await walk(r.componentId, qty, [...path, r.componentId]);
      } else {
        out.set(r.componentId, (out.get(r.componentId) ?? 0) + qty);
      }
    }
  };
  await walk(itemId, 1, [itemId]);
  // ترتيب ثابت بالـcomponentId: كل الطلبات بتقفل صفوف المخزون بنفس الترتيب، فمفيش deadlock بين طلبين
  // بيخصموا نفس المواد بترتيب مختلف (اتشاف تحت حمل ٥٠–٢٠٠ مستخدم متزامن).
  return [...out.entries()]
    .map(([componentId, qtyPerUnit]) => ({ componentId, qtyPerUnit: Math.round(qtyPerUnit) }))
    .filter(p => p.qtyPerUnit !== 0)
    .sort((a: RecipePart, b: RecipePart) => a.componentId - b.componentId);
}

/** تكلفة الوحدة الواحدة من صنف = مجموع (تكلفة المادة × الكمية). */
export function costOfParts(parts: { qtyPerUnit: number; component: { costPiasters: number; unitType: string } }[]): number {
  return parts.reduce((sum, p) => sum + (p.component.unitType === 'WEIGHT'
    ? Math.round((p.component.costPiasters * p.qtyPerUnit) / 1000)
    : p.component.costPiasters * p.qtyPerUnit), 0);
}

/** تكلفة الوحدة لكل صنف عنده وصفة، في استعلام واحد. الأصناف اللي ملهاش وصفة مش بتيجي في الخريطة. */
export async function recipeCosts(tx: any, itemIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const ids = [...new Set(itemIds)];
  if (!ids.length) return out;
  const rows = await tx.recipeComponent.findMany({
    where: { itemId: { in: ids } },
    select: { itemId: true, qtyPerUnit: true, component: { select: { costPiasters: true, unitType: true } } },
  });
  const grouped = new Map<number, any[]>();
  for (const r of rows) grouped.set(r.itemId, [...(grouped.get(r.itemId) ?? []), r]);
  for (const [itemId, parts] of grouped) out.set(itemId, costOfParts(parts));
  return out;
}

/**
 * إرجاع صنف مباع للمخزن. الصنف المعمول من وصفة ملهوش رصيد: المواد الخام هي اللي بترجع،
 * بالكمية اللي في الوصفة × الكمية المرتجعة (بالوحدة الأساسية).
 */
export async function restockSold(
  tx: any, stock: { returnFromSale: (tx: any, itemId: number, qty: number, unitCostBase: number, userId: number, note: string, refSaleId: number) => Promise<void> },
  itemId: number, qtyBase: number, unitCostBase: number, userId: number, note: string, refSaleId: number,
) {
  const parts = await recipeParts(tx, itemId);
  if (!parts.length) return stock.returnFromSale(tx, itemId, qtyBase, unitCostBase, userId, note, refSaleId);
  const ids = parts.map(p => p.componentId);
  const rows = await tx.item.findMany({ where: { id: { in: ids } }, select: { id: true, costPiasters: true } });
  for (const p of parts) {
    const qty = p.qtyPerUnit * qtyBase;
    if (!qty) continue;
    const cost = rows.find((r: any) => r.id === p.componentId)?.costPiasters ?? 0;
    await stock.returnFromSale(tx, p.componentId, qty, cost, userId, note, refSaleId);
  }
}
