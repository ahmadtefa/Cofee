import 'package:almarwa_lite/kitchen_alerts.dart';
import 'package:flutter_test/flutter_test.dart';

/// تنبيه المطبخ: صوت للجديد، صوت مختلف للمتأخر، تكرار كل ٣٠ ثانية، ووقف لما يتفتح.
void main() {
  test('طلب جديد بيضرب صوت مرة واحدة، والطلب المتأخر صوته نوع تاني', () {
    var now = DateTime(2026, 12, 31, 10, 0);
    final a = KitchenAlerts(clock: () => now);
    // أول تحميل للشاشة: التذاكر الموجودة مش «جديدة» (الشاشة بتنادي markSeen)
    a.markSeen([1]);
    now = now.add(const Duration(seconds: 2));
    expect(a.review(ids: [1], lateIds: []), AlertKind.none);
    // تذكرة جديدة وصلت
    now = now.add(const Duration(seconds: 3));
    expect(a.review(ids: [1, 2], lateIds: []), AlertKind.newOrder);
    // نفس التذاكر بعد شوية: مفيش صوت جديد
    now = now.add(const Duration(seconds: 3));
    expect(a.review(ids: [1, 2], lateIds: []), AlertKind.none);
    // التذكرة عدّت وقتها: صوت مختلف
    now = now.add(const Duration(seconds: 2));
    expect(a.review(ids: [1, 2], lateIds: [2]), AlertKind.late);
  });

  test('المتأخر بيتكرر كل ٣٠ ثانية لحد ما الكاشيير يفتح، وبعدها وقف فوري', () {
    var now = DateTime(2026, 12, 31, 10, 0);
    final a = KitchenAlerts(clock: () => now);
    a.markSeen([7]);
    expect(a.review(ids: [7], lateIds: [7]), AlertKind.late);
    // بعد ١٠ ثواني: ما يكررش
    now = now.add(const Duration(seconds: 10));
    expect(a.review(ids: [7], lateIds: [7]), AlertKind.none);
    // بعد ٣٠ ثانية من آخر صوت: يكرر
    now = now.add(const Duration(seconds: 21));
    expect(a.review(ids: [7], lateIds: [7]), AlertKind.late);
    // الكاشيير فتحها
    a.acknowledge([7]);
    expect(a.pending(ids: [7]), isFalse);
    now = now.add(const Duration(minutes: 3));
    expect(a.review(ids: [7], lateIds: [7]), AlertKind.none);
  });

  test('الكتم بيسكت الصوت بس، والتنبيه البصري بيفضل شغال', () {
    var now = DateTime(2026, 12, 31, 10, 0);
    final a = KitchenAlerts(clock: () => now);
    a.markSeen([9]);
    a.muted = true;
    // المنطق بيرجّع النوع، والشاشة هي اللي بتسكت لو muted — والتنبيه البصري بيفضل ظاهر
    expect(a.pending(ids: [9]), isTrue);
    expect(a.review(ids: [9], lateIds: [9]), AlertKind.late);
  });

  test('تذكرة جديدة أهم من المتأخرة: صوت الجديد هو اللي يضرب', () {
    var now = DateTime(2026, 12, 31, 10, 0);
    final a = KitchenAlerts(clock: () => now);
    a.markSeen([1]);
    expect(a.review(ids: [1, 2], lateIds: [1]), AlertKind.newOrder);
  });
}
