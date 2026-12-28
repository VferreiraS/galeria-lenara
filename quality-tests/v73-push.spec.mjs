// v72 — Push real (Web Push) na Galeria. Spec SEM rede e SEM conta real:
//  - api/push.js (Function da Vercel) carregada com createRequire e fábrica
//    criarHandler({fetch, now, env}) — fetch falso simula JWKS do securetoken,
//    Firestore REST (com precondições/transforms) e push services;
//  - criptografia provada com o vetor do RFC 8291 Apêndice A byte a byte e
//    roundtrip (decifra como o navegador faria);
//  - sw.js real em node:vm (padrão v62-sw) para push/pushsubscriptionchange;
//  - módulo de push do app.js recortado e executado em node:vm com mocks.
// Limites honestos: não prova entrega real por FCM/APNs/Mozilla, o
// comportamento do iOS/Android nem as regras no Firestore de verdade (sem
// emulador). Isso só o teste nos dois celulares prova (matriz no relatório).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const require = createRequire(import.meta.url);
const push = require(path.join(ROOT, "api", "push.js"));
const I = push.__interno;
const b64u = (b) => Buffer.from(b).toString("base64url");
const deB64u = (s) => Buffer.from(s, "base64url");

/* ---------------- RFC 8291 ---------------- */
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  ecdhSecret: "kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs",
  ikm: "S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg",
  prk: "09_eUZGrsvxChDCGRCdkLiDXrReGOEVeSCdCcPBSJSc",
  cek: "oIhVW04MRdy2XN9CiKLxTg",
  nonce: "4h_95klXJ5E_qnoN",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/* Decifra como o user agent (RFC 8291 §3.4 + RFC 8188), para o roundtrip. */
function decifrar(body, uaPrivateB64, uaPublicB64, authB64) {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.setPrivateKey(deB64u(uaPrivateB64));
  const h = (k, d) => crypto.createHmac("sha256", k).update(d).digest();
  const uaPublic = deB64u(uaPublicB64);
  const prkKey = h(deB64u(authB64), ecdh.computeSecret(asPublic));
  const ikm = h(prkKey, Buffer.concat([Buffer.from("WebPush: info\0", "latin1"), uaPublic, asPublic, Buffer.from([1])]));
  const prk = h(salt, ikm);
  const cek = h(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "latin1")).subarray(0, 16);
  const nonce = h(prk, Buffer.from("Content-Encoding: nonce\0\x01", "latin1")).subarray(0, 12);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(ct.subarray(ct.length - 16));
  const pt = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
  let fim = pt.length - 1;
  while (fim >= 0 && pt[fim] === 0) fim--;
  expect(pt[fim], "delimitador de último registro (0x02)").toBe(2);
  return { texto: pt.subarray(0, fim).toString("utf8"), rs, idlen, tamanhoPlain: pt.length };
}

test("RFC 8291 Apêndice A: vetor byte a byte (intermediários e corpo final)", () => {
  const r = I.cifrarPayload(Buffer.from(RFC.plaintext), RFC.uaPublic, RFC.auth, {
    asPrivate: deB64u(RFC.asPrivate),
    salt: deB64u(RFC.salt),
  });
  expect(b64u(r.intermediarios.ecdhSecret)).toBe(RFC.ecdhSecret);
  expect(b64u(r.intermediarios.ikm)).toBe(RFC.ikm);
  expect(b64u(r.intermediarios.prk)).toBe(RFC.prk);
  expect(b64u(r.intermediarios.cek)).toBe(RFC.cek);
  expect(b64u(r.intermediarios.nonce)).toBe(RFC.nonce);
  expect(b64u(r.body)).toBe(RFC.body);
  // cabeçalho aes128gcm: salt | rs=4096 | idlen=65 | as_public
  expect(b64u(r.body.subarray(21, 86))).toBe(RFC.asPublic);
  const volta = decifrar(r.body, RFC.uaPrivate, RFC.uaPublic, RFC.auth);
  expect(volta.texto).toBe(RFC.plaintext);
  expect(volta.rs).toBe(4096);
});

function parCliente() {
  const e = crypto.createECDH("prime256v1");
  e.generateKeys();
  return { p256dh: b64u(e.getPublicKey()), priv: b64u(e.getPrivateKey()), auth: b64u(crypto.randomBytes(16)) };
}

test("roundtrip aleatório com padding fixo: payload sem conteúdo e tamanho constante", () => {
  const c = parCliente();
  const tamanhos = new Set();
  for (const type of ["photo", "chat", "comment", "test"]) {
    const payload = JSON.stringify({ v: 1, type, from: "Lenara" });
    const r = I.cifrarPayload(payload, c.p256dh, c.auth, { padTo: 96 });
    tamanhos.add(r.body.length);
    expect(decifrar(r.body, c.priv, c.p256dh, c.auth).texto).toBe(payload);
  }
  expect(tamanhos.size, "tipo não pode mudar o tamanho cifrado").toBe(1);
});

/* ---------------- VAPID ---------------- */
function parVapid() {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), deB64u(jwk.x), deB64u(jwk.y)]);
  return { publica: b64u(pub), privada: jwk.d, jwk };
}

test("VAPID (RFC 8292): JWT ES256 válido, aud = origem do endpoint, exp ≤ 24h", () => {
  const v = parVapid();
  const k = I.chavesVapid(v.publica, v.privada);
  const agora = 1_800_000_000;
  const jwt = I.jwtVapid("https://fcm.googleapis.com/fcm/send/abc", "https://galeria-lenara.vercel.app", k.privada, agora);
  const [h, p, s] = jwt.split(".");
  expect(JSON.parse(deB64u(h))).toEqual({ typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(deB64u(p));
  expect(claims.aud).toBe("https://fcm.googleapis.com");
  expect(claims.sub).toBe("https://galeria-lenara.vercel.app");
  expect(claims.exp - agora).toBeGreaterThan(0);
  expect(claims.exp - agora).toBeLessThanOrEqual(86400);
  expect(deB64u(s).length, "assinatura IEEE P1363 (r||s) de 64 bytes").toBe(64);
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: v.jwk.x, y: v.jwk.y }, format: "jwk" });
  expect(crypto.verify("sha256", Buffer.from(h + "." + p), { key: pub, dsaEncoding: "ieee-p1363" }, deB64u(s))).toBe(true);
  // par incoerente é recusado (fail-closed)
  const outro = parVapid();
  expect(() => I.chavesVapid(v.publica, outro.privada)).toThrow();
});

test("allowlist de push services (anti-SSRF)", () => {
  const bons = [
    "https://fcm.googleapis.com/fcm/send/abcdefghijk",
    "https://web.push.apple.com/QGx1234567890",
    "https://updates.push.services.mozilla.com/wpush/v2/abcdef",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ];
  const ruins = [
    "http://fcm.googleapis.com/fcm/send/abcdefghijk",
    "https://fcm.googleapis.com.evil.com/fcm/send/abc",
    "https://evilfcm.googleapis.com/fcm/send/abcdef",
    "https://user:pw@fcm.googleapis.com/fcm/send/abc",
    "https://fcm.googleapis.com:8443/fcm/send/abcdef",
    "https://169.254.169.254/latest/meta-data/abc",
    "https://localhost/fcm/send/abcdefghijklmn",
    "https://push.apple.com.evil.org/abcdefghijk",
    "https://firestore.googleapis.com/v1/projects/x",
    "javascript:alert(1)//fcm.googleapis.com",
    "https://fcm.googleapis.com/" + "a".repeat(1100),
  ];
  for (const u of bons) expect(I.endpointOk(u), u).toBe(true);
  for (const u of ruins) expect(I.endpointOk(u), u).toBe(false);
});

