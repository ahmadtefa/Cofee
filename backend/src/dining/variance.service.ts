import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';

/**
 * فروق الجرد مقسومة نصين: «الفقد المتوقع» (سماحية الهالك المتفق عليها على مكونات الوصفات)
 * و«الفرق غير المفسَّر» (اللي بيفضل بعد كده). الرقمين منفصلين عشان محدش يتهم حد بالسرقة
 * بسبب فرق طبيعي في المطبخ.
 */
@Injectable()
export class VarianceService {
  constructor(private db: PrismaService) {}

  async report(from: Date, to: Date) {
    const items = await this.db.item.findMany({
      select: { id: true, name: true, unitType: true, unit: true, costPiasters: true, stock: true, kind: true },
      orderBy: { name: 'asc' },
    });
    const moves = await this.db.stockMove.findMany({ where: { at: { gte: from } }, select: { itemId: true, type: true, qty: true, at: true } });
    const per = new Map<number, { received: number; sold: number; wasted: number; adjust: number; net: number; afterTo: number }>();
    const row = (id: number) => per.get(id) ?? per.set(id, { received: 0, sold: 0, wasted: 0, adjust: 0, net: 0, afterTo: 0 }).get(id)!;
    for (const m of moves) {
      const r = row(m.itemId);
      if (m.at >= to) { r.afterTo += m.qty; continue; } // حركة بعد نهاية الفترة: بتتشال من الرصيد الحالي عشان نعرف رصيد نهاية الفترة
      r.net += m.qty;
      if (m.qty > 0 && (m.type === 'RECEIVE' || m.type === 'PURCHASE' || m.type === 'RETURN' || m.type === 'PURCHASE_RETURN')) r.received += m.qty;
      else if (m.qty < 0 && m.type === 'SALE') r.sold += -m.qty;
      else if (m.qty < 0 && m.type === 'WRITE_OFF') r.wasted += -m.qty;
      else if (m.type === 'ADJUST') r.adjust += m.qty;
    }
    // الوحدات المبيعة من الأصناف اللي ليها وصفة: هي اللي بتحدد الاستهلاك المتوقع والسماحية
    const soldLines = await this.db.saleLine.findMany({
      where: { sale: { at: { gte: from, lt: to }, status: { in: ['POSTED', 'PARTIALLY_RETURNED'] } } },
      select: { itemId: true, qty: true },
    });
    const soldUnits = new Map<number, number>();
    for (const l of soldLines) soldUnits.set(l.itemId, (soldUnits.get(l.itemId) ?? 0) + l.qty);
    const recipes = await this.db.recipeComponent.findMany({ select: { itemId: true, componentId: true, qtyPerUnit: true, wastePct: true, wastePrepPct: true, wasteCookPct: true } });
    // سماحية الهالك الافتراضية للمحل (من إعدادات المطعم): بتتطبّق على المكوّنات اللي وصفاتها مالها سماحية مسجلة
    const globalWaste = Math.max(0, Math.min(50, Number((await this.db.setting.findUnique({ where: { key: 'wasteAllowancePct' } }))?.value ?? 0) || 0));
    const allowance = new Map<number, number>();
    for (const r of recipes) {
      const units = soldUnits.get(r.itemId) ?? 0;
      if (!units) continue;
      // الفقد المركّب: تجهيز ثم طهي (١+تجهيز)×(١+طهي) − ١، ولو الحقلين مش مستخدمين بنرجع للسماحية الكلية
      const own = (r.wastePrepPct || r.wasteCookPct)
        ? Math.round(((1 + r.wastePrepPct / 100) * (1 + r.wasteCookPct / 100) - 1) * 100)
        : r.wastePct;
      const combined = own > 0 ? own : globalWaste;
      allowance.set(r.componentId, (allowance.get(r.componentId) ?? 0) + Math.round((r.qtyPerUnit * units * combined) / 100));
    }
    // المعدود: آخر جرد مُرحَّل جوّه الفترة
    const take = await this.db.stocktake.findFirst({ where: { status: 'POSTED', postedAt: { gte: from, lt: to } }, orderBy: [{ postedAt: 'desc' }, { id: 'desc' }], include: { lines: true } });
    const counted = new Map<number, number>((take?.lines ?? []).map(l => [l.itemId, l.countedQty]));

    const rows = items.map(i => {
      const r = row(i.id);
      const opening = i.stock - r.afterTo - r.net;
      const theoretical = opening + r.received + r.adjust - r.sold - r.wasted;
      const countedQty = counted.has(i.id) ? counted.get(i.id)! : null;
      const shortage = countedQty === null ? null : theoretical - countedQty; // موجب = نقص
      const allow = allowance.get(i.id) ?? 0;
      const expectedLoss = shortage === null ? null : Math.min(Math.max(shortage, 0), allow);
      const unexplained = shortage === null ? null : shortage - (expectedLoss ?? 0);
      return {
        itemId: i.id, name: i.name, unit: i.unit, unitType: i.unitType,
        opening, received: r.received, adjust: r.adjust, sold: r.sold, wasted: r.wasted,
        theoretical, counted: countedQty, allowanceQty: allow,
        shortage, expectedLoss, unexplained,
        valuePiasters: shortage === null ? null : shortage * i.costPiasters,
        unexplainedValuePiasters: unexplained === null ? null : unexplained * i.costPiasters,
      };
    }).filter(r => r.opening || r.received || r.sold || r.wasted || r.adjust || r.counted !== null || r.allowanceQty);

    // استهلاك بدون رصيد: حركات اتباعت والمخزون كان خلص (الأكل اتعمل والعميل اتحصل)
    const shortMoves = await this.db.stockMove.findMany({ where: { at: { gte: from, lt: to }, note: { contains: 'استهلاك بدون رصيد' } },
      select: { itemId: true, qty: true } });
    const cost = new Map(items.map(i => [i.id, i.costPiasters]));
    const shortStock = {
      moves: shortMoves.length,
      qty: shortMoves.reduce((n, m) => n + Math.abs(m.qty), 0),
      valuePiasters: shortMoves.reduce((n, m) => n + Math.abs(m.qty) * (cost.get(m.itemId) ?? 0), 0),
      items: [...new Set(shortMoves.map(m => m.itemId))].map(id => items.find(i => i.id === id)?.name).filter(Boolean),
    };
    const totals = {
      countedItems: rows.filter(r => r.counted !== null).length,
      allowanceQty: rows.reduce((n, r) => n + r.allowanceQty, 0),
      expectedLoss: rows.reduce((n, r) => n + (r.expectedLoss ?? 0), 0),
      unexplained: rows.reduce((n, r) => n + (r.unexplained ?? 0), 0),
      expectedLossValuePiasters: rows.reduce((n, r) => n + (r.expectedLoss ?? 0) * (cost.get(r.itemId) ?? 0), 0),
      shortageValuePiasters: rows.reduce((n, r) => n + (r.valuePiasters ?? 0), 0),
      unexplainedValuePiasters: rows.reduce((n, r) => n + (r.unexplainedValuePiasters ?? 0), 0),
      shortStock,
    };
    return { from, to, stocktake: take ? { id: take.id, number: take.number, postedAt: take.postedAt } : null, rows, totals };
  }
}
