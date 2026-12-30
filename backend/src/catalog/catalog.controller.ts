import { Body, Controller, Get, Post } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act, runInActivity } from '../common/activity-context';
import { NeedAny } from '../auth/guard';
import { fail } from '../common/errors';
import { OTHER_TEMPLATES, RESTAURANT_CATEGORIES, RESTAURANT_ITEMS, RESTAURANT_RAW, RESTAURANT_RECIPES } from './restaurant-seed';

/**
 * قائمة أصناف جاهزة: بتتحمّل مرة واحدة على النشاط، وكل صنف فيها قابل للتعديل والحذف.
 * التحميل تاني مش بيكرر حاجة (المطابقة بالاسم).
 */
@Controller('catalog')
export class CatalogController {
  constructor(private db: PrismaService) {}

  @NeedAny('items_edit', 'settings') @Get('templates') templates() {
    return [
      { id: 'RESTAURANT', label: 'مطعم وكافيه (بوصفات)', items: RESTAURANT_ITEMS.length + RESTAURANT_RAW.length, recipes: RESTAURANT_RECIPES.length },
      ...Object.entries(OTHER_TEMPLATES).map(([id, t]) => ({ id, label: t.label, items: t.items.length, recipes: 0 })),
    ];
  }

  /** تحميل القائمة. `activityId` اختياري: تحميلها على نشاط معيّن وقت إنشائه. */
  @NeedAny('items_edit', 'settings') @Post('seed') seed(@Body() b: any) {
    const template = String(b?.template ?? 'RESTAURANT').toUpperCase();
    const id = Number(b?.activityId) > 0 ? Number(b.activityId) : 0;
    if (id) return runInActivity(id, () => this.load(template));
    return this.load(template);
  }

  private async load(template: string) {
    if (template === 'RESTAURANT') return this.restaurant();
    const t = OTHER_TEMPLATES[template];
    if (!t) fail('قالب غير معروف.', 'اختار قالب من القائمة (مطعم، بقالة، ملابس، قطع غيار).');
    let categories = 0, items = 0, skipped = 0;
    for (const name of t.categories) if (!(await this.db.category.findFirst({ where: { name } }))) { await this.db.category.create({ data: { activityId: act(), name } }); categories++; }
    for (const it of t.items) {
      if (await this.db.item.findFirst({ where: { name: it.name } })) { skipped++; continue; }
      const cat = await this.db.category.findFirst({ where: { name: t.categories[0] } });
      await this.db.item.create({ data: { activityId: act(), name: it.name, pricePiasters: it.price, costPiasters: it.cost, categoryId: cat?.id ?? null } });
      items++;
    }
    return { template, categories, items, recipes: 0, skipped };
  }

  private async restaurant() {
    let categories = 0, raw = 0, items = 0, recipes = 0, skipped = 0;
    const cat = new Map<string, number>();
    for (const name of RESTAURANT_CATEGORIES) {
      const found = await this.db.category.findFirst({ where: { name } });
      if (found) { cat.set(name, found.id); continue; }
      const created = await this.db.category.create({ data: { activityId: act(), name } });
      cat.set(name, created.id); categories++;
    }
    const idOf = new Map<string, number>();
    // المواد الخام: وحدات الشراء (كجم/لتر/قطعة) والتكلفة عليها
    for (const r of RESTAURANT_RAW) {
      const found = await this.db.item.findFirst({ where: { name: r.name } });
      if (found) { idOf.set(r.name, found.id); skipped++; continue; }
      const created = await this.db.item.create({ data: { activityId: act(), name: r.name, kind: 'RAW', unitType: r.weight ? 'WEIGHT' : 'PIECE',
        unit: r.unit, costPiasters: r.costPiasters, pricePiasters: 0, categoryId: cat.get(r.category) ?? null } });
      idOf.set(r.name, created.id); raw++;
    }
    // أصناف البيع
    for (const it of RESTAURANT_ITEMS) {
      const found = await this.db.item.findFirst({ where: { name: it.name } });
      if (found) { idOf.set(it.name, found.id); skipped++; continue; }
      const created = await this.db.item.create({ data: { activityId: act(), name: it.name, kind: it.kind ?? 'SOLD', station: it.station,
        pricePiasters: it.pricePiasters, costPiasters: 0, categoryId: cat.get(it.category) ?? null } });
      idOf.set(it.name, created.id); items++;
    }
    // الوصفات: الجرام/المل للمكوّن، وسماحية الهالك لكل مكوّن
    for (const rec of RESTAURANT_RECIPES) {
      const itemId = idOf.get(rec.item);
      if (!itemId) continue;
      const has = await this.db.recipeComponent.count({ where: { itemId } });
      if (has) continue;
      let made = 0;
      for (const p of rec.parts) {
        const componentId = idOf.get(p.component);
        if (!componentId) continue;
        await this.db.recipeComponent.create({ data: { activityId: act(), itemId, componentId, qtyPerUnit: p.qtyPerUnit, wastePct: p.wastePct } });
        made++;
      }
      if (made) recipes++;
    }
    return { template: 'RESTAURANT', categories, raw, items, recipes, skipped };
  }
}
