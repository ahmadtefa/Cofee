import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/items.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// أعمدة قائمة الأصناف في برنامج المطعم: التكلفة (لمين عنده صلاحيتها) وسعر البيع.
/// سعر الجملة اتشال من البرنامج (أحمد، ١ يناير): سعر واحد بس، والحقل لسه في قاعدة البيانات.
http.Response _j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  final item = {'id': 7, 'name': 'شاي ليبتون', 'pricePiasters': 1500, 'costPiasters': 1000, 'wholesalePricePiasters': 1350,
    'stock': 5, 'unitType': 'PIECE', 'units': [], 'barcode': '622'};

  Future<void> open(WidgetTester t, List<String> perms, {String role = 'OWNER'}) async {
    SharedPreferences.setMockInitialValues({});
    final api = Api('http://x', client: MockClient((r) async {
      if (r.url.path == '/categories') return _j([]);
      if (r.url.path == '/items') return _j([item]);
      return _j([]);
    }))..token = 't'..role = role..perms = perms;
    t.view.physicalSize = const Size(1280, 900); t.view.devicePixelRatio = 1; addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(locale: const Locale('ar'), localizationsDelegates: GlobalMaterialLocalizations.delegates,
        supportedLocales: const [Locale('ar')], home: Scaffold(body: ItemsScreen(api: api))));
    await t.pumpAndSettle();
  }

  testWidgets('مين عنده صلاحية التكلفة: عمود التكلفة وقيمة المخزون ظاهرين، وسعر الجملة مش موجود', (t) async {
    await open(t, const ['cost', 'items_edit', 'stock_manage'], role: 'MANAGER');
    expect(find.text('سعر التكلفة'), findsOneWidget);
    expect(find.text('قيمة المخزون'), findsOneWidget);
    expect(find.text('سعر البيع'), findsOneWidget);
    // الجملة اتشالت من البرنامج نهائي — لا عمود ولا سعر
    expect(find.text('سعر الجملة'), findsNothing);
    expect(find.text('13.50'), findsNothing);
    expect(find.text('10.00'), findsOneWidget);
    expect(find.text('15.00'), findsWidgets);
    expect(t.takeException(), isNull);
  });

  testWidgets('من غير صلاحية التكلفة: عمود التكلفة مش موجود، والباقي زي ما هو', (t) async {
    await open(t, const ['items_edit', 'stock_manage'], role: 'MANAGER');
    expect(find.text('سعر التكلفة'), findsNothing);
    expect(find.text('قيمة المخزون'), findsNothing);
    expect(find.text('سعر البيع'), findsOneWidget);
    expect(find.text('سعر الجملة'), findsNothing);
    expect(find.text('10.00'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('الضغط على الصنف بيفتح التعديل بنفس بياناته، ومفيش خانة سعر جملة', (t) async {
    await open(t, const ['cost', 'items_edit', 'stock_manage'], role: 'MANAGER');
    await t.tap(find.text('شاي ليبتون'));
    await t.pumpAndSettle();
    expect(find.text('تعديل صنف'), findsOneWidget);
    // الخانة دي كانت بتتحسب أوتوماتيك من نسبة الجملة — اتشالت مع الجملة نفسها
    expect(find.byKey(const Key('wholesaleField')), findsNothing);
    expect(find.textContaining('الجملة'), findsNothing);
    expect(t.takeException(), isNull);
  });

  testWidgets('من غير صلاحية التعديل: الضغط على الصنف مش بيفتح حوار تعديل', (t) async {
    await open(t, const ['sell'], role: 'MANAGER');
    await t.tap(find.text('شاي ليبتون'));
    await t.pumpAndSettle();
    expect(find.text('تعديل صنف'), findsNothing);
    expect(t.takeException(), isNull);
  });
}
