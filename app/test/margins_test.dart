import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/cart.dart';
import 'package:almarwa_lite/money.dart';
import 'package:almarwa_lite/screens/items.dart';
import 'package:almarwa_lite/screens/settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// نسب الأسعار: الحساب من سعر الشراء، وحقولها في شاشة الإعدادات الموجودة.
http.Response _j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  group('حساب الأسعار من التكلفة', () {
    test('سعر البيع = التكلفة + نسبة الربح، لأقرب قرش', () {
      expect(priceFromCost(10000, 25), 12500); // 100 جنيه + 25%
      expect(priceFromCost(10000, 0), 10000);
      expect(priceFromCost(1333, 15), 1533); // 17.6295 → 17.63
      expect(priceFromCost(0, 25), 0);
    });

    test('سعر التقسيط = التكلفة × (1 + نسبة الشهر × الشهور)', () {
      expect(instalmentPrice(10000, 5, 6), 13000);
      expect(instalmentPrice(12500, 5, 6), 16250); // سعر بيع 125 + 30%
      expect(instalmentPrice(10000, 5, 1), 10500);
      expect(instalmentPrice(10000, 0, 6), 10000);
      expect(instalmentPrice(10000, 5, 0), 0);
    });

    test('الضغط على «تقسيط» مرتين بنفس الشهور ما بيضاعفش سعر السطر', () {
      final c = Cart()..add(1, 'شنطة', 12500);
      const prices = {'1:0': 16250};
      c.applyInstalmentPrices(prices, on: true);
      expect(c.lines.single.effectivePricePiasters, 16250);
      c.applyInstalmentPrices(prices, on: true); // تاني بنفس الشهور: نفس السعر
      expect(c.lines.single.effectivePricePiasters, 16250);
      expect(c.total, 16250);
      c.applyInstalmentPrices(prices, on: false); // رجوع للكاش
      expect(c.lines.single.effectivePricePiasters, 12500);
      expect(c.lines.single.priceList, 'RETAIL');
    });

    test('نفس أرقام السيرفر: الباك إند بيحسب بنفس الطريقة', () {
      // الأرقام دي متأكد منها في اختبار السيرفر (test/instalment-pricing.spec.ts)
      expect(priceFromCost(20000, 25), 25000);
      expect(instalmentPrice(25000, 5, 6), 32500); // نفس أرقام الباك إند: سعر البيع 250 + 30%
      expect(instalmentPrice(14000, 5, 6), 18200); // سعر بيع متعدل بإيد صاحب المحل
    });
  });

  testWidgets('الإعدادات فيها نسبة ربح البيع بس: مفيش جملة ولا تقسيط', (t) async {
    SharedPreferences.setMockInitialValues({});
    Map<String, dynamic>? sent;
    final api = Api('http://x', client: MockClient((r) async {
      if (r.method == 'PUT') { sent = jsonDecode(r.body) as Map<String, dynamic>; return _j({'ok': true}); }
      if (r.url.path == '/settings') return _j({'shopName': 'المحل', 'receiptFooter': '', 'maxDiscountMode': 'NONE', 'maxDiscountPct': '10',
        'maxDiscountAmountPiasters': '0', 'vatRegistered': '0', 'vatPct': '0', 'cashierReturnMaxPiasters': '50000', 'returnWindowHours': '24',
        'cashierSeesDrawer': '1', 'marginSalePct': '25', 'marginWholesalePct': '15', 'marginInstMonthlyPct': '5', 'instDefaultMonths': '6'});
      if (r.url.path == '/settings/logo') return _j({'data': null});
      if (r.url.path == '/license') return _j({'mode': 'trial', 'daysLeft': 10, 'machineId': 'ABCD'});
      if (r.url.path == '/backup/status') return _j({'running': false});
      return _j([]);
    }))..token = 't'..role = 'OWNER';
    t.view.physicalSize = const Size(1366, 1400); t.view.devicePixelRatio = 1; addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(locale: const Locale('ar'), supportedLocales: const [Locale('ar')], localizationsDelegates: GlobalMaterialLocalizations.delegates,
        home: Scaffold(body: SettingsScreen(api: api))));
    await t.pumpAndSettle();

    expect(find.byKey(const Key('marginSalePct')), findsOneWidget);
    expect(t.widget<TextField>(find.byKey(const Key('marginSalePct'))).controller!.text, '25');
    // برنامج المطعم: بيع بسعر واحد وكاش
    expect(find.byKey(const Key('marginWholesalePct')), findsNothing);
    expect(find.byKey(const Key('marginInstMonthlyPct')), findsNothing);
    expect(find.byKey(const Key('instDefaultMonths')), findsNothing);
    expect(find.byKey(const Key('reviewAutoWholesale')), findsNothing);

    await t.tap(find.byKey(const Key('saveMargins')));
    await t.pumpAndSettle();
    expect(sent, isNotNull);
    expect(sent!['marginSalePct'], '25');
    expect(sent!.containsKey('marginWholesalePct'), isFalse);
    expect(sent!.containsKey('marginInstMonthlyPct'), isFalse);
    expect(t.takeException(), isNull);
  });

  testWidgets('شاشة الصنف: سعر الشراء بيحسب سعر البيع بس (مفيش جملة ولا تقسيط)، والنسبة بتتحفظ مع الصنف', (t) async {
    SharedPreferences.setMockInitialValues({});
    Map<String, dynamic>? sent;
    final api = Api('http://x', client: MockClient((r) async {
      if (r.method == 'POST') { sent = jsonDecode(r.body) as Map<String, dynamic>; return _j({'id': 9}); }
      if (r.url.path == '/settings') return _j({'marginSalePct': '25', 'marginWholesalePct': '15', 'marginInstMonthlyPct': '5', 'instDefaultMonths': '6'});
      if (r.url.path == '/categories') return _j([]);
      return _j([]);
    }))..token = 't'..role = 'OWNER'..perms = const ['items_edit', 'cost'];
    t.view.physicalSize = const Size(1280, 1000); t.view.devicePixelRatio = 1; addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(locale: const Locale('ar'), localizationsDelegates: GlobalMaterialLocalizations.delegates,
        supportedLocales: const [Locale('ar')], home: Scaffold(body: ItemsScreen(api: api))));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('addItem')));
    await t.pumpAndSettle();
    // سعر الشراء 100 جنيه: بيع 125 (نسبة الإعدادات 25%)
    final cost = find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'سعر التكلفة');
    await t.enterText(cost, '100');
    await t.pumpAndSettle();
    final sale = find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'سعر البيع');
    expect(t.widget<TextField>(sale).controller!.text, '125.00');
    expect(t.widget<Text>(find.byKey(const Key('autoSalePrice'))).data, contains('125.00'));
    // مفيش أي أثر لسعر الجملة أو التقسيط في شاشة الصنف
    expect(find.byKey(const Key('wholesaleField')), findsNothing);
    expect(find.byKey(const Key('autoWholesalePrice')), findsNothing);
    expect(find.byKey(const Key('marginWholesale')), findsNothing);
    expect(find.byKey(const Key('marginInst')), findsNothing);
    expect(find.byKey(const Key('instPricePreview')), findsNothing);

    // نسبة الصنف تغلب الإعدادات: 50% بدل 25%
    await t.enterText(find.byKey(const Key('marginSale')), '50');
    await t.pumpAndSettle();
    expect(t.widget<TextField>(sale).controller!.text, '150.00');
    // صاحب المحل عدّل السعر بإيده لـ140
    await t.enterText(sale, '140');
    await t.pumpAndSettle();

    await t.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'الاسم'), 'شنطة');
    await t.tap(find.text('حفظ'));
    await t.pumpAndSettle();
    expect(sent, isNotNull);
    expect(sent!['pricePiasters'], 14000);
    expect(sent!['marginSalePct'], 50);
    expect(sent!.containsKey('wholesalePricePiasters'), isFalse);
    expect(sent!.containsKey('marginWholesalePct'), isFalse);
    expect(sent!.containsKey('marginInstMonthlyPct'), isFalse);
    expect(sent!['priceSource'], 'MANUAL');
    expect(t.takeException(), isNull);
  });

  testWidgets('صنف جديد بسعر محسوب من النسبة: بيتبعت AUTO عشان يتحدث مع التكلفة', (t) async {
    SharedPreferences.setMockInitialValues({});
    Map<String, dynamic>? sent;
    final api = Api('http://x', client: MockClient((r) async {
      if (r.method == 'POST') { sent = jsonDecode(r.body) as Map<String, dynamic>; return _j({'id': 9}); }
      if (r.url.path == '/settings') return _j({'marginSalePct': '25', 'marginWholesalePct': '15', 'marginInstMonthlyPct': '5', 'instDefaultMonths': '6'});
      if (r.url.path == '/categories') return _j([]);
      return _j([]);
    }))..token = 't'..role = 'OWNER'..perms = const ['items_edit', 'cost'];
    t.view.physicalSize = const Size(1280, 1000); t.view.devicePixelRatio = 1; addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(locale: const Locale('ar'), localizationsDelegates: GlobalMaterialLocalizations.delegates,
        supportedLocales: const [Locale('ar')], home: Scaffold(body: ItemsScreen(api: api))));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('addItem')));
    await t.pumpAndSettle();
    await t.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'الاسم'), 'شنطة');
    await t.enterText(find.byWidgetPredicate((w) => w is TextField && w.decoration?.labelText == 'سعر التكلفة'), '100');
    await t.pumpAndSettle();
    await t.tap(find.text('حفظ'));
    await t.pumpAndSettle();
    expect(sent!['priceSource'], 'AUTO'); // السعر محسوب من النسبة: يتحدث مع التكلفة
    expect(sent!['pricePiasters'], 12500);
  });
}
