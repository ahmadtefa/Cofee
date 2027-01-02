import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { StockService } from '../stock/stock.service';
import { SalesService } from '../sales/sales.service';
import { fail } from '../common/errors';
import { recipeCosts, recipeParts } from './recipe';
import { audit } from '../common/audit';

export interface AddLine { itemId: number; qty: number; note?: string; options?: number[] }

/**
 * المطعم والكافيه: الأقسام والترابيزات، والحساب المفتوح على الترابيزة،
 * والطلبات اللي بتتبعت للمطبخ/المشروبات، والتحصيل اللي بيقفل الحساب بفاتورة بيع عادية.
 *
 * القاعدة الحاكمة: المخزون بيتخصم وقت إرسال الطلب للمطبخ (مش وقت البيع)،
 * ولو الطلب اتلغى قبل ما المطبخ يبدأ، المواد بترجع للمخزن.
 */
@Injectable()
export class DiningService {
  constructor(private db: PrismaService, private stock: StockService, private sales: SalesService) {}

  // ---------- الأقسام ----------
  async areas() {
    const areas = await this.db.diningArea.findMany({ orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    const counts = await this.db.diningTable.groupBy({ by: ['areaId'], where: { active: true }, _count: { _all: true } });
    return areas.map(a => ({ ...a, tables: counts.find(c => c.areaId === a.id)?._count._all ?? 0 }));
  }

  async saveArea(input: { id?: number; name?: string; sortOrder?: number; active?: boolean }) {
    const name = (input.name ?? '').trim();
    if (input.id) {
      if (input.name !== undefined && !name) fail('اسم القسم فاضي.', 'اكتب اسم القسم (صالة، تراس، دور تاني).');
      const other = name ? await this.db.diningArea.findFirst({ where: { name, NOT: { id: input.id } } }) : null;
      if (other) fail(`في قسم اسمه «${name}» بالفعل.`, 'اختار اسم تاني، أو عدّل القسم الموجود.');
      return this.db.diningArea.update({ where: { id: input.id }, data: {
        ...(input.name !== undefined ? { name } : {}), ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}), ...(input.active !== undefined ? { active: input.active } : {}) } });
    }
    if (!name) fail('اسم القسم فاضي.', 'اكتب اسم القسم (صالة، تراس، دور تاني).');
    if (await this.db.diningArea.findFirst({ where: { name } })) fail(`في قسم اسمه «${name}» بالفعل.`, 'اختار اسم تاني، أو عدّل القسم الموجود.');
    return this.db.diningArea.create({ data: { activityId: act(), name, sortOrder: input.sortOrder ?? 0 } });
  }

  /**
   * حذف قسم: ممنوع لو فيه ترابيزة عليها حساب مفتوح (مفيش حسابات بتتلمس).
   * غير كده القسم بيختفي من شاشة الترابيزات على طول: لو ملهوش تاريخ حسابات بيتمسح،
   * ولو عليه حسابات قديمة بيتخفي (active=false) عشان التقارير والنسخ الاحتياطي يفضلوا سليمين.
   */
  async deleteArea(id: number) {
    const open = await this.db.tableSession.count({ where: { status: 'OPEN', table: { areaId: id } } });
    if (open) fail('القسم فيه ترابيزات عليها حسابات مفتوحة.', 'اقفل الحسابات الأول وبعدين امسح القسم.');
    await this.db.diningTable.updateMany({ where: { areaId: id, active: true }, data: { active: false } });
    const history = await this.db.tableSession.count({ where: { table: { areaId: id } } });
    if (history) {
      await this.db.diningArea.update({ where: { id }, data: { active: false } });
      return { ok: true, deactivated: true };
    }
    await this.db.diningArea.delete({ where: { id } });
    return { ok: true, deleted: true };
  }

  // ---------- الترابيزات ----------
  /** شبكة الترابيزات: كل قسم وترابيزاته وحالتها والحساب المفتوح عليها. */

  /**
   * معاملة أطول من الافتراضي: خصم المخزون وإصدار التذاكر بيقعدوا شوية تحت الحمل،
   * والافتراضي (٥ ثواني) كان بيرجّع P2028 «مش قادر أبدأ معاملة» مع ٢٠٠ مستخدم متزامن.
   * ولو قاعدة البيانات رجّعت تعارض/قفل، بنعيد المحاولة مرة واحدة قبل ما نبلّغ الخطأ.
   */
  private async tx<T>(fn: (tx: any) => Promise<T>): Promise<T> {
    const opts = { timeout: 20000, maxWait: 15000 };
    try { return await this.db.$transaction(fn, opts); }
    catch (e: any) {
      const code = String(e?.code ?? '');
      const msg = String(e?.message ?? '');
      const retry = code === 'P2034' || code === 'P2028' || msg.includes('40P01') || msg.includes('deadlock') || msg.includes('could not serialize');
      if (!retry) throw e;
      return this.db.$transaction(fn, opts);
    }
  }

