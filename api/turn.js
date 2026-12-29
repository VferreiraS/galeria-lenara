/* TURN preparado (Vercel Function Node, CommonJS, ZERO dependência).
   Mesmo esqueleto de api/ia.js: fábrica criarHandler({fetch, now, env})
   injetável para o spec rodar sem rede, e verificação do ID token Firebase
   RS256 contra o JWKS público do securetoken (sem service account).

   Contrato (mesma origem do app; sem CORS; CSP connect-src 'self' cobre):
     GET /api/turn  Authorization: Bearer <Firebase ID token>
     → 200 { iceServers: [...] }   TURN configurado: lista sanitizada
     → 200 { fallback: true }      sem configuração completa (ou fora de
                                    produção): o cliente usa só o STUN
                                    gratuito da casa, como hoje
     → 401 sem token/token inválido · 403 fora do casal
     → 405 método errado · 429 limite diário · 502 provedor falhou
   Auth vem ANTES de revelar se há configuração: sem token é 401 e fora
   do casal é 403 mesmo sem nenhuma env do provedor. Erros nunca vazam
   chave nem detalhe do provedor.

   Provedor: Metered (Open Relay / TURN as a Service). Formato confirmado
   na documentação oficial (quickstart do TURN Server, metered.ca):
     GET https://<appname>.metered.live/api/v1/turn/credentials?apiKey=<chave>
   devolve o array ICE (STUN + TURN udp/tcp/tls com username/credential).
   A apiKey é a da CREDENCIAL (Get credential → Show API Key), não a
   Secret key da conta; o domínio <appname>.metered.live fica em
   Developers no dashboard. Como o domínio é da conta, NÃO existe URL
   padrão: sem domínio não há chamada nenhuma (fallback STUN).

   Env (só na Vercel; nunca no site/repo, nunca em resposta/log):
   - METERED_API_KEY   chave da credencial TURN (obrigatória p/ ativar)
   - METERED_DOMAIN    "meuapp" ou "meuapp.metered.live" (obrigatória,
                       salvo se METERED_ICE_URL estiver definida)
   - METERED_ICE_URL   alternativa opcional: URL https completa do
                       endpoint, só host *.metered.live e caminho
                       /api/v1/turn/credentials (a chave é anexada aqui
                       como ?apiKey=, conforme a doc; qualquer query da
                       env é descartada para a chave não vazar p/ outro
                       destino nem duplicar)
   - TURN_LIMITE_DIA   opcional, teto diário por usuário (padrão 60)
   - Allowlist do casal: TURN_COUPLE_EMAILS, senão IA_COUPLE_EMAILS /
     PUSH_COUPLE_EMAILS (as mesmas do ia/push); sem env, compara o
     SHA-256 do e-mail verificado com coupleEmailHashes de
     firebase-config.js (públicos por design; a trava é a assinatura do
     token + esta allowlist exata).
   - FIREBASE_PROJECT_ID da env ou o projectId público "galeria-lenara".

   Segurança / custo zero:
   - A chave vive SÓ em env e só sai daqui para o host *.metered.live
     validado acima, no query param que a doc exige (server-side, não
     passa pelo navegador nem por log do cliente).
   - Resposta sanitizada: só urls stun:/turn:/turns: bem formadas, teto
     de 8 entradas, username/credential só em TURN e com teto de tamanho,
     campos extras descartados. Sem nenhuma entrada TURN válida, trata
     como falha do provedor (502) e o cliente fica no STUN.
   - Limite diário por usuário EM MEMÓRIA da função (padrão 60): teto
     prático contra abuso/clique repetido, não cota contábil (instância
     serverless reinicia/escala). O teto real é o plano do Metered.
   - Fora de produção (VERCEL_ENV != production) nunca chama o provedor:
     responde fallback, igual ao fail-closed do ia/push.
   - Nada é logado: sem segredo, e-mail ou token em log/resposta. */
"use strict";

const crypto = require("node:crypto");

