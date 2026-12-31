import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/**
 * الطلب من غير نت: شاشة العميل بتحفظ الطلب بمفتاح إرسال (clientKey) وتعيد المحاولة لما النت يرجع.
 * السيرفر لازم يرجّع نفس الطلب لو نفس المفتاح جه تاني، ومايعملش دور تاني ولا يخصم مخزون مرتين.
 */
jest.setTimeout(120000);

describe('منيو العميل: الطلب من غير نت مابيتكررش', () => {
  let app: INestApplication, db: PrismaService, tok = '', token = '', tea: any;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set({ Authorization: `Bearer ${tok}` }).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    const area = (await request(h).post('/dining/areas').set({ Authorization: `Bearer ${tok}` }).send({ name: 'الصالة' })).body;
    const table = (await request(h).post('/dining/tables').set({ Authorization: `Bearer ${tok}` }).send({ areaId: area.id, number: 1, seats: 4 })).body;
    token = table.token;
    tea = (await request(h).post('/items').set({ Authorization: `Bearer ${tok}` }).send({ name: 'شاي', pricePiasters: 1500, station: 'DRINKS' })).body;
    await request(h).post('/stock/receive').set({ Authorization: `Bearer ${tok}` }).send({ itemId: tea.id, qty: 20 }).expect(201);
    await request(h).post('/shift/open').set({ Authorization: `Bearer ${tok}` }).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('نفس مفتاح الإرسال مرتين = طلب واحد بس', async () => {
    const h = app.getHttpServer();
    const body = { lines: [{ itemId: tea.id, qty: 2 }], clientKey: 'offline-key-1' };
    const first = await request(h).post(`/menu/${token}/order`).send(body);
    expect(first.status).toBe(201);
    expect(first.body.ok).toBe(true);
    expect(first.body.tickets).toBe(1);

    // العميل بعت تاني بعد ما النت رجع (نفس المفتاح)
    const again = await request(h).post(`/menu/${token}/order`).send(body);
    expect(again.status).toBe(201);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.tickets).toBe(1);

    const rounds = await db.orderRound.count();
    expect(rounds).toBe(1);
    const lines = await db.orderLine.count();
    expect(lines).toBe(1);
    expect((await db.item.findUnique({ where: { id: tea.id } }))!.stock).toBe(18); // اتخصم مرة واحدة
  });

  it('طلب تاني بمفتاح جديد بيتضاف على نفس الحساب', async () => {
    const h = app.getHttpServer();
    const second = await request(h).post(`/menu/${token}/order`).send({ lines: [{ itemId: tea.id, qty: 1 }], clientKey: 'offline-key-2' });
    expect(second.status).toBe(201);
    expect(second.body.duplicate).toBeUndefined();
    expect(await db.orderRound.count()).toBe(2);
    const sessions = await db.tableSession.count({ where: { status: 'OPEN' } });
    expect(sessions).toBe(1); // نفس حساب الترابيزة
  });

  it('شاشة العميل فيها الطابور المحلي: بتحفظ الطلب والسلة وبتعيد المحاولة لوحدها', async () => {
    const h = app.getHttpServer();
    const js = (await request(h).get('/m/app.js')).text;
    expect(js).toContain("localStorage.setItem('almr-'");
    expect(js).toContain("store('pending'");
    expect(js).toContain("addEventListener('online'");
    expect(js).toContain('clientKey:p.clientKey');
    expect(js).toContain("fetchStored('cart')");
  });
});
