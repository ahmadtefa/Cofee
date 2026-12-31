/// تنبيه صوتي لشاشة المطبخ والبار.
///
/// المنطق هنا منفصل عن الصوت نفسه عشان يتختبر: الشاشة بتبعت التذاكر اللي على الشاشة بعد كل تحديث،
/// والكلاس بيقول هل نضرب صوت، وأنهي نوع، وهل الوقت جه للتكرار.
///
/// القواعد (من طلب أحمد):
/// - صوت عند وصول طلب جديد.
/// - صوت مختلف للطلب المتأخر.
/// - تكرار كل ٣٠ ثانية لحد ما الكاشيير يفتحه (يعني يعمل acknowledge).
/// - وقف فوري لما يتفتح.
library;

/// نوع التنبيه المطلوب.
enum AlertKind {
  /// مفيش صوت.
  none,

  /// طلب جديد وصل.
  newOrder,

  /// طلب عدّى وقته المسموح.
  late,
}

class KitchenAlerts {
  KitchenAlerts({this.repeat = const Duration(seconds: 30), DateTime Function()? clock}) : _clock = clock ?? DateTime.now;

  /// كل قد إيه يتكرر صوت المتأخر لو لسه محدش فتح.
  final Duration repeat;
  final DateTime Function() _clock;

  /// كل تذكرة ظهرت على الشاشة قبل كده (مش جديدة).
  final Set<int> _seen = {};

  /// التذاكر اللي الكاشيير فتحها — مش بتنبه تاني.
  final Set<int> _acknowledged = {};

  /// التذاكر اللي اتنبه إنها متأخرة قبل كده (أول مرة بتضرب فورًا، وبعدها بالتكرار).
  final Set<int> _lateAnnounced = {};

  DateTime? _lastBeepAt;

  /// مكتوم؟ الشاشة بتعرض زرار «تشغيل الصوت» بدل ما تفضل ساكتة من غير ما حد يعرف.
  bool muted = false;

  AlertKind lastKind = AlertKind.none;

  bool isAcknowledged(int ticketId) => _acknowledged.contains(ticketId);

  /// الكاشيير فتح التذاكر دي: وقف فوري.
  void acknowledge(Iterable<int> ids) {
    _acknowledged.addAll(ids);
    _lastBeepAt = null;
    lastKind = AlertKind.none;
  }

  /// أول مرة نشوف التذاكر دي من غير ما نضرب صوت (مثلًا أول ما الشاشة تفتح): بنعلّمها «متشافة».
  void markSeen(Iterable<int> ids) => _seen.addAll(ids);

  /// فيه حاجة لسه محتاجة تنبيه (للشريط البصري)؟
  bool pending({required Iterable<int> ids}) => ids.any((id) => !_acknowledged.contains(id));

  /// [ids] كل التذاكر اللي على الشاشة، [lateIds] اللي عدّت وقتها.
  ///
  /// - تذكرة جديدة (أول مرة تظهر) = صوت «جديد» فورًا.
  /// - تذكرة متأخرة لسه ما اتفتحتش = صوت «متأخر» فورًا أول مرة، وبعدها يتكرر كل [repeat].
  AlertKind review({required Iterable<int> ids, required Iterable<int> lateIds}) {
    final all = ids.toList();
    final fresh = all.where((id) => !_seen.contains(id) && !_acknowledged.contains(id)).toList();
    _seen.addAll(all);
    if (fresh.isNotEmpty) {
      _lastBeepAt = _clock();
      lastKind = AlertKind.newOrder;
      return AlertKind.newOrder;
    }
    final late = lateIds.where((id) => !_acknowledged.contains(id)).toList();
    if (late.isEmpty) {
      lastKind = AlertKind.none;
      return AlertKind.none;
    }
    final now = _clock();
    // تذكرة اتأخرت لأول مرة: صوت فوري، مش مستني الـ٣٠ ثانية (التأخير خبر جديد)
    final firstTimeLate = late.where((id) => !_lateAnnounced.contains(id)).toList();
    if (firstTimeLate.isNotEmpty) {
      _lateAnnounced.addAll(firstTimeLate);
      _lastBeepAt = now;
      lastKind = AlertKind.late;
      return AlertKind.late;
    }
    final due = _lastBeepAt == null || now.difference(_lastBeepAt!) >= repeat;
    if (!due) return AlertKind.none;
    _lastBeepAt = now;
    lastKind = AlertKind.late;
    return AlertKind.late;
  }
}
