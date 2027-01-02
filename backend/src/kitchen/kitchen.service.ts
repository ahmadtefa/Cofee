import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { fail } from '../common/errors';
import { audit } from '../common/audit';

/**
 * شاشة المطبخ وشاشة المشروبات: كروت الطلبات، «جاهز»، وعدّاد الكاشيير.
 * الكارت بيفضل على الشاشة لحد ما الكاشيير يعلّمه «اتقدم» (بعد ما يبعت الكابتن).
 */
@Injectable()
export class KitchenService {
  constructor(private db: PrismaService) {}

  /** كروت المحطة: الجديد الأول، وبعده الجاهز اللي مستني الكابتن. */
  async tickets(station?: 'KITCHEN' | 'DRINKS') {
    const rows = await this.db.kitchenTicket.findMany({
      where: { activityId: act(), status: { in: ['NEW', 'PREPARING', 'READY'] }, ...(station ? { station } : {}) },
      orderBy: [{ status: 'desc' }, { id: 'asc' }],
      include: { session: { include: { table: { include: { area: true } } } } },
    });
    const now = Date.now();
    const lineRows = rows.length
      ? await this.db.orderLine.findMany({ where: { ticketId: { in: rows.map(r => r.id) }, status: 'SENT' }, orderBy: { id: 'asc' } })
      : [];
    return rows.map(t => ({
      id: t.id, station: t.station, status: t.status, at: t.createdAt, startedAt: t.startedAt, readyAt: t.readyAt,
      minutes: Math.max(0, Math.round((now - (t.startedAt ?? t.createdAt).getTime()) / 60000)),
      tableNumber: t.session.table.number, area: t.session.table.area.name, sessionId: t.sessionId,
      lines: lineRows.filter(l => l.ticketId === t.id).map(l => ({ id: l.id, name: l.name, qty: l.qty, note: l.note, options: l.optionsText })),
    }));
  }

  /** أول ما المحطة تفتح التذكرة: «قيد التحضير» أوتوماتيك، والوقت المنقضي يبدأ منها. الزرار لسه واحد «جاهز». */
  async start(userId: number, ticketId: number) {
    const t = await this.db.kitchenTicket.findFirst({ where: { id: ticketId } });
    if (!t) fail('التذكرة مش موجودة.', 'حدّث الشاشة وجرّب تاني.');
    if (t.status !== 'NEW') return { ok: true, status: t.status };
    return this.db.kitchenTicket.update({ where: { id: ticketId }, data: { status: 'PREPARING', startedAt: new Date(), readyById: null } });
  }

  /** «جاهز» من شاشة المطبخ: الكاشيير بيشوف إشعار ويبعت الكابتن. */
  async ready(userId: number, ticketId: number) {
    const t = await this.db.kitchenTicket.findFirst({ where: { id: ticketId } });
    if (!t) fail('التذكرة مش موجودة.', 'حدّث الشاشة وجرّب تاني.');
    if (t.status === 'CANCELLED') fail('التذكرة دي اتلغت.', 'حدّث الشاشة.');
    if (t.status === 'SERVED' || t.status === 'READY') return { ok: true };
    return this.db.kitchenTicket.update({ where: { id: ticketId }, data: { status: 'READY', startedAt: t.startedAt ?? new Date(), readyAt: new Date(), readyById: userId } });
  }

  /** «اتقدم» من شاشة الكاشيير بعد ما الكابتن واخد الطلب. */
  async served(userId: number, ticketId: number) {
    const t = await this.db.kitchenTicket.findFirst({ where: { id: ticketId } });
    if (!t) fail('التذكرة مش موجودة.', 'حدّث الشاشة وجرّب تاني.');
    if (t.status === 'CANCELLED') fail('التذكرة دي اتلغت.', 'حدّث الشاشة.');
    // التسليم بعد ما المطبخ/البار يعلّم «جاهز» — مش قبل كده
    if (t.status !== 'READY') fail('الطلب لسه ما اتعلمش جاهز من المطبخ.', 'استنى لحد ما المحطة تضغط «جاهز»، وبعدها سلّم.');
    return this.db.kitchenTicket.update({ where: { id: ticketId }, data: { status: 'SERVED', servedAt: new Date(), servedById: userId } });
  }

  /** «رجوع للمطبخ»: الكابتن رجّع الطلب — بيرجع قيد التحضير ويظهر للمحطة تاني، من غير أي أثر مالي. */
  async back(userId: number, ticketId: number) {
    const t = await this.db.kitchenTicket.findFirst({ where: { id: ticketId } });
    if (!t) fail('التذكرة مش موجودة.', 'حدّث الشاشة وجرّب تاني.');
    if (t.status === 'CANCELLED') fail('التذكرة دي اتلغت.', 'حدّث الشاشة.');
    const updated = await this.db.kitchenTicket.update({ where: { id: ticketId }, data: { status: 'PREPARING', readyAt: null, servedAt: null, servedById: null } });
    await audit(this.db, { userId, action: 'kitchen_back', ref: String(ticketId), detail: `رجوع للمطبخ للتذكرة ${ticketId}` });
    return updated;
  }