/* ---------------- Ambiente falso: JWKS + Firestore REST + push services ---------------- */
const PROJ = "galeria-lenara";
const EMAIL_V = "vitor@exemplo.test";
const EMAIL_L = "lenara@exemplo.test";
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const FS_BASE = "https://firestore.googleapis.com/v1/projects/" + PROJ + "/databases/(default)/documents";

function ambiente(opts = {}) {
  let agora = opts.agora || Date.UTC(2026, 11, 22, 12, 0, 0);
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const kid = "kid-teste-1";
  const jwk = { ...rsa.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const vapid = parVapid();
  const env = {
    VAPID_PUBLIC_KEY: vapid.publica,
    VAPID_PRIVATE_KEY: vapid.privada,
    VAPID_SUBJECT: "https://galeria-lenara.vercel.app",
    FIREBASE_PROJECT_ID: PROJ,
    PUSH_COUPLE_EMAILS: EMAIL_V + "," + EMAIL_L,
    VERCEL_ENV: "production",
    ...(opts.env || {}),
  };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  const docs = new Map(); // caminho relativo -> {fields, updateTime}
  const pushCalls = [];
  const fsCalls = [];
  const pushStatus = new Map(); // endpoint -> status
  const tokensValidos = new Set();
  let tick = 0;
  const iso = () => new Date(agora).toISOString().replace("Z", String(++tick).padStart(3, "0") + "Z");

  function token(claims = {}, cab = {}) {
    const s = Math.floor(agora / 1000);
    const header = { alg: "RS256", kid, typ: "JWT", ...cab };
    const payload = {
      iss: "https://securetoken.google.com/" + PROJ,
      aud: PROJ,
      auth_time: s - 100,
      user_id: "uid-vitor",
      sub: "uid-vitor",
      iat: s - 10,
      exp: s + 3600,
      email: EMAIL_V,
      email_verified: true,
      firebase: { sign_in_provider: "google.com", identities: {} },
      ...claims,
    };
    const dados = b64u(JSON.stringify(header)) + "." + b64u(JSON.stringify(payload));
    const t = dados + "." + b64u(crypto.sign("RSA-SHA256", Buffer.from(dados), rsa.privateKey));
    tokensValidos.add(t);
    return t;
  }
  const tokVitor = () => token();
  const tokLenara = () => token({ sub: "uid-lenara", user_id: "uid-lenara", email: EMAIL_L });

  const resp = (status, json, headers = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => headers[k.toLowerCase()] || null },
    json: async () => {
      if (json === undefined) throw new Error("sem json");
      return json;
    },
  });
  function aplicarCommit(corpo) {
    const w = corpo.writes[0];
    const rel = w.update.name.split("/documents/")[1];
    const atual = docs.get(rel);
    const pre = w.currentDocument || {};
    if (pre.exists === false && atual) return resp(409, { error: { status: "ALREADY_EXISTS" } });
    if (pre.exists === true && !atual) return resp(404, { error: { status: "NOT_FOUND" } });
    if (pre.updateTime && (!atual || atual.updateTime !== pre.updateTime))
      return resp(400, { error: { status: "FAILED_PRECONDITION" } });
    let fields;
    if (w.updateMask) {
      fields = { ...(atual ? atual.fields : {}) };
      for (const k of w.updateMask.fieldPaths) {
        if (k in w.update.fields) fields[k] = w.update.fields[k];
        else delete fields[k];
      }
    } else fields = { ...w.update.fields };
    const ts = new Date(agora).toISOString();
    for (const t of w.updateTransforms || []) {
      expect(t.setToServerValue).toBe("REQUEST_TIME");
      fields[t.fieldPath] = { timestampValue: ts };
    }
    docs.set(rel, { fields, updateTime: iso() });
    return resp(200, { writeResults: [{}] });
  }
  async function fetchFalso(url, init = {}) {
    url = String(url);
    expect(init.redirect, "fetch do servidor nunca segue redirect").toBe("manual");
    if (url === JWKS_URL) return resp(200, { keys: [jwk] }, { "cache-control": "public, max-age=3600" });
    if (url.startsWith(FS_BASE)) {
      const auth = (init.headers || {}).Authorization || "";
      fsCalls.push({ url, method: init.method, auth, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      if (!tokensValidos.has(auth.replace(/^Bearer /, ""))) return resp(401, { error: { status: "UNAUTHENTICATED" } });
      if (opts.firestoreNega) return resp(403, { error: { status: "PERMISSION_DENIED" } });
      const resto = url.slice(FS_BASE.length);
      if (resto === ":commit") return aplicarCommit(JSON.parse(init.body));
      const [rel, qs] = resto.slice(1).split("?");
      if (init.method === "DELETE") {
        docs.delete(rel);
        return resp(200, {});
      }
      if (qs) {
        const partes = rel.split("/").length;
        const documents = [...docs.entries()]
          .filter(([k]) => k.startsWith(rel + "/") && k.split("/").length === partes + 1)
          .map(([k, v]) => ({ name: "projects/" + PROJ + "/databases/(default)/documents/" + k, fields: v.fields, updateTime: v.updateTime }));
        return resp(200, documents.length ? { documents } : {});
      }
      const d = docs.get(rel);
      if (!d) return resp(404, { error: { status: "NOT_FOUND" } });
      return resp(200, { name: "projects/" + PROJ + "/databases/(default)/documents/" + rel, fields: d.fields, updateTime: d.updateTime });
    }
    // qualquer outra coisa = push service
    pushCalls.push({ url, headers: init.headers, body: init.body });
    if (!I.endpointOk(url)) throw new Error("SSRF: servidor tentou buscar " + url);
    return resp(pushStatus.get(url) || 201, undefined);
  }
  const handler = push.criarHandler({ fetch: fetchFalso, now: () => agora, env: () => env });

  async function chamar({ method = "POST", token: tok, body, headers = {} } = {}) {
    const h = { host: "galeria-lenara.vercel.app", ...headers };
    if (tok) h.authorization = "Bearer " + tok;
    if (body !== undefined && typeof body !== "string") h["content-type"] = "application/json";
    const req = { method, headers: h, body };
    return new Promise((ok) => {
      const res = {
        statusCode: 200,
        cabecalhos: {},
        setHeader(k, v) {
          this.cabecalhos[k.toLowerCase()] = v;
        },
        end(b) {
          ok({ status: this.statusCode, headers: this.cabecalhos, texto: b, json: JSON.parse(b) });
        },
      };
      handler(req, res);
    });
  }
  function inscricao(host = "fcm.googleapis.com") {
    const c = parCliente();
    const endpoint = host === "fcm.googleapis.com"
      ? "https://fcm.googleapis.com/fcm/send/" + crypto.randomBytes(12).toString("hex")
      : "https://" + host + "/" + crypto.randomBytes(12).toString("hex");
    return { c, sub: { endpoint, expirationTime: null, keys: { p256dh: c.p256dh, auth: c.auth } } };
  }
  return {
    env, docs, pushCalls, fsCalls, pushStatus, chamar, token, handler, tokVitor, tokLenara, inscricao, vapid,
    avancar: (ms) => { agora += ms; },
    agora: () => agora,
  };
}

const idDe = (endpoint) => crypto.createHash("sha256").update(endpoint).digest("hex");

test("métodos: 405 fora de GET/POST, sem CORS e sempre no-store", async () => {
  const a = ambiente();
  for (const method of ["PUT", "DELETE", "PATCH", "OPTIONS"]) {
    const r = await a.chamar({ method, token: a.tokVitor(), body: { action: "test" } });
    expect(r.status, method).toBe(405);
    expect(r.headers.allow).toBe("GET, POST");
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  }
});

test("GET devolve só a chave PÚBLICA; sem env ou fora de produção → 503", async () => {
  const a = ambiente();
  const r = await a.chamar({ method: "GET" });
  expect(r.status).toBe(200);
  expect(r.json).toEqual({ vapidPublicKey: a.vapid.publica });
  expect(r.texto).not.toContain(a.vapid.privada);
  expect(r.headers["cache-control"]).toBe("no-store");
  for (const env of [{ VERCEL_ENV: "preview" }, { VERCEL_ENV: "development" }, { VAPID_PRIVATE_KEY: undefined },
    { PUSH_COUPLE_EMAILS: "so-um@exemplo.test" }, { FIREBASE_PROJECT_ID: undefined }, { VAPID_SUBJECT: "ftp://x" }]) {
    const b = ambiente({ env });
    expect((await b.chamar({ method: "GET" })).status, JSON.stringify(env)).toBe(503);
    expect((await b.chamar({ token: b.tokVitor(), body: { action: "test" } })).status).toBe(503);
  }
});

test("token: 401 sem/forjado/expirado/aud errado; 403 fora do casal, não verificado ou provedor estranho", async () => {
  const a = ambiente();
  const corpo = { action: "send", type: "photo" };
  expect((await a.chamar({ body: corpo })).status).toBe(401);
  expect((await a.chamar({ body: corpo, headers: { authorization: "Basic abc" } })).status).toBe(401);
  const t = a.tokVitor();
  const forjado = t.slice(0, t.lastIndexOf(".") + 1) + b64u(crypto.randomBytes(256));
  expect((await a.chamar({ token: forjado, body: corpo })).status).toBe(401);
  // payload trocado com assinatura antiga
  const [h, , s] = t.split(".");
  const outroPayload = b64u(JSON.stringify({ ...JSON.parse(deB64u(t.split(".")[1])), email: EMAIL_L }));
  expect((await a.chamar({ token: [h, outroPayload, s].join("."), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ alg: undefined }, { alg: "none" }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({}, { kid: "desconhecido" }), body: corpo })).status).toBe(401);
  const s0 = Math.floor(a.agora() / 1000);
  expect((await a.chamar({ token: a.token({ exp: s0 - 3600 }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ aud: "outro-projeto" }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ iss: "https://securetoken.google.com/outro" }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ iat: s0 + 3600 }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ sub: "" }), body: corpo })).status).toBe(401);
  expect((await a.chamar({ token: a.token({ email: "intruso@exemplo.test" }), body: corpo })).status).toBe(403);
  expect((await a.chamar({ token: a.token({ email_verified: false }), body: corpo })).status).toBe(403);
  expect((await a.chamar({ token: a.token({ firebase: { sign_in_provider: "anonymous" } }), body: corpo })).status).toBe(403);
  // e-mail com maiúsculas/espaço ainda é do casal
  expect((await a.chamar({ token: a.token({ email: " Vitor@Exemplo.TEST" }), body: corpo })).status).toBe(200);
});

