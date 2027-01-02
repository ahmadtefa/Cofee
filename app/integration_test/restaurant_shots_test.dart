// Photographs the restaurant screens on Windows: the tables grid, one table's bill,
// the kitchen board, the bar board, the captain's delivery list, the manager's dashboard
// and the restaurant settings. It seeds its own data through the API first, so the
// screens carry real orders, a ready ticket, a late ticket and a complaint - not an empty shop.
//
// Run:  flutter test integration_test/restaurant_shots_test.dart -d windows
//       (SHOT_OUT names the folder, SHOT_USER / SHOT_PASS the sign-in, SHOT_BASE the server)
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/main.dart' as app;

const _user = String.fromEnvironment('SHOT_USER', defaultValue: 'admin');
const _pass = String.fromEnvironment('SHOT_PASS', defaultValue: 'Shop-Pass-2026!');
const _base = String.fromEnvironment('SHOT_BASE', defaultValue: 'http://localhost:3200');

String get _out => Platform.environment['SHOT_OUT'] ?? r'C:\ProgramData\AlmarwaRestaurants\shots';

Future<void> _shot(WidgetTester tester, String name) async {
  await tester.pump(const Duration(milliseconds: 600));
  final r = await Process.run('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', r'tool\capture-window.ps1',
    '-Name', name,
    '-Out', _out,
  ]);
  stdout.writeln('[shot] $name exit=${r.exitCode} ${r.stdout} ${r.stderr}');
  // فشل التصوير نفسه (النافذة مش موجودة مثلًا) بيتسجل ومابنوقفش باقي الشاشات
  if (r.exitCode != 0) stdout.writeln('[shot-error] $name ${r.stderr}');
}

