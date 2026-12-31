import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/restaurant_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// إعدادات المطعم: أوقات التجهيز، سماحية الهالك، الخدمة والضريبة، الواي فاي، وعدد الترابيزات.
class _FakeApi extends Api {
  _FakeApi() : super('http://unused');
  Map<String, dynamic>? savedSettings;
  Map<String, dynamic>? savedWifi;
  final List<Map<String, dynamic>> tableCounts = [];
  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    if (p == '/settings') {
      return {'prepMinutesKitchen': '15', 'prepMinutesDrinks': '10', 'wasteAllowancePct': '3',
        'servicePct': '0', 'vatRegistered': '1', 'vatPct': '14', 'shopName': 'المروه'};
    }
    if (p == '/dining/wifi') return {'ssid': 'Almarwa-Guest', 'auth': 'WPA', 'hasPass': true};
    if (p == '/dining/areas') {
      // الشكل الحقيقي من السيرفر: tables عدد مش قايمة
      return [
        {'id': 1, 'name': 'الصالة', 'tables': 3},
        {'id': 2, 'name': 'التراس', 'tables': 2},
      ];
    }
    return null;
  }
  @override
  Future<dynamic> put(String p, Object b) async {
    if (p == '/settings') savedSettings = Map<String, dynamic>.from(b as Map);
    return {'ok': true};
  }
  @override
  Future<dynamic> post(String p, [Object? b, Duration? timeout]) async {
    if (p == '/dining/wifi') savedWifi = Map<String, dynamic>.from(b as Map);
    if (p.startsWith('/dining/areas/') && p.endsWith('/tables-count')) {
      tableCounts.add({'path': p, 'body': b});
    }
    return {'ok': true};
  }
}

void main() {
  testWidgets('بتقرا الإعدادات الحالية وبتحفظ اللي اتغيّر', (t) async {
    final api = _FakeApi();
    // شاشة عالية عشان كل الأقسام تتبني في الاختبار
    t.view.physicalSize = const Size(1200, 3000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: RestaurantSettingsScreen(api: api)))));
    await t.pumpAndSettle();

    // القيم الحالية ظاهرة
    expect(find.text('15'), findsOneWidget); // وقت تجهيز المطبخ
    expect(find.text('14'), findsOneWidget); // الضريبة

    // تغيير وقت التجهيز والهالك
    await t.enterText(find.byKey(const Key('prepKitchen')), '20');
    await t.enterText(find.byKey(const Key('wastePct')), '5');

    // قسم الترابيزات تحت: بننزل له

    expect(find.text('الصالة'), findsOneWidget);
    expect(find.text('التراس'), findsOneWidget);
    await t.enterText(find.byKey(const Key('tables-1')), '8');


    await t.tap(find.byKey(const Key('saveRestaurantSettings')));
    await t.pumpAndSettle();

    expect(api.savedSettings?['prepMinutesKitchen'], '20');
    expect(api.savedSettings?['wasteAllowancePct'], '5');
    expect(api.savedSettings?['vatRegistered'], '1');
    expect(api.tableCounts.any((c) => c['path'] == '/dining/areas/1/tables-count'), isTrue);
  });

  testWidgets('رقم غلط مايتحفظش وبيقول السبب', (t) async {
    final api = _FakeApi();
    t.view.physicalSize = const Size(1200, 3000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: RestaurantSettingsScreen(api: api)))));
    await t.pumpAndSettle();
    await t.enterText(find.byKey(const Key('prepKitchen')), '0'); // أقل من دقيقة
    await t.tap(find.byKey(const Key('saveRestaurantSettings')));
    await t.pumpAndSettle();
    expect(api.savedSettings, isNull);
    expect(find.textContaining('رقم غير صحيح'), findsOneWidget);
  });
}
