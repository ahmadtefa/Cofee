import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/restaurant.dart';
import 'package:almarwa_lite/screens/restaurant_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// «فيه قطع في 1366؟» — على لابتوب المحل بالظبط (1366×768).
///
/// صورة نافذة ويندوز مش مقياس: سكربت تصغير النافذة كان بيطلع صورة 1044×768 في كل مرة،
/// فمكانش بيثبت حاجة. التست ده بيرندر الشاشة على 1366×768 بالظبط، وأي overflow بيرجّع
/// استثناء في الشاشة، والتست بيفشل عليه.
http.Response _j(Object o) => http.Response.bytes(utf8.encode(jsonEncode(o)), 200, headers: {'content-type': 'application/json; charset=utf-8'});

Object _data(String p) {
  if (p == '/dining/tables') {
    return [
      {'id': 1, 'name': 'الصالة', 'active': true, 'tables': [
        for (var i = 1; i <= 12; i++) {'id': i, 'number': i, 'status': i % 3 == 0 ? 'OPEN' : 'EMPTY', 'guests': 2, 'totalPiasters': 8000},
      ]},
      {'id': 2, 'name': 'التراس', 'active': true, 'tables': [
        for (var i = 13; i <= 20; i++) {'id': i, 'number': i, 'status': 'EMPTY', 'guests': 0, 'totalPiasters': 0},
      ]},
    ];
  }
  if (p == '/dining/areas') return [{'id': 1, 'name': 'الصالة', 'active': true}, {'id': 2, 'name': 'التراس', 'active': true}];
  if (p == '/settings') return {'shopName': 'المروه للمطاعم والكافيهات', 'brandName': 'المروه للمطاعم والكافيهات'};
  if (p == '/dining/wifi') return {'ssid': 'Almarwa', 'hasPassword': true};
  if (p == '/settings/restaurant') return {'prepMinutesKitchen': '15', 'prepMinutesDrinks': '10', 'wasteAllowancePct': '0', 'servicePct': '0', 'vatRegistered': '0', 'vatPct': '0'};
  if (p == '/shift/current') return {'open': true};
  return [];
}

Future<void> _open(WidgetTester t, Widget screen) async {
  SharedPreferences.setMockInitialValues({});
  t.view.physicalSize = const Size(1366, 768); // لابتوب المحل
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(MaterialApp(locale: const Locale('ar'), supportedLocales: const [Locale('ar')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates, home: Scaffold(body: screen)));
  await t.pumpAndSettle();
}

Api _api() => Api('http://x', client: MockClient((r) async => _j(_data(r.url.path))))..token = 't'..role = 'OWNER'..perms = const ['items_edit', 'tables', 'reports'];

void main() {
  testWidgets('الترابيزات على 1366×768 من غير أي قطع', (t) async {
    await _open(t, TablesScreen(api: _api()));
    expect(t.takeException(), isNull);
    // زرار «قسم جديد» ظاهر في العرض ده (كان بيختفي على العروض الضيقة)
    expect(find.text('قسم جديد'), findsWidgets);
  });

  testWidgets('إعدادات المطعم على 1366×768 من غير أي قطع، وقسم الترابيزات بيوصل له بالسحب', (t) async {
    await _open(t, RestaurantSettingsScreen(api: _api()));
    expect(t.takeException(), isNull);
    final list = find.byKey(const Key('restaurantSettingsList'));
    expect(list, findsOneWidget);
    final perArea = find.text('عدد الترابيزات لكل قسم');
    for (var i = 0; i < 10; i++) {
      if (perArea.hitTestable().evaluate().isNotEmpty) break;
      await t.drag(list, const Offset(0, -300));
      await t.pumpAndSettle();
    }
    expect(perArea, findsOneWidget);
    expect(t.takeException(), isNull);
  });
}
