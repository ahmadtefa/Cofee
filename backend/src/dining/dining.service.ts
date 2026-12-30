import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { StockService } from '../stock/stock.service';
import { SalesService } from '../sales/sales.service';
import { fail } from '../common/errors';
import { recipeCosts, recipeParts } from './recipe';
import { audit } from '../common/audit';

export interface AddLine { itemId: number; qty: number; note?: string }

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

  async deleteArea(id: number) {
    const open = await this.db.tableSession.count({ where: { status: 'OPEN', table: { areaId: id } } });
    if (open) fail('القسم فيه ترابيزات عليها حسابات مفتوحة.', 'اقفل الحسابات الأول وبعدين امسح القسم.');
    const tables = await this.db.diningTable.count({ where: { areaId: id, active: true } });
    if (tables) fail('القسم فيه ترابيزات.', 'امسح ترابيزات القسم الأول، أو انقلها لقسم تاني.');
    await this.db.diningArea.delete({ where: { id } });
    return { ok: true };
  }

  // ---------- الترابيزات ----------
  /** شبكة الترابيزات: كل قسم وترابيزاته وحالتها والحساب المفتوح عليها. */
  async grid() {
    const areas = await this.db.diningArea.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] });
    const tables = await this.db.diningTable.findMany({ where: { active: true }, orderBy: [{ number: 'asc' }] });
    const sessions = await this.db.tableSession.findMany({ where: { status: 'OPEN' }, include: { rounds: { include: { lines: true } } } });
    const tickets = await this.db.kitchenTicket.groupBy({ by: ['sessionId'], where: { status: { in: ['NEW', 'READY'] } }, _count: { _all: true } });
    return areas.map(a => ({
      id: a.id, name: a.name, sortOrder: a.sortOrder,
      tables: tables.filter(t => t.areaId === a.id).map(t => {
        const s = sessions.find(x => x.tableId === t.id);
        const lines = s ? s.rounds.flatMap(r => r.lines).filter(l => l.status !== 'CANCELLED') : [];
        return {
          id: t.id, number: t.number, seats: t.seats, busy: !!s, sessionId: s?.id ?? null, openedAt: s?.openedAt ?? null,
          guests: s?.guests ?? null,
          totalPiasters: lines.reduce((sum, l) => sum + l.unitPricePiasters * l.qty, 0),
          items: lines.reduce((n, l) => n + l.qty, 0),
          unsent: lines.filter(l => l.status === 'DRAFT').length,
          inKitchen: s ? (tickets.find(x => x.sessionId === s.id)?._count._all ?? 0) : 0,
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
    return this.db.$transaction(async tx => {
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
    return this.db.$transaction(async tx => {
      const round = await tx.orderRound.create({ data: { activityId: act(), sessionId, source, byUserId: source === 'QR' ? 0 : userId, clientKey: clientKey ?? null } });
      for (const l of lines) {
        const it = items.find(i => i.id === l.itemId);
        if (!it) fail('صنف في الطلب مش موجود أو متوقف.', 'شيله من الطلب واختار صنف تاني.');
        if (it.kind === 'RAW') fail(`«${it.name}» مادة خام ومش بتتباع.`, 'اختار صنف من المنيو، أو حوّله لصنف بيع من شاشة الأصناف.');
        if (!Number.isInteger(l.qty) || l.qty <= 0) fail(`كمية «${it.name}» غير صحيحة.`, 'اكتب عدد صحيح أكبر من صفر.');
        await tx.orderLine.create({ data: {
          activityId: act(), roundId: round.id, itemId: it.id, name: it.name, qty: l.qty,
          unitPricePiasters: it.pricePiasters, unitCostPiasters: costs.get(it.id) ?? it.costPiasters,
          station: it.station, note: (l.note ?? '').trim() || null } });
      }
      return { roundId: round.id, sessionId, tableNumber: session.table.number };
    });
  }

  /**
   * إرسال الطلب للمطبخ/المشروبات: هنا بيتخصم المخزون (مواد الوصفة، أو الصنف نفسه لو ملهاش وصفة)،
   * وبتتفتح تذكرة لكل محطة في الدورة.
   */
  async send(userId: number, sessionId: number, roundId?: number) {
    return this.db.$transaction(async tx => {
      const session = await tx.tableSession.findFirst({ where: { id: sessionId, status: 'OPEN' }, include: { table: true } });
      if (!session) fail('الحساب ده مقفول أو مش موجود.', 'افتح حساب جديد على الترابيزة.');
      const drafts = await tx.orderLine.findMany({ where: { status: 'DRAFT', ...(roundId ? { roundId } : {}), round: { sessionId } }, orderBy: { id: 'asc' } });
      if (!drafts.length) return { tickets: 0, lines: 0 };
      const note = `طلب ترابيزة ${session.table.number}`;
      const tickets = new Map<string, number>();
      for (const l of drafts) {
        if (l.station === 'NONE') continue;
        const key = `${l.roundId}:${l.station}`;
        if (!tickets.has(key)) {
          const t = await tx.kitchenTicket.create({ data: { activityId: act(), sessionId, roundId: l.roundId, station: l.station } });
          tickets.set(key, t.id);
        }
        await tx.orderLine.update({ where: { id: l.id }, data: { ticketId: tickets.get(key)! } });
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
            if (qty !== 0) await this.stock.move(tx, p.componentId, 'SALE', -qty, userId, note, undefined, l.id);
          }
        } else {
          await this.stock.move(tx, l.itemId, 'SALE', -(l.qty * l.unitFactor), userId, note, undefined, l.id);
        }
        await tx.orderLine.update({ where: { id: l.id }, data: { status: 'SENT', sentAt: new Date() } });
      }
      return { tickets: tickets.size, lines: drafts.length };
    });
  }

  /** إلغاء سطر: مسموح طول ما المطبخ ما بدأش. المواد اللي اتخصمت بترجع للمخزن. */
  async cancelLine(userId: number, lineId: number, opts: { reason?: string; manager?: boolean } = {}) {
    return this.db.$transaction(async tx => {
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
      if (line.status === 'SENT') await this.returnStock(tx, line, userId, `إلغاء طلب ترابيزة ${line.round.session.table.number}`);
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
    return this.db.$transaction(async tx => {
      const session = await tx.tableSession.findFirst({ where: { id: sessionId }, include: { table: true } });
      if (!session) fail('الحساب مش موجود.', 'رجّع لشبكة الترابيزات.');
      if (session.status !== 'OPEN') fail('الحساب ده مقفول بالفعل.', 'ارجع لشبكة الترابيزات.');
      const started = await tx.kitchenTicket.count({ where: { sessionId, status: { in: ['READY', 'SERVED'] } } });
      if (started) fail('في طلبات جاهزة أو اتقدمت على الحساب.', 'اعمل مرتجع بعد التحصيل بدل إلغاء الحساب.');
      const lines = await tx.orderLine.findMany({ where: { round: { sessionId }, status: { in: ['DRAFT', 'SENT'] } } });
      for (const l of lines) {
        if (l.status === 'SENT') await this.returnStock(tx, l, userId, `إلغاء حساب ترابيزة ${session.table.number}`);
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
      lines: lines.map(l => ({ itemId: l.itemId, qty: l.qty, unitPricePiasters: l.unitPricePiasters })),
      discountPiasters: pay.discountPiasters ?? 0, cashPiasters: pay.cashPiasters, cardPiasters: pay.cardPiasters,
      partyId: pay.partyId, loyaltyPhone: pay.loyaltyPhone,
      clientKey: pay.clientKey ?? `table-session-${sessionId}`,
    }, { stockPosted: true, pricesFromServer: true, table: { sessionId, tableNumber: s.table.number, area: s.table.area.name } });
    const closed = await this.db.tableSession.update({ where: { id: sessionId }, data: { status: 'SETTLED', closedAt: new Date(), saleId: sale.id, saleNumber: sale.number } });
    // الفاتورة بترجع مع الجلسة عشان شاشة الكاشيير تطبع الإيصال على طول
    return { ...closed, sale };
  }

  // ---------- الوصفات ----------
  async recipe(itemId: number) {
    const item = await this.db.item.findFirst({ where: { id: itemId }, select: { id: true, name: true, unitType: true, costPiasters: true, pricePiasters: true, kind: true } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    const parts = await this.db.recipeComponent.findMany({ where: { itemId }, include: { component: { select: { id: true, name: true, unitType: true, costPiasters: true, stock: true } } } });
    const cost = parts.reduce((sum, p) => sum + (p.component.unitType === 'WEIGHT'
      ? Math.round((p.component.costPiasters * p.qtyPerUnit) / 1000) : p.component.costPiasters * p.qtyPerUnit), 0);
    return { item, parts, costPiasters: cost, profitPiasters: item.pricePiasters - (parts.length ? cost : item.costPiasters) };
  }

  /** حفظ وصفة الصنف كاملة (بتمسح القديمة وتكتب الجديدة في نفس المعاملة). */
  async saveRecipe(itemId: number, parts: { componentId: number; qtyPerUnit: number; wastePct?: number }[]) {
    const item = await this.db.item.findFirst({ where: { id: itemId } });
    if (!item) fail('الصنف مش موجود.', 'اختار صنف من قائمة الأصناف.');
    if (item.kind === 'RAW') fail('المادة الخام مش بيتعملها وصفة.', 'الوصفة بتتعمل لصنف بيتباع.');
    const clean = (parts ?? []).filter(p => p && p.componentId);
    for (const p of clean) {
      if (p.componentId === itemId) fail('الصنف مش ممكن يكون مكوّن لنفسه.', 'شيل السطر ده من الوصفة.');
      if (!Number.isInteger(p.qtyPerUnit) || p.qtyPerUnit <= 0) fail(`كمية المكوّن غير صحيحة في «${item.name}».`, 'اكتب كمية صحيحة أكبر من صفر (جرام للموزون، قطعة للقطعة).');
      if (p.wastePct !== undefined && (!Number.isInteger(p.wastePct) || p.wastePct < 0 || p.wastePct > 100))
        fail(`سماحية الهالك غير صحيحة في «${item.name}».`, 'اكتب نسبة من ٠ لـ١٠٠، أو سيبها صفر.');
    }
    const ids = [...new Set(clean.map(p => p.componentId))];
    const components = await this.db.item.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, kind: true, active: true } });
    for (const id of ids) {
      const c = components.find(x => x.id === id);
      if (!c || !c.active) fail('مكوّن في الوصفة مش موجود أو متوقف.', 'اختار مادة خام من المخزن.');
    }
    if (clean.length && !ids.length) fail('الوصفة فاضية.', 'ضيف مكوّن واحد على الأقل، أو امسح الوصفة كلها.');
    return this.db.$transaction(async tx => {
      await tx.recipeComponent.deleteMany({ where: { itemId } });
      for (const p of clean) await tx.recipeComponent.create({ data: { activityId: act(), itemId, componentId: p.componentId, qtyPerUnit: p.qtyPerUnit, wastePct: p.wastePct ?? 0 } });
      return this.recipe(itemId);
    });
  }
}
