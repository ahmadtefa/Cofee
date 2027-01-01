import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/alerts.dart';
import 'package:almarwa_lite/screens/parties.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// برنامج المطعم كاش: مفيش تقسيط في أي شاشة (أحمد، ١ يناير).
///
/// الشاشات اللي كانت بتعرضه: تاب «تقسيط» في قايمة العملاء، وجدول الأقساط في كشف العميل،
/// وقسم «أقساط متأخرة» في التنبيهات. التست ده بيثبت إنهم مش موجودين — لو رجعوا بالغلط، بيفشل.
http.Response _j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  Api api({List<dynamic> alerts = const []}) => Api('http://x', client: MockClient((r) async {
    final p = r.url.path;
    if (p == '/parties') return _j([
      {'id': 1, 'name': 'مروة عبد الرحيم', 'phone': '01005539595', 'kind': 'CUSTOMER', 'purchasesPiasters': 300000, 'discountPct': 0},
    ]);
    if (p == '/parties/balances') return _j({'rows': [{'id': 1, 'remainingPiasters': 108332}], 'receivablesPiasters': 108332, 'payablesPiasters': 0});
    if (p == '/alerts') return _j({'count': alerts.length, 'counts': {'out': 0, 'low': 0}, 'rows': alerts});
    return _j([]);
  }))..token = 't'..role = 'OWNER';

  Future<void> pump(WidgetTester t, Widget screen) async {
    t.view.physicalSize = const Size(1280, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(
      locale: const Locale('ar'), supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: Scaffold(body: screen),
    ));
    await t.pumpAndSettle();
  }

  testWidgets('قايمة العملاء: تاب «تقسيط» مش موجود، والتابات هي الكل/عليهم باقي/مسددين', (t) async {
    await pump(t, PartiesScreen(api: api()));
    expect(find.byKey(const Key('tabAll')), findsOneWidget);
    expect(find.byKey(const Key('tabDue')), findsOneWidget);
    expect(find.byKey(const Key('tabPaid')), findsOneWidget);
    expect(find.byKey(const Key('tabInstallment')), findsNothing);
    expect(find.text('تقسيط'), findsNothing);
    expect(find.textContaining('القسط'), findsNothing);
  });

  testWidgets('التنبيهات: مفيش كارت «أقساط متأخرة» ولا زرار تحصيل قسط', (t) async {
    await pump(t, AlertsScreen(api: api(alerts: [
      {'id': 5, 'kind': 'OUT', 'item': {'id': 3, 'name': 'شاي العروسة', 'unitType': 'PIECE'}, 'stock': 0, 'minStock': 2, 'suggestedQty': 4},
    ])));
    expect(find.byKey(const Key('out-3')), findsOneWidget);
    expect(find.byKey(const Key('installmentAlerts')), findsNothing);
    expect(find.textContaining('أقساط'), findsNothing);
    expect(find.textContaining('قسط'), findsNothing);
  });
}
