> Historical reference only. For the 27 December 2026 release use [the active system](SYSTEM_DOCS.md), [security](SECURITY.md) and [private setup](API_SETUP.md). Do not use any earlier credential instructions.

# ACCURACY_AUDIT.md — FELO CRYPTO INTELLIGENCE (Phase 2)

تاريخ المراجعة: **2026-12-23**  
النطاق: مراجعة سطر-بسطر لمحركات التحليل، المؤشرات، الذكاء الاصطناعي، بحوث العمليات (OR v4)، والتطابق الحسابي بين **Python** و**TypeScript** على بيانات حقيقية من **Binance Spot (`data-api.binance.vision`)**.

---

## 1. الأخطاء الفعلية المكتشفة وتم إصلاحها

| # | الملف | المشكلة المكتشفة | الأثر | الإصلاح المنفّذ |
|---|---|---|---|---|
| 1 | `backend/app/model.py` (`compare`) | شرط الترقية القديم `b["auc"] >= a["auc"] - 0.003` كان يسمح بنموذج **أضعف** باستبدال نموذج أقوى (تدهور تدريجي) | انجراف سلبي للذكاء الاصطناعي بمرور الوقت | ترقية صارمة تتطلب `AUC_challenger > AUC_champion + 0.001` **و** `Brier_challenger <= Brier_champion + 0.002` |
| 2 | `backend/app/model.py` (`evaluate_clf` / `predict_prob`) | عدم حساب **Brier Score** و**Log Loss** و**Model Drift Alert**، وإخراج احتمالات غير معايرة ومتطرفة (حتى 0.90+) | ثقة وهمية واحتمالات مضللة | إضافة `brier_score_loss`، `log_loss`، `drift_alert` (`auc < 0.505 or brier > 0.258`)، وتقليص بايزي (`0.5 + (raw - 0.5) * 0.72` محصور `[0.05, 0.95]`) |
| 3 | `backend/app/indicators.py` (`find_levels`) | استخدام `rolling(2*window+1, center=True)` قد يُدخل ذيل شمعة غير مؤكدة كمستوى دعم/مقاومة | خطر **Look-Ahead Bias** عند الحافة الحية | استبداله بحلقة **سببية صارمة** `range(window, len(d) - window)` لا تعتمد إلا على القمم/القيعان المؤكدة |
| 4 | `frontend/src/edge/indicators.ts` | اختلاف **Bollinger Bands** (`ddof=0` مقابل pandas `ddof=1`)، و`ema200` يبدأ عند `n>=80`، و`stoch_d` يستبدل `NaN` بـ `50` وهمية | عدم تطابق Python ↔ TypeScript وإشارات زائفة | مطابقة كاملة: `ddof=1`، و`min_periods` (`19/49/199`)، وحفظ `NaN` عبر `smaValid` |
| 5 | `backend/app/optimizer.py` & `frontend/src/edge/optimizer.ts` | شرط هدف ثابت **`+4%`** في OR v3 (يُقصي صفقات متزنة منخفضة التذبذب ولا يحمي من التذبذب المتطرف، بدون فصل جودة الإشارة عن احتمال النجاح) | قرارات غير متوازنة وغياب `AVOID` / `NO TRADE` | ترقية كاملة إلى **OR v4 QUANT ENGINE**: أهداف ديناميكية مبنية على ATR والسيولة والتكلفة (`0.30%` رسوم+انزلاق)، 6 حالات قرار (`BUY/SELL/HOLD/WAIT/AVOID/NO TRADE`)، وفصل 4 مقاييس مستقلة (`signal_quality_score`، `data_quality_score`، `risk_score`، `estimated_prob_success`) |
| 6 | غياب مؤشرات الهيكل والكمّ | نقص Ichimoku، Volume Profile، Anchored VWAP، CVD proxy، Market Structure السببي، Volatility Regime، Volume-Weighted Momentum، ومانع المطاردة/الفخ | ضعف تصفية الاختراقات الكاذبة والـ Pump & Dump | إنشاء `backend/app/quant_indicators.py` ومرآته الدقيقة `frontend/src/edge/quant.ts` ودمجهما في `experts.py` و`engine.ts` |

---

## 2. ملاحظات وعيوب متبقية موثّقة بشفافية (لم تُخفَ)

1. **`backend/app/analysis.py` (سطور 231–244):** علامات الـ Backtest التاريخية داخل صفحة العملة (`history_markers`) تُشغّل `model.predict(feats)` على آخر 500 شمعة من **ضمنها شموع قد تكون دخلت في تدريب الموديل الحالي (In-Sample)**. لا يجب اعتبار تلك العلامات وحدها إثباتاً مستقلًا — الاعتماد الإحصائي الحقيقي هو على **`MODEL_VALIDATION.md`** واختبارات **Out-of-Sample** ذات فجوة العزل (Purge Gap 24h).
2. **`backend/app/analysis.py` (تداخل المؤشرات):** المؤشرات `EMA200`, `EMA20/50`, `EMA50/200`, `ADX/DI`, `MACD`, `RSI`, `Stoch` مترابطة جزئياً في الأسواق العرضية، وقد تُضاعف وزن الاتجاه في `technical_analysis`؛ لذلك أضاف **OR v4** عتبة تناقض ديناميكية + عقوبة تذبذب + مؤشر مستقل لمانع الفخ والمطاردة.
3. **`backend/app/analysis.py` (وحدة `atr_pct`):** في `quick_analysis` (سطر 175) تُخزّن `atr_pct` كنسبة عشرية (`atr/close`) بينما في `full_analysis` (سطر 295) تُخزّن كنسبة مئوية (`* 100`). تمت مراعاة ذلك في الواجهة (`Felo.tsx` و`Portfolio.tsx`) وفي `experts.py`، ويفضل توحيدها مستقبلاً في Phase 3.
4. **`backend/app/indicators.py` (سطر 47):** `atr_s` المستخدم داخلياً لحساب `+DI/-DI` لا يمرّر `min_periods=14` بعكس `df["atr"]` (السطر 42)، لكن أثره يتلاشى تماماً بعد أول 50 شمعة.