  /** عدّاد الكاشيير: كام طلب في المطبخ وكام في المشروبات، وأقدم طلب مستني من إمتى. */
  async counter() {
    const rows = await this.db.kitchenTicket.findMany({
      where: { activityId: act(), status: { in: ['NEW', 'PREPARING', 'READY'] } },
      select: { id: true, station: true, status: true, createdAt: true, startedAt: true, readyAt: true, session: { select: { id: true, table: { select: { number: true } } } } },
      orderBy: { id: 'asc' },
    });
    const now = Date.now();
    const mins = (d: Date) => Math.max(0, Math.round((now - d.getTime()) / 60000));
    const waiting = rows.filter(r => r.status === 'NEW' || r.status === 'PREPARING');
    const ready = rows.filter(r => r.status === 'READY');
    const late = await this.late();
    const complaints = await this.complaints();
    return {
      late: late.count, lateTickets: late.tickets, complaints: complaints.length, complaintList: complaints,
      total: rows.length,
      kitchen: waiting.filter(r => r.station === 'KITCHEN').length,
      drinks: waiting.filter(r => r.station === 'DRINKS').length,
      ready: ready.length,
      oldestMinutes: waiting.length ? Math.max(...waiting.map(r => mins(r.startedAt ?? r.createdAt))) : 0,
      readyList: ready.map(r => ({ ticketId: r.id, tableNumber: r.session.table.number, sessionId: r.session.id, minutes: mins(r.readyAt ?? r.createdAt) })),
      waitingList: waiting.map(r => ({ ticketId: r.id, tableNumber: r.session.table.number, sessionId: r.session.id, station: r.station, status: r.status, minutes: mins(r.startedAt ?? r.createdAt) })),
    };
  }

  /** وقت التجهيز المسموح لكل محطة (دقايق) من الإعدادات. */
  private async prepMinutes(station: 'KITCHEN' | 'DRINKS') {
    const key = station === 'KITCHEN' ? 'prepMinutesKitchen' : 'prepMinutesDrinks';
    const fallback = station === 'KITCHEN' ? 15 : 10;
    const v = Number((await this.db.setting.findUnique({ where: { key } }))?.value ?? fallback);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  }

  /** تحذير التأخير: طلبات عدّت وقت التجهيز المسموح لقسمها ولسه ما اتعلمتش جاهزة. */
  async late() {
    const rows = await this.db.kitchenTicket.findMany({
      where: { activityId: act(), status: { in: ['NEW', 'PREPARING'] } },
      include: { session: { include: { table: true } } }, orderBy: { id: 'asc' },
    });
    const limits = { KITCHEN: await this.prepMinutes('KITCHEN'), DRINKS: await this.prepMinutes('DRINKS') };
    // أسماء الأصناف على التذكرة: تنبيه الكاشير لازم يقول إيه المتأخر مش رقم بس
    const lineRows = rows.length
      ? await this.db.orderLine.findMany({ where: { ticketId: { in: rows.map(r => r.id) }, status: 'SENT' },
          select: { ticketId: true, name: true, qty: true, itemId: true } })
      : [];
    const prepRows = lineRows.length ? await this.db.item.findMany({ where: { id: { in: [...new Set(lineRows.map(l => l.itemId))] } }, select: { id: true, prepMinutes: true } }) : [];
    const prepById = new Map(prepRows.map(i => [i.id, i.prepMinutes]));
    const now = Date.now();
    const tickets = rows.map(t => {
      const minutes = Math.max(0, Math.round((now - (t.startedAt ?? t.createdAt).getTime()) / 60000));
      const own = lineRows.filter(l => l.ticketId === t.id).map(l => prepById.get(l.itemId)).filter((x): x is number => typeof x === 'number' && x > 0);
      const limit = own.length ? Math.max(...own) : (limits[t.station as 'KITCHEN' | 'DRINKS'] ?? limits.KITCHEN);
      const items = lineRows.filter(l => l.ticketId === t.id).map(l => `${l.name} × ${l.qty}`);
      return { ticketId: t.id, station: t.station, tableNumber: t.session.table.number, sessionId: t.sessionId, minutes, limit, lateBy: minutes - limit, items };
    }).filter(t => t.lateBy > 0).sort((a, b) => b.lateBy - a.lateBy);
    return { count: tickets.length, limits, tickets };
  }

  /** شكاوى العملاء اللي لسه ما اتحلّتش (الكاشيير بيشوفها بصوت). */
  async complaints() {
    const rows = await this.db.orderComplaint.findMany({ where: { activityId: act(), resolvedAt: null }, orderBy: { at: 'asc' } });
    const now = Date.now();
    return rows.map(c => ({ id: c.id, tableNumber: c.tableNumber, sessionId: c.sessionId, ticketId: c.ticketId,
      at: c.at, minutes: Math.max(0, Math.round((now - c.at.getTime()) / 60000)), reason: c.reason }));
  }

  async resolveComplaint(userId: number, id: number) {
    const c = await this.db.orderComplaint.findFirst({ where: { id } });
    if (!c) fail('الشكوى مش موجودة.', 'حدّث الشاشة وجرّب تاني.');
    if (c.resolvedAt) return { ok: true };
    return this.db.orderComplaint.update({ where: { id }, data: { resolvedAt: new Date(), resolvedBy: userId } });
  }

  /** إشعارات الكاشيير: التذاكر اللي بقت جاهزة بعد الوقت اللي الشاشة شافته آخر مرة. */
  async readySince(since: Date) {
    const rows = await this.db.kitchenTicket.findMany({
      where: { activityId: act(), status: 'READY', readyAt: { gt: since } },
      include: { session: { include: { table: true } } },
      orderBy: { readyAt: 'asc' },
    });
    return rows.map(t => ({ ticketId: t.id, tableNumber: t.session.table.number, sessionId: t.sessionId, station: t.station, readyAt: t.readyAt }));
  }
}
