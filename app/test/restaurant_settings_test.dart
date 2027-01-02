import 'dart:convert';
import 'dart:io';

import 'package:almarwa_lite/api.dart';
import 'package:almarwa_lite/screens/restaurant_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// إعدادات المطعم: أوقات التجهيز، سماحية الهالك، الخدمة والضريبة، الواي فاي، وعدد الترابيزات لكل قسم.
///
/// الردود اللي التست بيشتغل عليها **مش مكتوبة بإيد**: بتتقرا من `test/fixtures/*.json` اللي
/// بيولّدها `backend/tools/capture-contract.mjs` من السيرفر الحقيقي (بيشغّله، بيزرع محل مطعم
/// بالقائمة الجاهزة، وبيقرا نفس المسارات اللي الشاشة بتقرا منها). والـCI بيشغّل نفس السكريبت
/// بـ--check، فأي اختلاف في شكل الرد بينجح كفشل قبل ما يوصل لجهاز حد.
/// (ده اللي منع تكرار عيب «القسم بيطلع فاضي»: التست القديم كان بيخترع شكل الرد.)
dynamic fixture(String name) => jsonDecode(File('test/fixtures/$name.json').readAsStringSync());

class _RealApi extends Api {
  _RealApi({this.areas, this.settings}) : super('http://unused');
  /// لو اتبعتت، بتتحل مكان رد /dining/areas الحقيقي (للحالات اللي مش في السيرفر زي الرد الفاضي).
  final dynamic areas;
  final Map<String, dynamic>? settings;
  Map<String, dynamic>? savedSettings;
  Map<String, dynamic>? savedWifi;
  final List<Map<String, dynamic>> tableCounts = [];

  @override
  Future<dynamic> get(String p, {Duration? timeout}) async {
    if (p == '/settings') return settings ?? fixture('settings');
    if (p == '/dining/wifi') return fixture('dining-wifi');
    if (p == '/dining/areas') return areas ?? fixture('dining-areas');
    throw ApiError('مسار مش متوقع في التست: $p', 404);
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

Future<_RealApi> pump(WidgetTester t, {dynamic areas, Map<String, dynamic>? settings}) async {
  final api = _RealApi(areas: areas, settings: settings);
  t.view.physicalSize = const Size(1200, 3200);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(MaterialApp(home: Directionality(textDirection: TextDirection.rtl, child: Scaffold(body: RestaurantSettingsScreen(api: api)))));
  await t.pumpAndSettle();
  return api;
}

void main() {
  testWidgets('بتقرا الإعدادات الحقيقية وبتحفظ اللي اتغيّر', (t) async {
    final api = await pump(t);

    // القيم الحقيقية من رد السيرفر
    expect(find.text('15'), findsOneWidget); // وقت تجهيز المطبخ
    expect(find.text('10'), findsOneWidget); // وقت تجهيز المشروبات

    await t.enterText(find.byKey(const Key('prepKitchen')), '20');
    await t.enterText(find.byKey(const Key('wastePct')), '5');
    await t.enterText(find.byKey(const Key('wastePctBar')), '2');
    await t.tap(find.byKey(const Key('saveRestaurantSettings')));
    await t.pumpAndSettle();

    expect(api.savedSettings?['prepMinutesKitchen'], '20');
    // نسبة هالك منفصلة لكل محطة: المطبخ غير البار
    expect(api.savedSettings?['wastePctKitchen'], '5');
    expect(api.savedSettings?['wastePctBar'], '2');
  });

  testWidgets('عدد الترابيزات لكل قسم بيظهر بكل أقسام السيرفر وأرقامها', (t) async {
    final api = await pump(t);
    final areas = (fixture('dining-areas') as List).cast<Map<String, dynamic>>();

    // ده العيب اللي أحمد لقاه: القسم كان بيطلع فاضي. الأقسام بتيجي من رد السيرفر الحقيقي،
    // وكل قسم لازم يكون له صف وخانة رقم فيها عدد ترابيزاته.
    expect(areas.length, 3, reason: 'السيرفر بيرجّع ٣ أقسام في محل التست');
    for (final a in areas) {
      expect(find.text('${a['name']}'), findsOneWidget, reason: 'قسم ${a['name']} مالوش صف');
      final field = find.byKey(Key('tables-${a['id']}'));
      expect(field, findsOneWidget, reason: 'قسم ${a['name']} مالوش خانة رقم');
      expect(t.widget<TextField>(field).controller?.text, '${a['tables']}');
    }

    // الحفظ بيبعت عدد كل قسم للسيرفر بالمسار اللي السيرفر بيسمعه فعلًا
    await t.enterText(find.byKey(Key('tables-${areas[0]['id']}')), '14');
    await t.tap(find.byKey(const Key('saveRestaurantSettings')));
    await t.pumpAndSettle();
    expect(api.tableCounts.any((c) => c['path'] == '/dining/areas/${areas[0]['id']}/tables-count'), isTrue);
  });

  testWidgets('مفيش أقسام: بيقول السبب وبيورّي زرار تحديث بدل صندوق فاضي', (t) async {
    await pump(t, areas: const []);
    expect(find.textContaining('مفيش أقسام في المكان ده لسه'), findsOneWidget);
    expect(find.byKey(const Key('reloadAreas')), findsOneWidget);
  });

  testWidgets('لو الرد ملفوف في مفتاح areas لسه بيعرض الأقسام', (t) async {
    await pump(t, areas: {'areas': fixture('dining-areas')});
    for (final a in (fixture('dining-areas') as List).cast<Map<String, dynamic>>()) {
      expect(find.byKey(Key('tables-${a['id']}')), findsOneWidget);
    }
  });

  testWidgets('رقم غلط مايتحفظش وبيقول السبب', (t) async {
    final api = await pump(t);
    await t.enterText(find.byKey(const Key('prepKitchen')), '0');
    await t.tap(find.byKey(const Key('saveRestaurantSettings')));
    await t.pumpAndSettle();
    expect(find.textContaining('فيه رقم غير صحيح'), findsOneWidget);
    expect(api.savedSettings, isNull);
  });
}
