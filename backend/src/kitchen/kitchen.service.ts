import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { activityId as act } from '../common/activity-context';
import { fail } from '../common/errors';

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
      lines: lineRows.filter(l => l.ticketId === t.id).map(l => ({ id: l.id, name: l.name, qty: l.qty, note: l.note })),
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
    return this.db.kitchenTicket.update({ where: { id: ticketId }, data: { status: 'SERVED', servedAt: new Date(), servedById: userId } });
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
    return {
      total: rows.length,
      kitchen: waiting.filter(r => r.station === 'KITCHEN').length,
      drinks: waiting.filter(r => r.station === 'DRINKS').length,
      ready: ready.length,
      oldestMinutes: waiting.length ? Math.max(...waiting.map(r => mins(r.startedAt ?? r.createdAt))) : 0,
      readyList: ready.map(r => ({ ticketId: r.id, tableNumber: r.session.table.number, sessionId: r.session.id, minutes: mins(r.readyAt ?? r.createdAt) })),
      waitingList: waiting.map(r => ({ ticketId: r.id, tableNumber: r.session.table.number, sessionId: r.session.id, station: r.station, status: r.status, minutes: mins(r.startedAt ?? r.createdAt) })),
    };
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