test("payload inválido → 400; corpo grande → 413", async () => {
  const a = ambiente();
  const t = a.tokVitor();
  const { sub } = a.inscricao();
  const ruins = [
    "nao-json{",
    [],
    { action: "apagar-tudo" },
    { action: "send", type: "dinheiro" },
    { action: "send", type: "chat", text: "oi amor" },
    { action: "send", type: "chat", to: "Vitor" },
    { action: "test", type: "photo" },
    { action: "subscribe" },
    { action: "subscribe", subscription: { ...sub, extra: 1 } },
    { action: "subscribe", subscription: { ...sub, keys: { p256dh: "AAAA", auth: sub.keys.auth } } },
    { action: "subscribe", subscription: { ...sub, keys: { p256dh: sub.keys.p256dh, auth: "curto" } } },
    { action: "subscribe", subscription: { ...sub, expirationTime: "amanhã" } },
    { action: "subscribe", subscription: sub, platform: "nokia" },
    { action: "subscribe", subscription: sub, email: EMAIL_V },
    { action: "unsubscribe", endpoint: "https://evil.example/x123456789012" },
  ];
  for (const body of ruins) {
    const r = await a.chamar({ token: t, body });
    expect(r.status, JSON.stringify(body).slice(0, 80)).toBe(400);
  }
  // ponto fora da curva P-256 (65 bytes, prefixo 04) também é recusado
  const fora = b64u(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]));
  expect((await a.chamar({ token: t, body: { action: "subscribe", subscription: { ...sub, keys: { p256dh: fora, auth: sub.keys.auth } } } })).status).toBe(400);
  const grande = { action: "test", lixo: "x".repeat(20000) };
  expect((await a.chamar({ token: t, body: grande })).status).toBe(413);
  expect((await a.chamar({ token: t, body: JSON.stringify(grande) })).status).toBe(413);
  expect((await a.chamar({ token: t, body: { action: "test" }, headers: { "content-length": "99999" } })).status).toBe(413);
  expect(a.docs.size, "nada gravado por payload inválido").toBe(0);
  // req.body da Vercel lança com JSON inválido; sem corpo → 400 (nunca 500/pendurado)
  const viaReq = (req) => new Promise((ok) => a.handler(req, { setHeader() {}, end(b) { ok({ status: this.statusCode, b }); } }));
  const req = { method: "POST", headers: { authorization: "Bearer " + t } };
  Object.defineProperty(req, "body", { get() { throw new Error("Invalid JSON"); } });
  expect((await viaReq(req)).status).toBe(400);
  expect((await viaReq({ method: "POST", headers: { authorization: "Bearer " + t }, body: undefined })).status).toBe(400);
  // JWKS/Firestore fora do ar: 503/502 honestos, nunca 500
  const semRede = push.criarHandler({ env: () => a.env, fetch: async () => { throw new Error("sem rede"); } });
  const r = await new Promise((ok) => semRede({ method: "POST", headers: { authorization: "Bearer " + t }, body: { action: "test" } },
    { setHeader() {}, end(b) { ok({ status: this.statusCode }); } }));
  expect(r.status).toBe(503);
});

test("endpoint fora da allowlist é recusado na inscrição (anti-SSRF)", async () => {
  const a = ambiente();
  for (const host of ["evil.example", "fcm.googleapis.com.evil.com", "127.0.0.1", "metadata.google.internal"]) {
    const { sub } = a.inscricao(host);
    const r = await a.chamar({ token: a.tokVitor(), body: { action: "subscribe", subscription: sub } });
    expect(r.status, host).toBe(400);
  }
  expect(a.docs.size).toBe(0);
  expect(a.pushCalls.length).toBe(0);
});