const PROVEDORES = ["google.com", "password"];
const PRAZO_FETCH_MS = 4000;
const FOLGA_RELOGIO_S = 60;
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const LIMITE_DIA_PADRAO = 60;
const MAX_ICE = 8;
const MAX_URL_CHARS = 200;
const MAX_CRED_CHARS = 256;
/* stun:/turn:/turns: host[:porta][?transport=udp|tcp] — nada além disso. */
const RE_URL_ICE = /^(stun|turn|turns):[A-Za-z0-9][A-Za-z0-9._-]*(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?$/;
/* SHA-256 dos e-mails do casal, copiados de firebase-config.js
   (coupleEmailHashes, mesma ordem: 0 = Vitor, 1 = Lenara). */
const HASHES_CASAL = [
  "277a30cb923503003d6537222e237767b99c8bc9fc798bf14d0dd063e7343869",
  "fa74358b08c0b3bdfa618d435d7b89c1c79c3d332e57627577f0facaa202c620",
];

function deB64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("base64url inválido");
  return Buffer.from(str.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

class ErroHttp extends Error {
  constructor(status, codigo) {
    super(codigo);
    this.status = status;
    this.codigo = codigo;
  }
}

/* URL do provedor a partir da env, ou "" se não configurado de verdade.
   Só aceita host *.metered.live: a chave nunca vai para outro destino. */
function urlProvedor(env, chave) {
  let base = "";
  const urlEnv = String(env.METERED_ICE_URL || "").trim();
  if (urlEnv) {
    let u;
    try {
      u = new URL(urlEnv);
    } catch {
      return "";
    }
    if (u.protocol !== "https:") return "";
    if (!/^[a-z0-9-]+\.metered\.live$/.test(u.hostname)) return "";
    if (u.pathname !== "/api/v1/turn/credentials") return "";
    base = "https://" + u.hostname + u.pathname;
  } else {
    const dominio = String(env.METERED_DOMAIN || "").trim().toLowerCase();
    const m = /^([a-z0-9][a-z0-9-]*)(?:\.metered\.live)?$/.exec(dominio);
    if (!m) return "";
    base = "https://" + m[1] + ".metered.live/api/v1/turn/credentials";
  }
  return base + "?apiKey=" + encodeURIComponent(chave);
}

/* Sanitiza o array ICE do provedor: só o que o RTCPeerConnection precisa. */
function sanitizarIce(bruto) {
  const lista = Array.isArray(bruto)
    ? bruto
    : bruto && Array.isArray(bruto.iceServers)
      ? bruto.iceServers
      : null;
  if (!lista) return [];
  const saida = [];
  const vistos = new Set();
  for (const item of lista) {
    if (saida.length >= MAX_ICE) break;
    if (!item || typeof item !== "object") continue;
    const urls = Array.isArray(item.urls) ? item.urls : [item.urls];
    for (const url of urls) {
      if (saida.length >= MAX_ICE) break;
      if (typeof url !== "string" || url.length > MAX_URL_CHARS) continue;
      const limpa = url.trim();
      if (!RE_URL_ICE.test(limpa)) continue;
      const ehTurn = limpa.startsWith("turn:") || limpa.startsWith("turns:");
      const entrada = { urls: limpa };
      if (ehTurn) {
        const usuario = item.username;
        const credencial = item.credential;
        if (typeof usuario !== "string" || !usuario || usuario.length > MAX_CRED_CHARS) continue;
        if (typeof credencial !== "string" || !credencial || credencial.length > MAX_CRED_CHARS) continue;
        entrada.username = usuario;
        entrada.credential = credencial;
      }
      const chaveVista = entrada.urls + "|" + (entrada.username || "");
      if (vistos.has(chaveVista)) continue;
      vistos.add(chaveVista);
      saida.push(entrada);
    }
  }
  return saida;
}

/* ---------------- Fábrica (deps injetáveis para o spec, sem rede) ---------------- */
function criarHandler(deps = {}) {
  const fetchFn = deps.fetch || ((...a) => globalThis.fetch(...a));
  const agora = deps.now || Date.now;
  const lerEnv = deps.env || (() => process.env);
  let jwks = { chaves: new Map(), expira: 0 };
  const usoDia = new Map(); // email -> { dia: "AAAA-MM-DD", total }

  function config() {
    const env = lerEnv() || {};
    const producao = !env.VERCEL_ENV || env.VERCEL_ENV === "production";
    const chave = producao && env.METERED_API_KEY ? String(env.METERED_API_KEY).trim() : "";
    const url = chave ? urlProvedor(env, chave) : "";
    const projectId = /^[a-z0-9-]{4,40}$/.test(String(env.FIREBASE_PROJECT_ID || "").trim())
      ? String(env.FIREBASE_PROJECT_ID).trim()
      : "galeria-lenara";
    const emailsEnv = String(env.TURN_COUPLE_EMAILS || env.IA_COUPLE_EMAILS || env.PUSH_COUPLE_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const emails = emailsEnv.length === 2 && emailsEnv[0] !== emailsEnv[1] ? emailsEnv : null;
    let limiteDia = LIMITE_DIA_PADRAO;
    const lim = Number(env.TURN_LIMITE_DIA);
    if (Number.isInteger(lim) && lim >= 1 && lim <= 500) limiteDia = lim;
    return { url, projectId, emails, limiteDia };
  }

  async function fetchComPrazo(url, opts) {
    return fetchFn(url, { ...opts, redirect: "manual", signal: AbortSignal.timeout(PRAZO_FETCH_MS) });
  }

  /* ---- ID token do Firebase (RS256 / JWKS securetoken, igual ao ia) ---- */
  async function carregarJwks(forcar) {
    if (!forcar && jwks.expira > agora() && jwks.chaves.size) return;
    let r, corpo;
    try {
      r = await fetchComPrazo(JWKS_URL, { method: "GET" });
      corpo = r.ok ? await r.json() : null;
    } catch {
      throw new ErroHttp(503, "jwks-indisponivel");
    }
    if (!r.ok) throw new ErroHttp(503, "jwks-indisponivel");
    const mapa = new Map();
    for (const k of (corpo && corpo.keys) || []) {
      if (!k || k.kty !== "RSA" || typeof k.kid !== "string") continue;
      try {
        mapa.set(k.kid, crypto.createPublicKey({ key: { kty: "RSA", n: k.n, e: k.e }, format: "jwk" }));
      } catch {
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
    } catch {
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
    } catch {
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
    if (!email) throw new ErroHttp(403, "fora-do-casal");
    let doCasal;
    if (cfg.emails) {
      doCasal = cfg.emails.includes(email);
    } else {
      const hash = crypto.createHash("sha256").update(email, "utf8").digest("hex");
      doCasal = HASHES_CASAL.includes(hash);
    }
    if (!doCasal) throw new ErroHttp(403, "fora-do-casal");
    return { uid: p.sub, email };
  }

  function consumirLimite(cfg, email) {
    const dia = new Date(agora()).toISOString().slice(0, 10);
    const atual = usoDia.get(email);
    if (!atual || atual.dia !== dia) {
      usoDia.set(email, { dia, total: 1 });
      return;
    }
    if (atual.total >= cfg.limiteDia) throw new ErroHttp(429, "limite-dia");
    atual.total += 1;
  }

  async function buscarIce(cfg) {
    let r;
    try {
      r = await fetchComPrazo(cfg.url, { method: "GET", headers: { Accept: "application/json" } });
    } catch {
      throw new ErroHttp(502, "turn-falhou");
    }
    if (!r.ok) throw new ErroHttp(502, "turn-falhou");
    let json = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    const iceServers = sanitizarIce(json);
    const temTurn = iceServers.some((s) => s.urls.startsWith("turn:") || s.urls.startsWith("turns:"));
    if (!temTurn) throw new ErroHttp(502, "turn-falhou");
    return { iceServers };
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
      if (metodo !== "GET") return responder(res, 405, { error: "metodo" }, { Allow: "GET" });
      const cfg = config();
      const auth = String((req.headers && req.headers.authorization) || "");
      const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(auth);
      if (!m) return responder(res, 401, { error: "sem-token" });
      const quem = await verificarIdToken(m[1], cfg);
      if (!cfg.url) return responder(res, 200, { fallback: true });
      consumirLimite(cfg, quem.email);
      return responder(res, 200, await buscarIce(cfg));
    } catch (e) {
      if (e instanceof ErroHttp) return responder(res, e.status, { error: e.codigo });
      // Erro inesperado: sem detalhes (nada de token/chave em resposta).
      return responder(res, 500, { error: "interno" });
    }
  };
}

module.exports = criarHandler();
module.exports.criarHandler = criarHandler;
module.exports.__interno = { LIMITE_DIA_PADRAO, MAX_ICE, sanitizarIce, urlProvedor };
