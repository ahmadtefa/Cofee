import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/** تحصيل متزامن على ترابيزات مختلفة: كلهم بينجحوا وأرقام الفواتير متسلسلة بدون تكرار أو فجوة. */
describe('تحصيل متزامن على ترابيزات مختلفة', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  let itemId = 0;

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "ItemOption","ItemOptionGroup","StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Category","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' });
    tok = l.body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    const it = (await request(h).post('/items').set(auth()).send({ name: 'شاي', pricePiasters: 1500, station: 'DRINKS' })).body;
    itemId = it.id;
    // الصنف ليه رصيد: التحصيل مش المفروض يتوقف عشان المخزون (ده موضوع تاني)
    await request(h).post('/stock/receive').set(auth()).send({ itemId, qty: 1000 }).expect(201);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('عشر ترابيزات بتتحصل في نفس اللحظة: كلهم ٢٠١ والأرقام ١ لـ١٠ بالترتيب', async () => {
    const h = app.getHttpServer();
    const area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    const made = (await request(h).post(`/dining/areas/${area.id}/tables-count`).set(auth()).send({ count: 10 })).body;
    const sids: number[] = [];
    for (const t of made.tables) {
      const s = (await request(h).post(`/dining/tables/${t.id}/open`).set(auth()).send({})).body;
      const add = await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId, qty: 1 }] });
      const snd = await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({});
      if (add.status !== 201 || snd.status !== 201) console.log('DBG', add.status, JSON.stringify(add.body).slice(0,150), '|', snd.status, JSON.stringify(snd.body).slice(0,150));
      sids.push(s.id);
    }
    const res = await Promise.all(sids.map(id => request(h).post(`/dining/sessions/${id}/settle`).set(auth()).send({ cashPiasters: 100000 })));
    const failed = res.filter(r => r.status !== 201).map(r => `${r.status}:${JSON.stringify(r.body).slice(0, 160)}`);
    expect(failed).toEqual([]);
    const numbers = res.map(r => r.body.saleNumber).sort((a: number, b: number) => a - b);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers[numbers.length - 1] - numbers[0]).toBe(numbers.length - 1);
  });
});

/** أحمد (٣١ ديسمبر): التحصيل ما يتوقفش أبدًا عشان المخزون. */
describe('التحصيل والإرسال مش بيتوقفوا على المخزون', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "ItemOption","ItemOptionGroup","StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","StockAlert","SaleLine","Sale","Shift","Item","Category","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('مادة خام رصيدها صفر: الطلب بيتبعت، الحساب بيتحصل، والمخزون بينزل بالسالب وبيتسجل', async () => {
    const h = app.getHttpServer();
    const bean = (await request(h).post('/items').set(auth()).send({ name: 'بن', pricePiasters: 0, costPiasters: 60000, unitType: 'WEIGHT', unit: 'كيلو', kind: 'RAW' })).body;
    const cup = (await request(h).post('/items').set(auth()).send({ name: 'كابتشينو', pricePiasters: 3500, station: 'DRINKS' })).body;
    await request(h).put(`/items/${cup.id}/recipe`).set(auth()).send({ parts: [{ componentId: bean.id, qtyPerUnit: 10 }] }).expect(200);
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
    const area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    const table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 1 })).body;
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: cup.id, qty: 2 }] }).expect(201);
    // الإرسال بيمرّ رغم إن رصيد البن صفر
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    expect((await db.item.findUnique({ where: { id: bean.id } }))!.stock).toBe(-20);
    // والتحصيل كمان
    await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth()).send({ cashPiasters: 7000 }).expect(201);
    // تسجيل «استهلاك بدون رصيد» في تقرير الفروق + تنبيه واحد
    const from = new Date(Date.now() - 3600000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const v = (await request(h).get(`/dining/variance?from=${from}&to=${to}`).set(auth())).body;
    expect(v.totals.shortStock.moves).toBeGreaterThan(0);
    expect(v.totals.shortStock.qty).toBe(20);
    expect(v.totals.shortStock.items).toContain('بن');
    expect(await db.stockAlert.count({ where: { itemId: bean.id } })).toBe(1);
  });

  it('لو الإعداد blockSettleOnShortStock اتفتح، السلوك القديم يرجع (منع)', async () => {
    const h = app.getHttpServer();
    await db.setting.create({ data: { key: 'blockSettleOnShortStock', value: '1' } }).catch(async () => {
      await db.setting.update({ where: { key: 'blockSettleOnShortStock' }, data: { value: '1' } });
    });
    const bean = await db.item.findFirst({ where: { name: 'بن' } });
    const cup = await db.item.findFirst({ where: { name: 'كابتشينو' } });
    // الكابتشينو اتقفل لوحده في الاختبار اللي فات لأن البن خلص؛ هنا بنفتحه بإيدنا عشان نجرّب الإعداد
    await db.item.update({ where: { id: cup!.id }, data: { active: true, soldOutAt: null } });
    const area = await db.diningArea.findFirst({ where: { name: 'الصالة' } });
    const table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area!.id, number: 2 })).body;
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: cup!.id, qty: 1 }] }).expect(201);
    const r = await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({});
    expect(r.status).toBe(400);
    await db.setting.delete({ where: { key: 'blockSettleOnShortStock' } });
  });
});