/// بيانات المطعم قبل التصوير: أقسام وترابيزات، طلبات في المطبخ والبار، تذكرة جاهزة، وتذكرة متأخرة.
Future<void> _seedRestaurant() async {
  final api = Api(_base);
  await api.login(_user, _pass);
  final acts = await api.get('/activities');
  final list = acts is Map ? ((acts['activities'] as List?) ?? const []) : (acts as List);
  if (list.isNotEmpty) api.activityId = ((list.first as Map)['id'] as num).toInt();
  // القائمة الجاهزة (بتتحمّل مرة واحدة، والتحميل التاني مش بيكرر)
  await api.post('/catalog/seed', {'template': 'RESTAURANT'});
  // الأقسام والترابيزات
  final areas = <int>[];
  for (final a in ['الصالة', 'التراس', 'الكافيه']) {
    final made = await api.post('/dining/areas', {'name': a}) as Map<String, dynamic>;
    final id = (made['id'] as num).toInt();
    areas.add(id);
    await api.post('/dining/areas/$id/tables-count', {'count': a == 'الصالة' ? 12 : 8});
  }
  try { await api.post('/shift/open', {'floatPiasters': 0}); } catch (_) { /* وردية مفتوحة بالفعل */ }
  // أصناف للطلب
  // /items بيرجّع قايمة مباشرة، وبنقبل الشكل المغلف كمان لو اتغير
  final itemsRaw = await api.get('/items');
  final items = itemsRaw is List ? itemsRaw : ((itemsRaw as Map)['items'] as List);
  final sellable = items.where((i) => (i as Map)['kind'] != 'RAW' && ((i)['pricePiasters'] as num) > 0).toList();
  if (sellable.isEmpty) throw StateError('مفيش أصناف بيع بعد تحميل القائمة');
  int idOf(String part) {
    final hit = sellable.firstWhere((i) => '${(i as Map)['name']}'.contains(part), orElse: () => sellable.first);
    return ((hit as Map)['id'] as num).toInt();
  }
  final tablesRaw = await api.get('/dining/tables');
  final tables = (tablesRaw as List<dynamic>)
      .expand((a) => ((a as Map)['tables'] as List).cast<Map<String, dynamic>>()).toList();
  if (tables.length < 6) throw StateError('الترابيزات مش كفاية للتصوير: ${tables.length}');
  Future<int> openTable(Map<String, dynamic> t) async {
    final s = await api.post('/dining/tables/${t['id']}/open', {}) as Map<String, dynamic>;
    return (s['id'] as num).toInt();
  }
  Future<void> order(int sid, List<Map<String, dynamic>> lines) async {
    final added = await api.post('/dining/sessions/$sid/lines', {'lines': lines}) as Map<String, dynamic>;
    await api.post('/dining/sessions/$sid/send', {'roundId': added['roundId']});
  }
  // ترابيزة عليها أكل ومشروبات (تذكرة مطبخ + تذكرة بار)
  final s1 = await openTable(tables[1]);
  await order(s1, [{'itemId': idOf('بيتزا'), 'qty': 1}, {'itemId': idOf('برجر'), 'qty': 2}]);
  await order(s1, [{'itemId': idOf('لاتيه'), 'qty': 2}, {'itemId': idOf('عصير'), 'qty': 1}]);
  // ترابيزة مشروبات بس
  final s2 = await openTable(tables[2]);
  await order(s2, [{'itemId': idOf('شاي'), 'qty': 3}, {'itemId': idOf('قهوة'), 'qty': 1}]);
  // ترابيزة طلبها جاهز للتسليم
  final s3 = await openTable(tables[3]);
  await order(s3, [{'itemId': idOf('ساندوتش'), 'qty': 1}]);
  final ready = await api.get('/kitchen/tickets?station=KITCHEN') as List<dynamic>;
  for (final t in ready) {
    if (((t as Map)['sessionId'] as num) == s3) await api.post('/kitchen/tickets/${t['id']}/ready', {});
  }
  // ترابيزة اتحصّلت خلاص: عشان شاشة المدير تورّي مبيعات وربح حقيقيين مش أصفار
  final sPaid = await openTable(tables[5]);
  await order(sPaid, [{'itemId': idOf('بيتزا'), 'qty': 1}, {'itemId': idOf('قهوة'), 'qty': 2}]);
  final bill = await api.get('/dining/sessions/$sPaid') as Map<String, dynamic>;
  final total = (bill['totalPiasters'] as num).toInt();
  if (total > 0) await api.post('/dining/sessions/$sPaid/settle', {'cashPiasters': total});
  // ترابيزة فيها سطر مسودة وشكوى
  final s4 = await openTable(tables[4]);
  await order(s4, [{'itemId': idOf('بيتزا'), 'qty': 1}, {'itemId': idOf('شاي'), 'qty': 2}]);
  await api.post('/dining/sessions/$s4/lines', {'lines': [{'itemId': idOf('برجر'), 'qty': 1}]});
  stdout.writeln('[seed] tables=${tables.length} sessions=$s1,$s2,$s3,$s4');
}

