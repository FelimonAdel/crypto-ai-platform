# FELO Android • نسخة تجريبية خاصة على جهازك

لأندرويد مع Termux من https://f-droid.org/packages/com.termux/ . مش APK. بتشتغل من الموبايل مباشرة لو Binance بتسمح لحسابك ومكانك بالوصول. عند رفض 403 أو 451 توقّف وراجع دعم Binance. ما تغيّرش قيود الموقع أو الـIP.

من Termux شغّل الأمر ده بعد مراجعة الكود. بيثبت بايثون وينزّل البرنامج ويتحقق من بصمته قبل التشغيل.

~~~sh
cd "$HOME" && pkg install -y python curl && curl -fsS https://raw.githubusercontent.com/FelimonAdel/crypto-ai-platform/main/android/felo.pyz -o felo.pyz && echo '97606c0606b479654c5a67d97fb4c374b2ad26566d5ee421e1c687b131f72fa1  felo.pyz' | sha256sum -c - && python -I felo.pyz
~~~

بعد نجاح فحص الوقت العام فقط، اكتب داخل Termux مفتاح HMAC جديد مخصص للقراءة Enable Reading فقط ثم السر. الإدخال مخفي. ما تستخدمش مفتاح اتكشف، وما تدخلش بياناتك في المتصفح أو الشات. راجع قيود IP وسياسة الحساب في Binance. مفيش تغيير تلقائي في الصلاحيات. المفاتيح في ذاكرة العملية فقط، والطلبات الخارجية للقراءة عبر HTTPS إلى api.binance.com. المتصفح بيفتح على عنوان HTTP محلي 127.0.0.1 بمنفذ عشوائي على نفس الجهاز. لو ما فتحش، استخدم العنوان الظاهر في Termux فقط. لا تشارك العنوان أو الرمز. المتصفح بيستقبل الرصيد بعد إدخال رمز FELO المؤقت فقط. ما تستخدمش جهاز مش موثوق فيه.

افتح الإعدادات، اكتب رمز FELO المكوّن من ٨ أرقام خلال خمس دقايق ثم ربط القراءة، وبعدها افتح فلوسي. سيب Termux شغّال. المزامنة كل ٣٠ ثانية تقريبًا في المقدمة. راجع آخر تحديث، وراجع الرصيد من تطبيق Binance. تكلفة الشراء تقديرية عند تطابق العينة فقط، حتى ١٠٠٠ تنفيذ لآخر عمليات كل زوج USDC لأول ٥ أرصدة غير USDC. بعض الأصول بدون زوج أو تاريخ كامل. أبحاث GitHub الدورية غير مضمنة. استخدم الدفتر اليدوي الدائم في نسختك الأصلية فقط لأن العنوان المحلي بيتغير.

لإنهاء الجلسة اضغط افصل وامسح الجلسة واقفل التبويب، أو Ctrl+C في Termux. الجلسة ساعة كحد أقصى. إعادة تحميل الصفحة تحتاج تشغيل جديد. المرة الجاية شغّل python -I ~/felo.pyz . أندرويد ممكن يوقف العملية في الخلفية. مفيش مراقبة مستمرة أو تنفيذ صفقات.

## Build & QA

From repository root after installing frontend dependencies run python android/build.py then python android/check.py with Python Playwright and Chromium on PATH. The archive embeds the app assets, shared validation and accounting code. Recheck the archive checksum after any build. The tests use simulated responses and a mobile viewport. They do not prove Android device compatibility or live account access.
