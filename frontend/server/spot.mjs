import Decimal from "decimal.js";
import { readFileSync, readdirSync } from "node:fs";
const dist = new URL("../dist/", import.meta.url);
const html = readFileSync(new URL("index.html", dist), "utf8");
const assets = Object.create(null);
for (const dir of ["icons", "assets"]) {
  for (const file of readdirSync(new URL(dir + "/", dist))) {
    const mime = {
      woff: "font/woff",
      woff2: "font/woff2",
      js: "text/javascript",
      css: "text/css",
      png: "image/png",
    }[file.split(".").pop()];
    if (mime)
      assets["/" + dir + "/" + file] = [
        mime,
        readFileSync(new URL(dir + "/" + file, dist)),
      ];
  }
}
assets["/manifest.webmanifest"] = [
  "application/manifest+json",
  readFileSync(new URL("manifest.webmanifest", dist)),
];
const text = new TextEncoder(),
  bytes = (s) => text.encode(s),
  hex = (b) =>
    Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, "0")).join(
      "",
    ),
  raw = (s) => Uint8Array.from(s.match(/../g) || [], (n) => parseInt(n, 16));
const cookieName = "__Host-feloSpot",
  duration = 30 * 86400;
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'",
};
function response(data, status = 200, extra = {}) {
  return new Response(data, { status, headers: { ...headers, ...extra } });
}
function cookie(value) {
  return (
    cookieName +
    "=" +
    value +
    "; Path=/; Max-Age=" +
    (value ? duration : 0) +
    "; Secure; HttpOnly; SameSite=Lax"
  );
}
async function vault(key, owner, value, lock) {
  if (!/^[a-f0-9]{64}$/.test(key || "")) throw Error();
  const secret = await crypto.subtle.importKey(
    "raw",
    raw(key),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const opts = {
    name: "AES-GCM",
    additionalData: bytes("mobile-1:" + owner),
    iv: lock
      ? crypto.getRandomValues(new Uint8Array(12))
      : raw(value.slice(0, 24)),
  };
  if (lock)
    return (
      hex(opts.iv) +
      hex(
        await crypto.subtle.encrypt(opts, secret, bytes(JSON.stringify(value))),
      )
    );
  const v = JSON.parse(
    new TextDecoder().decode(
      await crypto.subtle.decrypt(opts, secret, raw(value.slice(24))),
    ),
  );
  if (!(v.until > Date.now() && v.until <= Date.now() + duration * 1000))
    throw Error();
  return v;
}
const controls = [
  "enableSpotAndMarginTrading",
  "enableWithdrawals",
  "enableInternalTransfer",
  "enableMargin",
  "enableFutures",
  "permitsUniversalTransfer",
  "enableVanillaOptions",
  "enableFixApiTrade",
  "enablePortfolioMarginTrading",
];
function safe(x) {
  return (
    x?.enableReading === true &&
    typeof x.ipRestrict === "boolean" &&
    controls.every((k) => x[k] === false) &&
    (!("enableFixReadOnly" in x) || x.enableFixReadOnly === false) &&
    Object.keys(x).every((k) =>
      [
        ...controls,
        "ipRestrict",
        "createTime",
        "tradingAuthorityExpirationTime",
        "enableReading",
        "enableFixReadOnly",
      ].includes(k),
    )
  );
}
const base = "https://api.binance.com";
const endpoints = {
  permissions: "/sapi/v1/account/apiRestrictions",
  account: "/api/v3/account",
  orders: "/api/v3/openOrders",
  fills: "/api/v3/myTrades",
};
async function get(path, key) {
  const res = await fetch(base + path, {
    method: "GET",
    redirect: "error",
    headers: key ? { "X-MBX-APIKEY": key } : {},
    signal: AbortSignal.timeout(8500),
  });
  if (!res.ok)
    throw Error(
      [401, 403, 451, 429, 418].includes(res.status)
        ? "upstream" + res.status
        : "upstream",
    );
  return res.json();
}
const limiter = new Map();
async function read(auth, only = false) {
  const t = Date.now(),
    stamp = (await get("/api/v3/time")).serverTime,
    offset = stamp - (Date.now() + t) / 2;
  if (
    !Number.isSafeInteger(stamp) ||
    Math.abs(offset) > 60000 ||
    Date.now() - t > 6000
  )
    throw Error();
  const k = await crypto.subtle.importKey(
    "raw",
    bytes(auth.secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  let verified = false;
  async function signed(type, symbol) {
    if (
      !Object.hasOwn(endpoints, type) ||
      (!verified && type !== "permissions") ||
      Date.now() - t > 45000
    )
      throw Error();
    let prefix = "";
    if (type === "fills") {
      if (!/^[A-Z0-9]{1,28}USDC$/.test(symbol)) throw Error();
      prefix = "symbol=" + symbol + "&limit=1000&";
    }
    if (type === "account") prefix = "omitZeroBalances=true&";
    const q =
      prefix + "recvWindow=5000&timestamp=" + Math.round(Date.now() + offset);
    const signature = hex(await crypto.subtle.sign("HMAC", k, bytes(q)));
    return get(endpoints[type] + "?" + q + "&signature=" + signature, auth.key);
  }
  const flags = await signed("permissions");
  if (!safe(flags)) throw Error("denied");
  verified = true;
  const a = await signed("account");
  if (a.accountType !== "SPOT" || !Array.isArray(a.balances))
    throw Error("denied");
  if (only) return true;
  const orders = await signed("orders");
  if (!Array.isArray(orders)) throw Error();
  const balances = [],
    trades = [];
  for (const { asset, free, locked } of a.balances) {
    if (
      typeof asset !== "string" ||
      !Number.isFinite(+free) ||
      !Number.isFinite(+locked) ||
      +free < 0 ||
      +locked < 0
    )
      throw Error();
    if (+free || +locked) balances.push({ asset, free, locked });
  }
  await Promise.all(
    balances
      .filter((b) => b.asset !== "USDC")
      .slice(0, 5)
      .map(async (b) => {
        const symbol = b.asset + "USDC";
        try {
          const rows = await signed("fills", symbol);
          if (!Array.isArray(rows)) return;
          let qty = new Decimal(0),
            cost = new Decimal(0),
            pnl = new Decimal(0),
            seen = new Set(),
            valid = rows.length > 0 && rows.length < 1000;
          for (const r of rows.sort((a, b) => a.time - b.time || a.id - b.id)) {
            if (
              r.symbol !== symbol ||
              seen.has(r.id) ||
              !Number.isSafeInteger(r.id) ||
              typeof r.isBuyer !== "boolean"
            ) {
              valid = false;
              continue;
            }
            seen.add(r.id);
            const fee = new Decimal(r.commission),
              units = new Decimal(r.qty),
              value = new Decimal(r.quoteQty);
            if (!(fee.gte(0) && value.gt(0) && units.gt(0))) throw Error();
            trades.push({
              symbol,
              time: r.time,
              isBuyer: r.isBuyer,
              price: r.price,
              qty: r.qty,
              commission: r.commission,
              commissionAsset: r.commissionAsset,
            });
            if (fee.gt(0) && ![b.asset, "USDC"].includes(r.commissionAsset))
              valid = false;
            const u = r.commissionAsset === b.asset ? fee : 0,
              f = r.commissionAsset === "USDC" ? fee : 0;
            if (r.isBuyer) {
              qty = qty.plus(units.minus(u));
              cost = cost.plus(value).plus(f);
            } else {
              const sold = units.plus(u);
              if (qty.lt(sold)) valid = false;
              if (!valid) continue;
              const basis = cost.mul(sold).div(qty);
              qty = qty.minus(sold);
              cost = cost.minus(basis);
              pnl = pnl.plus(value).minus(f).minus(basis);
            }
          }
          if (valid && qty.eq(new Decimal(b.free).plus(b.locked)) && cost.gt(0))
            b.basis = {
              cost_basis_known: true,
              cost: cost.toString(),
              realized: pnl.toString(),
              fees: {},
            };
        } catch (e) {
          if (["upstream418", "upstream429"].includes(e.message)) throw e;
        }
      }),
  );
  trades.sort((a, b) => b.time - a.time);
  return {
    balances,
    trades: trades.slice(0, 100),
    orders: orders.map(({ symbol, side, price, origQty, status }) => ({
      symbol,
      side,
      price,
      origQty,
      status,
    })),
    extra: {},
    canTrade: a.canTrade === true,
    streaming: false,
    revision: trades[0]?.time || 0,
    synced_at: Math.floor(t / 1000),
    permissions: {
      checked: true,
      read_only_safe: true,
      ip_restrict: flags.ipRestrict,
    },
  };
}
function page(message = "", form = true, probe = false) {
  const body =
    '<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ربط Binance | FELO</title><style>body{margin:auto;padding:28px 20px;max-width:480px;background:#08121c;color:#f6fafb;font:17px/1.7 system-ui}a,b{color:#59e2cd}h1{font-size:26px;margin:15px 0}form{background:#101f30;border:1px solid #284152;padding:20px;border-radius:20px}label,button{display:block;margin:10px 0}input[type=password],button{width:100%;padding:13px;border-radius:11px;font-size:16px;box-sizing:border-box}input{background:#08121c;border:1px solid #7691a6;color:white}button{background:#51e2cd;color:#08121c;font-weight:bold;border:0}p{color:#c4d2e0}strong{display:block;color:#ffcb86}</style><main><b>FELO / SPOT</b><h1>اربط حساب Binance</h1><strong>' +
    message +
    "</strong>" +
    (form
      ? '<form method="post" action="/connect"><button name="probe" value="1">اختبر الاتصال بدون مفاتيح</button></form><p>من Binance افتح API Management ثم Create API واختار System generated. فعّل Enable Reading بس. لو عندك قيد IP ما تلغيهوش عشان تربط.</p><form method="post" action="/connect" autocomplete="off"><label dir="ltr">API Key<input name="key" type="password" dir="ltr" autocomplete="off" required pattern="[A-Za-z0-9]{32,128}"></label><label dir="ltr">Secret Key<input name="secret" type="password" dir="ltr" autocomplete="off" required pattern="[A-Za-z0-9]{32,128}"></label><p>المفتاحين هيتبعتوا لخادم FELO الخاص للفحص والتوقيع. هيتحفظوا مشفّرين في ملف ارتباط على متصفحك. ما تحفظهمش في مدير كلمات السر على جهاز مشترك.</p><label><input required type="checkbox" name="remember" value="yes"> أوافق على الربط التلقائي لمدة ٣٠ يوم على موبايلي الشخصي.</label><button>تحقّق واربط للقراءة</button></form><p>المتابعة بتتحدث كل ٣٠ ثانية تقريبًا والصفحة مفتوحة. إلغاء المفتاح نهائيًا من Binance. ما تبعتش المفاتيح في الشات.</p>'
      : "") +
    (probe
      ? '<form method="post" action="/connect"><button name="probe" value="1">اختبر الاتصال بدون مفاتيح</button></form><p><a href="/#portfolio">افتح الدفتر اليدوي</a></p>'
      : "") +
    '<a href="/">ارجع للمنصة</a></main></html>';
  return response(body, 200, {
    "Referrer-Policy": "same-origin",
    "Content-Type": "text/html;charset=UTF-8",
    "Content-Security-Policy":
      "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
}
async function handle(req, env) {
  const url = new URL(req.url),
    path = url.pathname,
    owner = env.owner;
  if (!owner || url.protocol !== "https:") return response(null, 401);
  const getMethod = req.method === "GET";
  if (
    !getMethod &&
    (req.method !== "POST" ||
      req.headers.get("origin") !== url.origin ||
      req.headers.get("sec-fetch-site") !== "same-origin")
  )
    return path === "/connect"
      ? page(
          "طلب الربط اترفض لحماية حسابك. افتح صفحة الربط من جديد وجرّب اختبار الاتصال بدون مفاتيح.",
          false,
        )
      : response(null, 403);
  if (getMethod && Object.hasOwn(assets, path)) {
    const [type, data] = assets[path];
    return response(data, 200, { "Content-Type": type });
  }
  if (getMethod && path === "/data/intelligence.json") {
    const r = await fetch(
      "https://felimonadel.github.io/crypto-ai-platform/data/intelligence.json",
      { redirect: "error", signal: AbortSignal.timeout(10000) },
    );
    if (!r.ok) return response(null, 503);
    return response(r.body, 200, { "Content-Type": "application/json" });
  }
  const sealed = (req.headers.get("cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  let session;
  if (sealed && sealed.length < 1500)
    try {
      session = await vault(env.FELO_WRAP, owner, sealed, false);
    } catch {}
  if (getMethod && path === "/")
    return response(html.replace("FELO_ACTIVE", session ? "1" : "0"), 200, {
      "Content-Type": "text/html;charset=UTF-8",
    });
  if (url.search) return response(null, 400);
  if (path === "/connect") {
    if (session)
      return page(
        "حسابك مربوط بالفعل. افصل من الشاشة الرئيسية لو عايز تغيّر المفتاح.",
        false,
      );
    if (getMethod) {
      try {
        const clock = await get("/api/v3/time");
        if (!Number.isSafeInteger(clock.serverTime)) throw Error();
        return page();
      } catch (e) {
        return page(
          e.message === "upstream451"
            ? "ربط Binance متوقف. الخادم تلقّى رفض 451 قبل طلب أي مفاتيح. تقدر تتابع بالدفتر اليدوي."
            : "تعذّر فحص اتصال Binance. إدخال المفاتيح متوقف لحد ما الاتصال يرجع.",
          false,
          true,
        );
      }
    }
    if (
      !req.headers
        .get("content-type")
        ?.startsWith("application/x-www-form-urlencoded") ||
      Number(req.headers.get("content-length")) > 1024
    )
      return response(null, 400);
    const params = new URLSearchParams(await req.text());
    if (
      params.get("probe") === "1" &&
      !params.has("key") &&
      !params.has("secret")
    ) {
      const probe = await vault(
        env.FELO_WRAP,
        "probe:" + owner,
        { until: Date.now() + 60000 },
        true,
      );
      return response(null, 303, {
        "Set-Cookie":
          "__Host-feloTest=" +
          probe +
          "; Path=/; Max-Age=60; Secure; HttpOnly; SameSite=Lax",
        Location: "/check",
      });
    }
    const last = limiter.get(owner) || 0;
    if (Date.now() - last < 10000)
      return page("استنى عشر ثواني قبل إعادة المحاولة.");
    limiter.set(owner, Date.now());
    const data = params,
      key = data.get("key"),
      secret = data.get("secret");
    if (
      data.get("remember") !== "yes" ||
      ![key, secret].every((x) => x && /^[a-zA-Z0-9]{32,128}$/.test(x))
    )
      return page("راجع المفتاحين والموافقة على الحفظ.");
    try {
      const record = { key, secret, until: Date.now() + duration * 1000 };
      await read(record, true);
      return response(null, 303, {
        "Set-Cookie": cookie(await vault(env.FELO_WRAP, owner, record, true)),
        Location: "/linked",
      });
    } catch (e) {
      return page(
        e.message === "denied"
          ? "الصلاحيات مرفوضة أو غير مكتملة. فعّل القراءة فقط. لم يتم الحفظ."
          : "تعذّر تأكيد القراءة من Binance. راجع المفتاح وقيود الاتصال. ما توسّعش الصلاحيات. لم يتم الحفظ.",
        false,
        true,
      );
    }
  }
  if (path === "/check" && getMethod) {
    const check = (req.headers.get("cookie") || "").match(
      /(?:^|; *)__Host-feloTest=([a-f0-9]+)/,
    );
    try {
      if (!check) throw Error();
      await vault(env.FELO_WRAP, "probe:" + owner, check[1], false);
    } catch {
      return page(
        "تعذّر تأكيد ملف الارتباط. افتح الموقع من متصفحك العادي مع السماح بملفات الارتباط.",
        false,
      );
    }
    try {
      const clock = await get("/api/v3/time");
      if (!Number.isSafeInteger(clock.serverTime)) throw Error();
      return page(
        "نجح اختبار الإرسال وحفظ الجلسة والاتصال العام بـ Binance. حسابك لسه محتاج ربط.",
      );
    } catch (e) {
      return page(
        "نجح اختبار الموقع وحفظ الجلسة، لكن اتصال الخادم العام بـ Binance غير متاح حاليًا. ما تدخلش مفاتيحك دلوقتي. " +
          ({ upstream451: "451", upstream403: "403", upstream429: "429" }[
            e.message
          ] || ""),
        false,
      );
    }
  }
  if (path === "/linked" && getMethod)
    return session
      ? response(null, 303, { Location: "/#portfolio" })
      : page(
          "المتصفح لم يحتفظ بالربط. اتأكد من السماح بملفات الارتباط على الموقع الخاص.",
          false,
        );
  if (
    req.headers.get("X-Felo") !== "1" ||
    req.headers.get("sec-fetch-site") !== "same-origin"
  )
    return response(null, 403);
  if (path === "/api/binance/disconnect" && !getMethod)
    return response(null, 204, { "Set-Cookie": cookie("") });
  if (path === "/api/binance/portfolio" && getMethod) {
    if (!session) return response(null, 401);
    const id = "sync:" + owner;
    if (Date.now() < (limiter.get(id) || 0)) return response(null, 429);
    limiter.set(id, Date.now() + 15000);
    try {
      return response(JSON.stringify(await read(session)), 200, {
        "Content-Type": "application/json",
      });
    } catch (e) {
      if (["upstream418", "upstream429"].includes(e.message))
        limiter.set(id, Date.now() + 180000);
      if (e.message === "denied")
        return response(null, 403, { "Set-Cookie": cookie("") });
      return response(null, 503);
    }
  }
  return response(null, 404);
}
export default {
  async fetch(req, env) {
    try {
      return await handle(req, env);
    } catch {
      return response(null, 503);
    }
  },
};
