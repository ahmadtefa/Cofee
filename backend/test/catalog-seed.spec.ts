import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';
import { RESTAURANT_ITEMS, RESTAURANT_RAW, RESTAURANT_RECIPES, RESTAURANT_OPTIONS } from '../src/catalog/catalog-data';

/** قائمة المطعم الجاهزة: بتتحمّل مرة واحدة، وبتجيب معاها وصفات ومخزون افتتاحي واختيارات. */
describe('قائمة المطعم والكافيه الجاهزة', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = () => ({ Authorization: `Bearer ${tok}` });

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "ItemOption","ItemOptionGroup","StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Category","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    const l = await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' });
    tok = l.body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('القائمة فيها أصناف ومواد خام ووصفات واختيارات', () => {
    expect(RESTAURANT_ITEMS.length).toBeGreaterThan(60);
    expect(RESTAURANT_RAW.length).toBeGreaterThan(90);
    expect(RESTAURANT_RECIPES.length).toBeGreaterThan(55);
    expect(RESTAURANT_OPTIONS.length).toBeGreaterThan(30);
    // كل مكوّن في أي وصفة موجود في المواد الخام
    const names = new Set(RESTAURANT_RAW.map(r => r.name));
    for (const rec of RESTAURANT_RECIPES) for (const p of rec.parts) expect(names.has(p.component)).toBe(true);
    // وكل صنف في الوصفات والاختيارات موجود في الأصناف
    const items = new Set(RESTAURANT_ITEMS.map(i => i.name));
    for (const rec of RESTAURANT_RECIPES) expect(items.has(rec.item)).toBe(true);
    for (const g of RESTAURANT_OPTIONS) expect(items.has(g.item)).toBe(true);
  });

  it('التحميل بيعمل مواد خام بمخزون افتتاحي وأصناف بتكلفة، ومش بيكرر لو اتحمّل تاني', async () => {
    const h = app.getHttpServer();
    const first = (await request(h).post('/catalog/seed').set(auth()).send({ template: 'RESTAURANT' }).expect(201)).body;
    expect(first.raw).toBe(RESTAURANT_RAW.length);
    expect(first.items).toBe(RESTAURANT_ITEMS.length);
    expect(first.recipes).toBe(RESTAURANT_RECIPES.length);
    expect(first.options).toBe(RESTAURANT_OPTIONS.length);
    // مادة خام: مخزون افتتاحي وتكلفة على وحدة الشراء
    const sugar = await db.item.findFirst({ where: { name: 'سكر أبيض' } });
    expect(sugar!.kind).toBe('RAW');
    expect(sugar!.stock).toBe(RESTAURANT_RAW.find(r => r.name === 'سكر أبيض')!.openingStock);
    expect(sugar!.stock).toBeGreaterThan(0);
    // صنف بيع: تكلفة محسوبة من الوصفة وسعر بيع
    const tea = await db.item.findFirst({ where: { name: 'شاي أسود بكيس' } });
    expect(tea!.kind).toBe('SOLD');
    expect(tea!.station).toBe('DRINKS');
    expect(tea!.costPiasters).toBeGreaterThan(0);
    expect(tea!.costPiasters).toBeLessThan(tea!.pricePiasters);
    // الوصفة موجودة بالهالك المقسوم
    const parts = await db.recipeComponent.findMany({ where: { itemId: tea!.id } });
    expect(parts.length).toBeGreaterThan(3);
    // اختيار السكر إلزامي وافتراضي «عادي»
    const g = await db.itemOptionGroup.findFirst({ where: { itemId: tea!.id, name: 'السكر' }, include: { options: true } });
    expect(g!.required).toBe(true);
    expect(g!.options.find(o => o.isDefault)!.name).toBe('عادي');
    // التحميل تاني مش بيكرر
    const again = (await request(h).post('/catalog/seed').set(auth()).send({ template: 'RESTAURANT' }).expect(201)).body;
    expect(again.items).toBe(0);
    expect(again.raw).toBe(0);
    expect(again.skipped).toBe(RESTAURANT_RAW.length + RESTAURANT_ITEMS.length);
    expect(await db.itemOptionGroup.count()).toBe(RESTAURANT_OPTIONS.length);
  });

  it('الطلب على ترابيزة بيخصم المادة الخام بالكمية الصافية في الوصفة', async () => {
    const h = app.getHttpServer();
    const area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    const table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 1 })).body;
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
    const tea = await db.item.findFirst({ where: { name: 'شاي أسود بكيس' } });
    const bag = await db.item.findFirst({ where: { name: 'كيس شاي أسود' } });
    const before = bag!.stock;
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth()).send({})).body;
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth()).send({ lines: [{ itemId: tea!.id, qty: 3 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth()).send({}).expect(201);
    const after = (await db.item.findUnique({ where: { id: bag!.id } }))!.stock;
    expect(before - after).toBe(6); // ٣ أكواب × ٢ كيس
    await request(h).post(`/dining/sessions/${s.id}/cancel`).set(auth()).send({}).expect(201);
  });
});