test("subscribe grava doc mínimo em users/{papel}/pushSubs/{sha256(endpoint)} com o token do usuário", async () => {
  const a = ambiente();
  const t = a.tokLenara();
  const { sub } = a.inscricao();
  const r = await a.chamar({ token: t, body: { action: "subscribe", subscription: sub, platform: "android" } });
  expect(r.status).toBe(200);
  const rel = "users/Lenara/pushSubs/" + idDe(sub.endpoint);
  const d = a.docs.get(rel);
  expect(d, "doc no caminho do papel do token").toBeTruthy();
  expect(Object.keys(d.fields).sort()).toEqual(
    ["createdAt", "endpoint", "expirationTime", "keyId", "keys", "originHost", "platform", "role", "uid", "updatedAt"].sort(),
  );
  expect(d.fields.role.stringValue).toBe("Lenara");
  expect(d.fields.uid.stringValue).toBe("uid-lenara");
  expect(d.fields.platform.stringValue).toBe("android");
  expect(d.fields.keyId.stringValue).toMatch(/^[a-f0-9]{16}$/);
  expect(JSON.stringify(d.fields)).not.toContain(EMAIL_L);
  expect(d.fields.createdAt.timestampValue).toBeTruthy();
  // toda chamada ao Firestore usou o ID token do próprio usuário (sem service account)
  expect(a.fsCalls.length).toBeGreaterThan(0);
  for (const c of a.fsCalls) expect(c.auth).toBe("Bearer " + t);
  // idempotente: reenviar não duplica e preserva createdAt
  const criado = d.fields.createdAt.timestampValue;
  a.avancar(60000);
  expect((await a.chamar({ token: t, body: { action: "subscribe", subscription: sub, platform: "android" } })).status).toBe(200);
  const d2 = a.docs.get(rel);
  expect(d2.fields.createdAt.timestampValue).toBe(criado);
  expect(d2.fields.updatedAt.timestampValue).not.toBe(criado);
  expect([...a.docs.keys()].filter((k) => k.includes("/pushSubs/")).length).toBe(1);
});

test("mesmo aparelho troca de conta: inscrição sai do papel antigo (remetente não recebe o próprio)", async () => {
  const a = ambiente();
  const { sub } = a.inscricao();
  await a.chamar({ token: a.tokVitor(), body: { action: "subscribe", subscription: sub } });
  expect(a.docs.has("users/Vitor/pushSubs/" + idDe(sub.endpoint))).toBe(true);
  await a.chamar({ token: a.tokLenara(), body: { action: "subscribe", subscription: sub } });
  expect(a.docs.has("users/Vitor/pushSubs/" + idDe(sub.endpoint))).toBe(false);
  expect(a.docs.has("users/Lenara/pushSubs/" + idDe(sub.endpoint))).toBe(true);
});

test("teto de 6 inscrições por papel: poda as mais antigas", async () => {
  const a = ambiente();
  const t = a.tokVitor();
  const subs = [];
  for (let i = 0; i < 8; i++) {
    const { sub } = a.inscricao();
    subs.push(sub);
    await a.chamar({ token: t, body: { action: "subscribe", subscription: sub } });
    a.avancar(1000);
  }
  const ids = [...a.docs.keys()].filter((k) => k.startsWith("users/Vitor/pushSubs/"));
  expect(ids.length).toBe(6);
  expect(ids).not.toContain("users/Vitor/pushSubs/" + idDe(subs[0].endpoint));
  expect(ids).toContain("users/Vitor/pushSubs/" + idDe(subs[7].endpoint));
});

async function casalInscrito(a) {
  const v = a.inscricao();
  const l = a.inscricao();
  expect((await a.chamar({ token: a.tokVitor(), body: { action: "subscribe", subscription: v.sub } })).status).toBe(200);
  expect((await a.chamar({ token: a.tokLenara(), body: { action: "subscribe", subscription: l.sub } })).status).toBe(200);
  return { v, l };
}

test("send: só o parceiro recebe, payload cifrado sem conteúdo, cabeçalhos Web Push corretos", async () => {
  const a = ambiente();
  const { v, l } = await casalInscrito(a);
  const r = await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "photo" } });
  expect(r.status).toBe(200);
  expect(r.json).toEqual({ ok: true, sent: 1, removed: 0, failed: 0 });
  expect(a.pushCalls.length).toBe(1);
  const c = a.pushCalls[0];
  expect(c.url).toBe(l.sub.endpoint);
  expect(a.pushCalls.some((x) => x.url === v.sub.endpoint), "remetente nunca recebe o próprio").toBe(false);
  expect(c.headers["Content-Encoding"]).toBe("aes128gcm");
  expect(c.headers.TTL).toBe("86400");
  expect(c.headers.Urgency).toBe("normal");
  expect(c.headers.Topic).toBe("galeria-photo");
  expect(c.headers.Topic).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
  const m = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(c.headers.Authorization);
  expect(m).toBeTruthy();
  expect(m[2]).toBe(a.vapid.publica);
  expect(JSON.parse(deB64u(m[1].split(".")[1])).aud).toBe("https://fcm.googleapis.com");
  const texto = decifrar(c.body, l.c.priv, l.c.p256dh, l.c.auth).texto;
  expect(JSON.parse(texto)).toEqual({ v: 1, type: "photo", from: "Vitor" });
  for (const proibido of [EMAIL_V, EMAIL_L, "data:", "http", "oi amor"]) expect(texto).not.toContain(proibido);
  // chat: urgência alta
  a.avancar(16000);
  await a.chamar({ token: a.tokLenara(), body: { action: "send", type: "chat" } });
  const ultimo = a.pushCalls[a.pushCalls.length - 1];
  expect(ultimo.url).toBe(v.sub.endpoint);
  expect(ultimo.headers.Urgency).toBe("high");
  expect(JSON.parse(decifrar(ultimo.body, v.c.priv, v.c.p256dh, v.c.auth).texto)).toEqual({ v: 1, type: "chat", from: "Lenara" });
});

test("send: 404/410 remove inscrição morta; 429/5xx/rede mantêm a válida", async () => {
  const a = ambiente();
  const t = a.tokLenara();
  const mortas = [a.inscricao(), a.inscricao()];
  const vivas = [a.inscricao(), a.inscricao()];
  for (const x of [...mortas, ...vivas]) await a.chamar({ token: a.tokVitor(), body: { action: "subscribe", subscription: x.sub } });
  a.pushStatus.set(mortas[0].sub.endpoint, 410);
  a.pushStatus.set(mortas[1].sub.endpoint, 404);
  a.pushStatus.set(vivas[0].sub.endpoint, 429);
  a.pushStatus.set(vivas[1].sub.endpoint, 503);
  const r = await a.chamar({ token: t, body: { action: "send", type: "like" } });
  expect(r.json).toEqual({ ok: true, sent: 0, removed: 2, failed: 2 });
  for (const x of mortas) expect(a.docs.has("users/Vitor/pushSubs/" + idDe(x.sub.endpoint))).toBe(false);
  for (const x of vivas) expect(a.docs.has("users/Vitor/pushSubs/" + idDe(x.sub.endpoint))).toBe(true);
});