  /**
   * شبكة الترابيزات. الأرقام بتتجمّع في قاعدة البيانات (استعلام واحد لكل الحسابات المفتوحة)
   * بدل تحميل كل السطور في الذاكرة: مع يوم شغل كامل، التحميل القديم كان بينزّل الشبكة من
   * ٥٤٣ لـ٢٠ طلب/ثانية (اتقاس في اختبار الحمل). لازم أي تعديل هنا يفضل استعلام تجميع.
   */
  async grid() {
    const areas = await this.db.diningArea.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    const tables = await this.db.diningTable.findMany({ where: { active: true }, orderBy: [{ number: 'asc' }] });
    const sessions = await this.db.tableSession.findMany({ where: { status: 'OPEN' },
      select: { id: true, tableId: true, openedAt: true, guests: true } });
    const totals = new Map<number, { total: number; items: number; unsent: number }>();
    if (sessions.length) {
      const rows = await this.db.$queryRawUnsafe<{ session_id: number; total: bigint | null; items: bigint | null; unsent: bigint }[]>(`
        SELECT r."sessionId" AS session_id,
               SUM(CASE WHEN l.status <> 'CANCELLED' THEN l."unitPricePiasters" * l.qty ELSE 0 END) AS total,
               SUM(CASE WHEN l.status <> 'CANCELLED' THEN l.qty ELSE 0 END) AS items,
               COUNT(*) FILTER (WHERE l.status = 'DRAFT') AS unsent
          FROM "OrderLine" l JOIN "OrderRound" r ON r.id = l."roundId"
         WHERE r."activityId" = $1
         GROUP BY r."sessionId"`, act());
      for (const r of rows) totals.set(Number(r.session_id), {
        total: Number(r.total ?? 0), items: Number(r.items ?? 0), unsent: Number(r.unsent ?? 0) });
    }
    // عدّادات التذاكر لكل حساب: في المطبخ، جاهز للتسليم، ومتأخر (عدّى وقت التجهيز)
    const prepK = Number((await this.db.setting.findUnique({ where: { key: 'prepMinutesKitchen' } }))?.value ?? 15) || 15;
    const prepD = Number((await this.db.setting.findUnique({ where: { key: 'prepMinutesDrinks' } }))?.value ?? 10) || 10;
    const openTickets = sessions.length
      ? await this.db.kitchenTicket.findMany({ where: { sessionId: { in: sessions.map(s => s.id) }, status: { in: ['NEW', 'PREPARING', 'READY'] } },
          select: { sessionId: true, station: true, status: true, startedAt: true, createdAt: true } })
      : [];
    const now = Date.now();
    const tick = new Map<number, { inKitchen: number; ready: number; late: number }>();
    for (const t of openTickets) {
      const cur = tick.get(t.sessionId) ?? { inKitchen: 0, ready: 0, late: 0 };
      if (t.status === 'READY') cur.ready++;
      else {
        cur.inKitchen++;
        const mins = (now - (t.startedAt ?? t.createdAt).getTime()) / 60000;
        if (mins > (t.station === 'DRINKS' ? prepD : prepK)) cur.late++;
      }
      tick.set(t.sessionId, cur);
    }
    return areas.map(a => ({
      id: a.id, name: a.name, sortOrder: a.sortOrder,
      tables: tables.filter(t => t.areaId === a.id).map(t => {
        const s = sessions.find(x => x.tableId === t.id);
        const agg = s ? totals.get(s.id) ?? { total: 0, items: 0, unsent: 0 } : { total: 0, items: 0, unsent: 0 };
        return {
          id: t.id, number: t.number, seats: t.seats, busy: !!s, sessionId: s?.id ?? null, openedAt: s?.openedAt ?? null,
          guests: s?.guests ?? null, totalPiasters: agg.total, items: agg.items, unsent: agg.unsent,
          inKitchen: s ? (tick.get(s.id)?.inKitchen ?? 0) : 0,
          ready: s ? (tick.get(s.id)?.ready ?? 0) : 0,
          late: s ? (tick.get(s.id)?.late ?? 0) : 0,
        };
      }),
    }));
  }

  async saveTable(input: { id?: number; areaId?: number; number?: number; seats?: number | null; active?: boolean }) {
    if (input.id) {
      if (input.areaId !== undefined) {
        const area = await this.db.diningArea.findFirst({ where: { id: input.areaId, active: true } });
        if (!area) fail('القسم مش موجود.', 'اختار قسم من القائمة، أو ضيف قسم جديد من شاشة الترابيزات.');
      }
      if (input.number !== undefined) await this.assertNumberFree(input.number, input.id);
      return this.db.diningTable.update({ where: { id: input.id }, data: {
        ...(input.areaId !== undefined ? { areaId: input.areaId } : {}), ...(input.number !== undefined ? { number: input.number } : {}),
        ...(input.seats !== undefined ? { seats: input.seats } : {}), ...(input.active !== undefined ? { active: input.active } : {}) } });
    }
    if (!input.areaId) fail('الترابيزة محتاجة قسم.', 'اختار القسم (صالة، تراس، دور تاني).');
    if (!Number.isInteger(input.number) || (input.number as number) <= 0) fail('رقم الترابيزة غير صحيح.', 'اكتب رقم الترابيزة (رقم صحيح أكبر من صفر).');
    const area = await this.db.diningArea.findFirst({ where: { id: input.areaId, active: true } });
    if (!area) fail('القسم مش موجود.', 'اختار قسم من القائمة، أو ضيف قسم جديد.');
    await this.assertNumberFree(input.number as number);
    return this.db.diningTable.create({ data: { activityId: act(), areaId: input.areaId, number: input.number as number, seats: input.seats ?? null, token: randomBytes(12).toString('hex') } });
  }

  private async assertNumberFree(number: number, exceptId?: number) {
    const other = await this.db.diningTable.findFirst({ where: { number, ...(exceptId ? { NOT: { id: exceptId } } : {}) } });
    if (other) fail(`في ترابيزة رقم ${number} بالفعل.`, 'اختار رقم تاني، أو عدّل الترابيزة الموجودة.');
  }

