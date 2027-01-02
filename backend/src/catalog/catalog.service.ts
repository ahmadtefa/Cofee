import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act, runInActivity } from '../common/activity-context';
import { NeedAny } from '../auth/guard';
import { fail } from '../common/errors';
import { OTHER_TEMPLATES } from './restaurant-seed';
import { RESTAURANT_CATEGORIES, RESTAURANT_ITEMS, RESTAURANT_OPTIONS, RESTAURANT_RAW, RESTAURANT_RECIPES } from './catalog-data';
import { catalogNeedsReview } from './needs-review';

/**
 * قائمة أصناف جاهزة: بتتحمّل مرة واحدة على النشاط، وكل صنف فيها قابل للتعديل والحذف.
 * التحميل تاني مش بيكرر حاجة (المطابقة بالاسم).
 *
 * و`ensure` هي اللي بتخلي البرنامج يجي جاهز أول تشغيل: أول ما نشاط يبقى مفتوح وفاضي،
 * القائمة بتتحمّل لوحدها من غير ما صاحب المحل يدوس أي حاجة — مرة واحدة بس، ومن غير ما تلمس
 * أي صنف أدخله هو (لو النشاط فيه أي صنف، بنسيب حاله وبنعلّم إننا جرّبنا).
 */
/** وقت التحضير الافتراضي لكل قسم في القائمة الجاهزة (بالدقايق) — أرقام مطعم حقيقي. */
const PREP_BY_SECTION: Record<string, number> = {
  'مشروبات ساخنة': 5, 'مشروبات باردة': 5, 'مشروبات غازية': 2, 'عصائر': 5,
  'فطار': 10, 'ساندوتشات': 10, 'بيتزا ومعجنات': 15, 'مشويات': 20,
  'مقبلات وسلطات': 5, 'حلويات': 5, 'تذاكر لعب': 1,
};

@Injectable()
export class CatalogService {
  constructor(private db: PrismaService) {}

  templates() {
    return [
      { id: 'RESTAURANT', label: 'مطعم وكافيه (بوصفات)', items: RESTAURANT_ITEMS.length + RESTAURANT_RAW.length, recipes: RESTAURANT_RECIPES.length, options: RESTAURANT_OPTIONS.length },
      ...Object.entries(OTHER_TEMPLATES).map(([id, t]) => ({ id, label: t.label, items: t.items.length, recipes: 0 })),
    ];
  }

  /** «أسعار وبيانات تحتاج تأكيد»: كل رقم في القائمة الافتراضية مش من ملف أحمد. بيقرا من ملف القائمة نفسه. */
  needsReview() { return catalogNeedsReview(); }

  /** تحميل القائمة على النشاط الحالي، أو على نشاط معيّن وقت إنشائه. */
  seed(template: string, activityId?: number) {
    if (activityId) return runInActivity(activityId, () => this.load(template));
    return this.load(template);
  }