test("cooldown 15 s por remetente (429 + Retry-After); sem inscrição do destino não consome", async () => {
  const a = ambiente();
  // Lenara sem inscrição: Vitor envia → sent 0 e nenhum doc de rate
  const v = a.inscricao();
  await a.chamar({ token: a.tokVitor(), body: { action: "subscribe", subscription: v.sub } });
  const r0 = await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "chat" } });
  expect(r0.json.sent).toBe(0);
  expect(a.docs.has("users/Vitor/pushMeta/rate")).toBe(false);
  const l = a.inscricao();
  await a.chamar({ token: a.tokLenara(), body: { action: "subscribe", subscription: l.sub } });
  expect((await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "chat" } })).json.sent).toBe(1);
  const rate = a.docs.get("users/Vitor/pushMeta/rate");
  expect(Object.keys(rate.fields).sort()).toEqual(["lastSendAt", "lastType", "role"]);
  a.avancar(5000);
  const r2 = await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "chat" } });
  expect(r2.status).toBe(429);
  expect(Number(r2.headers["retry-after"])).toBeGreaterThan(0);
  expect(a.pushCalls.length).toBe(1);
  // cooldown é por remetente: Lenara segue livre
  expect((await a.chamar({ token: a.tokLenara(), body: { action: "send", type: "comment" } })).json.sent).toBe(1);
  a.avancar(11000);
  expect((await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "chat" } })).json.sent).toBe(1);
});

test("envio re-confere allowlist, idade (180 dias) e chave VAPID das inscrições gravadas", async () => {
  const a = ambiente();
  const l = a.inscricao();
  await a.chamar({ token: a.tokLenara(), body: { action: "subscribe", subscription: l.sub } });
  // doc envenenado direto no Firestore (ex.: regra antiga permissiva)
  const evil = "https://evil.example/roubo-1234567890";
  a.docs.set("users/Lenara/pushSubs/" + idDe(evil), {
    fields: {
      endpoint: { stringValue: evil },
      keys: { mapValue: { fields: { p256dh: { stringValue: l.c.p256dh }, auth: { stringValue: l.c.auth } } } },
      role: { stringValue: "Lenara" }, uid: { stringValue: "uid-lenara" },
    },
    updateTime: "x",
  });
  const r = await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "story" } });
  expect(r.json.sent).toBe(1);
  expect(a.pushCalls.map((c) => c.url)).toEqual([l.sub.endpoint]);
  // envelhece 181 dias → ignorada
  a.avancar(181 * 86400000);
  const r2 = await a.chamar({ token: a.tokVitor(), body: { action: "send", type: "story" } });
  expect(r2.json.sent).toBe(0);
});

test("test: só para os aparelhos de quem chama", async () => {
  const a = ambiente();
  const { v, l } = await casalInscrito(a);
  const r = await a.chamar({ token: a.tokVitor(), body: { action: "test" } });
  expect(r.json.sent).toBe(1);
  expect(a.pushCalls.map((c) => c.url)).toEqual([v.sub.endpoint]);
  expect(a.pushCalls.some((c) => c.url === l.sub.endpoint)).toBe(false);
  expect(JSON.parse(decifrar(a.pushCalls[0].body, v.c.priv, v.c.p256dh, v.c.auth).texto).type).toBe("test");
});

test("unsubscribe apaga só a inscrição do próprio papel", async () => {
  const a = ambiente();
  const { v, l } = await casalInscrito(a);
  expect((await a.chamar({ token: a.tokVitor(), body: { action: "unsubscribe", endpoint: v.sub.endpoint } })).status).toBe(200);
  expect(a.docs.has("users/Vitor/pushSubs/" + idDe(v.sub.endpoint))).toBe(false);
  // Vitor tentando apagar a da Lenara pelo endpoint: só mexe no caminho dele
  await a.chamar({ token: a.tokVitor(), body: { action: "unsubscribe", endpoint: l.sub.endpoint } });
  expect(a.docs.has("users/Lenara/pushSubs/" + idDe(l.sub.endpoint))).toBe(true);
});

test("App Check: token do cliente é repassado ao Firestore só quando presente e bem formado", async () => {
  const a = ambiente();
  const { sub } = a.inscricao();
  const t = a.tokVitor();
  await a.chamar({ token: t, body: { action: "subscribe", subscription: sub } });
  expect(a.fsCalls.every((c) => !("X-Firebase-AppCheck" in (c.headers || {})))).toBe(true);
  const ac = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJhcHAifQ.c2ln";
  const antes = a.fsCalls.length;
  await a.chamar({ token: t, body: { action: "subscribe", subscription: sub }, headers: { "x-firebase-appcheck": ac } });
  const novas = a.fsCalls.slice(antes);
  expect(novas.length).toBeGreaterThan(0);
  for (const c of novas) expect(c.headers["X-Firebase-AppCheck"]).toBe(ac);
  const antes2 = a.fsCalls.length;
  await a.chamar({ token: t, body: { action: "subscribe", subscription: sub }, headers: { "x-firebase-appcheck": "ruim\r\nX: y" } });
  for (const c of a.fsCalls.slice(antes2)) expect(c.headers["X-Firebase-AppCheck"]).toBeUndefined();
});

test("Firestore negando (regra) vira 403 sem vazar detalhe", async () => {
  const a = ambiente({ firestoreNega: true });
  const { sub } = a.inscricao();
  const t = a.tokVitor();
  const r = await a.chamar({ token: t, body: { action: "subscribe", subscription: sub } });
  expect(r.status).toBe(403);
  expect(r.texto).not.toContain(t);
  expect(r.texto).not.toContain(sub.endpoint);
});

