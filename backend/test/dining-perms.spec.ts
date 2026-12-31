import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AuthService } from '../src/auth/auth.service';
import { PrismaService } from '../src/prisma.service';

/**
 * صلاحيات الكابتن: «أخذ طلب من الترابيزة» و«تسليم الطلبات».
 * الكابتن بيشوف الترابيزات وياخد الطلب ويبعته للمطبخ ويسلّم، وما يقفلش حساب وما يعلّمش «جاهز».
 * ومالك المحل بيحدد لكل مستخدم صلاحيته.
 */
jest.setTimeout(120000);

describe('المطعم: صلاحيات الكابتن (طلب وتسليم)', () => {
  let app: INestApplication, db: PrismaService, tok = '';
  const auth = (t = tok) => ({ Authorization: `Bearer ${t}` });
  let area: any, table: any, tea: any;

  const newUser = async (username: string, perms: string[]) => {
    const h = app.getHttpServer();
    const pw = 'Start-2026!';
    await request(h).post('/users').set(auth()).send({ username, password: pw, fullName: username, role: 'CASHIER', perms }).expect(201);
    const first = (await request(h).post('/auth/login').send({ username, password: pw })).body.token;
    const next = 'After-2026!';
    await request(h).post('/auth/change-password').set(auth(first)).send({ oldPassword: pw, newPassword: next }).expect(201);
    return (await request(h).post('/auth/login').send({ username, password: next })).body;
  };

  beforeAll(async () => {
    const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = m.createNestApplication(); await app.init(); db = app.get(PrismaService);
    await db.$executeRawUnsafe('TRUNCATE "StocktakeLine","Stocktake","OrderComplaint","RecipeComponent","KitchenTicket","OrderLine","OrderRound","TableSession","DiningTable","DiningArea","StockMove","SaleLine","Sale","Shift","Item","Counter","Setting","User" RESTART IDENTITY CASCADE');
    await app.get(AuthService).onModuleInit();
    const h = app.getHttpServer();
    tok = (await request(h).post('/auth/login').send({ username: 'admin', password: 'admin1234' })).body.token;
    await request(h).post('/auth/change-password').set(auth()).send({ oldPassword: 'admin1234', newPassword: 'newpass123' }).expect(201);
    area = (await request(h).post('/dining/areas').set(auth()).send({ name: 'الصالة' })).body;
    table = (await request(h).post('/dining/tables').set(auth()).send({ areaId: area.id, number: 1, seats: 4 })).body;
    tea = (await request(h).post('/items').set(auth()).send({ name: 'شاي', pricePiasters: 1500, station: 'DRINKS' })).body;
    await request(h).post('/shift/open').set(auth()).send({ floatPiasters: 0 }).expect(201);
  });
  afterAll(async () => { await app.close(); });

  it('الكابتن بياخد الطلب ويبعته ويسلّم، وما يقفلش حساب وما يعلّمش «جاهز»', async () => {
    const h = app.getHttpServer();
    const cap = (await newUser('captain', ['dining_order', 'dining_serve'])).token;

    // بيشوف الشبكة ويفتح ترابيزة
    expect((await request(h).get('/dining/tables').set(auth(cap))).status).toBe(200);
    const s = (await request(h).post(`/dining/tables/${table.id}/open`).set(auth(cap)).send({ guests: 2 })).body;
    // بياخد الطلب ويبعته للمطبخ
    await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth(cap)).send({ lines: [{ itemId: tea.id, qty: 2 }] }).expect(201);
    await request(h).post(`/dining/sessions/${s.id}/send`).set(auth(cap)).send({}).expect(201);

    // بيشوف تذاكر المطبخ والعدّاد
    const cards = (await request(h).get('/kitchen/tickets').set(auth(cap))).body;
    expect(cards.length).toBe(1);
    expect((await request(h).get('/kitchen/counter').set(auth(cap))).status).toBe(200);

    // ما يعلّمش «جاهز» (دي شغل المطبخ)
    expect((await request(h).post(`/kitchen/tickets/${cards[0].id}/ready`).set(auth(cap))).status).toBe(403);

    // المطبخ علّم جاهز، والكابتن سلّم
    await request(h).post(`/kitchen/tickets/${cards[0].id}/ready`).set(auth()).expect(201);
    await request(h).post(`/kitchen/tickets/${cards[0].id}/served`).set(auth(cap)).expect(201);

    // ما يقفلش الحساب (الفلوس لصاحب صلاحية البيع)
    expect((await request(h).post(`/dining/sessions/${s.id}/settle`).set(auth(cap)).send({ cashPiasters: 3000 })).status).toBe(403);
    const still = (await db.tableSession.findUnique({ where: { id: s.id } }))!;
    expect(still.status).toBe('OPEN');
  });

  it('اللي معاه «تسليم الطلبات» بس ما ياخدش طلب', async () => {
    const h = app.getHttpServer();
    const runner = (await newUser('runner', ['dining_serve'])).token;
    const s = (await db.tableSession.findFirst({ where: { status: 'OPEN' } }))!;
    const refused = await request(h).post(`/dining/sessions/${s.id}/lines`).set(auth(runner)).send({ lines: [{ itemId: tea.id, qty: 1 }] });
    expect(refused.status).toBe(403);
    expect((await request(h).get('/dining/tables').set(auth(runner))).status).toBe(403);
    // بس يشوف التذاكر ويسلّم
    expect((await request(h).get('/kitchen/tickets').set(auth(runner))).status).toBe(200);
  });

  it('الكاشير الجديد بياخد الصلاحيتين افتراضيًا، والمالك بيشيلهم من واحد بعينه', async () => {
    const h = app.getHttpServer();
    const login = await newUser('cashier2', ['sell', 'return', 'dining_order', 'dining_serve']);
    expect(login.perms).toEqual(expect.arrayContaining(['dining_order', 'dining_serve']));

    // مالك المحل بيشيل صلاحية التسليم من نفس المستخدم
    const users = (await request(h).get('/users').set(auth())).body;
    const list = Array.isArray(users) ? users : (users.users ?? []);
    const target = list.find((u: any) => u.username === 'cashier2');
    await request(h).put(`/users/${target.id}`).set(auth()).send({ perms: ['sell', 'return', 'dining_order'] }).expect(200);
    const after = (await request(h).post('/auth/login').send({ username: 'cashier2', password: 'After-2026!' })).body;
    expect(after.perms).toContain('dining_order');
    expect(after.perms).not.toContain('dining_serve');
  });
});
