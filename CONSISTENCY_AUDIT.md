> Historical reference only. For the 27 December 2026 release use [the active system](SYSTEM_DOCS.md), [security](SECURITY.md) and [private setup](API_SETUP.md). Do not use any earlier credential instructions.

# CONSISTENCY_AUDIT.md — FELO CRYPTO INTELLIGENCE

تاريخ المراجعة: **2026-12-23**

## 1. مصادر التناقضات المكتشفة في النظام السابق

| # | المصدر | التناقض السابق | الحل المركزي المنفّذ |
|---|---|---|---|
| 1 | `usePortfolio()` و`useRiskSettings()` | كل صفحة كانت تُنشئ نسخة State معزولة؛ تعديل الميزانية أو الصفقة لا يُعيد تقييم الشاشة الرئيسية ولا يتزامن بين التبويبات | تحويلهما إلى أغلفة رقيقة تقرأ حصراً من **`CentralBrainProvider`** + مزامنة `storage` و`BroadcastChannel` |
| 2 | `Portfolio.tsx` | كان يحسب `totalPnl` و`cashUsd` و`currentValue` بمعادلة مستقلة تختلف عن `Felo.tsx` | ربط `Portfolio.tsx` مباشرةً بـ `brainSummary` المحسوب بـ `calcSpotPnl` (Decimal) |
| 3 | `Market` / `Felo` / `Portfolio` | عدم وجود `Signal ID` أو `Decision Version` أو إلغاء تلقائي للإشارات المنتهية | إنشاء `decisionRegistry.ts` مع `SIG-{BASE}-V{N}-{SNAP}` و`SUPERSEDED` و`EXPIRED` |
| 4 | أسعار العملات والعملات المستقرة | افتراض `USDC == 1.00` دائماً، وعدم فحص التوقيت المتسلسل لرسائل WS | إضافة `USDCUSDT` peg حي من Binance + مخزن `prices` مركزي يرفض الرسائل الأقدم (`exchangeTs`) |
| 5 | `Risk Engine` | لم تكن هناك بوابة تمنع اقتراح شراء أكبر من السيولة المتاحة أو تتجاوز سقف التعرض أو تسمح ببيع مركز غير مملوك | تفعيل **بوابة Risk Engine غير قابلة للتجاوز** + التحقق عبر **`consistencyValidator.ts`** (20 قاعدة) |
| 6 | تنبيهات Telegram | لم تكن تحمل `Signal ID` أو `Decision Version` أو إشعار إلغاء التوصية السابقة | تحديث `notifier.py` و`export_snapshot.py` لإرسال المعرف والإصدار وتاريخ الانتهاء و`⛔ يلغي التوصية السابقة` |
| 7 | غياب منع النشر عند فشل الاختبارات | كان GitHub Actions يبني وينشر مباشرةً بدون تشغيل اختبارات الاتساق أو التطابق | إضافة **CI Gate** في `deploy-pages.yml` يمنع النشر عند فشل أي اختبار |

## 2. الـ 20 قاعدة في `Global Consistency Validator`
1. سلامة وإيجابية الأسعار المركزية (Critical)
2. سعر واحد معتمد لكل زوج تداول (Critical)
3. عدم وجود سيولة أو رأس مال سالب (Critical)
4. تطابق مجموع المراكز مع المستثمر (Critical)
5. صحة حسابات الأرباح والخسائر والكميات (Decimal) (Critical)
6. قرار نهائي واحد لكل عملة وفترة (Critical)
7. تطابق القرار الرئيسي مع السجل المركزي (Critical)
8. تطابق سعر القرار مع المخزن المركزي (<5%)
9. منطقية `SL < السعر < TP1 <= TP2 <= TP3` (Critical)
10. عدم وجود رسوم سالبة (Critical)
11. منع اقتراح شراء أكبر من السيولة المتاحة (Critical)
12. منع توصية بيع مركز غير مملوك Spot (Critical)
13. عدم تجاوز رفض محرك إدارة المخاطر (Critical)
14. الالتزام بحد التعرض الأقصى للعملة (Critical)
15. عدم استمرار عرض توصية منتهية كنشطة (Critical)
16. تطابق إصدار المحفظة (`portfolioVersion`)
17. تطابق إصدار إعدادات المخاطر (`riskConfigVersion`)
18. حداثة بيانات التحليل السحابي (<2س)
19. حالة الاتصال المباشر بـ Binance WS
20. حارس انجراف نموذج الذكاء الاصطناعي (Critical)

عند فشل أي قاعدة **حرجة (`Critical`)**: يتم منع القرار الشرائي وتفعيل **`SAFE MODE`** فوراً دون إخفاء العداد أو تصفيره.
