import 'dart:convert';
import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/restaurant_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const realAreas = '[{"id":1,"activityId":1,"name":"الصالة","sortOrder":0,"active":true,"tables":12},{"id":2,"activityId":1,"name":"التراس","sortOrder":0,"active":true,"tables":8},{"id":3,"activityId":1,"name":"الكافيه","sortOrder":0,"active":true,"tables":0}]';
const realSettings = '{"shopName":"المحل","prepMinutesKitchen":"15","prepMinutesDrinks":"10","wasteAllowancePct":"0","servicePct":"0","vatRegistered":"0","vatPct":"0","marginWholesalePct":"15","marginInstMonthlyPct":"5","instDefaultMonths":"6"}';

class _RealApi extends Api {
  _RealApi() : super('http://unused');
  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    if (p == '/settings') return jsonDecode(realSettings);
    if (p == '/dining/wifi') return {'ssid': 'MLLA', 'auth': 'WPA', 'hasPass': false, 'payload': null};
    if (p == '/dining/areas') return jsonDecode(realAreas);
    return null;
  }
}

void main() {
  testWidgets('REAL server shape renders the area rows', (t) async {
    t.view.physicalSize = const Size(1200, 3000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: RestaurantSettingsScreen(api: _RealApi())))));
    await t.pumpAndSettle();
    print('areas found: ${find.text('الصالة').evaluate().length}');
    expect(find.text('الصالة'), findsOneWidget);
    expect(find.byKey(const Key('tables-1')), findsOneWidget);
  });
}
