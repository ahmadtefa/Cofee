import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

// شاشة تعديل الوصفة بتبعت المحطة ووقت التحضير بس (من غير اسم ولا سعر).
// التعديل الجزئي لازم يقبل، وكل حقل مش في الطلب يفضل زي ما هو.
describe('partial item edit (recipe screen)', () => {
  let app: INestApplication, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });
  const h = () => app.getHttpServer();
  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init();
    const db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "RecipeComponent","PurchaseReturnLine","PurchaseReturn","PurchaseLine","Purchase","StockMove","SaleReturnLine","SaleReturn","SaleLine","Sale","PartyEntry","Shift","Item","Party","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const l = await request(h()).post('/auth/login').send({ username: 'admin', password: 'admin1234' });
    await request(h()).post('/auth/change-password').set({ Authorization: `Bearer ${l.body.token}` }).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    tok = l.body.token;
  });
  afterAll(async () => { await app.close(); });

  it('saves station and prep time alone, keeps the name, price, shelf and wholesale price', async () => {
    const made = (await request(h()).post('/items').set(auth()).send({ name: 'آيس كريم – كوب', pricePiasters: 3500, costPiasters: 1740, shelf: 'فريزر', wholesalePricePiasters: 3000 }).expect(201)).body;
    const saved = await request(h()).put(`/items/${made.id}`).set(auth()).send({ station: 'DRINKS', prepMinutes: 4 }).expect(200);
    expect(saved.body.name).toBe('آيس كريم – كوب');
    expect(saved.body.pricePiasters).toBe(3500);
    expect(saved.body.costPiasters).toBe(1740);
    expect(saved.body.shelf).toBe('فريزر');
    expect(saved.body.wholesalePricePiasters).toBe(3000);
    expect(saved.body.station).toBe('DRINKS');
    expect(saved.body.prepMinutes).toBe(4);
    // again with the prep time cleared: the rest of the item is still untouched
    const cleared = await request(h()).put(`/items/${made.id}`).set(auth()).send({ station: 'DRINKS', prepMinutes: null }).expect(200);
    expect(cleared.body.name).toBe('آيس كريم – كوب');
    expect(cleared.body.prepMinutes).toBeNull();
    expect(cleared.body.shelf).toBe('فريزر');
  });

  it('still refuses a blank name or a bad price when they are sent', async () => {
    const made = (await request(h()).post('/items').set(auth()).send({ name: 'شاي', pricePiasters: 1000 }).expect(201)).body;
    const blank = await request(h()).put(`/items/${made.id}`).set(auth()).send({ name: '   ' });
    expect(blank.status).toBe(400);
    const bad = await request(h()).put(`/items/${made.id}`).set(auth()).send({ pricePiasters: -5 });
    expect(bad.status).toBe(400);
  });

  it('the recipe save works right after the station edit, the same two calls the screen makes', async () => {
    const cup = (await request(h()).post('/items').set(auth()).send({ name: 'كوب', pricePiasters: 100, kind: 'RAW' }).expect(201)).body;
    const ice = (await request(h()).post('/items').set(auth()).send({ name: 'آيس كريم فانيليا', pricePiasters: 100, kind: 'RAW' }).expect(201)).body;
    const sold = (await request(h()).post('/items').set(auth()).send({ name: 'آيس كريم – كوب', pricePiasters: 3500 }).expect(201)).body;
    await request(h()).put(`/items/${sold.id}`).set(auth()).send({ station: 'DRINKS', prepMinutes: 2 }).expect(200);
    await request(h()).put(`/items/${sold.id}/recipe`).set(auth()).send({ parts: [
      { componentId: cup.id, qtyPerUnit: 1 }, { componentId: ice.id, qtyPerUnit: 120 },
    ] }).expect(200);
    const r = (await request(h()).get(`/items/${sold.id}/recipe`).set(auth()).expect(200)).body;
    expect((r.parts ?? r.components ?? []).length).toBe(2);
  });
});
