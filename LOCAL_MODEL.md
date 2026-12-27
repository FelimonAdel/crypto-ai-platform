> Historical reference only. For the 27 December 2026 release use [the active system](SYSTEM_DOCS.md), [security](SECURITY.md) and [private setup](API_SETUP.md). Do not use any earlier credential instructions.

# فهم الأسئلة على الكمبيوتر

المساعد يقرأ إجابات من القرار الفعلي والمحفظة. لما تشغّل الخيار الإضافي، الأسئلة اللي ما اتطابقتش مع الصيغ الأساسية بيتصنف نوعها على جهازك بنموذج Qwen2.5 0.5B Instruct. بيختار بين ست فئات فقط. ما يقدرش ينتج سعر ولا توصية ولا يكتب في المحفظة. ما تكتبش أسرار في السؤال. التشغيل على نفس الكمبيوتر اختياري، ومفيش سيرفر نموذج على GitHub Pages.

الاختبار كان على Linux x86-64 وPython 3.12 في بيئة منفصلة. النموذج حوالي ٤٩١ ميجابايت. [بطاقة النموذج ورخصة Apache 2.0](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF). استخدم نسخة الملف المحددة. الخدمة بترفض بصمة مختلفة.

~~~bash
python -m pip install -r backend/requirements.txt
python -m pip install diskcache jinja2 typing-extensions
python -m pip install --only-binary=:all: --no-deps --index-url https://abetlen.github.io/llama-cpp-python/whl/cpu llama-cpp-python==0.3.38
curl -fL 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf' -o "$HOME/felo-qwen.gguf"
export FELO_GGUF="$HOME/felo-qwen.gguf"
python -m uvicorn backend.app.intent_local:app --host 127.0.0.1 --port 8787 --no-access-log
~~~

افتح «اسأل فيلو» على نفس الجهاز، ثم «فهم الأسئلة على الكمبيوتر». اسمح بالاتصال المحلي إذا طلب المتصفح. لو الاتصال فشل المساعد هيرجع للردود الأساسية. الاختبار المحلي رجّع الفئة المتوقعة لثمانية أسئلة عربية وإنجليزية بعد إضافة أمثلة توجيه، ورفض مصدر ويب غير مسموح. ده اختبار وظيفي صغير ومش قياس دقة لغوية. سياسات المتصفح ممكن تمنع الاتصال المحلي. ملف النموذج خارج GitHub.
