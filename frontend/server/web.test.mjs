import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { request } from "node:http";
import { server } from "./web.mjs";
const host = "private.onrender.com",
  origin = "https://" + host;
const password = randomBytes(32).toString("hex");
const env = {
  FELO_PASSWORD: password,
  FELO_WRAP: randomBytes(32).toString("base64"),
  RENDER_EXTERNAL_HOSTNAME: host,
};
assert.throws(() => server({ ...env, FELO_PASSWORD: "weak" }));
const app = server(env);
await new Promise((r) => app.listen(0, "127.0.0.1", r));
let cookie = "";
function call(path, body, extra = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: app.address().port,
        path,
        method: body === undefined ? "GET" : "POST",
        headers: {
          host,
          origin,
          cookie,
          "X-Forwarded-Proto": "https",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/x-www-form-urlencoded",
          ...extra,
        },
      },
      (r) => {
        let text = "";
        r.on("data", (d) => (text += d));
        r.on("end", () =>
          resolve({
            text,
            status: r.statusCode,
            cookies: r.headers["set-cookie"],
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}
try {
  assert.equal((await call("/healthz")).status, 200);
  assert.equal(
    (await call("/", undefined, { host: "other.example" })).status,
    403,
  );
  assert.equal(
    (await call("/", undefined, { "x-forwarded-proto": "http" })).status,
    403,
  );
  assert.match((await call("/")).text, /FELO_PASSWORD|كلمة سر FELO/);
  assert.equal(
    (
      await call("/api/binance/portfolio", undefined, {
        "oai-authenticated-user-id": "fake",
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call("/login", "password=" + password, {
        origin: "https://example.org",
      })
    ).status,
    403,
  );
  assert.equal((await call("/login", "password=no")).cookies, undefined);
  const login = await call("/login", "password=" + password);
  assert.equal(login.status, 303);
  assert.match(login.cookies[0], /Secure; HttpOnly/);
  assert(!login.cookies[0].includes(password));
  cookie = login.cookies[0].split(";")[0];
  assert.match((await call("/")).text, /data-connected="0"/);
  globalThis.fetch = async () => new Response(null, { status: 451 });
  const blocked = await call("/connect");
  assert(
    !blocked.text.includes('name="secret"') && blocked.text.includes("451"),
  );
  globalThis.fetch = async () => Response.json({ serverTime: Date.now() });
  assert.match((await call("/connect")).text, /name="secret"/);
  assert.equal((await call("/logout", "")).cookies.length, 3);
  cookie += "0";
  assert.equal((await call("/api/binance/portfolio")).status, 401);
  for (let i = 0; i < 5; i++) await call("/login", "password=wrong");
  assert.equal(
    (await call("/login", "password=" + password)).cookies,
    undefined,
  );
  console.log(
    "PASS owner authentication, host, TLS, CSRF, blocked & ready forms, logout, login limits",
  );
} finally {
  app.close();
}
