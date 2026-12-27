import assert from "node:assert/strict";
import app from "./spot.mjs";
import { randomBytes } from "node:crypto";
const rnd = () => randomBytes(32).toString("hex");
const env = { FELO_WRAP: rnd() },
  origin = "https://owner.example",
  key = rnd(),
  secret = rnd();
const perms = {
  enableReading: true,
  ipRestrict: true,
  enableSpotAndMarginTrading: false,
  enableWithdrawals: false,
  enableInternalTransfer: false,
  enableMargin: false,
  enableFutures: false,
  permitsUniversalTransfer: false,
  enableVanillaOptions: false,
  enableFixApiTrade: false,
  enablePortfolioMarginTrading: false,
};
const calls = [];
globalThis.fetch = async (u, o) => {
  const path = new URL(u).pathname;
  assert.equal(o.method, "GET");
  assert.equal(new URL(u).host, "api.binance.com");
  assert(!u.includes(secret) && !u.includes(key));
  calls.push(path);
  const data = {
    "/api/v3/time": { serverTime: Date.now() },
    "/sapi/v1/account/apiRestrictions": perms,
    "/api/v3/account": {
      accountType: "SPOT",
      canTrade: true,
      balances: [
        { asset: "USDC", free: "25", locked: "0" },
        { asset: "BTC", free: "1", locked: "0" },
      ],
    },
    "/api/v3/openOrders": [],
    "/api/v3/myTrades": [
      {
        id: 1,
        isBuyer: true,
        qty: "1",
        quoteQty: "10",
        price: "10",
        commissionAsset: "USDC",
        commission: "0.2",
        symbol: "BTCUSDC",
        time: 2000,
      },
    ],
  };
  assert(data[path]);
  return Response.json(data[path]);
};
let cookie = "";
const post = new URLSearchParams({ key, secret, remember: "yes" }).toString();
function go(path, body, owner = "u1", extra = {}) {
  return app.fetch(
    new Request(origin + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        origin,
        "Content-Type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "same-origin",
        "X-Felo": "1",
        cookie,
        ...extra,
      },
      body,
    }),
    { ...env, owner },
  );
}
const api = "/api/binance/portfolio";
assert.equal((await go("/", undefined, "")).status, 401);
assert.equal(
  (await go("/connect")).headers.get("Referrer-Policy"),
  "same-origin",
);
for (const origin of ["null", "https://other.example"]) {
  const denied = await go("/connect", post, "u1", { origin });
  assert(!denied.headers.has("set-cookie"));
  assert((await denied.text()).includes("اترّفض".replace("ّ", "")));
  assert.deepEqual(calls, ["/api/v3/time"]);
}
const check = await go("/connect", "probe=1");
assert.equal(check.status, 303);
cookie = check.headers.get("set-cookie").split(";")[0];
assert((await (await go("/check")).text()).includes("نجح اختبار الإرسال"));
cookie = "";
assert.equal((await go(api)).status, 401);
const r = await go("/connect", post);
assert.equal(r.status, 303);
const sc = r.headers.get("set-cookie");
assert(
  sc.includes("HttpOnly") &&
    sc.includes("Secure") &&
    !sc.includes(key) &&
    !sc.includes(secret),
);
cookie = sc.split(";")[0];
assert.equal((await go(api, undefined, "u2")).status, 401);
assert((await (await go("/")).text()).includes('data-connected="1"'));
assert((await (await go("/connect")).text()).includes("مربوط بالفعل"));
const snap = await (await go(api)).json();
assert.equal(snap.balances[1].basis.cost, "10.2");
assert(!JSON.stringify(snap).includes(key));
assert.equal((await go(api)).status, 429);
assert.equal((await go("/api/binance/order", "")).status, 404);
assert(
  (await go("/api/binance/disconnect", "")).headers
    .get("set-cookie")
    .includes("Max-Age=0"),
);
cookie = "";
assert.equal((await go(api)).status, 401);
perms.enableWithdrawals = true;
assert(!(await go("/connect", post, "u3")).headers.has("set-cookie"));
perms.enableWithdrawals = false;
perms.enableSpotAndMarginTrading = true;
assert(!(await go("/connect", post, "u4")).headers.has("set-cookie"));
delete perms.enableSpotAndMarginTrading;
assert(!(await go("/connect", post, "u5")).headers.has("set-cookie"));
assert.equal(calls.filter((x) => x === "/api/v3/account").length, 2);
console.log(
  "PASS isolated sign-in, cookie owner, read only, permission checks, cost, limits and disconnect",
);

globalThis.fetch = async () => new Response(null, { status: 451 });
const restricted = await (await go("/connect")).text();
assert(
  restricted.includes("451") &&
    !restricted.includes('type="password"') &&
    restricted.includes('name="probe"'),
);
console.log("PASS restricted host hides key fields");
