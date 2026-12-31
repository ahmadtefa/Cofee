import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/**
 * تنبيه المخزون وإقفال الصنف: المكوّن اللي قرب يخلص بيطلّع تنبيه، والصنف اللي مكوّناته خلصت
 * بيتقفل من المنيو ومن الكاشير لوحده، وبيتفتح بإيد صاحب المحل بعد ما البضاعة تتستلم.
 */
jest.setTimeout(120000);

describe('المطعم: تنبيه المخزون وإقفال الصنف اللي مكوّناته خلصت', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  let area: any, table: any, bean: any, coffee: any;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockAlert","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 1, seats: 4 })).body;
    // مكوّن بحد أدنى ٥ جرام، وصنف بيع بوصفة ١٠ جرام لكل كوباية
    bean = (await request(h).post('/items').set(auth()).send({ name: 'بن مطحون', pricePiasters: 0, costPiasters: 60000, unitType: 'WEIGHT', unit: 'كيلو', kind: 'RAW', minStock: 5 })).body;
    coffee = (await request(h).post('/items').set(auth()).send({ name: 'كابتشينو', pricePiasters: 3500, station: 'DRINKS' })).body;
    await request(h).put(`/items/${coffee.id}/recipe`).set(auth()).send({ parts: [{ componentId: bean.id, qtyPerUnit: 10 }] }).expect(200);
    await request(h).post('/stock/receive').set(auth()).send({ itemId: bean.id, qty: 15 }).expect(201);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('المكوّن قرب يخلص → تنبيه للمخزون', async () => {
    // ١٥ جرام، الوصفة ١٠ لكل كوباية: كوباية واحدة تخلّي الباقي ٥ = الحد الأدنى
    const s = (await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } }))
      ?? (await request(app.getHttpServer()).post(`/dining/tables/${table.id}/open`).set(auth()).send({ guests: 1 })).body;
    await request(app.getHttpServer()).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    await request(app.getHttpServer()).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const alerts = await db.stockAlert.findMany({ where: { itemId: bean.id, resolvedAt: null } });
    expect(alerts.length).toBe(1);
    expect((await db.item.findUnique({ where: { id: coffee.id } }))!.active).toBe(true); // لسه فيه رصيد
  });

  it('المكوّن خلص → الصنف يتقفل لوحده ويختفي من المنيو، ويفضل قابل لإعادة الفتح بإيد', async () => {
    const h = app.getHttpServer();
    const s = (await db.tableSession.findFirst({ where: { tableId: table.id, status: 'OPEN' } }))
      ?? (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({ guests: 1 })).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: coffee.id, qty: 1 }] }).expect(201);
    const sent = (await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({})).body;
    expect(sent.soldOut.map((x: any) => x.name)).toContain('كابتشينو');

    const after = (await db.item.findUnique({ where: { id: coffee.id } }))!;
    expect(after.active).toBe(false);
    expect(after.soldOutAt).not.toBeNull();

    // المنيو (شاشة العميل) مش بيعرضه، وقايمة الأصناف في الكاشير كمان
    const menu = (await request(h).get(`/menu/${table.token}`)).body;
    const names = (menu.groups ?? []).flatMap((g: any) => g.items.map((i: any) => i.name));
    expect(names).not.toContain('كابتشينو');

    // إعادة الفتح بإيد بعد ما البضاعة تتستلم
    await request(h).post('/stock/receive').set(auth()).send({ itemId: bean.id, qty: 500 }).expect(201);
    expect((await db.item.findUnique({ where: { id: coffee.id } }))!.active).toBe(false); // مفتوحش لوحده
    await request(h).post(`/items/${coffee.id}/reopen`).set(auth()).expect(201);
    const reopened = (await db.item.findUnique({ where: { id: coffee.id } }))!;
    expect(reopened.active).toBe(true);
    expect(reopened.soldOutAt).toBeNull();
    const menu2 = (await request(h).get(`/menu/${table.token}`)).body;
    const names2 = (menu2.groups ?? []).flatMap((g: any) => g.items.map((i: any) => i.name));
    expect(names2).toContain('كابتشينو');
  });
});