---

## 3. نتائج اختبار التطابق الحسابي الفعلي (Python ↔ TypeScript)

تم التشغيل على نفس بيانات **199 شمعة `1h` حقيقية** من Binance لـ `BTCUSDT` (`backend/scripts/phase2_unit_tests.py` + `frontend/parity_check.ts` عبر `esbuild`):

| المقياس | Python | TypeScript | الفرق المطلق | الحالة |
|---|---:|---:|---:|---|
| `ema20` | `46564.613898` | `46564.613898` | `0.0` | ✅ مطابق |
| `ema50` | `46072.086717` | `46072.086717` | `0.0` | ✅ مطابق |
| `bb_mid` | `46277.7345` | `46277.7345` | `0.0` | ✅ مطابق |
| `bb_upper` | `48687.358879` | `48687.358879` | `0.0` | ✅ مطابق |
| `bb_lower` | `43868.110121` | `43868.110121` | `0.0` | ✅ مطابق |
| `rsi` | `56.747961` | `56.748013` | `0.000052` | ✅ مطابق |
| `macd` | `584.985294` | `584.985294` | `0.0` | ✅ مطابق |
| `stoch_k` | `49.556571` | `49.556571` | `0.0` | ✅ مطابق |
| `stoch_d` | `53.083746` | `53.083746` | `0.0` | ✅ مطابق |
| `ichimoku_pos` | `ABOVE_CLOUD` | `ABOVE_CLOUD` | — | ✅ مطابق |
| `vp_position` | `ABOVE_VA` | `ABOVE_VA` | — | ✅ مطابق |
| `vp_poc` | `45140.1375` | `45140.1375` | `0.0` | ✅ مطابق |
| `avwap` | `46350.702071` | `46350.702071` | `0.0` | ✅ مطابق |
| `cvd_bias` | `SELL_PRESSURE` | `SELL_PRESSURE` | — | ✅ مطابق |
| `structure` | `BULLISH_HH_HL` | `BULLISH_HH_HL` | — | ✅ مطابق |
| `vol_regime` | `EXTREME` | `EXTREME` | — | ✅ مطابق |
| `vwm` | `0.834` | `0.834` | `0.0` | ✅ مطابق |
| `trap_blocked` | `false` | `false` | — | ✅ مطابق |
| `OR v4 optimal_action` | `BUY` | `BUY` | — | ✅ مطابق |
| `OR v4 net_score` | `54.7` | `54.7` | `0.0` | ✅ مطابق |
| `OR v4 signal_quality_score` | `93.5` | `93.5` | `0.0` | ✅ مطابق |
| `OR v4 data_quality_score` | `100.0` | `100` | `0.0` | ✅ مطابق |
| `OR v4 risk_score` | `30.0` | `30` | `0.0` | ✅ مطابق |
| `OR v4 net_target_pct` | `6.2` | `6.2` | `0.0` | ✅ مطابق |
| `OR v4 rr_net` | `1.5` | `1.5` | `0.0` | ✅ مطابق |

**النتيجة:** **25/25 فحص تطابق نجح بالكامل** (فرق صفري فعلي في 24/25 و`0.000052` في RSI).

---

## 4. نتائج اختبارات الوحدات والتكامل ومقاومة الخسائر (Unit & Stress Tests)

تم تنفيذها فعلياً عبر `backend/scripts/phase2_unit_tests.py`:
- **منع Look-Ahead Bias:** مضاعفة آخر شمعة `5x` وانهيار قبل الأخيرة `0.2x` — لم يتسرب الذيل إلى `find_levels` ولا إلى `market_structure` (`last_high` و`last_low` لم يتغيرا إطلاقاً).
- **اختبار صدمة BTC (`-2.5%`):** `optimal_action == "NO TRADE"` و`safe_mode == True`.
- **اختبار بيانات قديمة (`7200s`):** `optimal_action == "NO TRADE"`.
- **اختبار انجراف النموذج (`drift_alert=True`):** `optimal_action == "NO TRADE"`.
- **اختبار فخ / Pump & Dump (`trap_guard.blocked=True`):** `optimal_action == "AVOID"`.
- **اختبار الهدف الديناميكي (بدلاً من +4% الثابت):**
  - صفقة `+2.0% / -1.2%` (`R/R إجمالي 1.67` لكن بعد التكلفة **`R/R صافي 1.13 < 1.20`**) → **مرفوضة** بأمان.
  - صفقة `+2.6% / -1.2%` (`ATR=0.6%`, `R/R صافي 1.33 >= 1.20`, **أقل من +4%**) → **مقبولة `BUY`**.
- **اختبار عينة صغيرة (`evaluated=20`):** `estimated_prob_success == None` (لا يتم اختلاق نسبة نجاح).
- **اختبار عملة مملوكة محايدة:** `optimal_action == "HOLD"`.
