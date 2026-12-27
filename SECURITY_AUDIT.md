> Historical reference only. For the 27 December 2026 release use [the active system](SYSTEM_DOCS.md), [security](SECURITY.md) and [private setup](API_SETUP.md). Do not use any earlier credential instructions.

# SECURITY_AUDIT.md — FELO CRYPTO INTELLIGENCE (Phase 2)

تاريخ المراجعة: **2026-12-23**

---

## 1. ملخص الوضع الأمني

| المحور | الحالة | التفاصيل |
|---|---|---|
| **مفاتيح Binance API في Frontend / GitHub / localStorage** | ✅ نظيف | لا توجد أي مفاتيح أو أسرار Binance داخل الكود، ولا يوجد طلب لكلمة مرور أو 2FA، ولا يتم رفع أي مفاتيح إلى GitHub. |
| **صلاحيات التداول / السحب / التحويل** | ✅ غير مفعلة | النظام **تحليلي وPaper Trading فقط** — لا ينفّذ أي صفقة حقيقية تلقائياً، ويدعم Spot فقط بدون رافعة أو اقتراض. |
| **إدخال المحفظة** | ✅ يدوي + CSV | لعدم توفر خادم Backend خاص آمن ومجاني لربط مفاتيح قراءة-فقط مع تشفير، تم الاحتفاظ بالإدخال اليدوي واستيراد CSV محلياً. |
| **Telegram Bot Token** | ✅ محمي | محفوظ في **GitHub Actions Secrets** فقط (`TELEGRAM_BOT_TOKEN` و`TELEGRAM_CHAT_ID`)؛ غير موجود في الواجهة أو الريبو. |
| **تقييد CORS (`backend/app/main.py`)** | ✅ تم إصلاحه | تم استبدال `allow_origins=["*"]` بقائمة مسموحة عبر `CORS_ORIGINS` (الافتراضي: `https://felimonadel.github.io` + `localhost`) وتحديد `allow_methods=["GET", "POST"]`. |
| **حقن HTML / XSS في رسائل Telegram (`backend/app/notifier.py`)** | ✅ تم إصلاحه | إضافة `html.escape()` على جميع الحقول الديناميكية في `format_advisor_message` و`format_radar_message`. |
| **حقن صيغ CSV (`frontend/src/pages/PaperTrading.tsx`)** | ✅ تم إصلاحه | إضافة دالة `csvCell()` التي تُحيّد البادئات الخطرة (`=`, `+`, `-`, `@`, `\t`, `\r`) قبل تصدير CSV. |
| **سجل التداول Append-Only (`usePaperTrading.ts`)** | ⚠️ محلي ببصمة SHA-256 | تمت إضافة سلسلة تجزئة **Web Crypto SHA-256** (`prevHash` + `entryHash` + `closeHash`) مع التحقق التلقائي عند الفتح. **حد أمني صريح:** بما أن السجل محفوظ في `localStorage` على جهاز المستخدم فقط، يمكن تقنياً للمستخدم مسح بيانات المتصفح بالكامل أو تعديل المتغير وإعادة بناء السلسلة من الصفر. لحماية مطلقة ضد التلاعب يلزم قاعدة بيانات خادمية خارجية أو نسخ احتياطي خارجي موقّع. |
| **تحميل نموذج AI بصيغة `pickle` (`backend/app/model.py`)** | ⚠️ موثّق | `pickle.load` يُستخدم فقط لقراءة ملفات النماذج الناتجة عن **نفس المستودع** (فرع `ai-state` الخاص بـ GitHub Actions). **ممنوع** تحميل أي ملف `.pkl` من مصدر خارجي غير موثوق. التوصية في Phase 3: الانتقال إلى `ONNX` أو `joblib` مقيّد/موقّع SHA-256. |
| **حالة الخصوصية والبيانات** | ✅ آمن | لا يتم إرسال أي بيانات محفظة شخصية إلى أي نموذج لغوي أو خادم خارجي — الحسابات كلها محلية داخل المتصفح. |

---

## 2. آلية Safe Mode الأمنية والتشغيلية

ينتقل **OR v4 QUANT ENGINE** تلقائياً إلى حالة **`NO TRADE`** (وقف التوصيات الشرائية والبيعية) عند تحقق أي مما يلي:
1. انخفاض درجة جودة البيانات عن **`55/100`** أو تجاوز عمر آخر شمعة **`3600 ثانية` (ساعة)**.
2. نظام تذبذب متطرف (**`EXTREME`**) أو صدمة هبوط بيتكوين (**`<= -1.4%` خلال ساعة**).
3. اتساع السبريد في دفتر الأوامر عن **`0.35%`**.
4. رصد انجراف في النموذج (**`drift_alert == True`**: `AUC < 0.505` أو `Brier > 0.258`).
5. **فيتو المطاردة/الفخ (`trap_guard.blocked`):** يحوّل القرار تلقائياً إلى **`AVOID`**.