Future<bool> _waitFor(WidgetTester tester, Finder f, {int seconds = 40}) async {
  for (var i = 0; i < seconds * 5; i++) {
    await tester.pump(const Duration(milliseconds: 200));
    if (f.evaluate().isNotEmpty) return true;
  }
  return false;
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('restaurant: tables, one bill, kitchen and bar', (tester) async {
    await _seedRestaurant();

    app.main();
    await tester.pumpAndSettle(const Duration(seconds: 1));

    expect(await _waitFor(tester, find.byKey(const Key('user'))), isTrue, reason: 'the login screen never appeared');
    await tester.enterText(find.byKey(const Key('user')), _user);
    await tester.enterText(find.byKey(const Key('pass')), _pass);
    await tester.tap(find.byKey(const Key('loginBtn')));
    await tester.pumpAndSettle(const Duration(seconds: 3));
    if (find.byKey(const Key('newpass')).evaluate().isNotEmpty) {
      await tester.enterText(find.byKey(const Key('newpass')), 'Shop-Pass-2026!');
      await tester.enterText(find.byKey(const Key('newpass2')), 'Shop-Pass-2026!');
      await tester.tap(find.byKey(const Key('changeBtn')));
      await tester.pumpAndSettle(const Duration(seconds: 3));
    }
    expect(await _waitFor(tester, find.byIcon(Icons.table_restaurant_outlined)), isTrue, reason: 'the shell never appeared');

    final railScroll = find.descendant(of: find.byKey(const Key('sideRail')), matching: find.byType(Scrollable));
    Finder navEntry(String label) => find.byWidgetPredicate((w) {
          final k = w.key;
          return k is ValueKey<String> && k.value.startsWith('nav-$label');
        });
    /// الشريط بيبني أزراره اللي في العرض بس. لو الشاشة المطلوبة فوق أو تحت، لازم نلفّ
    /// الشريط لحد ما تبان — بدل سحبة واحدة ونفترض إنها كفاية.
    Future<bool> revealNav(String label) async {
      final entry = navEntry(label);
      for (var i = 0; i < 12; i++) {
        if (entry.evaluate().isNotEmpty) return true;
        if (railScroll.evaluate().isEmpty) return false;
        await tester.drag(railScroll.first, const Offset(0, 400)); // لفوق ناحية أول القايمة
        await tester.pumpAndSettle();
      }
      if (entry.evaluate().isNotEmpty) return true;
      for (var i = 0; i < 12; i++) {
        if (entry.evaluate().isNotEmpty) return true;
        if (railScroll.evaluate().isEmpty) return false;
        await tester.drag(railScroll.first, const Offset(0, -400));
        await tester.pumpAndSettle();
      }
      return entry.evaluate().isNotEmpty;
    }

    Future<void> openPage(String label, IconData icon, Finder onPage) async {
      for (var attempt = 0; attempt < 3; attempt++) {
        await revealNav(label);
        final entry = navEntry(label);
        if (entry.evaluate().isNotEmpty) {
          await tester.ensureVisible(entry.first);
          await tester.pumpAndSettle();
          await tester.tap(entry.first, warnIfMissed: false);
        } else if (find.text(label).evaluate().isNotEmpty) {
          await tester.tap(find.text(label).first);
        } else if (find.byIcon(icon).evaluate().isNotEmpty) {
          await tester.tap(find.byIcon(icon).first);
        }
        await tester.pumpAndSettle(const Duration(seconds: 2));
        if (await _waitFor(tester, onPage, seconds: 8)) return;
      }
      expect(await _waitFor(tester, onPage, seconds: 3), isTrue, reason: 'the $label screen did not open');
    }

    // ١) شبكة الترابيزات — أول حاجة: على مقاس لابتوب المحل 1366×768
    await openPage('الترابيزات', Icons.table_restaurant_outlined, find.byKey(const Key('table-1')));
    await tester.pumpAndSettle(const Duration(seconds: 2));
    // القطع على 1366 بيتقاس بتست ويدجت على مقاس 1366×768 بالظبط (test/wide_1366_screens_test.dart):
    // تصغير نافذة ويندوز من powershell كان بيطلع صورة بنفس المقاس دايمًا، فماكانش بيثبت حاجة.
    await _shot(tester, 'restaurant-01-tables');

    // ٢) فاتورة ترابيزة عليها طلبات
    await tester.tap(find.byKey(const Key('table-2')));
    await tester.pumpAndSettle(const Duration(seconds: 3));
    expect(await _waitFor(tester, find.textContaining('الإجمالي')), isTrue, reason: 'the table bill never opened');
    await _shot(tester, 'restaurant-02-table-bill');
    // رجوع للشبكة
    final back = find.byTooltip('رجوع');
    if (back.evaluate().isNotEmpty) { await tester.tap(back.first); await tester.pumpAndSettle(const Duration(seconds: 2)); }
    else { await tester.pageBack(); await tester.pumpAndSettle(const Duration(seconds: 2)); }

    // ٣) المطبخ
    await openPage('المطبخ', Icons.soup_kitchen_outlined, find.textContaining('ترابيزة'));
    await tester.pumpAndSettle(const Duration(seconds: 2));
    await _shot(tester, 'restaurant-03-kitchen');

    // ٤) البار
    await openPage('البار', Icons.local_cafe_outlined, find.textContaining('ترابيزة'));
    await tester.pumpAndSettle(const Duration(seconds: 2));
    await _shot(tester, 'restaurant-04-bar');

    // ٥) شاشة الكابتن: الجاهز للتسليم بس
    await openPage('الكابتن', Icons.room_service_outlined, find.textContaining('جاهز للتسليم'));
    await tester.pumpAndSettle(const Duration(seconds: 2));
    await _shot(tester, 'restaurant-05-captain');

    // ٦) شاشة المدير: أرباح اليوم وتقرير الأصناف والفروق والتقييمات
    await openPage('المدير', Icons.insights_outlined, find.text('مبيعات اليوم'));
    await tester.pumpAndSettle(const Duration(seconds: 3));
    await _shot(tester, 'restaurant-06-manager');

    // ٧) إعدادات المطعم
    await openPage('إعدادات المطعم', Icons.tune, find.textContaining('أوقات التجهيز'));
    await tester.pumpAndSettle(const Duration(seconds: 2));
    await _shot(tester, 'restaurant-07-settings');

    // ٨) إعدادات المطعم لآخرها: قسم «عدد الترابيزات لكل قسم» (العيب اللي أحمد لقاه)
    // بنسحب على قايمة الإعدادات نفسها بمفتاحها. السحب على Scrollable.last كان بيحرّك
    // شريط القايمة الجانبي ويسيب الصفحة زي ما هي، فالصورة كانت طالعة زي اللي قبلها بالحرف.
    final settingsList = find.byKey(const Key('restaurantSettingsList'));
    final perArea = find.text('عدد الترابيزات لكل قسم');
    stdout.writeln('[shot] settings list=${settingsList.evaluate().length} per-area=${perArea.evaluate().length}');
    for (var i = 0; i < 10 && settingsList.evaluate().isNotEmpty; i++) {
      await tester.drag(settingsList, const Offset(0, -350));
      await tester.pumpAndSettle();
      if (perArea.hitTestable().evaluate().isNotEmpty) break;
    }
    await tester.pumpAndSettle(const Duration(seconds: 1));
    await _shot(tester, 'restaurant-08-settings-tables-per-area');

    // ---- باقي شاشات البرنامج: كل شاشة بتتفتح من القايمة وتتصور ----
    // بنفتح الشاشة وبنستنى، وبعدين بنصور. لو شاشة ما فتحتش، الصورة هتورّي الشاشة اللي قبلها
    // وده بيبان وقت المراجعة — مش بنعدّيها.
    final failed = <String>[];
    Future<void> shootPage(String label, String shot, {required Finder waitFor}) async {
      for (var attempt = 0; attempt < 3; attempt++) {
        await revealNav(label);
        final entry = navEntry(label);
        if (entry.evaluate().isNotEmpty) {
          await tester.ensureVisible(entry.first);
          await tester.pumpAndSettle();
          await tester.tap(entry.first, warnIfMissed: false);
        } else if (find.text(label).evaluate().isNotEmpty) {
          await tester.tap(find.text(label).first, warnIfMissed: false);
        }
        await tester.pumpAndSettle(const Duration(seconds: 2));
        if (await _waitFor(tester, waitFor, seconds: 8)) break;
      }
      await tester.pumpAndSettle(const Duration(seconds: 1));
      // لو شاشة ما فتحتش: بنسجّلها، وبنصوّرها برضه (عشان الصورة تورّي الحالة الحقيقية)،
      // وبنكمّل لباقي الشاشات — وفي آخر التست بيفشل بقايمة الشاشات اللي ما فتحتش.
      final opened = await _waitFor(tester, waitFor, seconds: 4);
      if (!opened) {
        final navs = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('nav-'))
            .evaluate().map((e) => (e.widget.key as ValueKey<String>).value).join(', ');
        failed.add('$label (أزرار القايمة وقتها: $navs)');
        stdout.writeln('[shot-failed] $label');
      }
      await _shot(tester, shot);
    }

    // ٩) الرئيسية
    await shootPage('الرئيسية', 'restaurant-09-home', waitFor: find.byKey(const Key('newSaleBig')));
    // ١٠) شاشة البيع: بيع كاش بسعر واحد، من غير «جملة» ولا «تقسيط»
    await shootPage('بيع سريع', 'restaurant-10-sales', waitFor: find.byKey(const Key('scan')));
    await tester.enterText(find.byKey(const Key('scan')), 'بيتزا');
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await tester.pumpAndSettle(const Duration(seconds: 2));
    await _shot(tester, 'restaurant-11-sales-with-lines');
    // ١٢) الأصناف (وفيها المنيو الجاهز)
    await shootPage('الأصناف', 'restaurant-12-items', waitFor: find.byKey(const Key('addItem')));
    // ١٢ب) شاشة الوصفات: كل وصفة بمحطتها وتكلفتها وربحها
    await shootPage('الوصفات', 'restaurant-29-recipes', waitFor: find.byKey(const Key('recipesCount')));
    // ١٢ج) تعديل وصفة: خانة اسم الصنف ظاهرة جوه الشاشة، ونموذج «وصفة جديدة»
    try {
      final row = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key as ValueKey<String>).value.startsWith('recipeRow-'));
      if (row.evaluate().isNotEmpty) {
        await tester.tap(row.first, warnIfMissed: false);
        await tester.pumpAndSettle(const Duration(seconds: 3));
        await _shot(tester, 'restaurant-30-recipe-edit');
        // رجوع لشاشة الوصفات: زرار الرجوع في الـAppBar (pageBack مش مضمون على ويندوز)
        if (find.byType(BackButton).evaluate().isNotEmpty) {
          await tester.tap(find.byType(BackButton).first, warnIfMissed: false);
        } else {
          await tester.pageBack();
        }
        await tester.pumpAndSettle(const Duration(seconds: 2));
        // لازم نكون رجعنا لشاشة الوصفات فعلاً، وإلا باقي الصور هتطلع كلها لنفس الشاشة
        if (find.byKey(const Key('recipesCount')).evaluate().isEmpty) {
          throw StateError('شاشة الوصفات ما رجعتش بعد قفل تعديل الوصفة');
        }
      }
      if (find.byKey(const Key('newRecipe')).evaluate().isNotEmpty) {
        await tester.tap(find.byKey(const Key('newRecipe')), warnIfMissed: false);
        await tester.pumpAndSettle(const Duration(seconds: 3));
        await _shot(tester, 'restaurant-31-new-recipe');
        if (find.byType(BackButton).evaluate().isNotEmpty) {
          await tester.tap(find.byType(BackButton).first, warnIfMissed: false);
        } else {
          await tester.pageBack();
        }
        await tester.pumpAndSettle(const Duration(seconds: 2));
      }
    } catch (e) {
      stdout.writeln('[shot-error] recipe edit / new recipe: $e');
    }
    // ١٥) المخزون
    await shootPage('المخزون', 'restaurant-15-stock', waitFor: find.textContaining('المخزون'));
    // ١٦) الوردية
    await shootPage('الوردية', 'restaurant-16-shift', waitFor: find.textContaining('وردية'));
    // ١٧) الشراء
    await shootPage('الشراء', 'restaurant-17-purchases', waitFor: find.textContaining('شراء'));
    // ١٨) فواتير البيع
    await shootPage('فواتير البيع', 'restaurant-18-invoices', waitFor: find.textContaining('فاتورة'));
    // ١٩) التنبيهات
    await shootPage('التنبيهات', 'restaurant-19-alerts', waitFor: find.byKey(const Key('alertsCounts')));
    // ٢٠) التقارير
    await shootPage('التقارير', 'restaurant-20-reports', waitFor: find.textContaining('تقرير'));
    // ٢١) المصروفات
    await shootPage('المصروفات', 'restaurant-21-expenses', waitFor: find.textContaining('مصروف'));
    // ٢٢) الخزنة والبنك
    await shootPage('الخزنة والبنك', 'restaurant-22-accounts', waitFor: find.textContaining('الخزنة'));
    // ٢٣) العملاء
    await shootPage('العملاء', 'restaurant-23-customers', waitFor: find.byKey(const Key('tabAll')));
    // ٢٤) الموردون
    await shootPage('الموردون', 'restaurant-24-suppliers', waitFor: find.textContaining('مورد'));
    // ٢٥) سجل العمليات
    await shootPage('سجل العمليات', 'restaurant-25-audit', waitFor: find.textContaining('العمليات'));
    // ٢٦) المستخدمون
    await shootPage('المستخدمون', 'restaurant-26-users', waitFor: find.textContaining('مستخدم'));
    // ٢٧) الطباعة
    await shootPage('الطباعة', 'restaurant-27-printing', waitFor: find.textContaining('طباعة'));
    // ٢٨) الإعدادات
    await shootPage('الإعدادات', 'restaurant-28-settings', waitFor: find.textContaining('الإعدادات'));

    // ١٣) بطاقة صنف + شاشة الوصفة
    // زرار «كارت الصنف» في كل صف. التاني غالبًا صنف بيتباع (المواد الخام بتيجي الأول بالاسم)،
    // والوصفة بتظهر للأصناف اللي بتتباع بس.
    final cardButtons = find.byTooltip('كارت الصنف');
    final firstItem = cardButtons.evaluate().length > 1 ? cardButtons.at(1) : cardButtons;
    if (firstItem.evaluate().isNotEmpty) {
      try {
        await tester.tap(firstItem.first, warnIfMissed: false);
        await tester.pumpAndSettle(const Duration(seconds: 3));
        await _shot(tester, 'restaurant-13-item-card');
        if (find.byKey(const Key('cardRecipe')).evaluate().isNotEmpty) {
          await tester.tap(find.byKey(const Key('cardRecipe')), warnIfMissed: false);
          await tester.pumpAndSettle(const Duration(seconds: 3));
          await _shot(tester, 'restaurant-14-recipe');
        }
      } catch (e) {
        stdout.writeln('[shot-error] item card / recipe: $e');
      }
      // نقفل أي حوار مفتوح قبل ما نروح لشاشة تانية، وإلا الشريط وراه ومش هيتداس عليه
      for (var i = 0; i < 3; i++) {
        final done = find.text('تم');
        final cancel = find.text('إلغاء');
        if (done.evaluate().isNotEmpty) { try { await tester.tap(done.last, warnIfMissed: false); } catch (_) {} }
        else if (cancel.evaluate().isNotEmpty) { try { await tester.tap(cancel.last, warnIfMissed: false); } catch (_) {} }
        else { try { await tester.pageBack(); } catch (_) { break; } }
        await tester.pumpAndSettle(const Duration(seconds: 2));
      }
    }

    // كل الشاشات اتصورت؛ لو فيه شاشة ما فتحتش بنفشل هنا بقايمتها عشان تتصلّح
    if (failed.isNotEmpty) {
      expect(failed, isEmpty, reason: 'شاشات ما فتحتش وقت التصوير: ${failed.join(' | ')}');
    }
  });
}
