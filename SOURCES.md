# FELO • سجل مصادر البيانات

تحديث ٢٧ ديسمبر ٢٠٢٦. حالة المصدر ديناميكية. راجع آخر فحص داخل الإعدادات. الروابط الخارجية ليست موافقة على إعادة بيع أو نشر محتوى الناشر.

## اتصالات اختُبرت ببيانات حقيقية

| المصدر | البيانات ودرجة الاعتماد | الحد والتكلفة | تأثيره عند الحداثة |
|---|---|---|---|
| [Binance Spot REST](https://developers.binance.com/en/docs/products/spot/rest-api) | المصدر الأساسي للأسعار والشموع والصفقات والدفتر والقواعد | بيانات سوق عامة، أوزان الطلبات بحسب endpoint و exchangeInfo. احترام 418 و429 | التسعير والتدريب وتقدير التكلفة ورفض الأسعار المنتهية |
| [Binance WS](https://developers.binance.com/en/docs/products/spot/web-socket-streams) | مصدر مباشر لتغيرات الأزواج | اتصال سوق عام، 24 ساعة، حتى 1024 بثًا و5 رسائل واردة للخادم بالثانية | تحديث لقطة الأسعار. REST احتياطي موسوم |
| [Alternative.me](https://alternative.me/crypto/fear-and-greed-index/) | مؤشر معنويات يومي تجميعي محدود الدلالة | قراءة واحدة في الدورة مع النسبة للمصدر | تجميد دخول جديد أقل من 10 خلال 36 ساعة |
| [DefiLlama](https://defillama.com/subscription) | تغير معروض العملات المستقرة بالدولار عبر 7 نقاط يومية. تغطية تجميعية | طلب عام واحد في الدورة، دون خطة Pro أو ضمان سعة | تجميد عند هبوط يفوق 3% بشرط حداثة آخر تحديث. لا يعني تدفقًا لمنصة بعينها |
| [Federal Reserve](https://www.federalreserve.gov/feeds/feeds.htm) | بيانات السياسة النقدية من الناشر الأصلي | RSS عام، تاريخ النشر محفوظ | علم مخاطر مؤقت من العنوان لمدة ساعتين |
| [Cointelegraph](https://cointelegraph.com/rss) | عناوين ثانوية غير مؤكدة. تنظيف وتوحيد العنوان ومنع التكرار | RSS واحد لكل دورة. يُحفظ الرابط والتوقيت والعلم فقط، دون إعادة نشر النص | كلمات مخاطر قد توقف الدخول لساعتين. لا تفتح صفقة |
| [TradingView Lightweight Charts](https://www.tradingview.com/lightweight-charts/) | مكتبة رسم فقط. بيانات الرسم من Binance | مفتوحة المصدر مع الإسناد. [سياسة مصادر البيانات](https://www.tradingview.com/charting-library-docs/latest/connecting_data/datafeed-api/) | صفر كتغذية بيانات |
| [Blockstream Esplora](https://github.com/Blockstream/esplora/blob/master/API.md) | آخر ٢٥ معاملة مؤكدة لكل من [٤ عناوين نشرتها Binance في ٢٠٢٢](https://www.binance.com/en-NZ/blog/community/2895840147147652626). صافي التغير يشمل الباقي والرسوم. لا إثبات للملكية الحالية أو هوية الطرف الآخر | طلب لكل عنوان في كل دورة، توقف عند 429، لا اشتراك مدفوع | سياق وتنبيه فقط. ١٠٠ BTC حد رصد، عرض ٢٠ حركة بحد أقصى |
| [BLS CPI-U](https://www.bls.gov/developers/api_faqs.htm) | التغير السنوي غير المعدل CUUR0000SA0. التاريخ المعروض شهر القياس | ٢٥ طلبًا يوميًا دون تسجيل، تخزين ٦ ساعات | سياق فقط |
| [FRED DFF](https://fred.stlouisfed.org/series/DFF) | Federal Funds Effective Rate، Board of Governors of the Federal Reserve System عبر FRED، بنك سانت لويس. CSV عام للسلسلة دي فقط | تخزين ٦ ساعات، لا مفتاح | سياق فقط |
| [ECB](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) | سعر USD لكل EUR من ملف XML المرجعي | تخزين ٦ ساعات، لا اشتراك | تحويل تقديري عبر اليورو عند توفر سعر حديث |
| [Telegram](https://core.telegram.org/bots/api) | getMe وgetChat وsendMessage ورسالة /id الاختيارية مع getUpdates | بوت مخصص. الرسائل العادية فقط وممنوع الإرسال المدفوع | قناة إخطار منفصلة، لا تحدد أسعارًا |

## الأبحاث والمواعيد المضافة

| المصدر | الاستخدام والحدود |
|---|---|
| [القيود الأوروبية من Binance](https://www.binance.com/en/support/announcement/detail/bcaa1f68d6a6450099056ff694ad6c46) | سياسة محلية محافظة تقصر القرار على USDC وEUR مع تأكيدك لإتاحة الزوج في حسابك. لا تفترض إتاحة أي بديل. |
| [BLS CPI](https://www.bls.gov/schedule/news_release/cpi.htm) و[الوظائف](https://www.bls.gov/schedule/news_release/empsit.htm) | صفحات رسمية كل ٦ ساعات. يفيد كل مسار بمواعيده إذا كان تقويم ICS العام خاليًا. |
| [الفيدرالي](https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm) | اجتماع السياسة النقدية بالأيام الأمريكية، فحص كل ٦ ساعات من غير اختلاق توقيت لقرار الفائدة. |
| [Glassnode](https://research.glassnode.com/rss/) و[مؤسسة إيثريوم](https://blog.ethereum.org/en/feed.xml) و[المركزي الأوروبي](https://www.ecb.europa.eu/rss/press.html) | فحص تغذية العناوين كل ٤ أو ١ ساعة حسب المصدر. روابط ومواعيد وتصنيف مبدئي من العنوان. التصنيف مش تأكيد للخبر. |
| [DefiLlama](https://defillama.com/chains) | قيمة مقفولة إجمالية لحد ٧ شبكات بربط صريح بين الرمز والشبكة. تحديث كل ٤ ساعات. مش إيراد أو عدد مستخدمين. |
| [Frankfurter](https://frankfurter.dev/) | جنيه لكل يورو كقيمة مرجعية، فحص كل ٦ ساعات. نرفض عمر ٥ أيام فأكثر. لا نفترض إن USDT أو USDC يساوي دولار بالضبط. |

## آراء مراجعة يدويًا

- [Glassnode في ٢٢ ديسمبر](https://research.glassnode.com/the-week-onchain-week-51-2026/) عن نطاق بيتكوين وسيولة الإجازات.
- [جيمس باترفيل من CoinShares في ١٨ ديسمبر](https://coinshares.com/uk/insights/research-data/market-update-18-12-2026/) عن التراكم والتدفقات.
- [مات هوجان من Bitwise في ٢٢ ديسمبر](https://experts.bitwiseinvestments.com/cio-memos/the-outlook-for-2027) عن ٢٠٢٧.

كل رأي بتاريخ نشر ورابط وفترة. هنفضل مبيّنين إن الموثوقية غير مقاسة لحد ما يبقى فيه توقعات مؤقتة بوضوح وعينة مستقلة قابلة للتقييم. ما يتمش احتساب الفترات المختلفة كتصويت واحد. التقارير الثلاثة مش بث مباشر، ومفيش استخدام تلقائي لصفحات مدفوعة أو سرية.

## مصادر خارج القرار

كل صف هنا غير متصل. آخر قراءة تشغيلية غير متاحة، المساهمة صفر، جودة الاتصال غير مقاسة. راجع الرابط الرسمي قبل تفعيل أي خدمة. البنود غير المؤكدة أو التي تتطلب موافقة أو رسوم تظل معطلة. لم نطلب مفاتيح أو نجرّب اشتراكًا مدفوعًا أو نختبر حدود الموردين بالإفراط في الطلبات.

| المصدر والبيانات | شروط الوصول أو حدود منشورة |
|---|---|
| [CoinMarketCap](https://coinmarketcap.com/api/pricing/) أسعار وتجميع | مفتاح وخطة Basic بحصص. يلزم التحقق من رخصة التوزيع قبل الدمج |
| [CoinGecko](https://www.coingecko.com/en/api/pricing) إجماليات | Demo مجاني مع الإسناد، 10 آلاف رصيد شهريًا و100 طلب في الدقيقة وفق صفحة الخطط |
| [CryptoCompare / CoinDesk Data](https://developers.coindesk.com/documentation/data-api/) أسعار وأخبار | الخطة والمفتاح واستهلاك النقاط حسب المسار. لا نفترض حق توزيع الأخبار |
| [CoinGlass](https://www.coinglass.com/pricing) مؤشرات مشتقات | عرض دخول مدفوع، الخطة الدنيا المعروضة 30 طلبًا بالدقيقة. خارج Spot |
| [CryptoQuant](https://www.cryptoquant.com/pricing) احتياطيات | Basic يعرض 10 آلاف رصيد سوق شهريًا. تغطية السلسلة تختلف بالخطة |
| [Glassnode](https://docs.glassnode.com/basic-api/api) مؤشرات بلوكتشين | Basic API محدود حسب الحساب والبيانات. أهلية المفتاح غير مؤكدة |
| [IntoTheBlock](https://resources.defirisk.intotheblock.com/) بروتوكولات | وثائق لبعض المقاييس، لم يثبت سعر أو حق استخدام مجاني لتغذية عامة |
| [Santiment](https://academy.santiment.net/sanapi/historical-and-realtime-data-restrictions/) اجتماعي | بيانات حديثة محجوبة عن Free في كثير من المقاييس |
| [Messari](https://docs.messari.io/introduction) بحوث | خطة ومصادقة، رسوم المسارات المطلوبة غير مؤكدة |
| [Kaiko](https://www.kaiko.com/products/l1-l2-data) عمق متعدد الأسواق | بيانات مرخصة، عرض سعر حسب النطاق |
| [Whale Alert](https://whale-alert.io/) تحويلات | API يبدأ من 29.95 دولار شهريًا بحسب العرض. لا اشتراك |
| [Arkham](https://arkhamintelligence.com/) تعريف محافظ | لم نثبت وصولًا مجانيًا مرخصًا للتصنيف المطلوب |
| [Nansen](https://academy.nansen.ai/articles/3273147-api) تسميات | أرصدة مدفوعة تختلف حسب المسار. لا نسند هوية من حجم الصفقة |
| [Dune](https://dune.com/docs/api-reference/overview/billing) استعلامات | أرصدة حسب التنفيذ والتصدير، المفتاح غير متاح |
| [Etherscan](https://etherscan.io/api) و[BscScan](https://docs.etherscan.io/supported-chains) | مفتاح V2، الحدود حسب السلسلة والخطة. لا نفترض أن وصول Ethereum يغطي BSC |
| [Solscan](https://solscan.io/apis/pricing) | تعرض صفحة الخطط نطاقًا مجانيًا محدودًا ومستويات مدفوعة. لا مفتاح |
| [Reuters](https://reutersagency.com/) و[Bloomberg](https://professional.bloomberg.com/products/data/data-license/) | ترخيص وتعاقد حسب المحتوى. لا نسخ من المواقع |
| [The Block](https://pro-api.theblock.co/pricing) | مستويات استخدام وخطة Pro، حقوق إعادة النشر لم تثبت |
| [CryptoPanic](https://static.cryptopanic.com/developers/api/plans) | الحصة المجانية محدودة ومتأخرة. لا مفتاح |
| [Binance Announcements](https://developers.binance.com/en/docs/products/announcements/general-info) | اتصال موقّع بمفتاح. مقارنة قائمة الأزواج تكشف التغيير بعد وقوعه فقط |
| حسابات المشروعات و[Reddit](https://redditinc.com/policies/data-api-terms) و[X](https://docs.x.com/x-api/introduction) | التحقق من هوية الحساب وأهلية API لازم. X يستخدم أرصدة. لا scraping |
| [SEC EDGAR](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data) ملفات ETF | وصول عام مع هوية وحد أقصى 10 طلبات بالثانية. الإيداعات لا تكفي لحساب التدفقات اليومية |

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) يستضيف الواجهة الثابتة. [جدولة Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) قد تتأخر أو تفوت دورة. قاعدة البحث العامة تنمو مع الوقت، لذلك يجب مراقبة الحجم وأرشفة السجل عند استضافة طويلة.

## لما جدول BLS يتعطل

استضافة البحث رجّعت أخطاء HTTP لمواعيد التضخم والوظائف رغم نجاح قراءة مؤشر التضخم نفسه. عند الفشل بنعرض آخر مواعيد اتراجعت من الصفحتين الرسميتين مع تاريخ التحقق، وبنفضل موقّفين ترشيح الدخول. المرجع الأول محفوظ في [bls_reference.json](backend/app/bls_reference.json) من قراءة يوم ٢٧ ديسمبر ٢٠٢٦. النسخة الأحدث اللي نجح فحصها ليها الأولوية، والمرجع بيسقط بعد ١٠٠ يوم على الأكثر. راجع صفحة الناشر لأي تغيير.