  /**
   * عدد ترابيزات القسم: زيادة = بتتولد مرقمة بكود QR، ونقص = بتتوقف من الأعلى.
   * الترابيزة اللي عليها حساب مفتوح ما بتتمسحش — بتفضل زي ما هي (مش بتتوقف) لحد ما الحساب يقفل.
   * الترقيم: متصل جوه القسم (افتراضي) أو متصل على المكان كله.
   */
  async setAreaCount(areaId: number, count: number, numbering: 'AREA' | 'VENUE' = 'AREA') {
    const area = await this.db.diningArea.findFirst({ where: { id: areaId } });
    if (!area) fail('القسم مش موجود.', 'اختار قسم من القايمة.');
    if (!Number.isInteger(count) || count < 0 || count > 500) fail('عدد الترابيزات غير صحيح.', 'اكتب عدد من ٠ لـ٥٠٠.');
    const active = await this.db.diningTable.findMany({ where: { areaId, active: true }, orderBy: { number: 'desc' } });
    const open = new Set((await this.db.tableSession.findMany({ where: { status: 'OPEN', table: { areaId } }, select: { tableId: true } })).map(s => s.tableId));
    let created = 0, stopped = 0;
    const keptOpen: number[] = [];
    if (count > active.length) {
      // الأرقام فريدة على المكان كله (عشان «ترابيزة ٥» تبقى واضحة في المطبخ والكاشيير).
      // «جوه القسم» معناه: الرقم الجديد يبدأ بعد آخر رقم في القسم، ولو الرقم مأخوذ في قسم تاني
      // بناخد اللي بعده — وممنوع ناخد ترابيزة قسم تاني (ده اللي كان بيخلي كل الترابيزات
      // تنزل على آخر قسم ويرجع ١٢ بس في الشبكة).
      let next = numbering === 'VENUE'
        ? ((await this.db.diningTable.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1
        : ((await this.db.diningTable.aggregate({ where: { areaId }, _max: { number: true } }))._max.number ?? 0) + 1;
      const free = await this.db.diningTable.findMany({ where: { areaId, active: false }, orderBy: { number: 'asc' } });
      const needed = count - active.length;
      for (let i = 0; i < needed; i++) {
        // الأول نرجّع ترابيزة متوقفة في نفس القسم (نفس الرقم والكارت والكود)
        const back = free.shift();
        if (back) { await this.db.diningTable.update({ where: { id: back.id }, data: { active: true } }); created++; continue; }
        while (await this.db.diningTable.findFirst({ where: { number: next } })) next++;
        await this.db.diningTable.create({ data: { activityId: act(), areaId, number: next, token: randomBytes(12).toString('hex') } });
        next++; created++;
      }
    } else if (count < active.length) {
      for (const t of active) {
        if (active.length - stopped <= count) break;
        if (open.has(t.id)) { keptOpen.push(t.number); continue; } // عليها حساب: بتفضل
        await this.db.diningTable.update({ where: { id: t.id }, data: { active: false } });
        stopped++;
      }
    }
    return { area: area.name, count, created, stopped, keptOpen, tables: (await this.grid()).find(a => a.id === areaId)?.tables ?? [] };
  }

  async deleteTable(id: number) {
    const open = await this.db.tableSession.count({ where: { tableId: id, status: 'OPEN' } });
    if (open) fail('الترابيزة عليها حساب مفتوح.', 'اقفل الحساب الأول وبعدين امسحها.');
    await this.db.diningTable.update({ where: { id }, data: { active: false } });
    return { ok: true };
  }

  /** كود QR جديد للترابيزة: القديم يتوقف في نفس اللحظة (لو الكود اتنسخ أو اتنشر بالغلط). */
  async rotateToken(tableId: number) {
    const table = await this.db.diningTable.findFirst({ where: { id: tableId } });
    if (!table) fail('الترابيزة مش موجودة.', 'اختار ترابيزة من الشبكة.');
    return this.db.diningTable.update({ where: { id: tableId }, data: { token: randomBytes(12).toString('hex') }, select: { id: true, number: true, token: true } });
  }

  // ---------- الحساب المفتوح ----------
  async open(userId: number, tableId: number, guests?: number) {
    const table = await this.db.diningTable.findFirst({ where: { id: tableId, active: true } });
    if (!table) fail('الترابيزة مش موجودة.', 'اختار ترابيزة من الشبكة، أو ضيفها من شاشة الترابيزات.');
    return this.tx(async (tx: any) => {
      await tx.$queryRaw`SELECT id FROM "DiningTable" WHERE id = ${tableId} FOR UPDATE`;
      const open = await tx.tableSession.findFirst({ where: { tableId, status: 'OPEN' } });
      if (open) {
        // قفل على مستوى الترابيزة: مفيش حسابين لنفس الترابيزة، والرسالة بتقول الحساب المفتوح لمين
        const who = open.openedById ? await tx.user.findUnique({ where: { id: open.openedById }, select: { fullName: true } }) : null;
        const at = open.openedAt.toISOString().slice(11, 16);
        fail(`الترابيزة ${table.number} مفتوحة على حساب رقم ${open.id}${who ? ` لـ${who.fullName}` : ''} من ${at}.`,
          'روح للحساب المفتوح ده وضيف عليه طلب، أو اقفله الأول — مش ينفع يفتح حساب تاني على نفس الترابيزة.');
      }
      return tx.tableSession.create({ data: { activityId: act(), tableId, guests: guests ?? null, openedById: userId } });
    });
  }

  /** الحساب المفتوح بتفاصيله: الدورات والسطور والإجمالي. */
  async bill(sessionId: number) {
    const s = await this.db.tableSession.findFirst({
      where: { id: sessionId },
      include: { table: { include: { area: true } }, rounds: { orderBy: { id: 'asc' }, include: { lines: { orderBy: { id: 'asc' } } } } },
    });
    if (!s) fail('الحساب مش موجود.', 'رجّع لشبكة الترابيزات وافتح الحساب من جديد.');
    const lines = s.rounds.flatMap(r => r.lines.filter(l => l.status !== 'CANCELLED').map(l => ({ ...l, roundAt: r.at, source: r.source })));
    return {
      id: s.id, tableId: s.tableId, tableNumber: s.table.number, area: s.table.area.name, openedAt: s.openedAt, guests: s.guests,
      status: s.status, saleNumber: s.saleNumber, closedAt: s.closedAt, lines,
      totalPiasters: lines.reduce((sum, l) => sum + l.unitPricePiasters * l.qty, 0),
      unsent: lines.filter(l => l.status === 'DRAFT').length,
    };
  }

  /** إضافة طلب للحساب: بيفضل مسودة لحد ما يتبعت للمطبخ. */
  async addLines(userId: number, sessionId: number, lines: AddLine[], source: 'CASHIER' | 'QR' = 'CASHIER', clientKey?: string) {
    if (!lines?.length) fail('مفيش أصناف في الطلب.', 'اختار صنف واحد على الأقل.');
    const session = await this.db.tableSession.findFirst({ where: { id: sessionId, status: 'OPEN' }, include: { table: true } });
    if (!session) fail('الحساب ده مقفول أو مش موجود.', 'افتح حساب جديد على الترابيزة، أو اختار ترابيزة تانية.');
    const ids = [...new Set(lines.map(l => l.itemId))];
    const items = await this.db.item.findMany({ where: { id: { in: ids }, active: true } });
    const costs = await recipeCosts(this.db, ids);
    // خيارات الأصناف (السكر/الحليب/الحجم/إضافات): الاختيار الإجباري لازم يكون موجود أو ليه افتراضي
    const groups = await this.db.itemOptionGroup.findMany({ where: { itemId: { in: ids } }, orderBy: { sortOrder: 'asc' },
      include: { options: { where: { active: true } } } });
    return this.tx(async (tx: any) => {
      const round = await tx.orderRound.create({ data: { activityId: act(), sessionId, source, byUserId: source === 'QR' ? 0 : userId, clientKey: clientKey ?? null } });
      for (const l of lines) {
        const it = items.find(i => i.id === l.itemId);
        if (!it) fail('صنف في الطلب مش موجود أو متوقف.', 'شيله من الطلب واختار صنف تاني.');
        if (it.kind === 'RAW') fail(`«${it.name}» مادة خام ومش بتتباع.`, 'اختار صنف من المنيو، أو حوّله لصنف بيع من شاشة الأصناف.');
        if (!Number.isInteger(l.qty) || l.qty <= 0) fail(`كمية «${it.name}» غير صحيحة.`, 'اكتب عدد صحيح أكبر من صفر.');
        // الخيارات: المختار، أو الافتراضي، وإلا رفض لو المجموعة إجبارية
        const mine = groups.filter(g => g.itemId === it.id);
        const chosen = new Set((l.options ?? []).map(Number));
        let delta = 0; const picked: { groupName: string; optionName: string; priceDeltaPiasters: number }[] = [];
        for (const g of mine) {
          let sel = g.options.filter(o => chosen.has(o.id));
          if (!sel.length) {
            const def = g.options.filter(o => o.isDefault);
            if (def.length) sel = def;
            else if (g.required) fail(`«${it.name}» محتاج اختيار «${g.name}».`, 'اختار من الخيارات قبل ما تضيف الصنف.');
          }
          if (!g.multiple && sel.length > 1) sel = [sel[0]];
          for (const o of sel) { delta += o.priceDeltaPiasters; picked.push({ groupName: g.name, optionName: o.name, priceDeltaPiasters: o.priceDeltaPiasters }); }
        }
        const line = await tx.orderLine.create({ data: {
          activityId: act(), roundId: round.id, itemId: it.id, name: it.name, qty: l.qty,
          unitPricePiasters: it.pricePiasters + delta, unitCostPiasters: costs.get(it.id) ?? it.costPiasters,
          station: it.station, note: (l.note ?? '').trim() || null, optionsText: picked.map(p => p.optionName).join('، ') || null } });
        for (const p of picked)
          await tx.orderLineOption.create({ data: { activityId: act(), lineId: line.id, groupName: p.groupName, optionName: p.optionName, priceDeltaPiasters: p.priceDeltaPiasters } });
      }
      return { roundId: round.id, sessionId, tableNumber: session.table.number };
    });
  }

  /**
   * الأصناف اللي مكوّن من مكوّناتها خلص: بتتقفل من المنيو ومن الكاشير لوحدها، وبتتحفظ علامة
   * `soldOutAt` عشان تبان في شاشة الأصناف كـ«خلص من المخزون» وتتفتح بإيد صاحب المحل بعد الاستلام.
   * الإقفال مش بيرجع لوحده: رجوع المكوّن مش معناه إن الصنف جاهز يتباع تاني قبل ما حد يراجعه.
   */
  async refreshSoldOut() {
    const items = await this.db.item.findMany({
      where: { activityId: act(), kind: { in: ['SOLD', 'PLAY_TICKET'] }, active: true },
      select: { id: true, name: true, recipeOf: { select: { componentId: true } } },
    });
    const withRecipe = items.filter(i => i.recipeOf.length > 0);
    if (!withRecipe.length) return { closed: [] as { id: number; name: string }[] };
    const compIds = [...new Set(withRecipe.flatMap(i => i.recipeOf.map(r => r.componentId)))];
    const comps = await this.db.item.findMany({ where: { id: { in: compIds } }, select: { id: true, stock: true, name: true } });
    const stock = new Map(comps.map(c => [c.id, c.stock]));
    const name = new Map(comps.map(c => [c.id, c.name]));
    const out = withRecipe
      .map(i => ({ id: i.id, name: i.name, missing: i.recipeOf.map(r => r.componentId).filter(c => (stock.get(c) ?? 0) <= 0).map(c => name.get(c) ?? '') }))
      .filter(i => i.missing.length > 0);
    if (!out.length) return { closed: [] as { id: number; name: string }[] };
    await this.db.item.updateMany({ where: { id: { in: out.map(i => i.id) } }, data: { active: false, soldOutAt: new Date() } });
    return { closed: out.map(i => ({ id: i.id, name: i.name, missing: i.missing })) };
  }

  /**
   * إرسال الطلب للمطبخ/المشروبات: هنا بيتخصم المخزون (مواد الوصفة، أو الصنف نفسه لو ملهاش وصفة)،
   * وبتتفتح تذكرة لكل محطة في الدورة.
   */
  async send(userId: number, sessionId: number, roundId?: number) {
    const sent = await this.tx(async (tx: any) => {
      const session = await tx.tableSession.findFirst({ where: { id: sessionId, status: 'OPEN' }, include: { table: true } });
      if (!session) fail('الحساب ده مقفول أو مش موجود.', 'افتح حساب جديد على الترابيزة.');
      const drafts = await tx.orderLine.findMany({ where: { status: 'DRAFT', ...(roundId ? { roundId } : {}), round: { sessionId } }, orderBy: { id: 'asc' } });
      if (!drafts.length) return { tickets: 0, lines: 0 };
      const note = `طلب ترابيزة ${session.table.number}`;
      // إعداد أحمد: التحصيل والإرسال ما يتوقفوش أبدًا عشان المخزون (افتراضي: مسموح بالسالب)
      const blockShort = String((await tx.setting.findUnique({ where: { key: 'blockSettleOnShortStock' } }))?.value ?? '') === '1';
      const allowShort = !blockShort;
      // المحطة الافتراضية: الصنف اللي محطته «بدون» بيروح للمطبخ (أو اللي صاحب المحل يختاره في الإعدادات)
      // بدل ما تذكرة الطلب تضيع وما حدش يشوفها (أحمد: الشاي لازم يطلع تذكرة).
      const defRaw = String((await tx.setting.findUnique({ where: { key: 'defaultStation' } }))?.value ?? '');
      const defStation = defRaw === 'DRINKS' ? 'DRINKS' : defRaw === 'NONE' ? 'NONE' : 'KITCHEN';
      const tickets = new Map<string, number>();
      for (const l of drafts) {
        const st = l.station === 'NONE' ? defStation : l.station;
        if (st === 'NONE') continue;
        const key = `${l.roundId}:${st}`;
        if (!tickets.has(key)) {
          const t = await tx.kitchenTicket.create({ data: { activityId: act(), sessionId, roundId: l.roundId, station: st } });
          tickets.set(key, t.id);
        }
        await tx.orderLine.update({ where: { id: l.id }, data: { ticketId: tickets.get(key)!, station: st } });
      }
      for (const l of drafts) {
        // تذكرة اللعب ملهاش مخزون: بتتسجل في الدخل بس
        if ((await tx.item.findUnique({ where: { id: l.itemId }, select: { kind: true } }))?.kind === 'PLAY_TICKET') {
          await tx.orderLine.update({ where: { id: l.id }, data: { status: 'SENT', sentAt: new Date() } });
          continue;
        }
        const parts = await recipeParts(tx, l.itemId);
        if (parts.length) {
          for (const p of parts) {
            const qty = p.qtyPerUnit * l.qty * l.unitFactor;
            if (qty !== 0) await this.stock.move(tx, p.componentId, 'SALE', -qty, userId, note, undefined, l.id, { allowNegative: allowShort });
          }
        } else {
          await this.stock.move(tx, l.itemId, 'SALE', -(l.qty * l.unitFactor), userId, note, undefined, l.id, { allowNegative: allowShort });
        }
        await tx.orderLine.update({ where: { id: l.id }, data: { status: 'SENT', sentAt: new Date() } });
      }
      const stations = [...new Set([...tickets.keys()].map((k) => k.split(':').pop()!))];
      return { tickets: tickets.size, lines: drafts.length, stations };
    });
    // بعد خصم مكوّنات الوصفة: أي صنف مكوّناته خلصت بيتقفل من المنيو لوحده
    let closed: { id: number; name: string }[] = [];
    if (sent.lines) { try { closed = (await this.refreshSoldOut()).closed; } catch { closed = []; } }
    return { ...sent, soldOut: closed };
  }

  /** إلغاء سطر: مسموح طول ما المطبخ ما بدأش. المواد اللي اتخصمت بترجع للمخزن. */
  async cancelLine(userId: number, lineId: number, opts: { reason?: string; manager?: boolean } = {}) {
    return this.tx(async (tx: any) => {
      const line = await tx.orderLine.findFirst({ where: { id: lineId }, include: { round: { include: { session: { include: { table: true } } } } } });
      if (!line) fail('السطر مش موجود.', 'حدّث شاشة الحساب وجرّب تاني.');
      if (line.status === 'CANCELLED') return { ok: true };
      const ticket = line.ticketId ? await tx.kitchenTicket.findUnique({ where: { id: line.ticketId } }) : null;
      if (ticket && ticket.status !== 'NEW') {
        // بعد بدء التحضير: المدير بس، وبسبب مكتوب، والمواد بترجع للمخزن
        if (!opts.manager) fail('المطبخ بدأ الطلب ده فمش هينفع يتلغى من الكاشيير.', 'اطلب من المدير يلغيه بسبب مكتوب، أو اعمله مرتجع بعد التحصيل.', 403);
        if (!(opts.reason ?? '').trim()) fail('إلغاء طلب بدأ تحضيره محتاج سبب.', 'اكتب سبب الإلغاء (مثال: العميل غيّر رأيه).');
        await audit(tx, { userId, action: 'order_cancel_after_prep', ref: String(line.id),
          detail: `إلغاء «${line.name}» (كمية ${line.qty}) بعد بدء التحضير: ${(opts.reason ?? '').trim()}`.slice(0, 200) });
      }
      // إلغاء بعد ما المحطة بدأت التحضير = هالك حقيقي: الخامات اتصرفت وما رجعتش للمخزن،
      // وبتتسجل حركة «هالك» بالتكلفة والسبب عشان تبان في تقرير الهالك (مش في سماحية فروق الجرد).
      // ولو لسه ما بدأش (التذكرة جديدة) المواد بترجع للمخزن زي الأول — مفيش حاجة اتعملت.
      const started = !!ticket && ticket.status !== 'NEW';
      if (line.status === 'SENT') {
        if (started) {
          if (!(opts.reason ?? '').trim()) fail('إلغاء صنف بدأ تحضيره محتاج سبب.', 'اختار سبب الإلغاء: العميل غيّر رأيه / خطأ في الطلب / تأخير / غير ذلك.');
          await this.wasteLine(tx, line, userId, `هالك إلغاء — ${(opts.reason ?? '').trim()} — ترابيزة ${line.round.session.table.number}`);
        } else {
          await this.returnStock(tx, line, userId, `إلغاء طلب ترابيزة ${line.round.session.table.number}`);
        }
      }
      await tx.orderLine.update({ where: { id: line.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      await audit(tx, { userId, action: 'order_cancel', ref: String(line.id),
        detail: `إلغاء «${line.name}» (كمية ${line.qty}) ${line.status === 'SENT' ? 'بعد الإرسال' : 'قبل الإرسال'}${(opts.reason ?? '').trim() ? `: ${(opts.reason ?? '').trim()}` : ''}`.slice(0, 200) });
      if (ticket) {
        const left = await tx.orderLine.count({ where: { ticketId: ticket.id, status: 'SENT' } });
        if (left === 0) await tx.kitchenTicket.update({ where: { id: ticket.id }, data: { status: 'CANCELLED' } });
      }
      return { ok: true };
    });
  }

  /**
   * تسجيل هالك لسطر اتلغى بعد ما اتصرف: نفس الكميات اللي اتخصمت بتتسجل حركة «هالك» (WRITE_OFF)
   * بالتكلفة، فالخامات ما بترجعش للمخزن (اتعملت فعلًا) والتكلفة بتظهر في تقرير الهالك.
   */
  private async wasteLine(tx: any, line: { id: number; itemId: number; qty: number; unitFactor: number }, userId: number, note: string) {
    // الخامات اتخصمت خلاص وقت الإرسال للمطبخ. هنا بنسجّل «هالك» بالكمية والتكلفة عشان يبان في
    // تقرير الهالك — من غير ما نخصم المخزون تاني (الصف بيتكتب مباشرة، مش عبر stock.move).
    const parts = await recipeParts(tx, line.itemId);
    const rows = parts.length
      ? parts.map(p => ({ itemId: p.componentId, qty: p.qtyPerUnit * line.qty * line.unitFactor }))
      : [{ itemId: line.itemId, qty: line.qty * line.unitFactor }];
    for (const r of rows) {
      if (!r.qty) continue;
      await tx.stockMove.create({ data: { activityId: act(), itemId: r.itemId, type: 'WRITE_OFF', qty: -r.qty, note, userId, refOrderLineId: line.id } });
    }
  }

  /** تحويل الترابيزة كلها لترابيزة تانية: نفس الحساب والسطور والتذاكر، والترابيزة القديمة تفضى. */
  async transferSession(userId: number, sessionId: number, toTableId: number) {
    return this.tx(async (tx: any) => {
      const session = await tx.tableSession.findFirst({ where: { id: sessionId, status: 'OPEN' }, include: { table: true } });
      if (!session) fail('الحساب مش موجود أو مقفول.', 'رجّع لشبكة الترابيزات وافتح الحساب من جديد.');
      const target = await tx.diningTable.findFirst({ where: { id: toTableId }, include: { area: true } });
      if (!target) fail('الترابيزة الجديدة مش موجودة.', 'اختار ترابيزة من الشبكة.');
      if (target.id === session.tableId) fail('الترابيزة دي هي نفسها.', 'اختار ترابيزة تانية.');
      const busy = await tx.tableSession.findFirst({ where: { tableId: toTableId, status: 'OPEN' }, select: { id: true } });
      if (busy) fail(`الترابيزة ${target.number} عليها حساب مفتوح.`, 'اختار ترابيزة فاضية، أو اقفل حسابها الأول.');
      // التذاكر بتشاور على الحساب، فبتاخد رقم الترابيزة الجديد لوحدها من غير أي تعديل على المطبخ
      await tx.tableSession.update({ where: { id: sessionId }, data: { tableId: toTableId } });
      await audit(tx, { userId, action: 'table_transfer', ref: String(sessionId),
        detail: `تحويل حساب من ترابيزة ${session.table.number} لترابيزة ${target.number}` });
      return { ok: true, sessionId, from: session.table.number, to: target.number, area: target.area?.name ?? null };
    });
  }

  private async returnStock(tx: any, line: { id: number; itemId: number; qty: number; unitFactor: number }, userId: number, note: string) {
    const parts = await recipeParts(tx, line.itemId);
    if (parts.length) {
      for (const p of parts) {
        const qty = p.qtyPerUnit * line.qty * line.unitFactor;
        if (qty !== 0) await this.stock.move(tx, p.componentId, 'RETURN', qty, userId, note, undefined, line.id);
      }
    } else {
      await this.stock.move(tx, line.itemId, 'RETURN', line.qty * line.unitFactor, userId, note, undefined, line.id);
    }
  }

  /** إلغاء الحساب كله قبل التحصيل: كل السطور ترجع، والتذاكر تتلغي. */
  async cancelSession(userId: number, sessionId: number, reason?: string) {
    return this.tx(async (tx: any) => {
      const session = await tx.tableSession.findFirst({ where: { id: sessionId }, include: { table: true } });
      if (!session) fail('الحساب مش موجود.', 'رجّع لشبكة الترابيزات.');
      if (session.status !== 'OPEN') fail('الحساب ده مقفول بالفعل.', 'ارجع لشبكة الترابيزات.');
      const started = await tx.kitchenTicket.count({ where: { sessionId, status: { in: ['READY', 'SERVED'] } } });
      if (started) fail('في طلبات جاهزة أو اتقدمت على الحساب.', 'اعمل مرتجع بعد التحصيل بدل إلغاء الحساب.');
      const lines = await tx.orderLine.findMany({ where: { round: { sessionId }, status: { in: ['DRAFT', 'SENT'] } } });
      // اللي المحطة بدأت تحضيره = هالك؛ اللي لسه ما بدأش بترجع مواده للمخزن
      const startedIds = new Set((await tx.kitchenTicket.findMany({ where: { sessionId, status: { not: 'NEW' } }, select: { id: true } })).map((t: any) => t.id));
      const anyStarted = lines.some((l: any) => l.status === 'SENT' && startedIds.has(l.ticketId));
      if (anyStarted && !(reason ?? '').trim())
        fail('إلغاء حساب فيه أصناف بدأت تتحضر محتاج سبب.', 'اختار سبب الإلغاء: العميل غيّر رأيه / خطأ في الطلب / تأخير / غير ذلك.');
      for (const l of lines) {
        if (l.status !== 'SENT') continue;
        if (startedIds.has(l.ticketId)) await this.wasteLine(tx, l, userId, `هالك إلغاء حساب — ${(reason ?? '').trim()} — ترابيزة ${session.table.number}`);
        else await this.returnStock(tx, l, userId, `إلغاء حساب ترابيزة ${session.table.number}`);
        await tx.orderLine.update({ where: { id: l.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      }
      await tx.kitchenTicket.updateMany({ where: { sessionId, status: { in: ['NEW', 'READY'] } }, data: { status: 'CANCELLED' } });
      return tx.tableSession.update({ where: { id: sessionId }, data: { status: 'CANCELLED', closedAt: new Date() } });
    });
  }

  /**
   * التحصيل: الحساب بيتقفل بفاتورة بيع عادية (بتروح التقارير والوردية والدرج زي أي بيع)،
   * والمخزون مش بيتخصم تاني لأنه اتخصم وقت الإرسال للمطبخ.
   */
  async settle(userId: number, sessionId: number, pay: { cashPiasters?: number; cardPiasters?: number; discountPiasters?: number; partyId?: number; loyaltyPhone?: string; clientKey?: string }) {
    const s = await this.db.tableSession.findFirst({ where: { id: sessionId }, include: { table: { include: { area: true } } } });
    if (!s) fail('الحساب مش موجود.', 'رجّع لشبكة الترابيزات وافتح الحساب من جديد.');
    if (s.status === 'SETTLED') fail(`الحساب ده اتحصّل بالفعل (فاتورة ${s.saleNumber}).`, 'افتح ترابيزة تانية، أو راجع الفواتير.');
    if (s.status !== 'OPEN') fail('الحساب ده ملغي.', 'افتح حساب جديد على الترابيزة.');
    // أي سطور لسه ما اتبعتش بتتبعت الأول، عشان المخزون يتخصم قبل ما الفاتورة تقفل
    await this.send(userId, sessionId);
    const lines = await this.db.orderLine.findMany({ where: { round: { sessionId }, status: 'SENT' }, orderBy: { id: 'asc' } });
    if (!lines.length) fail('الحساب فاضي.', 'ضيف أصناف على الترابيزة الأول، أو الغي الحساب.');
    const sale = await this.sales.create(userId, {
      lines: lines.map(l => ({ itemId: l.itemId, qty: l.qty, unitPricePiasters: l.unitPricePiasters, optionsText: l.optionsText ?? undefined })),
      discountPiasters: pay.discountPiasters ?? 0, cashPiasters: pay.cashPiasters, cardPiasters: pay.cardPiasters,
      partyId: pay.partyId, loyaltyPhone: pay.loyaltyPhone,
      clientKey: pay.clientKey ?? `table-session-${sessionId}`,
    }, { stockPosted: true, pricesFromServer: true, allowInactiveItems: true, table: { sessionId, tableNumber: s.table.number, area: s.table.area.name } });
    const closed = await this.db.tableSession.update({ where: { id: sessionId }, data: { status: 'SETTLED', closedAt: new Date(), saleId: sale.id, saleNumber: sale.number } });
    // الفاتورة بترجع مع الجلسة عشان شاشة الكاشيير تطبع الإيصال على طول
    return { ...closed, sale };
  }

  // ---------- خيارات الصنف ----------
  async itemOptions(itemId: number) {
    const item = await this.db.item.findFirst({ where: { id: itemId }, select: { id: true, name: true } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    const groups = await this.db.itemOptionGroup.findMany({ where: { itemId }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], include: { options: { orderBy: { id: 'asc' } } } });
    return { item, groups };
  }

  /** حفظ خيارات الصنف كاملة (بتمسح القديم وتكتب الجديد في نفس المعاملة). */
  async saveItemOptions(itemId: number, groups: { name: string; required?: boolean; multiple?: boolean; sortOrder?: number; options: { name: string; priceDeltaPiasters?: number; isDefault?: boolean }[] }[]) {
    const item = await this.db.item.findFirst({ where: { id: itemId }, select: { id: true, name: true } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    const clean = (groups ?? []).filter(g => g && (g.name ?? '').trim());
    for (const g of clean) {
      if (!(g.options ?? []).filter(o => (o.name ?? '').trim()).length) fail(`مجموعة «${g.name}» ملهاش اختيارات.`, 'ضيف اختيار واحد على الأقل، أو امسح المجموعة.');
      if (g.required && !(g.options ?? []).some(o => o.isDefault)) fail(`مجموعة «${g.name}» إجبارية وملهاش اختيار افتراضي.`, 'حدد اختيار افتراضي عشان الكاشيير ما يتوقفش.');
    }
    await this.tx(async (tx: any) => {
      const old = await tx.itemOptionGroup.findMany({ where: { itemId }, select: { id: true } });
      if (old.length) await tx.itemOption.deleteMany({ where: { groupId: { in: old.map((o: any) => o.id) } } });
      await tx.itemOptionGroup.deleteMany({ where: { itemId } });
      for (const [i, g] of clean.entries()) {
        const created = await tx.itemOptionGroup.create({ data: { activityId: act(), itemId, name: g.name.trim(), required: !!g.required, multiple: !!g.multiple, sortOrder: g.sortOrder ?? i } });
        for (const o of g.options.filter(x => (x.name ?? '').trim()))
          await tx.itemOption.create({ data: { activityId: act(), groupId: created.id, name: o.name.trim(), priceDeltaPiasters: Number(o.priceDeltaPiasters) || 0, isDefault: !!o.isDefault } });
      }
    });
    // القراءة بعد ما المعاملة تخلص، وإلا بترجع فاضي
    return this.itemOptions(itemId);
  }

  // ---------- الوصفات ----------
  async recipe(itemId: number) {
    const item = await this.db.item.findFirst({ where: { id: itemId }, select: { id: true, name: true, unitType: true, costPiasters: true, pricePiasters: true, kind: true, station: true, prepMinutes: true } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    const parts = await this.db.recipeComponent.findMany({ where: { itemId }, include: { component: { select: { id: true, name: true, unitType: true, costPiasters: true, stock: true } } } });
    const cost = parts.reduce((sum, p) => sum + (p.component.unitType === 'WEIGHT'
      ? Math.round((p.component.costPiasters * p.qtyPerUnit) / 1000) : p.component.costPiasters * p.qtyPerUnit), 0);
    return { item, parts, costPiasters: cost, profitPiasters: item.pricePiasters - (parts.length ? cost : item.costPiasters) };
  }

  /** كل الوصفات في قايمة واحدة: شاشة «الوصفات» بتقرا من هنا بدل ما تنده على كل صنف لوحده. */
  async recipes(includeEmpty = false) {
    const items = await this.db.item.findMany({
      where: { kind: { not: 'RAW' }, active: true },
      select: { id: true, name: true, nameEn: true, station: true, pricePiasters: true, costPiasters: true, category: { select: { id: true, name: true } } },
      orderBy: { name: 'asc' },
    });
    const parts = await this.db.recipeComponent.findMany({
      where: { itemId: { in: items.map(i => i.id) } },
      include: { component: { select: { id: true, name: true, unitType: true, costPiasters: true, stock: true } } },
    });
    const byItem = new Map<number, typeof parts>();
    for (const p of parts) { const a = byItem.get(p.itemId) ?? []; a.push(p); byItem.set(p.itemId, a); }
    const rows = items.map(i => {
      const own = byItem.get(i.id) ?? [];
      const cost = own.reduce((sum, p) => sum + (p.component.unitType === 'WEIGHT'
        ? Math.round((p.component.costPiasters * p.qtyPerUnit) / 1000) : p.component.costPiasters * p.qtyPerUnit), 0);
      return { id: i.id, name: i.name, nameEn: i.nameEn, station: i.station, category: i.category?.name ?? null, categoryId: i.category?.id ?? null,
        parts: own.length, costPiasters: own.length ? cost : (i.costPiasters ?? 0), pricePiasters: i.pricePiasters, profitPiasters: i.pricePiasters - (own.length ? cost : (i.costPiasters ?? 0)) };
    });
    return { rows: includeEmpty ? rows : rows.filter(r => r.parts > 0), total: rows.length };
  }

  /** حفظ وصفة الصنف كاملة (بتمسح القديمة وتكتب الجديدة في نفس المعاملة). */
  async saveRecipe(itemId: number, parts: { componentId: number; qtyPerUnit: number; wastePct?: number; wastePrepPct?: number; wasteCookPct?: number }[]) {
    const item = await this.db.item.findFirst({ where: { id: itemId } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    if (item.kind === 'RAW') fail('المادة الخام مش بيتعملها وصفة.', 'الوصفة بتتعمل لصنف بيتباع.');
    const clean = (parts ?? []).filter(p => p && p.componentId);
    for (const p of clean) {
      if (p.componentId === itemId) fail('الصنف مش ممكن يكون مكوّن لنفسه.', 'شيل السطر ده من الوصفة.');
      if (!Number.isInteger(p.qtyPerUnit) || p.qtyPerUnit <= 0) fail(`كمية المكوّن غير صحيحة في «${item.name}».`, 'اكتب كمية صحيحة أكبر من صفر (جرام للموزون، قطعة للقطعة).');
      for (const [label, v] of [['سماحية الهالك', p.wastePct], ['فقد التجهيز', p.wastePrepPct], ['فقد الطهي', p.wasteCookPct]] as const)
        if (v !== undefined && (!Number.isInteger(v) || v < 0 || v > 100))
          fail(`${label} غير صحيحة في «${item.name}».`, 'اكتب نسبة من ٠ لـ١٠٠، أو سيبها صفر.');
    }
    const ids = [...new Set(clean.map(p => p.componentId))];
    const components = await this.db.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, kind: true, active: true } });
    for (const id of ids) {
      const c = components.find(x => x.id === id);
      if (!c || !c.active) fail('مكوّن في الوصفة مش موجود أو متوقف.', 'اختار مادة خام من المخزن.');
    }
    if (clean.length && !ids.length) fail('الوصفة فاضية.', 'ضيف مكوّن واحد على الأقل، أو امسح الوصفة كلها.');
    return this.tx(async (tx: any) => {
      await tx.recipeComponent.deleteMany({ where: { itemId } });
      for (const p of clean) await tx.recipeComponent.create({ data: { activityId: act(), itemId, componentId: p.componentId, qtyPerUnit: p.qtyPerUnit,
        wastePct: p.wastePct ?? 0, wastePrepPct: p.wastePrepPct ?? 0, wasteCookPct: p.wasteCookPct ?? 0 } });
      return this.recipe(itemId);
    });
  }
}
