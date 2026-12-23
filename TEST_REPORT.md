# TEST_REPORT.md — FELO CRYPTO INTELLIGENCE

تاريخ التنفيذ: **2026-12-23**

## 1. ملخص الاختبارات المنفّذة فعلياً

| الاختبار | الأداة / السكربت | النتيجة | التفاصيل الفعلية |
|---|---|---|---|
| **Backend Unit & Stress Tests** | `backend/scripts/phase2_unit_tests.py` | ✅ PASS | منع Look-Ahead Bias (ذيل `5x` لم يتسرب)، صدمة BTC ← `NO TRADE`، بيانات قديمة ← `NO TRADE`، انجراف موديل ← `NO TRADE`، فخ سعري ← `AVOID`، عملة مملوكة محايدة ← `HOLD`، ديناميكية الأهداف بعد التكلفة (`R/R صافي 1.13` مرفوض، `1.33` تحت `+4%` مقبول) |
| **Backend Consistency, Decimal & Telegram Tests** | `backend/scripts/unified_consistency_tests.py` | ✅ PASS | `calc_spot_pnl(1000,100,110)` = `qty 10, fee 3.0, netPnl 97.0 (9.7%)`؛ 7/7 سيناريوهات فحص اتساق (نظيف، هندسة مكسورة، زوج مكرر، لقطة قديمة، إشارة منتهية، انجراف، تعارض Advisor/OR)؛ تحقق من `Signal ID`, `v7`, `SNAP-999`, `Supersedes`, `Expires At`، ورسالة النبض الدورية (Heartbeat) وHTML escaping |
| **Python ↔ TypeScript Numerical Parity** | `frontend/parity_check.ts` | ✅ PASS | **25/25 مطابق** — فرق `0.0` في 24/25 مقياس (`ema20/50`, `bb_*`, `macd`, `stoch_*`, `ichimoku`, `volume_profile`, `avwap`, `cvd`, `structure`, `vol_regime`, `vwm`, `trap_guard`, `OR v4`) و`0.000029` في `rsi` |
| **Frontend SSOT Consistency, Decimal, Registry & Assistant Tests** | `frontend/consistency_test.ts` | ✅ PASS | تطابق `decimal.ts` التام مع Python؛ 20/20 فحص اتساق؛ كشف تجاوز الكاش والفيتو وانتهاء الصلاحية وتفعيل `SAFE MODE`؛ تحقق من `SUPERSEDED`؛ مطابقة إجابة `FELO AI` مع `primaryDecision`؛ واختبارات طزاجة أسعار Binance وتثبيت مرجع التوقع وإغلاق الشموع |
| **ML Out-of-Sample Validation & Baselines** | `backend/scripts/phase2_validation.py` | ✅ EXECUTED | انظر [MODEL_VALIDATION.md](./MODEL_VALIDATION.md) — **النتيجة العلمية: غير مقبول للتداول الحقيقي حالياً** (`Cash 0.00%` تفوق على الاستراتيجيات النشطة بعد التكلفة `0.30% RT`) |
| **CI Deployment Gate** | `.github/workflows/deploy-pages.yml` | ✅ CONFIGURED | يشغّل جميع الاختبارات السابقة قبل السماح بالنشر إلى GitHub Pages |
| **Local Browser Visual Verification (Desktop & Mobile)** | معاينة محلية (`1280×800` و`390×844`) على `crypto-ai-v25` | ✅ PASS (محلي) | تم التحقق بصرياً من `#/health` (موبايل: شبكة 2×2 بلا قص وتراص عمودي للوحدات)، `#/market` (موبايل: التفاف شرائح الفلترة الـ7 بلا قص)، `#/` (ديسكتوب: عرض `0.00 USDT 0.00%`)، `#/coin/BTCUSDT` (إزالة رابط التحليل الذاتي)، و`#/paper` (تحديث نص `OR v4 ديناميكي`) مع `0` أخطاء Console |

## 2. حدود صريحة
- نجاح الاختبارات البرمجية **لا يثبت الربحية المالية**؛ المرجع المالي الوحيد هو الأداء الصافي خارج العينة وبعد التكاليف (`MODEL_VALIDATION.md` والتداول الورقي).
