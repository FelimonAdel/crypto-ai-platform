---
title: Crypto AI Live Platform
emoji: 📈
colorFrom: yellow
colorTo: green
sdk: docker
app_port: 8000
pinned: false
---

# منصة تحليل وتوقع الكريبتو بالذكاء الاصطناعي (Crypto AI Live Platform)

منصة متكاملة باللغة العربية (`FastAPI` + `LightGBM Self-Learning AI` + `React` + `TradingView Lightweight Charts`) لمتابعة وتحليل وتوقع **جميع عملات USDT على Binance (+520 عملة)** لحظة بلحظة عبر البث المباشر `WebSocket`.

## النشر السحابي بضغطة واحدة (One-Click Deploy)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/FelimonAdel/crypto-ai-platform)

المستودع مجهز بالكامل بملفات [`Dockerfile`](Dockerfile) و[`render.yaml`](render.yaml) و[`railway.json`](railway.json) — بدون أي مفاتيح API مطلوبة.

## أهم المميزات

0. **المستشار الحصري لايف (`Exclusive Advisor` — `/api/advisor`)**:
   - يدمج بوابات الفحص الستة مع آراء المستشارين الخمسة ويُخرج **قراراً واحداً فقط** على مستوى السوق (`اشتري` / `بيع` / `انتظر`) لعملة واحدة مع خطة التنفيذ الكاملة **بدون احتمالات**، ويُبث لايف عبر `WebSocket` (`type: "advisor"`).
1. **متابعة حية لكل عملات Binance (+520 عملة)**:
   - أسعار لحظية عبر `Binance WebSocket` وفحص مستمر لكل السوق كل 3 دقائق.
2. **الاختيار الأمثل الموحد (`One Optimal Pick`)**:
   - تصفية السوق بالكامل عبر **6 بوابات تأكيد مستقلة** و**4 فريمات زمنية (`15m`, `1h`, `4h`, `1d`)** لاستخراج أقوى فرصة متوافقة مع إدارة مخاطر ووقف خسارة صارم، أو تفعيل وضع حماية رأس المال عند ضعف السوق.
3. **مستشار القرار الفوري لأي عملة + إجماع 5 مدارس متخصصين**:
   - اختر أي عملة من الـ 520+ عملة لتحصل فوراً على أفضل قرار (`شراء` / `بيع` / `انتظار`) بناءً على تصويت 5 مدارس تحليل مستقلة:
     - **المدرسة الكمّية والذكاء الاصطناعي (`Quant & Self-Learning AI`)**
     - **مدرسة Smart Money وهيكل السوق (`SMC & Price Action` — `BOS`, `Liquidity Sweeps`, `Order Blocks`)**
     - **مدرسة الحيتان وتدفق السيولة (`Binance Futures Top Traders Whale Long/Short Ratio`, `Taker Buy/Sell Flow`, `Funding Rate`, `OBV`)**
     - **مدرسة الاتجاه والفريمات المتعددة (`15m + 1h + 4h + 1d` + `EMA 20/50/200` + `ADX`)**
     - **مدرسة الزخم والانحرافات السعرية (`RSI Divergence`, `MACD`, `Stochastic`)**
   - بالإضافة إلى **مؤشر الخوف والطمع العالمي الحي (`Crypto Fear & Greed Index`)**.
4. **ذكاء اصطناعي يتعلم ويقيّم نفسه تلقائياً (`Self-Learning AI`)**:
   - نموذج `LightGBM` عالمي يتدرب على أكثر من `136,000` شمعة مع انحدار كمّي (`Quantile Regression 10%–90%`) لرسم مسار السعر المتوقع لـ `1, 3, 6, 12, 24` ساعة قادمة.
   - **تقييم ذاتي حي (`Live Self-Evaluation`)**: يقارن توقعاته بالسعر الفعلي بعد إغلاق الشموع ويعدّل أوزان الدمج بين الـ `ML` والتحليل الفني تلقائياً، مع نظام `Champion / Challenger` كل ساعة.
5. **جرافات احترافية لايف (`TradingView Charts`)**:
   - شموع يابانية حية، أحجام تداول، متوسطات `EMA`، `Bollinger Bands`، خطوط الدعم والمقاومة الآلية، مسار توقع الـ AI المستقبلي، ومؤشرا `RSI` و`MACD` متزامنان، مع اختبار رجعي (`Backtest`).

---

## التشغيل السريع على جهازك (Local Setup)

المتطلبات: `Python 3.11+` و `Node.js 20+` (لا تحتاج أي `API Key` لأن المنصة تستخدم البيانات العامة المباشرة وإشارات التحليل فقط بدون تداول آلي).

```bash
# 1. إعداد بيئة Python وتثبيت المكتبات
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt

# 2. تثبيت وبناء واجهة React
cd frontend
npm install
npm run build
cd ..

# 3. تشغيل المنصة بالكامل على http://localhost:8000
./start.sh
```

## التشغيل عبر Docker أو الاستضافات السحابية (Render / Railway / Fly.io / Cloud Run)

```bash
docker build -t crypto-ai-platform .
docker run -p 8000:8000 crypto-ai-platform
```

---
> **تنبيه**: جميع التحليلات والتوقعات المعروضة في المنصة مبنية على نماذج إحصائية وذكاء اصطناعي لأغراض التحليل ودعم القرار وليست نصيحة مالية مضمونة.