test("api/push.js: nada de log de token/endpoint/chave e nada de segredo no código", () => {
  const src = ler("api/push.js");
  expect(src).not.toMatch(/console\.(log|info|warn|error|debug)\(/);
  expect(src).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
  expect(src).toContain("env.VAPID_PRIVATE_KEY");
  expect(src).not.toMatch(/Access-Control-Allow-Origin/i);
});

/* ---------------- Service worker (node:vm, padrão v62-sw) ---------------- */
function carregarSwPush({ fetchImpl } = {}) {
  const handlers = {};
  const mostradas = [];
  const inscricoes = [];
  const mensagens = [];
  const ORIGEM = "https://galeria.exemplo";
  const self = {
    addEventListener: (t, fn) => {
      handlers[t] = fn;
    },
    skipWaiting: () => Promise.resolve(),
    registration: {
      scope: ORIGEM + "/",
      showNotification: async (title, opts) => {
        mostradas.push({ title, ...opts });
      },
      pushManager: {
        subscribe: async (opts) => {
          inscricoes.push(opts);
          return { endpoint: "https://fcm.googleapis.com/fcm/send/novo" };
        },
      },
    },
  };
  const ctx = {
    self,
    caches: { open: async () => ({}), keys: async () => [], match: async () => null },
    fetch: fetchImpl || (async () => ({ ok: false })),
    clients: { matchAll: async () => [{ url: ORIGEM + "/app/", postMessage: (m) => mensagens.push(m) }], claim: async () => {} },
    location: { origin: ORIGEM },
    URL, Response: class {}, atob, setTimeout, clearTimeout, console,
  };
  vm.createContext(ctx);
  vm.runInContext(ler("sw.js"), ctx);
  async function disparar(tipo, evento) {
    const esperas = [];
    handlers[tipo]({ ...evento, waitUntil: (p) => esperas.push(p) });
    expect(esperas.length, tipo + " precisa de waitUntil").toBe(1);
    await Promise.all(esperas);
  }
  return { handlers, mostradas, inscricoes, mensagens, disparar };
}
const dadosPush = (obj) => ({ json: () => (typeof obj === "string" ? JSON.parse(obj) : obj) });

test("SW push: texto de tabela fixa, tag por tipo, url no escopo; payload ruim → genérica (sempre mostra)", async () => {
  const sw = carregarSwPush();
  await sw.disparar("push", { data: dadosPush({ v: 1, type: "photo", from: "Lenara" }) });
  expect(sw.mostradas[0]).toMatchObject({
    title: "Vitor & Lenara 🌻",
    body: "Lenara publicou uma foto 🌻",
    tag: "galeria-push-photo",
    renotify: true, // 28/12: mesmo tipo alerta de novo
    data: { url: "./app/" },
  });
  expect(sw.mostradas[0].icon).toMatch(/^\.\/icons\/icon-192\.png\?v=\d+$/);
  await sw.disparar("push", { data: dadosPush({ v: 1, type: "chat", from: "Vitor" }) });
  expect(sw.mostradas[1].body).toBe("Vitor mandou uma mensagem 🌻");
  expect(sw.mostradas[1].tag).toBe("galeria-push-chat");
  const ruins = [
    null,
    dadosPush("{quebrado"),
    dadosPush({ v: 2, type: "photo", from: "Lenara" }),
    dadosPush({ v: 1, type: "<img src=x>", from: "Lenara" }),
    dadosPush({ v: 1, type: "photo", from: "Hacker" }),
    dadosPush({ v: 1, type: "constructor", from: "Vitor" }),
    dadosPush([1, 2]),
  ];
  for (const data of ruins) await sw.disparar("push", { data });
  for (const n of sw.mostradas.slice(2)) {
    expect(n.body).toBe("Novidade na galeria 🌻");
    expect(n.tag).toBe("galeria-push-geral");
    expect(n.data.url).toBe("./app/");
  }
  expect(sw.mostradas.length).toBe(2 + ruins.length);
});

test("SW pushsubscriptionchange: chave de GET api/push, re-assina e avisa as abas; sem rede não quebra", async () => {
  const v = parVapid();
  const pedidos = [];
  const sw = carregarSwPush({
    fetchImpl: async (url, init) => {
      pedidos.push({ url, init });
      return { ok: true, json: async () => ({ vapidPublicKey: v.publica }) };
    },
  });
  await sw.disparar("pushsubscriptionchange", { oldSubscription: null, newSubscription: null });
  expect(pedidos.map((p) => p.url)).toEqual(["https://galeria.exemplo/api/push"]);
  expect(pedidos[0].init.method || "GET").toBe("GET");
  expect(sw.inscricoes.length).toBe(1);
  expect(sw.inscricoes[0].userVisibleOnly).toBe(true);
  expect(Buffer.from(sw.inscricoes[0].applicationServerKey).toString("base64url")).toBe(v.publica);
  expect(sw.mensagens).toEqual([{ type: "galeria-push-renovada" }]);
  const semRede = carregarSwPush({ fetchImpl: async () => { throw new Error("offline"); } });
  await semRede.disparar("pushsubscriptionchange", {});
  expect(semRede.inscricoes.length).toBe(0);
});

test("SW: notificationclick continua validando escopo e fetch ignora /api (sem cache)", () => {
  const sw = ler("sw.js");
  expect(sw).toContain("parsed.origin !== scope.origin || !parsed.pathname.startsWith(scope.pathname)");
  expect(sw).toContain('if (req.method !== "GET") return;');
  // /api/push não tem extensão nem ?v= → nenhum respondWith (rede direta)
  const assets = sw.slice(sw.indexOf("const ASSETS = ["), sw.indexOf("];", sw.indexOf("const ASSETS = [")));
  expect(assets).not.toContain("api"); // /api/push fora do precache
});

/* ---------------- Cliente (módulo do app.js em node:vm) ---------------- */
function recortarModuloPush() {
  const app = ler("app.js");
  const ini = app.indexOf("function fetchComPrazo(");
  const fim = app.indexOf("/* ---------------- Backup automático por e-mail");
  expect(ini).toBeGreaterThan(0);
  expect(fim).toBeGreaterThan(ini);
  return app.slice(ini, fim);
}
function clienteFalso(opts = {}) {
  const v = opts.vapid || parVapid();
  const log = { fetch: [], subscribe: 0, unsubscribe: 0, logout: 0, permissao: 0, snack: [] };
  let atual = opts.subExistente || null;
  const mkSub = (chave) => {
    const c = parCliente();
    const sub = {
      endpoint: "https://fcm.googleapis.com/fcm/send/" + crypto.randomBytes(8).toString("hex"),
      options: { applicationServerKey: chave.buffer.slice(chave.byteOffset, chave.byteOffset + chave.byteLength) },
      toJSON: () => ({ endpoint: sub.endpoint, expirationTime: null, keys: { p256dh: c.p256dh, auth: c.auth } }),
      unsubscribe: async () => {
        log.unsubscribe++;
        if (atual === sub) atual = null;
        return true;
      },
    };
    return sub;
  };
  const reg = {
    pushManager: {
      getSubscription: async () => atual,
      subscribe: async (o) => {
        log.subscribe++;
        atual = mkSub(o.applicationServerKey);
        return atual;
      },
    },
  };
  const store = new Map(Object.entries(opts.ls || {}));
  const Notification = {
    permission: opts.permissao || "default",
    requestPermission: async () => {
      log.permissao++;
      Notification.permission = opts.respostaPermissao || "granted";
      return Notification.permission;
    },
  };
  const ctx = {
    navigator: {
      userAgent: opts.ua || "Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/130",
      maxTouchPoints: opts.ios ? 5 : 0,
      standalone: opts.standalone,
      onLine: true,
      serviceWorker: { ready: Promise.resolve(reg), getRegistration: async () => reg, addEventListener: () => {} },
    },
    Notification,
    PushManager: function () {},
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, val) => store.set(k, String(val)),
      removeItem: (k) => store.delete(k),
    },
    matchMedia: () => ({ matches: !!opts.standalone }),
    GaleriaSync: {
      getIdToken: async () => "tok.do.usuario",
      logout: () => {
        log.logout++;
        log.ordem = (log.ordem || []).concat("logout");
      },
    },
    fetch: async (url, init = {}) => {
      log.fetch.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
      log.ordem = (log.ordem || []).concat((init.method || "GET") + (init.body ? ":" + JSON.parse(init.body).action : ""));
      if (opts.fetchFalha) throw new Error("rede");
      if (!init.method || init.method === "GET") return { ok: true, status: 200, json: async () => ({ vapidPublicKey: v.publica }) };
      return { ok: opts.postStatus ? false : true, status: opts.postStatus || 200, json: async () => ({ ok: true, sent: 1 }) };
    },
    AbortController, setTimeout, clearTimeout, atob, btoa, Promise, Uint8Array, JSON, Error,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const prefixo = 'var profile = { role: "' + (opts.papel || "Vitor") + '" }; var authorized = ' + (opts.autorizado !== false) + '; var gateEntered = true' +
    "; function $(id) { return null; } function snackbar(m) { __snack(m); }\n";
  ctx.__snack = (m) => log.snack.push(m);
  vm.runInContext(prefixo + recortarModuloPush() +
    "\n;globalThis.__p = { pushGarantir, pushDesativar, pushAutoCura, pushSuporte, notifyPartnerPush, sairDaConta, pushCobre," +
    " estado: () => ({ ativo: pushAtivo, erro: pushUltimoErro }), setProfile: (r) => { profile.role = r; } };", ctx);
  return { p: ctx.__p, log, store, v, reg, ctx, atual: () => atual, mkSub };
}

