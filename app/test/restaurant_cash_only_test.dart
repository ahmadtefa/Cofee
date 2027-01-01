import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/cashier.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// شاشة البيع في برنامج المطعم: بيع كاش بسعر واحد.
/// أحمد (١ يناير): «ده مكان كل شغله كاش» و«شيل كلمة جملة وتقسيط فى شاشة البيع».
/// التست ده بيفشل لو أي واحد فيهم رجع للشاشة تاني.
http.Response _j(Object o, [int code = 200]) =>
    http.Response.bytes(utf8.encode(jsonEncode(o)), code, headers: {'content-type': 'application/json; charset=utf-8'});

Widget _wrap(Widget child) => MaterialApp(
      locale: const Locale('ar'), supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates, home: Scaffold(body: child));

void main() {
  testWidgets('شاشة البيع مافيهاش «جملة» ولا «تقسيط»، والسعر سعر واحد', (t) async {
    SharedPreferences.setMockInitialValues({});
    final client = MockClient((req) async {
      final p = req.url.path;
      if (p == '/settings') return _j({'shopName': 'المحل', 'receiptFooter': ''});
      if (p == '/items/quick') return _j([]);
      // الصنف له سعر جملة في السيرفر (من اللايت) وسعر بيع: البيع لازم ياخد سعر البيع
      if (p == '/items/barcode/111') return _j({'id': 1, 'name': 'كوباية شاي', 'pricePiasters': 1500,
        'wholesalePricePiasters': 1200, 'unitType': 'PIECE', 'stock': 9});
      return _j([]);
    });
    final api = Api('http://x', client: client)..token = 't'..perms = ['sell', 'credit_sale'];
    t.view.physicalSize = const Size(1280, 900);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(_wrap(CashierScreen(api: api)));
    await t.pumpAndSettle();

    expect(find.byKey(const Key('installmentChip')), findsNothing);
    expect(find.byKey(const Key('wholesaleChip')), findsNothing);
    expect(find.text('جملة'), findsNothing);
    expect(find.text('تقسيط'), findsNothing);

    await t.enterText(find.byKey(const Key('scan')), '111');
    await t.testTextInput.receiveAction(TextInputAction.done);
    await t.pumpAndSettle();
    // السعر اللي اتضاف هو سعر البيع (15.00) مش سعر الجملة (12.00)
    expect(find.textContaining('15.00'), findsWidgets);
  });
}
