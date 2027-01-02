import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/items.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «الأصناف فاضية» (أحمد، ١ يناير): الشاشة مايفضلش فيها سطر «مفيش أصناف» وبس —
/// لازم يكون فيها زرار يحمّل المنيو الجاهز، وبعد الدوس عليه الأصناف تبان في الشاشة.
http.Response _j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  final menu = [
    {'id': 1, 'name': 'شاي', 'pricePiasters': 1500, 'costPiasters': 400, 'stock': 10, 'unitType': 'PIECE', 'units': []},
    {'id': 2, 'name': 'قهوة تركي', 'pricePiasters': 2500, 'costPiasters': 900, 'stock': 10, 'unitType': 'PIECE', 'units': []},
  ];

  Future<void> open(WidgetTester t, {required List<dynamic> startWith, required List<String> calls}) async {
    SharedPreferences.setMockInitialValues({});
    var items = startWith;
    final api = Api('http://x', client: MockClient((r) async {
      calls.add('${r.method} ${r.url.path}');
      if (r.url.path == '/categories') return _j([]);
      if (r.url.path == '/catalog/seed') { items = menu; return _j({'loaded': true}); }
      if (r.url.path == '/items') return _j(items);
      return _j([]);
    }))..token = 't'..role = 'OWNER'..perms = const ['items_edit', 'cost'];
    t.view.physicalSize = const Size(1366, 768);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(locale: const Locale('ar'), localizationsDelegates: GlobalMaterialLocalizations.delegates,
        supportedLocales: const [Locale('ar')], home: Scaffold(body: ItemsScreen(api: api))));
    await t.pumpAndSettle();
  }

  testWidgets('شاشة فاضية: الزرار ظاهر، والدوس عليه بينزّل المنيو ويعرضه', (t) async {
    final calls = <String>[];
    await open(t, startWith: const [], calls: calls);
    expect(find.byKey(const Key('itemsCount')), findsOneWidget);
    expect(t.widget<Text>(find.byKey(const Key('itemsCount'))).data, contains('0'));
    expect(find.byKey(const Key('itemsEmptyNote')), findsOneWidget);
    expect(find.byKey(const Key('loadReadyMenu')), findsOneWidget);

    await t.tap(find.byKey(const Key('loadReadyMenu')));
    await t.pumpAndSettle();

    expect(calls, contains('POST /catalog/seed'));
    expect(t.widget<Text>(find.byKey(const Key('itemsCount'))).data, contains('2'));
    // بعد ما الأصناف نزلت، ملاحظة «مفيش أصناف» بتختفي، والزرار بيفضل موجود (شغال في أي وقت)
    expect(find.byKey(const Key('itemsEmptyNote')), findsNothing);
    expect(find.byKey(const Key('loadReadyMenu')), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('شاشة فيها أصناف: الزرار لسه موجود، وما بيدوسش لوحده', (t) async {
    final calls = <String>[];
    await open(t, startWith: menu, calls: calls);
    expect(t.widget<Text>(find.byKey(const Key('itemsCount'))).data, contains('2'));
    // الزرار شغال في أي وقت (أحمد، ٢ يناير: عايز زرار واضح يحمّل الأصناف الجاهزة في أي وقت)
    expect(find.byKey(const Key('loadReadyMenu')), findsOneWidget);
    expect(find.byKey(const Key('itemsEmptyNote')), findsNothing);
    expect(calls.where((c) => c.startsWith('POST /catalog/seed')), isEmpty);
  });
}
