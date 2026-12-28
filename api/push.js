/* v72 — Push real da Galeria (Vercel Function Node, CommonJS, ZERO dependência).
   Por que sem pacote: vercel.json tem installCommand "" (nada é instalado no
   deploy) e package.json só tem devDeps do kit de qualidade. Tudo aqui usa
   node:crypto e fetch globais (Node 18+ da Vercel).

   Contrato (mesma origem do app; sem CORS):
     GET  /api/push                      → { vapidPublicKey }   (chave PÚBLICA)
     POST /api/push  Authorization: Bearer <Firebase ID token>
        { action: "subscribe", subscription: {endpoint, expirationTime, keys:{p256dh, auth}}, platform? }
        { action: "unsubscribe", endpoint }
        { action: "send", type }   type ∈ photo|text|story|chat|like|comment
        { action: "test" }         push de teste só para os aparelhos de quem chama
   Respostas JSON com Cache-Control: no-store. 405 método errado, 401 sem
   token/token inválido, 403 fora do casal, 400 payload inválido, 413 corpo
   grande, 429 cooldown, 503 sem configuração ou fora de produção.

   Segurança (decisões fechadas — ver relatório v72):
   - Sem service account/Admin SDK: o ID token do chamador é verificado aqui
     (RS256 contra o JWKS público do securetoken, aud/iss/exp/iat/auth_time/
     sub/email_verified/provedor/e-mail do casal vindo de env) e o MESMO token
     é usado no Firestore REST — as regras do Firestore continuam valendo.
   - Inscrições em users/{Vitor|Lenara}/pushSubs/{sha256(endpoint)}; cooldown
     em users/{papel}/pushMeta/rate. Regras publicadas (19/12) já liberam
     users/{document=**} só para o casal verificado.
   - Payload do push SEM conteúdo: {v:1,type,from}. O service worker monta o
     texto de uma tabela fixa. Nada de texto do chat, foto ou e-mail.
   - Endpoint só https em host de push service conhecido (anti-SSRF), conferido
     na inscrição E no envio.
   - Nunca loga token, endpoint, chaves nem e-mail. Chave privada VAPID só em
     env (VAPID_PRIVATE_KEY) e nunca sai em resposta.
   Web Push: VAPID ES256 (RFC 8292) + payload aes128gcm (RFC 8291/8188). */
"use strict";

const crypto = require("node:crypto");

const TIPOS = ["photo", "text", "story", "chat", "like", "comment", "call"];
const PAPEIS = ["Vitor", "Lenara"];
const PROVEDORES = ["google.com", "password"];
const MAX_CORPO = 16 * 1024;
const MAX_SUBS_POR_PAPEL = 6;
const VALIDADE_SUB_MS = 180 * 86400000;
const COOLDOWN_MS = 15000;
const PRAZO_FETCH_MS = 5000;
const FOLGA_RELOGIO_S = 60;
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const PLATAFORMAS = ["ios", "android", "desktop", "other"];
const URGENCIA = { chat: "high", test: "high", call: "high" };
const TTL_POR_TIPO = { call: 60 }; // chamada expira: nada de "está ligando" horas depois
const TTL_S = 86400;
const TAMANHO_REGISTRO = 4096;
const PAD_PLAINTEXT = 96; // payload cifrado tem sempre o mesmo tamanho (não revela o tipo)