test("cliente: ativar pede permissão no toque, inscreve com a chave do servidor e registra com Bearer", async () => {
  const c = clienteFalso();
  await c.p.pushGarantir(true);
  expect(c.log.permissao).toBe(1);
  expect(c.log.subscribe).toBe(1);
  const get = c.log.fetch.find((f) => !f.init.method);
  expect(get.url).toBe("/api/push");
  const post = c.log.fetch.find((f) => f.init.method === "POST");
  expect(post.url).toBe("/api/push");
  expect(post.init.headers.Authorization).toBe("Bearer tok.do.usuario");
  expect(post.body.action).toBe("subscribe");
  expect(post.body.platform).toBe("android");
  expect(Object.keys(post.body.subscription).sort()).toEqual(["endpoint", "expirationTime", "keys"]);
  expect(Buffer.from(c.atual().options.applicationServerKey).toString("base64url")).toBe(c.v.publica);
  expect(c.store.get("galeria-push-optin-Vitor")).toBe("1");
  expect(c.store.get("galeria-push-dono")).toBe("Vitor");
  expect(c.p.estado().ativo).toBe(true);
  expect(c.p.pushCobre()).toBe(true);
});

test("cliente: reaproveita inscrição com a mesma chave; troca se a chave mudou ou o dono é outro", async () => {
  const c = clienteFalso({ permissao: "granted" });
  await c.p.pushGarantir(false);
  const primeira = c.atual();
  await c.p.pushGarantir(false);
  expect(c.atual()).toBe(primeira);
  expect(c.log.subscribe).toBe(1);
  expect(c.log.permissao, "sem toque, sem pedido de permissão").toBe(0);
  // chave pública nova no servidor
  const outra = clienteFalso({ permissao: "granted", subExistente: null });
  await outra.p.pushGarantir(false);
  const antiga = outra.atual();
  antiga.options.applicationServerKey = new Uint8Array(65).fill(4).buffer;
  await outra.p.pushGarantir(false);
  expect(outra.log.unsubscribe).toBe(1);
  expect(outra.atual()).not.toBe(antiga);
  // dono anterior era a Lenara
  const troca = clienteFalso({ permissao: "granted", ls: { "galeria-push-dono": "Lenara" } });
  await troca.p.pushGarantir(false);
  const sub1 = troca.atual();
  troca.store.set("galeria-push-dono", "Lenara");
  await troca.p.pushGarantir(false);
  expect(troca.atual()).not.toBe(sub1);
});

