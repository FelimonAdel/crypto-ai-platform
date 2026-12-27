import { createServer } from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { pathToFileURL } from "node:url";
import spot from "./spot.mjs";

const auth = "__Host-feloOwner",
  age = 30 * 86400;
const digest = (key, data) =>
  createHmac("sha256", key).update(data).digest("hex");
const equal = (a, b) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookie = (name, value) =>
  name +
  "=" +
  value +
  "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
  (value ? age : 0);
const login = (message) =>
  new Response(
    `<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FELO • دخول خاص</title>
<style>body{background:#07121d;color:#eef6fa;font:17px/1.65 system-ui;max-width:420px;padding:24px;margin:9vh auto}b{color:#55dfbf;letter-spacing:2px}h1{font-size:28px}form{background:#102131;border:1px solid #264056;border-radius:20px;padding:22px}button,input{width:100%;padding:14px;box-sizing:border-box;font:inherit;border-radius:12px;border:1px solid #59778a;margin-top:12px;background:#07121d;color:white}button{background:#65e8c7;color:#091929;font-weight:700}p{color:#bbcedf}strong{color:#ffc580}</style>
<b>FELO / SPOT</b><h1>افتح منصتك الخاصة</h1><p>استخدم كلمة سر FELO اللي اخترتها في Render. ما تدخلش مفتاح أو باسورد Binance هنا.</p><strong>${message}</strong>
<form method="post" action="/login"><label>كلمة سر FELO<input dir="ltr" name="password" type="password" autocomplete="current-password" required></label><button>دخول</button></form><p>الجلسة على الجهاز ده لحد ٣٠ يوم. استخدم موبايلك الشخصي بس.</p></html>`,
    {
      headers: {
        "content-type": "text/html;charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
      },
    },
  );
export function server({
  FELO_PASSWORD: password,
  FELO_WRAP: seed,
  RENDER_EXTERNAL_HOSTNAME: host,
}) {
  if (
    !host ||
    !/^[a-z0-9-]+\.onrender\.com$/.test(host) ||
    !seed ||
    seed.length < 32 ||
    !password ||
    password.trim().length < 16
  )
    throw Error("Check hostname, FELO_WRAP and FELO_PASSWORD (16+ characters)");
  const origin = "https://" + host,
    master = digest(seed, origin + "|" + password);
  let failures = [];
  async function route(req) {
    if (req.url === "/healthz" && req.method === "GET")
      return new Response("ok");
    if (
      req.headers.host !== host ||
      req.headers["x-forwarded-proto"] !== "https" ||
      !/^\/[a-zA-Z0-9_./-]*$/.test(req.url) ||
      req.url.includes("//")
    )
      return new Response(null, { status: 403 });
    const path = req.url,
      post = req.method === "POST";
    if (req.method !== "GET" && !post)
      return new Response(null, { status: 405 });
    if (
      post &&
      (req.headers.origin !== origin ||
        req.headers["sec-fetch-site"] !== "same-origin")
    )
      return new Response(null, { status: 403 });
    let body;
    if (post) {
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 2048)
          return new Response(null, { status: 413 });
        parts.push(chunk);
      }
      body = Buffer.concat(parts);
    }
    if (path === "/login" && post) {
      failures = failures.filter((t) => Date.now() - t < 60000);
      if (failures.length >= 5) return login("محاولات كتير. استنى دقيقة.");
      const input = new URLSearchParams(body.toString()).get("password") || "";
      if (!equal(digest(seed, input), digest(seed, password))) {
        failures.push(Date.now());
        return login("راجع كلمة سر FELO.");
      }
      const id =
        randomBytes(24).toString("hex") + "." + (Date.now() + age * 1000);
      return new Response(null, {
        status: 303,
        headers: {
          Location: "/",
          "Set-Cookie": cookie(auth, id + "." + digest(master, id)),
        },
      });
    }
    if (path === "/logout" && post) {
      const r = new Response(null, { status: 303, headers: { Location: "/" } });
      for (const name of [auth, "__Host-feloSpot", "__Host-feloTest"])
        r.headers.append("Set-Cookie", cookie(name, ""));
      return r;
    }
    const sess = (req.headers.cookie || "").match(
      /(?:^|; *)__Host-feloOwner=(([a-f0-9]{48})\.(\d{13}))\.([a-f0-9]{64})(?:;|$)/,
    );
    if (
      !sess ||
      Number(sess[3]) <= Date.now() ||
      !equal(digest(master, sess[1]), sess[4])
    )
      return !post && ["/", "/connect"].includes(path)
        ? login("")
        : new Response(null, { status: 401 });
    const headers = new Headers();
    for (const name of [
      "origin",
      "content-type",
      "sec-fetch-site",
      "cookie",
      "x-felo",
    ])
      if (req.headers[name]) headers.set(name, req.headers[name]);
    return spot.fetch(
      new Request(origin + path, { method: req.method, headers, body }),
      { owner: sess[2], FELO_WRAP: digest(master, "vault") },
    );
  }
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
    try {
      const r = await route(req);
      const data = Buffer.from(await r.arrayBuffer());
      for (const [k, v] of r.headers)
        if (k !== "set-cookie") res.setHeader(k, v);
      if (r.headers.has("set-cookie"))
        res.setHeader("Set-Cookie", r.headers.getSetCookie());
      res.writeHead(r.status);
      res.end(data);
    } catch {
      res.writeHead(503);
      res.end();
    }
  });
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
  server(process.env).listen(Number(process.env.PORT || 10000), "0.0.0.0");
