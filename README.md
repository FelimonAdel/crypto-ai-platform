# FELO CRYPTO INTELLIGENCE

**متابعة شخصية لـ Binance Spot** · [افتح المنصة](https://felimonadel.github.io/crypto-ai-platform/) · [ابدأ من هنا](USER_GUIDE_AR.md) · [تقرير التسليم](DELIVERY.md)

المنصة بتحسب قيمة دفتر واحد بعملة تسعير واحدة، وبتوضح القرار ومصدره ومخاطره. محرك القرار يقدر يمتنع عن ترشيح أي عملة. كل تنفيذ بيحصل بإيدك خارج التطبيق. مفيش أرباح مضمونة.

| عايز تعمل إيه؟ | اقرأ |
|---|---|
| تتابع فلوسك وتسترجع نسخة | [دليل فيلو](USER_GUIDE_AR.md) |
| تربط قراءة الحساب على الكمبيوتر | [الربط المحلي](API_SETUP.md) و[الأمان](SECURITY.md) |
| تعرف ليه الترشيح اتوقف | [المخاطر](RISK_MANAGEMENT.md) و[النماذج](AI_MODELS.md) |
| تعرف مين نشر الرأي وإمتى | [المصادر](SOURCES.md) |
| تراجع التنفيذ والنتائج | [البنية](ARCHITECTURE.md) و[الفحص](SYSTEM_DOCS.md) و[الاختبارات](TEST_REPORT.md) |
| تشغّل أو ترجع إصدار | [التشغيل والنشر](DEPLOYMENT.md) و[التغييرات](CHANGELOG.md) |

## حدود النسخة

- صفحة GitHub Pages عامة. الدفتر اليدوي على جهازك. **ممنوع كتابة مفاتيح Binance في الموقع أو GitHub أو المحادثة.**
- خدمة الحساب اختيارية ومؤقتة على نفس الكمبيوتر باستخدام HTTPS. مفيش استضافة خاصة أو مراقبة شخصية شغّالة ٢٤ ساعة.
- إتاحة الزوج في حسابك بتحتاج تأكيد منك. القرار الشخصي يومي، بأزواج USDC أو EUR المؤهلة. السوق يعرض نطاق أوسع، وUSDT مرجع بحثي.
- المساعد بيرد من بيانات موجودة بقواعد محددة. النماذج الإحصائية للبحث، ومصنّف نبرة العناوين اختياري على جهازك. مفيش ربط باشتراك ChatGPT.
- المشروع تجريبي لدعم القرار. عدم ظهور نتيجة أو ظهور شرطة معناه إن البيانات ناقصة أو غير مؤهّلة.

## Local market UI

Use Node 22 and Python 3.12. Run from the repository root in an isolated Python environment.

~~~sh
python -m pip install -r backend/requirements.txt
python -m backend.app.station
cd frontend
npm ci
npm test
npm run dev
~~~

The research job uses public endpoints only. For the private edition follow [API_SETUP.md](API_SETUP.md) instead of the development server.
