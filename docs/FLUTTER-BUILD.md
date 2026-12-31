# بناء تطبيق Flutter في بيئة التطوير (بدون SDK جاهز)

البيئة ما بتجيش ومعاها Flutter. الخطوات دي اتجرّبت وطلعت build شغّال (`✓ Built build/web` في ~٤٠ ثانية بعد أول مرة).

## ١) نزّل الـSDK
```bash
cd /workspace
curl -sSL -o /tmp/f.tar.xz https://storage.googleapis.com/flutter_infra_release/releases/stable/linux/flutter_linux_3.50.4-stable.tar.xz
```

## ٢) فك الضغط على مراحل (كل أمر في البيئة محدود بـ١٢٠ ثانية)
```bash
# كل مرة ممكنة تنتهي بالكود ١٢٤ — عادي، الملفات بتتكتب
tar --use-compress-program='xz -T0 -d' -xf /tmp/f.tar.xz -C /workspace flutter/bin flutter/packages
tar --use-compress-program='xz -T0 -d' -xf /tmp/f.tar.xz -C /workspace flutter/packages/flutter_tools
tar --use-compress-program='xz -T0 -d' -xf /tmp/f.tar.xz -C /workspace flutter/packages/integration_test flutter/packages/flutter_web_plugins flutter/packages/flutter_localizations
tar --use-compress-program='xz -T0 -d' -xf /tmp/f.tar.xz -C /workspace flutter/packages/flutter_test flutter/packages/flutter_goldens flutter/packages/flutter_driver
tar --use-compress-program='xz -T0 -d' -xf /tmp/f.tar.xz -C /workspace flutter/packages/fuchsia_remote_debug_protocol
```

## ٣) لازم git repo (أداة Flutter بتحسب النسخة منه)
```bash
cd /workspace/flutter
git init -q; git config user.email i@local; git config user.name i
git commit -q --allow-empty -m init; git tag -f 3.50.4
echo 9cd60c2018612c4602571f959abc20236181c996 > bin/internal/engine.version
git add -f bin/internal/engine.version && git commit -q -m "engine version"
```
من غير الخطوة دي الأداة بتدوّر على محرّك `e69de29b` (الـblob الفاضي) وبتفشل بـ404.

## ٤) غلّف الأمر
```bash
printf '#!/bin/sh\nexec /workspace/flutter/bin/cache/dart-sdk/bin/dart /workspace/flutter/bin/cache/flutter_tools.snapshot "$@"\n' > /workspace/bin/flutter
chmod +x /workspace/bin/flutter
export PATH=/workspace/bin:$PATH
```

## ٥) جهّز وابني
```bash
cd /workspace/cofee/app
flutter pub get
flutter build web --release --no-wasm-dry-run   # بدون الفلاج ده البناء بيعدّي الـ١٢٠ ثانية
```
المخرج: `app/build/web/` — بيتقدّم من أي سيرفر ملفات ثابت.

## ملاحظة على الصور
Flutter web بيرسم على canvas، فمش سهل نملّي حقول ونسجّل دخول بأداة تصوير. صور شاشات Flutter محتاجة إمّا تشغيل على جهاز/محاكي، أو استخدام شجرة الـsemantics في المتصفح.
