import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/** عدد الترابيزات لكل قسم: كل قسم بياخد ترابيزاته، والأرقام فريدة على المكان كله. */
describe('عدد الترابيزات في الأقسام', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "ItemOption","ItemOptionGroup","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Category","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('٣ أقسام × ١٢ ترابيزة: كل قسم بياخد ترابيزاته وأرقامها ما تتصادمش', async () => {
    const h = app.getHttpServer();
    const ids: number[] = [];
    for (const name of ['الصالة', 'التراس', 'الكافيه']) {
      const a = (await request(h).post('/dining/areas').set(auth()).send({ name })).body;
      await request(h).post(`/dining/areas/${a.id}/tables-count`).set(auth()).send({ count: 12 }).expect(201);
      ids.push(a.id);
    }
    const grid = (await request(h).get('/dining/tables').set(auth())).body;
    expect(grid.map((a: any) => a.tables.length)).toEqual([12, 12, 12]);
    const all = grid.flatMap((a: any) => a.tables.map((t: any) => t.number));
    expect(new Set(all).size).toBe(36); // مفيش رقم متكرر على المكان
    // الترابيزات دي مش مشتركة بين الأقسام (مفيش ترابيزة اتسرقت من قسم)
    const areasOfTables = await db.diningTable.groupBy({ by: ['areaId'], _count: { _all: true } });
    expect(areasOfTables.length).toBe(3);
    expect(areasOfTables.every(a => a._count._all === 12)).toBe(true);
  });

  it('تقليل العدد بيرجّع نفس الترابيزات لما نزوّد تاني (نفس الرقم والكارت)', async () => {
    const h = app.getHttpServer();
    const area = (await request(h).get('/dining/areas').set(auth())).body[0];
    const before = (await request(h).get('/dining/tables').set(auth())).body.find((a: any) => a.id === area.id).tables;
    const tokens = await db.diningTable.findMany({ where: { areaId: area.id }, orderBy: { number: 'desc' }, select: { number: true, token: true } });
    await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 6 }).expect(201);
    await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 12 }).expect(201);
    const after = (await request(h).get('/dining/tables').set(auth())).body.find((a: any) => a.id === area.id).tables;
    expect(after.length).toBe(12);
    expect(after.map((t: any) => t.number).sort((a: number, b: number) => a - b)).toEqual(before.map((t: any) => t.number).sort((a: number, b: number) => a - b));
    const tokensAfter = await db.diningTable.findMany({ where: { areaId: area.id, active: true }, select: { token: true } });
    expect(tokensAfter.map(t => t.token).sort()).toEqual(tokens.filter(t => after.some((a: any) => a.number === t.number)).map(t => t.token).sort());
  });
});