/* ---------------- base64url ---------------- */
function b64u(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function deB64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("base64url inválido");
  return Buffer.from(str.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/* ---------------- Allowlist de push services (anti-SSRF) ---------------- */
function hostPushOk(host) {
  return (
    host === "fcm.googleapis.com" ||
    host === "updates.push.services.mozilla.com" ||
    /^[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.apple\.com$/.test(host) ||
    /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/.test(host)
  );
}
function endpointOk(endpoint) {
  if (typeof endpoint !== "string" || endpoint.length < 20 || endpoint.length > 1024) return false;
  let u;
  try {
    u = new URL(endpoint);
  } catch (e) {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  if (u.href !== endpoint && u.href !== endpoint + "/") return false; // sem truques de normalização
  return hostPushOk(u.hostname);
}
function chaveClienteOk(p256dh) {
  try {
    const raw = deB64u(p256dh);
    if (raw.length !== 65 || raw[0] !== 4) return false;
    const e = crypto.createECDH("prime256v1");
    e.generateKeys();
    e.computeSecret(raw); // lança se o ponto não está na curva
    return true;
  } catch (e) {
    return false;
  }
}
function authSecretOk(auth) {
  try {
    return deB64u(auth).length === 16;
  } catch (e) {
    return false;
  }
}
function idDoEndpoint(endpoint) {
  return crypto.createHash("sha256").update(endpoint, "utf8").digest("hex");
}

/* ---------------- RFC 8291 (aes128gcm) ---------------- */
function hmac(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}
/* opts.asPrivate/opts.salt só para o vetor de teste do RFC; em produção são
   aleatórios a cada mensagem. opts.padTo = tamanho mínimo do plaintext. */
function cifrarPayload(plaintext, p256dhB64, authB64, opts = {}) {
  const uaPublic = deB64u(p256dhB64);
  const authSecret = deB64u(authB64);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error("chaves do cliente inválidas");
  const ecdh = crypto.createECDH("prime256v1");
  if (opts.asPrivate) ecdh.setPrivateKey(opts.asPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = opts.salt || crypto.randomBytes(16);
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0", "latin1"), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "latin1")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "latin1")).subarray(0, 12);
  const dados = Buffer.from(plaintext);
  const pad = Math.max(0, (opts.padTo || 0) - dados.length);
  const registro = Buffer.concat([dados, Buffer.from([2]), Buffer.alloc(pad)]);
  if (registro.length + 16 > TAMANHO_REGISTRO) throw new Error("payload grande demais");
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const ct = Buffer.concat([cipher.update(registro), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(TAMANHO_REGISTRO, 0);
  const header = Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic]);
  return { body: Buffer.concat([header, ct]), intermediarios: { ecdhSecret, ikm, prk, cek, nonce } };
}

/* ---------------- RFC 8292 (VAPID ES256) ---------------- */
function chavesVapid(publicaB64, privadaB64) {
  const pub = deB64u(publicaB64);
  let d = deB64u(privadaB64);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY inválida");
  if (d.length > 32 || d.length < 30) throw new Error("VAPID_PRIVATE_KEY inválida");
  if (d.length < 32) d = Buffer.concat([Buffer.alloc(32 - d.length), d]);
  const jwk = { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) };
  const privada = crypto.createPrivateKey({ key: { ...jwk, d: b64u(d) }, format: "jwk" });
  const publica = crypto.createPublicKey({ key: jwk, format: "jwk" });
  // par coerente? (assinatura com a privada precisa verificar com a pública)
  const prova = Buffer.from("galeria-vapid-par");
  const sig = crypto.sign("sha256", prova, { key: privada, dsaEncoding: "ieee-p1363" });
  if (!crypto.verify("sha256", prova, { key: publica, dsaEncoding: "ieee-p1363" }, sig)) {
    throw new Error("par VAPID incoerente");
  }
  return { privada, publica, publicaB64: b64u(pub) };
}
function jwtVapid(endpoint, subject, privada, agoraS) {
  const aud = new URL(endpoint).origin;
  const header = b64u(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = b64u(JSON.stringify({ aud, exp: agoraS + 12 * 3600, sub: subject }));
  const dados = header + "." + claims;
  const sig = crypto.sign("sha256", Buffer.from(dados), { key: privada, dsaEncoding: "ieee-p1363" });
  return dados + "." + b64u(sig);
}

/* ---------------- Firestore REST (valores) ---------------- */
function fsStr(v) {
  return { stringValue: String(v) };
}
function lerCampo(f) {
  if (!f || typeof f !== "object") return undefined;
  if ("stringValue" in f) return f.stringValue;
  if ("integerValue" in f) return Number(f.integerValue);
  if ("doubleValue" in f) return f.doubleValue;
  if ("booleanValue" in f) return f.booleanValue;
  if ("nullValue" in f) return null;
  if ("timestampValue" in f) return Date.parse(f.timestampValue);
  if ("mapValue" in f) {
    const o = {};
    const campos = (f.mapValue && f.mapValue.fields) || {};
    for (const k of Object.keys(campos)) o[k] = lerCampo(campos[k]);
    return o;
  }
  return undefined;
}
function lerDoc(doc) {
  const o = {};
  const campos = (doc && doc.fields) || {};
  for (const k of Object.keys(campos)) o[k] = lerCampo(campos[k]);
  o.__name = doc && doc.name;
  o.__updateTime = doc && doc.updateTime;
  return o;
}

class ErroHttp extends Error {
  constructor(status, codigo, extra) {
    super(codigo);
    this.status = status;
    this.codigo = codigo;
    this.extra = extra || null;
  }
}

/* ---------------- Fábrica (deps injetáveis para o spec, sem rede) ---------------- */
function criarHandler(deps = {}) {
  const fetchFn = deps.fetch || ((...a) => globalThis.fetch(...a));
  const agora = deps.now || Date.now;
  const lerEnv = deps.env || (() => process.env);
  let jwks = { chaves: new Map(), expira: 0 };
  let vapidCache = { chave: "", valor: null };

  function config() {
    const env = lerEnv() || {};
    if (env.VERCEL_ENV && env.VERCEL_ENV !== "production") return null; // preview/dev: fail-closed
    const nomes = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "FIREBASE_PROJECT_ID", "PUSH_COUPLE_EMAILS"];
    for (const n of nomes) if (!env[n] || !String(env[n]).trim()) return null;
    const emails = String(env.PUSH_COUPLE_EMAILS)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (emails.length !== 2 || emails[0] === emails[1]) return null;
    const subject = String(env.VAPID_SUBJECT).trim();
    if (!/^(https:\/\/|mailto:)/.test(subject)) return null;
    const projectId = String(env.FIREBASE_PROJECT_ID).trim();
    if (!/^[a-z0-9-]{4,40}$/.test(projectId)) return null;
    const chave = String(env.VAPID_PUBLIC_KEY).trim() + "|" + String(env.VAPID_PRIVATE_KEY).trim();
    if (vapidCache.chave !== chave) {
      try {
        vapidCache = {
          chave,
          valor: chavesVapid(String(env.VAPID_PUBLIC_KEY).trim(), String(env.VAPID_PRIVATE_KEY).trim()),
        };
      } catch (e) {
        vapidCache = { chave, valor: null };
      }
    }
    if (!vapidCache.valor) return null;
    const keyId = crypto.createHash("sha256").update(vapidCache.valor.publicaB64).digest("hex").slice(0, 16);
    return { emails, subject, projectId, vapid: vapidCache.valor, keyId };
  }

  async function fetchComPrazo(url, opts) {
    return fetchFn(url, { ...opts, redirect: "manual", signal: AbortSignal.timeout(PRAZO_FETCH_MS) });
  }

  /* ---- ID token do Firebase (RS256 / JWKS securetoken) ---- */
  async function carregarJwks(forcar) {
    if (!forcar && jwks.expira > agora() && jwks.chaves.size) return;
    let r, corpo;
    try {
      r = await fetchComPrazo(JWKS_URL, { method: "GET" });
      corpo = r.ok ? await r.json() : null;
    } catch (e) {
      throw new ErroHttp(503, "jwks-indisponivel");
    }
    if (!r.ok) throw new ErroHttp(503, "jwks-indisponivel");
    const mapa = new Map();
    for (const k of (corpo && corpo.keys) || []) {
      if (!k || k.kty !== "RSA" || typeof k.kid !== "string") continue;
      try {
        mapa.set(k.kid, crypto.createPublicKey({ key: { kty: "RSA", n: k.n, e: k.e }, format: "jwk" }));
      } catch (e) {
        /* chave malformada: ignora */
      }
    }
    const cc = (r.headers && r.headers.get && r.headers.get("cache-control")) || "";
    const m = /max-age=(\d+)/.exec(cc);
    const ttl = Math.min(m ? Number(m[1]) * 1000 : 3600000, 6 * 3600000);
    jwks = { chaves: mapa, expira: agora() + ttl };
  }
  async function verificarIdToken(token, cfg) {
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) throw new ErroHttp(401, "token");
    const partes = token.split(".");
    if (partes.length !== 3) throw new ErroHttp(401, "token");
    let header, p;
    try {
      header = JSON.parse(deB64u(partes[0]).toString("utf8"));
      p = JSON.parse(deB64u(partes[1]).toString("utf8"));
    } catch (e) {
      throw new ErroHttp(401, "token");
    }
    if (!header || header.alg !== "RS256" || typeof header.kid !== "string") throw new ErroHttp(401, "token");
    await carregarJwks(false);
    let chave = jwks.chaves.get(header.kid);
    if (!chave) {
      await carregarJwks(true); // rotação de chave do Google
      chave = jwks.chaves.get(header.kid);
    }
    if (!chave) throw new ErroHttp(401, "token");
    let ok = false;
    try {
      ok = crypto.verify("RSA-SHA256", Buffer.from(partes[0] + "." + partes[1]), chave, deB64u(partes[2]));
    } catch (e) {
      ok = false;
    }
    if (!ok || !p || typeof p !== "object") throw new ErroHttp(401, "token");
    const s = Math.floor(agora() / 1000);
    const num = (v) => typeof v === "number" && Number.isFinite(v);
    if (p.aud !== cfg.projectId) throw new ErroHttp(401, "token");
    if (p.iss !== "https://securetoken.google.com/" + cfg.projectId) throw new ErroHttp(401, "token");
    if (!num(p.exp) || p.exp <= s - FOLGA_RELOGIO_S) throw new ErroHttp(401, "token-expirado");
    if (!num(p.iat) || p.iat > s + FOLGA_RELOGIO_S) throw new ErroHttp(401, "token");
    if (!num(p.auth_time) || p.auth_time > s + FOLGA_RELOGIO_S) throw new ErroHttp(401, "token");
    if (typeof p.sub !== "string" || !p.sub || p.sub.length > 128) throw new ErroHttp(401, "token");
    const provedor = p.firebase && p.firebase.sign_in_provider;
    if (!PROVEDORES.includes(provedor)) throw new ErroHttp(403, "fora-do-casal");
    if (p.email_verified !== true) throw new ErroHttp(403, "fora-do-casal");
    const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : "";
    const idx = cfg.emails.indexOf(email);
    if (idx < 0) throw new ErroHttp(403, "fora-do-casal");
    return { uid: p.sub, papel: PAPEIS[idx], token };
  }

  /* ---- Firestore REST com o token do próprio usuário ---- */
  function base(cfg) {
    return "https://firestore.googleapis.com/v1/projects/" + cfg.projectId + "/databases/(default)/documents";
  }
  function nomeDoc(cfg, caminho) {
    return "projects/" + cfg.projectId + "/databases/(default)/documents/" + caminho;
  }
  async function fs(cfg, quem, metodo, caminho, corpo) {
    const url = caminho.startsWith(":") ? base(cfg) + caminho : base(cfg) + "/" + caminho;
    let r;
    try {
      r = await fetchComPrazo(url, {
        method: metodo,
        headers: {
          Authorization: "Bearer " + quem.token,
          "Content-Type": "application/json",
          // App Check (frente de segurança v72): com enforce no Firestore, o token
          // do App Check do PRÓPRIO app chamador é repassado; sem ele, nada muda.
          ...(quem.appCheck ? { "X-Firebase-AppCheck": quem.appCheck } : {}),
        },
        body: corpo ? JSON.stringify(corpo) : undefined,
      });
    } catch (e) {
      throw new ErroHttp(502, "firestore-falhou");
    }
    let json = null;
    try {
      json = await r.json();
    } catch (e) {
      json = null;
    }
    return { status: r.status, json };
  }
  function erroFs(r) {
    if (r.status === 401 || r.status === 403) return new ErroHttp(403, "firestore-negou");
    return new ErroHttp(502, "firestore-falhou");
  }
  async function listarSubs(cfg, quem, papel) {
    const r = await fs(cfg, quem, "GET", "users/" + papel + "/pushSubs?pageSize=50");
    if (r.status === 404) return [];
    if (r.status !== 200) throw erroFs(r);
    return ((r.json && r.json.documents) || []).map(lerDoc).map((d) => {
      d.__id = String(d.__name || "")
        .split("/")
        .pop();
      return d;
    });
  }
  async function apagarSub(cfg, quem, papel, id) {
    const r = await fs(cfg, quem, "DELETE", "users/" + papel + "/pushSubs/" + id);
    return r.status === 200 || r.status === 404;
  }
  function conflito(r) {
    const st = r.json && r.json.error && r.json.error.status;
    return r.status === 409 || (r.status === 400 && (st === "FAILED_PRECONDITION" || st === "ALREADY_EXISTS")) || st === "ABORTED";
  }

  /* ---- Corpo ---- */
  async function lerCorpo(req) {
    const tam = Number((req.headers && req.headers["content-length"]) || 0);
    if (tam > MAX_CORPO) throw new ErroHttp(413, "corpo-grande");
    let bruto;
    try {
      bruto = req.body; // Vercel: getter que lança com JSON inválido
    } catch (e) {
      throw new ErroHttp(400, "json");
    }
    if (bruto === undefined && "body" in req) throw new ErroHttp(400, "corpo"); // já consumido/sem corpo
    if (bruto === undefined) {
      bruto = await new Promise((ok, falha) => {
        const partes = [];
        let total = 0;
        req.on("data", (c) => {
          total += c.length;
          if (total > MAX_CORPO) {
            falha(new ErroHttp(413, "corpo-grande"));
            req.destroy && req.destroy();
            return;
          }
          partes.push(c);
        });
        req.on("end", () => ok(Buffer.concat(partes).toString("utf8")));
        req.on("error", () => falha(new ErroHttp(400, "corpo")));
      });
    }
    if (Buffer.isBuffer(bruto)) bruto = bruto.toString("utf8");
    if (typeof bruto === "string") {
      if (bruto.length > MAX_CORPO) throw new ErroHttp(413, "corpo-grande");
      try {
        bruto = JSON.parse(bruto);
      } catch (e) {
        throw new ErroHttp(400, "json");
      }
    } else if (bruto && typeof bruto === "object") {
      if (JSON.stringify(bruto).length > MAX_CORPO) throw new ErroHttp(413, "corpo-grande");
    }
    if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) throw new ErroHttp(400, "corpo");
    return bruto;
  }
  function soChaves(obj, permitidas) {
    return Object.keys(obj).every((k) => permitidas.includes(k));
  }

  /* ---- Ações ---- */
  function validarInscricao(corpo) {
    if (!soChaves(corpo, ["action", "subscription", "platform"])) throw new ErroHttp(400, "campos");
    const s = corpo.subscription;
    if (!s || typeof s !== "object" || Array.isArray(s) || !soChaves(s, ["endpoint", "expirationTime", "keys"]))
      throw new ErroHttp(400, "subscription");
    if (!endpointOk(s.endpoint)) throw new ErroHttp(400, "endpoint");
    const k = s.keys;
    if (!k || typeof k !== "object" || Array.isArray(k) || !soChaves(k, ["p256dh", "auth"]))
      throw new ErroHttp(400, "keys");
    if (typeof k.p256dh !== "string" || k.p256dh.length > 100 || !chaveClienteOk(k.p256dh))
      throw new ErroHttp(400, "keys");
    if (typeof k.auth !== "string" || k.auth.length > 32 || !authSecretOk(k.auth)) throw new ErroHttp(400, "keys");
    const exp = s.expirationTime;
    if (!(exp === null || exp === undefined || (Number.isInteger(exp) && exp > 0 && exp < 1e14)))
      throw new ErroHttp(400, "expirationTime");
    const plataforma = corpo.platform === undefined ? "other" : corpo.platform;
    if (!PLATAFORMAS.includes(plataforma)) throw new ErroHttp(400, "platform");
    // normaliza (base64url sem "=") — formato exigido pelas regras preparadas
    return { endpoint: s.endpoint, p256dh: b64u(deB64u(k.p256dh)), auth: b64u(deB64u(k.auth)), exp: exp == null ? null : exp, plataforma };
  }
  async function inscrever(cfg, quem, corpo, host) {
    const s = validarInscricao(corpo);
    const id = idDoEndpoint(s.endpoint);
    const outro = PAPEIS[1 - PAPEIS.indexOf(quem.papel)];
    // Mesmo aparelho trocou de conta: inscrição não pode continuar no papel antigo
    // (senão o remetente receberia o próprio aviso). Delete é permitido aos dois.
    await apagarSub(cfg, quem, outro, id).catch(() => false);
    const caminho = "users/" + quem.papel + "/pushSubs/" + id;
    const atual = await fs(cfg, quem, "GET", caminho);
    if (atual.status !== 200 && atual.status !== 404) throw erroFs(atual);
    const campos = {
      role: fsStr(quem.papel),
      uid: fsStr(quem.uid),
      endpoint: fsStr(s.endpoint),
      keys: { mapValue: { fields: { p256dh: fsStr(s.p256dh), auth: fsStr(s.auth) } } },
      expirationTime: s.exp === null ? { nullValue: null } : { integerValue: String(s.exp) },
      platform: fsStr(s.plataforma),
      originHost: fsStr(String(host || "").slice(0, 100)),
      keyId: fsStr(cfg.keyId),
    };
    const write = { update: { name: nomeDoc(cfg, caminho), fields: campos } };
    if (atual.status === 404) {
      write.currentDocument = { exists: false };
      write.updateTransforms = [
        { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
        { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" },
      ];
    } else {
      write.currentDocument = { exists: true };
      write.updateMask = { fieldPaths: Object.keys(campos) };
      write.updateTransforms = [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }];
    }
    const r = await fs(cfg, quem, "POST", ":commit", { writes: [write] });
    if (r.status !== 200 && !conflito(r)) throw erroFs(r);
    // Teto prático por papel: poda as mais antigas.
    try {
      const subs = await listarSubs(cfg, quem, quem.papel);
      const sobras = subs
        .filter((d) => d.__id !== id)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(MAX_SUBS_POR_PAPEL - 1);
      await Promise.all(sobras.map((d) => apagarSub(cfg, quem, quem.papel, d.__id).catch(() => false)));
    } catch (e) {
      /* poda é extra */
    }
    return { ok: true };
  }
  async function desinscrever(cfg, quem, corpo) {
    if (!soChaves(corpo, ["action", "endpoint"])) throw new ErroHttp(400, "campos");
    if (!endpointOk(corpo.endpoint)) throw new ErroHttp(400, "endpoint");
    const ok = await apagarSub(cfg, quem, quem.papel, idDoEndpoint(corpo.endpoint));
    if (!ok) throw new ErroHttp(502, "firestore-falhou");
    return { ok: true };
  }
  function subUtil(d, cfg, quem, paraParceiro) {
    if (!d || !endpointOk(d.endpoint)) return false;
    if (!d.keys || typeof d.keys.p256dh !== "string" || typeof d.keys.auth !== "string") return false;
    if (d.__id !== idDoEndpoint(d.endpoint)) return false;
    if (paraParceiro && d.uid === quem.uid) return false; // remetente nunca recebe o próprio aviso
    if (typeof d.updatedAt === "number" && agora() - d.updatedAt > VALIDADE_SUB_MS) return false;
    if (d.keyId && d.keyId !== cfg.keyId) return false; // assinada com outra chave VAPID: o app re-inscreve ao abrir
    return true;
  }
  async function reservarCooldown(cfg, quem, tipo) {
    const caminho = "users/" + quem.papel + "/pushMeta/rate";
    const atual = await fs(cfg, quem, "GET", caminho);
    if (atual.status !== 200 && atual.status !== 404) throw erroFs(atual);
    const write = {
      update: {
        name: nomeDoc(cfg, caminho),
        fields: { role: fsStr(quem.papel), lastType: fsStr(tipo) },
      },
      updateTransforms: [{ fieldPath: "lastSendAt", setToServerValue: "REQUEST_TIME" }],
    };
    if (atual.status === 200) {
      const d = lerDoc(atual.json);
      const espera = (d.lastSendAt || 0) + COOLDOWN_MS - agora();
      if (espera > 0) throw new ErroHttp(429, "cooldown", { retryAfter: Math.ceil(espera / 1000) });
      write.currentDocument = { updateTime: d.__updateTime }; // trava otimista: corrida perde
    } else {
      write.currentDocument = { exists: false };
    }
    const r = await fs(cfg, quem, "POST", ":commit", { writes: [write] });
    // 403 aqui = regra preparada recusou pelo cooldown (dono é sempre quem chama)
    if (r.status === 403 || conflito(r)) throw new ErroHttp(429, "cooldown", { retryAfter: 15 });
    if (r.status !== 200) throw erroFs(r);
  }
  async function enviarUm(cfg, d, payload) {
    const { body } = cifrarPayload(payload, d.keys.p256dh, d.keys.auth, { padTo: PAD_PLAINTEXT });
    const jwt = jwtVapid(d.endpoint, cfg.subject, cfg.vapid.privada, Math.floor(agora() / 1000));
    const tipo = JSON.parse(payload).type;
    try {
      const r = await fetchComPrazo(d.endpoint, {
        method: "POST",
        headers: {
          Authorization: "vapid t=" + jwt + ", k=" + cfg.vapid.publicaB64,
          TTL: String(TTL_POR_TIPO[tipo] || TTL_S),
          Urgency: URGENCIA[tipo] || "normal",
          Topic: "galeria-" + tipo,
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
        },
        body,
      });
      return r.status;
    } catch (e) {
      return 0; // rede/prazo: inscrição continua
    }
  }
  async function enviar(cfg, quem, papelDestino, tipo) {
    const subs = (await listarSubs(cfg, quem, papelDestino)).filter((d) => subUtil(d, cfg, quem, papelDestino !== quem.papel));
    if (!subs.length) return { ok: true, sent: 0, removed: 0, failed: 0 }; // não consome cooldown
    /* Chamada NUNCA espera cooldown: 15s de outro aviso (ou a regra antiga
       sem 'call' no lastType) bloqueava o toque em silêncio. */
    if (tipo !== "call") await reservarCooldown(cfg, quem, tipo);
    const payload = JSON.stringify({ v: 1, type: tipo, from: quem.papel });
    const alvo = subs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, MAX_SUBS_POR_PAPEL);
    const status = await Promise.all(alvo.map((d) => enviarUm(cfg, d, payload)));
    let sent = 0,
      removed = 0,
      failed = 0;
    await Promise.all(
      status.map(async (st, i) => {
        if (st >= 200 && st < 300) sent++;
        else if (st === 404 || st === 410) {
          // inscrição morta: remove. 429/5xx/rede NÃO apagam inscrição válida.
          if (await apagarSub(cfg, quem, papelDestino, alvo[i].__id).catch(() => false)) removed++;
          else failed++;
        } else failed++;
      }),
    );
    return { ok: true, sent, removed, failed };
  }

  function responder(res, status, obj, extraHeaders) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    for (const [k, v] of Object.entries(extraHeaders || {})) res.setHeader(k, v);
    res.end(JSON.stringify(obj));
  }

  return async function handler(req, res) {
    try {
      const metodo = String(req.method || "").toUpperCase();
      if (metodo !== "GET" && metodo !== "POST") {
        return responder(res, 405, { error: "metodo" }, { Allow: "GET, POST" });
      }
      const cfg = config();
      if (!cfg) return responder(res, 503, { error: "push-desligado" });
      if (metodo === "GET") return responder(res, 200, { vapidPublicKey: cfg.vapid.publicaB64 });

      const auth = String((req.headers && req.headers.authorization) || "");
      const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(auth);
      if (!m) return responder(res, 401, { error: "sem-token" });
      const quem = await verificarIdToken(m[1], cfg);
      const ac = String((req.headers && req.headers["x-firebase-appcheck"]) || "");
      if (ac && /^[A-Za-z0-9._-]{20,4096}$/.test(ac)) quem.appCheck = ac;
      const corpo = await lerCorpo(req);
      const acao = corpo.action;
      const host = String((req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "");
      let out;
      if (acao === "subscribe") out = await inscrever(cfg, quem, corpo, host);
      else if (acao === "unsubscribe") out = await desinscrever(cfg, quem, corpo);
      else if (acao === "send") {
        if (!soChaves(corpo, ["action", "type"]) || !TIPOS.includes(corpo.type)) throw new ErroHttp(400, "type");
        out = await enviar(cfg, quem, PAPEIS[1 - PAPEIS.indexOf(quem.papel)], corpo.type);
      } else if (acao === "test") {
        if (!soChaves(corpo, ["action"])) throw new ErroHttp(400, "campos");
        out = await enviar(cfg, quem, quem.papel, "test");
      } else throw new ErroHttp(400, "action");
      return responder(res, 200, out);
    } catch (e) {
      if (e instanceof ErroHttp) {
        const h = e.extra && e.extra.retryAfter ? { "Retry-After": String(e.extra.retryAfter) } : null;
        return responder(res, e.status, { error: e.codigo, ...(e.extra || {}) }, h);
      }
      // Erro inesperado: sem detalhes (nada de token/endpoint/chave em log ou resposta).
      return responder(res, 500, { error: "interno" });
    }
  };
}

module.exports = criarHandler();
module.exports.criarHandler = criarHandler;
module.exports.__interno = {
  b64u,
  deB64u,
  cifrarPayload,
  jwtVapid,
  chavesVapid,
  endpointOk,
  hostPushOk,
  idDoEndpoint,
  TIPOS,
  COOLDOWN_MS,
  MAX_CORPO,
};