test("cliente: estados honestos — negado, iOS fora do PWA, sem suporte, erro do servidor", async () => {
  const neg = clienteFalso({ respostaPermissao: "denied" });
  const erroDe = (p) => p.then(() => null, (e) => e);
  expect((await erroDe(neg.p.pushGarantir(true))).message).toBe("negado");
  expect(neg.log.fetch.length).toBe(0);
  expect(neg.store.has("galeria-push-optin-Vitor")).toBe(false);
  const ios = clienteFalso({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)", ios: true, standalone: false });
  expect(ios.p.pushSuporte()).toBe("ios-instalar");
  const iosPwa = clienteFalso({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)", ios: true, standalone: true });
  expect(iosPwa.p.pushSuporte()).toBe("ok");
  const srv = clienteFalso({ permissao: "granted", postStatus: 503 });
  expect((await erroDe(srv.p.pushGarantir(false))).status).toBe(503);
  expect(srv.p.estado().ativo, "nunca finge sucesso").toBe(false);
  expect(srv.store.has("galeria-push-optin-Vitor")).toBe(false);
  // texto antigo "no Android" saiu do HTML e do app
  expect(ler("app/index.html")).not.toContain("no Android");
  expect(ler("app.js")).not.toContain("toque para ativar no Android");
});

test("cliente: sair pega o token, trava (logout) e só depois desinscreve servidor + aparelho", async () => {
  const c = clienteFalso({ permissao: "granted" });
  await c.p.pushGarantir(false);
  c.log.ordem = [];
  const endpoint = c.atual().endpoint;
  await c.p.sairDaConta();
  await new Promise((r) => setTimeout(r, 20));
  expect(c.log.logout).toBe(1);
  expect(c.log.ordem[0]).toBe("logout");
  const un = c.log.fetch.find((f) => f.body && f.body.action === "unsubscribe");
  expect(un.body).toEqual({ action: "unsubscribe", endpoint });
  expect(un.init.headers.Authorization).toBe("Bearer tok.do.usuario");
  expect(c.atual()).toBeNull();
  expect(c.store.has("galeria-push-dono")).toBe(false);
  expect(c.store.get("galeria-push-optin-Vitor"), "logout mantém opt-in da pessoa").toBe("1");
});

test("cliente: auto-cura re-registra com opt-in; outra pessoa no aparelho não herda a inscrição", async () => {
  const c = clienteFalso({ permissao: "granted", ls: { "galeria-push-optin-Vitor": "1" } });
  await c.p.pushAutoCura();
  expect(c.log.subscribe).toBe(1);
  expect(c.log.fetch.some((f) => f.body && f.body.action === "subscribe")).toBe(true);
  // Lenara entra no mesmo aparelho (sem opt-in dela): inscrição do Vitor cai e nada é registrado
  c.p.setProfile("Lenara");
  const antes = c.log.fetch.length;
  await c.p.pushAutoCura();
  expect(c.atual()).toBeNull();
  expect(c.log.fetch.length).toBe(antes);
  expect(c.p.estado().ativo).toBe(false);
  // sem opt-in nenhum: auto-cura não pede permissão nem inscreve
  const novo = clienteFalso({ permissao: "default" });
  await novo.p.pushAutoCura();
  expect(novo.log.permissao + novo.log.subscribe + novo.log.fetch.length).toBe(0);
});

test("cliente: disparo só tipo fechado, sem conteúdo, keepalive e sem travar", async () => {
  const c = clienteFalso();
  c.p.notifyPartnerPush("photo");
  c.p.notifyPartnerPush("<script>");
  c.p.notifyPartnerPush("chat");
  await new Promise((r) => setTimeout(r, 20));
  const envios = c.log.fetch.filter((f) => f.body && f.body.action === "send");
  expect(envios.map((e) => e.body)).toEqual([{ action: "send", type: "photo" }, { action: "send", type: "chat" }]);
  for (const e of envios) expect(e.init.keepalive).toBe(true);
  const falha = clienteFalso({ fetchFalha: true });
  expect(() => falha.p.notifyPartnerPush("like")).not.toThrow();
});

test("app.js: push acompanha os MESMOS eventos do e-mail; e-mail intacto; local de 12 s só como fallback", () => {
  const app = ler("app.js");
  for (const t of ['notifyPartnerEmail("like")', 'notifyPartnerEmail("comment")', "notifyPartnerEmail(type)", 'notifyPartnerEmail("chat")']) {
    expect(app, t).toContain(t);
  }
  const i = app.indexOf("async function notifyPartnerEmail(type)");
  const corpo = app.slice(i, i + 900);
  expect(corpo).toContain("notifyPartnerPush(type)");
  expect(corpo).toContain('mode: "no-cors", keepalive: true');
  expect(corpo).toContain("JSON.stringify({ idToken, type })");
  expect(app).toContain("pushCobre()||Notification.permission");
  expect(app.match(/if \(comSync\("logout"\)\) (await )?sairDaConta\(\);/g).length).toBe(3);
  expect(app).not.toContain("GaleriaSync.logout();\n  };"); // nenhum logout direto sobrou nos botões
  expect(app).toContain("setTimeout(pushAutoCura, 3000)");
  // botão mora em Configurações → Notificações
  const html = ler("app/index.html");
  const notif = html.slice(html.indexOf('id="cfgNotif"'), html.indexOf("</div>", html.indexOf('id="cfgNotif"')));
  expect(notif).toContain('id="prefPushBtn"');
  expect(notif).toContain('id="prefPushTestBtn"');
});

/* ---------------- Estáticos: CSP, segredos, ignores, deploy ---------------- */
/* O push não pede NADA na CSP: /api/push é same-origin ('self'). Este teste
   não congela o connect-src (a frente de segurança v72 acrescenta App Check/
   reCAPTCHA na mescla); garante só que a base da v71 segue e que nenhum host
   de push service, /api ou curinga entrou por causa do push. */
const CONNECT_SRC_BASE_V71 = ["'self'", "https://firestore.googleapis.com", "https://identitytoolkit.googleapis.com",
  "https://securetoken.googleapis.com", "https://www.googleapis.com", "https://script.google.com",
  "https://script.googleusercontent.com", "https://apis.google.com"];

test("CSP: push só usa 'self' — nenhum host de push/curinga adicionado, base da v71 mantida", () => {
  const cfg = JSON.parse(ler("vercel.json"));
  const csps = cfg.headers.flatMap((r) => r.headers).filter((h) => h.key === "Content-Security-Policy").map((h) => h.value);
  const meta = ler("app/index.html").match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const csp of [...csps.filter((c) => c.includes("apis.google.com")), meta]) {
    const fontes = csp.split(";").map((x) => x.trim()).find((x) => x.startsWith("connect-src ")).split(/\s+/).slice(1);
    for (const f of CONNECT_SRC_BASE_V71) expect(fontes, f).toContain(f);
    for (const f of fontes) {
      expect(f).not.toMatch(/fcm\.googleapis|push\.apple|mozilla|notify\.windows|\/api(\/|$)|^\*$|^https:$|^https:\/\/\*$/);
    }
    expect(csp).not.toMatch(/\s\*(\s|;|$)/);
  }
  expect(meta).toContain("worker-src 'self'");
});

test("segredo fora dos arquivos públicos; .env* ignorado nos dois; api/ NÃO ignorado", () => {
  const publicos = ["index.html", "app/index.html", "app.js", "sw.js", "firebase-config.js", "firebase-sync.js",
    "landing.js", "camera.js", "camera-fx.js", "starlight.js", "manifest.webmanifest", "vercel.json", "api/push.js", "README.md"];
  for (const f of publicos) {
    const s = ler(f);
    expect(s, f).not.toMatch(/VAPID_PRIVATE_KEY\s*[=:]\s*["']?[A-Za-z0-9_-]{30,}/);
    expect(s, f).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
    expect(s, f).not.toMatch(/"private_key"|client_email.*gserviceaccount/);
  }
  // nenhuma chave VAPID no cliente (vem de GET /api/push)
  for (const f of ["app.js", "sw.js"]) expect(ler(f)).not.toMatch(/["']B[A-Za-z0-9_-]{86}["']/);
  for (const ign of [".gitignore", ".vercelignore"]) {
    const linhas = ler(ign).split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("#"));
    expect(linhas, ign).toContain(".env");
    expect(linhas, ign).toContain(".env*");
    for (const l of linhas) {
      expect(["api", "api/", "/api", "/api/", "api/*", "api/**", "*.js", "/*.js"], `${ign} ignora api/: ${l}`).not.toContain(l);
    }
  }
  const envs = fs.readdirSync(ROOT).filter((f) => /^\.env/.test(f));
  expect(envs, "nenhum .env nesta pasta").toEqual([]);
});

test("installCommand '' coerente: api/push.js só usa módulos node: e package.json sem dependencies", () => {
  const cfg = JSON.parse(ler("vercel.json"));
  expect(cfg.installCommand).toBe("");
  const src = ler("api/push.js");
  const reqs = [...src.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  expect(reqs.length).toBeGreaterThan(0);
  for (const r of reqs) expect(r, "dependência externa quebraria o deploy sem install").toMatch(/^node:/);
  expect(src).not.toMatch(/^\s*import\s/m);
  const pkg = JSON.parse(ler("package.json"));
  expect(pkg.dependencies || {}).toEqual({});
  expect(pkg.type, "api/push.js é CommonJS").not.toBe("module");
  // helper fora de api/ viraria download público
  expect(fs.readdirSync(path.join(ROOT, "api")).filter((f) => !f.startsWith("_"))).toEqual(["ia.js", "push.js"]);
});

test("vercel.json: function com maxDuration 10, /api no-store, sem CORS", () => {
  const cfg = JSON.parse(ler("vercel.json"));
  expect(cfg.functions).toEqual({ "api/push.js": { maxDuration: 10 }, "api/ia.js": { maxDuration: 30 } });
  const api = cfg.headers.find((r) => r.source === "/api/(.*)");
  expect(api.headers).toEqual([{ key: "Cache-Control", value: "no-store" }]);
  expect(JSON.stringify(cfg)).not.toMatch(/Access-Control-Allow/i);
  for (const r of cfg.headers) {
    if (r.headers.some((h) => /immutable/.test(h.value))) expect(new RegExp("^" + r.source + "$").test("/api/push")).toBe(false);
  }
});

test("bump v99 coerente: CACHE, todos os ?v= e textos de versão", () => {
  const V = "99"; // v90: AMOLED
  const sw = ler("sw.js");
  expect(sw).toContain('const CACHE = "galeria-lenara-v' + V + '"');
  const arquivos = ["sw.js", "index.html", "app/index.html", "manifest.webmanifest", "firebase-sync.js", "app.js"];
  for (const f of arquivos) {
    const vs = [...ler(f).matchAll(/\?v=(\d+)/g)].map((m) => m[1]);
    for (const x of vs) expect(x, `${f} com ?v=${x}`).toBe(V);
  }
  expect(ler("app/index.html")).toContain("versão v" + V);
  expect(ler("app/index.html")).toContain("V&amp;L · versão v" + V);
  expect(ler("app/index.html")).not.toMatch(/versão v(?!99)\d+/);
});

test("regras preparadas: blocos estritos de pushSubs e pushMeta (sem afrouxar o resto)", () => {
  const r = ler("firestore.rules");
  expect(r).toContain("match /users/{papel}/pushSubs/{subId}");
  expect(r).toContain("match /users/{papel}/pushMeta/{docId}");
  expect(r).toContain("allow create: if pushSubOk(papel, subId, true);");
  expect(r).toContain("hashing.sha256(d.endpoint).toHexString().lower() == subId");
  expect(r).toContain("d.uid == request.auth.uid");
  expect(r).toContain("d.updatedAt == request.time");
  expect(r).toContain("request.time >= resource.data.lastSendAt + duration.value(15, 's')");
  expect(r).toMatch(/match \/users\/\{papel\}\/pushMeta\/\{docId\} \{[\s\S]*?allow delete: if false;/);
  // o que já existia continua fechado
  expect(r).toMatch(/match \/users\/\{uid\} \{\s*allow read: if ehDoCasal\(\);\s*allow write: if false;/);
  expect(r).toMatch(/match \/\{document=\*\*\} \{\s*allow read, write: if false;/);
});
