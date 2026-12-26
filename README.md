# FELO CRYPTO INTELLIGENCE

[المنصة](https://felimonadel.github.io/crypto-ai-platform/) · [المصادر والتكلفة](SOURCES.md) · [الاختبارات والحدود](VALIDATION.md) · [سجل النشر](https://github.com/FelimonAdel/crypto-ai-platform/actions)

نسخة 26 ديسمبر 2026. المنصة أداة مساعدة شخصية لتحليل Binance Spot. لا تضع أوامر ولا تتطلب مفاتيح تداول. قد تخسر أكثر من الخسارة المحسوبة عند الوقف. لا توجد نسبة ربح مضمونة.

## رادار الدقيقة

افتح قراري الآن. الأسعار بتوصل من Binance مباشرة. الرادار بيطلب آخر ٦١ شمعة دقيقة مقفولة لكل زوج مؤهل أثناء ظهور الصفحة. بيستبعد القفزات المتأخرة وبيفحص الحجم وضغط الشراء وفرق السعر والسيولة. ممكن يفضل فاضي. لو عندك مركز مفتوح، بيقارن الحركة بأكبر مركز في دفتر USDT بعد تقدير تكلفة التغيير. تنبيه تراجع المكسب محتاج قمة بعد الشراء في آخر ربع ساعة، وتراجع واضح، وضغط بيع.

العملة الظاهرة للمراقبة بتوصف حركة حصلت بالفعل. القرار الرئيسي هو المصدر الوحيد للشراء أو التحويل. مدة توقعه يوم وبيتراجع مع تغيّر البيانات. الرادار ما يقدرش يتنبأ بالقمة ولا يعوّض خسارة مضمونة. نتائج المتابعة المحلية بتظهر في عقل الذكاء الاصطناعي. كل دقيقة لها أول إشارة مسجلة فقط. تسجيل النتيجة محتاج سعر الإغلاق المحدد بعد ١٥ دقيقة من بداية الدقيقة التالية. غياب الإغلاق بيظهر صراحة.

## إشعارات تليجرام

1. افتح [البوت الخاص](https://t.me/feloza_signals_bot) واضغط Start. لو اتشارك التوكن قبل كده، الغه من [BotFather](https://t.me/BotFather) وولّد واحد جديد. ما تلصقش أي توكن في الشات أو في الموقع.
2. من [Repository secrets](https://github.com/FelimonAdel/crypto-ai-platform/settings/secrets/actions) ضيف TELEGRAM_BOT_TOKEN وTELEGRAM_CHAT_ID بشكل منفصل. التاني رقم الشات الشخصي الموجب. لو الرقم مش معروف، استخدم اسم المستخدم الشخصي مؤقتًا مع @ وابعت /id للبوت من الخاص. شغّل [اختبار الربط](https://github.com/FelimonAdel/crypto-ai-platform/actions/workflows/telegram-check.yml) خلال ساعتين، ثم بدّل اسم المستخدم بالرقم اللي بيرجعلك. المساعدة دي بتحتاج بوت مخصص بدون webhook.
3. راجع [الاختبار والتشغيل السحابي](https://github.com/FelimonAdel/crypto-ai-platform/actions/workflows/rapid-alerts.yml). كلمة accepted تعني إن تليجرام رجّع إيصال للمحادثة الخاصة. نجاح مهمة من غير أسرار ممكن يعني تشغيل فحص سوق بس. إعادة فحص سحابي كل ٥ دقايق حسب توفر GitHub. التنبيه عند التغيير وملخص بعد ساعتين من الهدوء. حذف الكاش ممكن يكرر آخر تنبيه.
4. افتراضيًا التنبيهات عامة. لتخصيصها اختياريًا، من الإعدادات انسخ لقطة تنبيهات المحفظة واحفظها كسر FELO_ALERT_WALLET. بتنقل أرصدة وتكلفة ومراكز وحدود مخاطر لبيئة GitHub. استخدمها بس لو بتثق في كل اللي يقدروا يعدّلوا سير العمل. اللقطة لحد ٧ مراكز يدوية في USDT فقط. بتبطل بعد ٢٤ ساعة، ولازم تتحدّث يدويًا بعد أي عملية أو تغيير في الإعدادات. خسارة قمة المحفظة أثناء غيابك أو اختلاف أوقات الفحص ممكن يغيّر النتيجة. القرار الحي في التطبيق له الأولوية. ما تستخدمش رسالة قديمة للتنفيذ.
5. لو عايز الفحص كل دقيقة والتطبيق مقفول، شغّل على كمبيوتر شغال باستمرار من مجلد frontend بعد npm ci، مع الأسرار في بيئة التشغيل المحلية فقط. اختياريًا استخدم مسار ملف اللقطة الخاصة في FELO_LOCAL_PROFILE. اختار تشغيل محلي أو سحابي لتفادي التكرار.

~~~sh
npm run alerts:build
node node_modules/.cache/felo-alerts.mjs --watch
~~~

## أول استخدام

1. افتح **محفظتي** واختر دفتر التسعير. سجّل رأس المال الأصلي كإيداع مرة واحدة، شامل المبلغ اللي اشتريت بيه والعمولة. لو سجلت بيانات في نسخة سابقة راجع الرصيد المرحّل الأول.
2. اختار **شراء** وسجّل الزوج وسعر التنفيذ والكمية أو المبلغ قبل الرسوم وتاريخ التنفيذ والعمولة بعملة التسعير. في البيع اكتب عدد الوحدات اللي بعتها فعلًا. التحويل يسجّل بيع وشراء من صافي الحصيلة في نفس الدفتر.
3. راجع **الإعدادات**. افتراض تكلفة الجانب الواحد 0.1% عمولة و0.05% انزلاق. عدّلها حسب حسابك. حجم المركز الافتراضي حتى 25% والمخاطرة المخططة للصفقة 0.5% وحد خسارة المركز 6% والتراجع المرصود 10%. دي إعدادات احترازية قابلة للتعديل.
4. افتح **قراري الآن**. لو السعر غايب هتظهر شرطة. لو النموذج ضعيف أو البيانات قديمة هتشوف سبب الانتظار. شاشة السوق والبحث والرسوم مستقلة عن اختيار العملة للقرار. النجمة للمتابعة فقط.
5. راجع **عقل الذكاء الاصطناعي** لمعرفة النتائج الفعلية. الصفحة بتفصل دقة الاتجاه عن ربح الصفقات. المساعد يطابق أسئلة محددة بإجابات من السجل والقرار. فيه [نموذج لغة محلي اختياري](LOCAL_MODEL.md) لفهم الأسئلة على الكمبيوتر.
6. فعّل إشعارات المتصفح لو حابب. إشعارات المتصفح تحتاج التطبيق مفتوحًا وفعالًا. للتثبيت استخدم قائمة المتصفح وإضافة للشاشة الرئيسية عند دعمها.

المحفظة اليدوية على نفس المتصفح ونفس النطاق فقط. لا تشارك الجهاز أو نسخة JSON المالية. نسخة الإعدادات تسترجع الدفتر اليدوي فقط. بيانات الإصدار الأقدم تظل بمفاتيحها الأصلية، وترحّل المراكز وصافي الإيداعات والربح المحقق والمراقبة عند البداية. راجع العمولات القديمة قبل الاعتماد عليها. المزامنة المحلية المؤقتة لا تستبدل الدفتر اليدوي. لا تضع أسرار Binance في الواجهة أو ملفات المشروع.

## Execution

Use Python 3.12 and Node 22.12+ from the repository root.

~~~sh
python -m venv .venv
. .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m backend.app.station
cd frontend
npm ci
npm test
npm run build
npm run preview
~~~

For the local periodic worker, run the following from the root after building. One process owns the SQLite writer. Never expose a credentialed bridge to a network.

~~~sh
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
~~~

Optional PC bridge only: run [the existing launcher](scripts/start_binance_sync.py) on your own computer with local environment variables. A key must pass the reading-only permissions check. Keep secrets in the process environment. Use a separate LOCAL_SYNC_TOKEN where supported. The account snapshot is blocked after 90 seconds or on unpriced, unknown, partial or locked balances. No personal account was accessed during release testing.

## Architecture and recovery

- [Data feed](frontend/src/station/feed.ts) builds the active Spot list from exchangeInfo, merges newest valid exchange timestamps from combined miniTicker and REST, syncs clock and polls depth and aggregate trades for a bounded set. API/data responses bypass the PWA cache. Chart timestamps refer to closed candles. The line can append the current quote.
- [Personal state](frontend/src/station/store.ts) computes one [decision](frontend/src/station/engine.ts) for all six views. React consumes the same price dictionary and ledger. Each evaluation checks quotes, wallet, research timestamp, liquidity, news and risk again. WAIT can supersede an action immediately. IDs bind market times, wallet revision and risk settings. Decision entries use IndexedDB add. Local device owners can still clear or edit browser storage.
- [Ledger](frontend/src/station/ledger.ts) uses decimal arithmetic and average cost. Valuation uses current marks. P&L deducts estimated exit charges. No exchange rate is assumed across ledgers. Cash and invested balances outside USDT block consolidated actions. Other quotes can still be tracked manually.
- [Research worker](backend/app/station.py) stores public model parameters as JSON in SQLite. Calls and outcomes use separate tables with update and delete guards. Chronological training and calibration precede validation. The first version is a research baseline. Later candidates need lower Brier and acceptable calibration. A candidate can be retained for study and still be blocked from decisions. After 100 settled observations per version, poor forward Brier or calibration also blocks eligibility.
- [Pages workflow](.github/workflows/deploy-pages.yml) runs on main pushes and requests two refreshes hourly. Jobs may run late or be skipped. The Pages job never gets a portfolio. A separate read-only Telegram workflow has its own secret scope and stores only an event fingerprint and timestamp in its cache. The public spot-memory branch stores the separate research database with fast-forward history. Monitor branch and SQLite sizes before long-term use. The earlier ai-state branch stays untouched. Public macro observations use an allowlisted SQLite cache. The older Python notifier is not scheduled alongside the shared TypeScript runner.
- With the worker stopped, check out a trusted spot-memory revision into a separate directory. Run python backend/scripts/checkpoint.py unpack DIRECTORY data/journal.sqlite with a fresh destination. The importer supports the original SQLite file and verifies subsequent 24 MiB chunks before restoring. Verify SQLite integrity before restarting. To roll back a model, run python -m backend.app.station --rollback N with a selected training id, then run a fresh cycle. Rollback appends a row, preserving earlier outcomes. A subsequent challenger must pass validation. For a UI regression revert the release commit through Git.
- Older documents, edge scorers, OR studies and archived UI components describe the previous build. This README, SOURCES and VALIDATION describe the current release. The active app imports the station path and never takes advice from old ai-snapshot.json or the legacy Telegram advisor. Legacy research is isolated, requires separate optional dependencies and is outside this release's guarantees.