  /**
   * أول تشغيل: لو النشاط مفيهوش ولا صنف، بتحمّل قائمة المطعم والكافيه لوحدها.
   * الشرط التاني: علامة في الإعدادات بمفتاح `catalogSeeded:<id>` — بعد أول مرة، مفيش تحميل تاني
   * أبدًا، حتى لو صاحب المحل مسح كل الأصناف بنفسه (ده اختياره، ومش من حقنا نرجّعها).
   */
  async ensure(id: number) {
    const key = `catalogSeeded:${id}`;
    const flagged = (await this.db.setting.findUnique({ where: { key } }))?.value;
    const items = await this.db.item.count({ where: { activityId: id } });
    const markedWithCount = typeof flagged === 'string' && flagged.startsWith('2:');
    // الحكم من الأصناف نفسها مش من العلامة: العلامة في نسخ قديمة كانت بتتكتب قبل التحميل،
    // فبقت تقول «اتحمّل خلاص» والمنيو فاضي (عيب أحمد: صنف واحد والقايمة الجاهزة مش موجودة).
    const fromCatalog = await runInActivity(id, () => this.catalogPresentCount());
    // بنكمّل بس لما العلامة تقول إن القائمة الجاهزة اتحمّلت قبل كده (2:...) والأصناف مش موجودة.
    // محل عنده أصنافه هو وملوش علامة: مالناش دعوة بيه — ما ننزّلش عليه قائمة مطعم.
    if (items > 0 && fromCatalog === 0 && markedWithCount) {
      console.warn(`[catalog] النشاط ${id} فيه ${items} صنف ومفيش ولا صنف من القائمة الجاهزة — بنكمّل التحميل`);
      const r = await runInActivity(id, () => this.load('RESTAURANT'));
      const after = await this.db.item.count({ where: { activityId: id } });
      await this.db.setting.upsert({ where: { key }, create: { key, value: `2:${after}` }, update: { value: `2:${after}` } });
      return { loaded: true as const, reason: 'catalog-missing', ...r };
    }
    if (items > 0) {
      // الأسماء الإنجليزية بتتضاف للقايمة اللي اتحمّلت قبل كده (مرة واحدة، ولو فاضية بس)
      const filled = await runInActivity(id, () => this.fillEnglishNames()).catch(() => 0);
      if (!markedWithCount) await this.db.setting.upsert({ where: { key }, create: { key, value: `2:${items}` }, update: { value: `2:${items}` } });
      return { loaded: false as const, reason: 'has-catalog', englishNames: filled };
    }
    if (markedWithCount) return { loaded: false as const, reason: 'owner-emptied' };
    if (flagged != null) {
      // علامة قديمة بلا أصناف: أثر النسخة اللي كانت بتعلّم قبل التحميل — بنشيلها ونحمّل
      console.warn(`[catalog] علامة تحميل قديمة على النشاط ${id} بدون أصناف — بنعيد التحميل`);
      await this.db.setting.delete({ where: { key } }).catch(() => undefined);
    }
    const r = await runInActivity(id, () => this.load('RESTAURANT'));
    const after = await this.db.item.count({ where: { activityId: id } });
    await this.db.setting.upsert({ where: { key }, create: { key, value: `2:${after}` }, update: { value: `2:${after}` } });
    return { loaded: true as const, ...r };
  }

  /** كام صنف في النشاط اسمه من أسماء القائمة الجاهزة (أصناف البيع أو المواد الخام). */
  private async catalogPresentCount() {
    const names = [...RESTAURANT_ITEMS.map(i => i.name), ...RESTAURANT_RAW.map(r => r.name)];
    return this.db.item.count({ where: { name: { in: names } } });
  }

  /** الأسماء الإنجليزية للقايمة الجاهزة على الأصناف اللي لسه فاضية (ما بنلمسش اسم كتبه المحل). */
  /** تعبئة الأسماء الإنجليزية لكل الأنشطة عند فتح البرنامج (مرة واحدة، للأصناف اللي اسمها الإنجليزي فاضي). */
  async backfillAll() {
    const acts = await this.db.activity.findMany({ select: { id: true } });
    let filled = 0;
    for (const a of acts) filled += await runInActivity(a.id, () => this.fillEnglishNames()).catch(() => 0);
    return filled;
  }

