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