  private async fillEnglishNames() {
    const want = new Map(RESTAURANT_ITEMS.filter(i => i.nameEn).map(i => [i.name, i.nameEn as string]));
    if (!want.size) return 0;
    const rows = await this.db.item.findMany({ where: { nameEn: null }, select: { id: true, name: true } });
    let filled = 0;
    for (const r of rows) {
      const en = want.get(r.name);
      if (!en) continue;
      await this.db.item.update({ where: { id: r.id }, data: { nameEn: en } });
      filled++;
    }
    return filled;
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
    let categories = 0, raw = 0, items = 0, recipes = 0, options = 0, skipped = 0;
    const cat = new Map<string, number>();
    for (const name of RESTAURANT_CATEGORIES) {
      const found = await this.db.category.findFirst({ where: { name } });
      if (found) { cat.set(name, found.id); continue; }
      const created = await this.db.category.create({ data: { activityId: act(), name } });
      cat.set(name, created.id); categories++;
    }
    const idOf = new Map<string, number>();
    // المواد الخام: وحدات الشراء (كجم/لتر/قطعة)، التكلفة عليها، والمخزون الافتتاحي بالوحدة الأساسية (جرام/مل/قطعة)
    for (const r of RESTAURANT_RAW) {
      const found = await this.db.item.findFirst({ where: { name: r.name } });
      if (found) { idOf.set(r.name, found.id); skipped++; continue; }
      const created = await this.db.item.create({ data: { activityId: act(), name: r.name, kind: 'RAW', unitType: r.weight ? 'WEIGHT' : 'PIECE',
        unit: r.unit, costPiasters: r.costPiasters, pricePiasters: 0, stock: r.openingStock, categoryId: cat.get(r.category) ?? null } });
      idOf.set(r.name, created.id); raw++;
    }
    // أصناف البيع
    for (const it of RESTAURANT_ITEMS) {
      const found = await this.db.item.findFirst({ where: { name: it.name } });
      if (found) {
        // نسخة قديمة اتحمّلت قبل ما الأسماء الإنجليزية تتضاف: بنكمّلها لو فاضية (وما بنلمسش
        // اسم كتبه صاحب المحل بنفسه)
        // وقت التحضير الافتراضي كمان بيتكمّل للأصناف اللي اتحمّلت قبل ما الخانة تتوجد
        const patch: any = {};
        if (!found.nameEn && it.nameEn) patch.nameEn = it.nameEn;
        if (found.prepMinutes == null && PREP_BY_SECTION[it.category] != null) patch.prepMinutes = PREP_BY_SECTION[it.category];
        if (Object.keys(patch).length) await this.db.item.update({ where: { id: found.id }, data: patch });
        idOf.set(it.name, found.id); skipped++; continue;
      }
      const created = await this.db.item.create({ data: { activityId: act(), name: it.name, nameEn: it.nameEn || null, kind: it.kind ?? 'SOLD', station: it.station,
        prepMinutes: PREP_BY_SECTION[it.category] ?? null,
        pricePiasters: it.pricePiasters, costPiasters: it.costPiasters, categoryId: cat.get(it.category) ?? null } });
      idOf.set(it.name, created.id); items++;
    }
    // الوصفات: الكمية بالوحدة الأساسية للمادة، والهالك مقسوم فقد تجهيز وفقد طهي
    for (const rec of RESTAURANT_RECIPES) {
      const itemId = idOf.get(rec.item);
      if (!itemId) continue;
      const has = await this.db.recipeComponent.count({ where: { itemId } });
      if (has) continue;
      let made = 0;
      for (const p of rec.parts) {
        const componentId = idOf.get(p.component);
        if (!componentId) continue;
        await this.db.recipeComponent.create({ data: { activityId: act(), itemId, componentId, qtyPerUnit: p.qtyPerUnit,
          wastePct: p.wastePct, wastePrepPct: p.wastePrepPct, wasteCookPct: p.wasteCookPct } });
        made++;
      }
      if (made) recipes++;
    }
    // مجموعات الاختيار: السكر واللبن والحجم ونوع العيش ودرجة السواء والإضافات
    for (const g of RESTAURANT_OPTIONS) {
      const itemId = idOf.get(g.item);
      if (!itemId) continue;
      const has = await this.db.itemOptionGroup.findFirst({ where: { itemId, name: g.name } });
      if (has) continue;
      const group = await this.db.itemOptionGroup.create({ data: { activityId: act(), itemId, name: g.name, required: g.required, multiple: g.multiple } });
      for (const o of g.options) {
        await this.db.itemOption.create({ data: { activityId: act(), groupId: group.id, name: o.name, priceDeltaPiasters: o.priceDeltaPiasters, isDefault: o.isDefault } });
      }
      options++;
    }
    return { template: 'RESTAURANT', categories, raw, items, recipes, options, skipped };
  }
}
