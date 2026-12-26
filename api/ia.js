/* v95 Frente 6 — Cupido IA (Vercel Function Node, CommonJS, ZERO dependência).
   Mesmo padrão de api/push.js: fábrica criarHandler({fetch, now, env})
   injetável para o spec rodar sem rede, e verificação do ID token Firebase
   RS256 contra o JWKS público do securetoken (sem service account).

   Contrato (mesma origem do app; sem CORS):
     POST /api/ia  Authorization: Bearer <Firebase ID token>
        { tarefa: "legenda" | "poesia" | "cupido", texto: "..." }  (≤2000 chars)
     → 200 { texto, modelo }        IA respondeu
     → 200 { fallback: true }       sem GEMINI_API_KEY (ou fora de produção):
                                    o cliente usa os modelos locais da casa
     → 401 sem token/token inválido · 403 fora do casal · 400 payload inválido
     → 405 método errado · 413 corpo grande · 429 limite diário/do provedor
     → 502 provedor falhou · 503 chave presente mas auth não configurável
   Erros nunca vazam chave nem detalhe do provedor.

   Segurança / custo zero:
   - A chave GEMINI_API_KEY vive SÓ em env da Vercel. Nunca no site/repo,
     nunca em resposta, nunca em log. Vai no header x-goog-api-key (não na
     URL, para não parar em log de acesso).
   - Só os dois e-mails do casal: env IA_COUPLE_EMAILS ou PUSH_COUPLE_EMAILS
     (a mesma do push); sem env, compara o SHA-256 do e-mail verificado do
     token com coupleEmailHashes de firebase-config.js (públicos por design;
     a trava é a assinatura do token + esta allowlist exata).
   - FIREBASE_PROJECT_ID da env (a mesma do push) ou o projectId público
     "galeria-lenara" de firebase-config.js.
   - Só o `texto` digitado sai daqui, dentro de um prompt fixo por tarefa.
     Nenhuma foto, nenhum dado do app, nenhum histórico.
   - Limite diário por usuário EM MEMÓRIA da função (IA_LIMITE_DIA, padrão
     50): honesto — instância serverless reinicia/escala, então é um teto
     prático contra abuso/clique repetido, não uma cota contábil. O teto
     real de custo é o plano gratuito do Gemini (sem faturamento, não cobra).
   - Saída curta por tarefa (maxOutputTokens) e truncada a 2000 chars.
   - Fora de produção (VERCEL_ENV != production) nunca chama o provedor:
     responde fallback, igual ao fail-closed do push. */
"use strict";

const crypto = require("node:crypto");

const TAREFAS = ["legenda", "poesia", "cupido"];
const PROVEDORES = ["google.com", "password"];
const MAX_CORPO = 8 * 1024;
const MAX_TEXTO = 2000;
const MAX_SAIDA_CHARS = 2000;
const PRAZO_FETCH_MS = 15000;
const FOLGA_RELOGIO_S = 60;
const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
/* Modelo flash gratuito atual (dez/2026): gemini-3.8-flash, no nível
   gratuito do AI Studio. GEMINI_MODEL na env troca sem mexer no código. */
const MODELO_PADRAO = "gemini-3.8-flash";
const LIMITE_DIA_PADRAO = 50;
/* SHA-256 dos e-mails do casal, copiados de firebase-config.js
   (coupleEmailHashes, mesma ordem: 0 = Vitor, 1 = Lenara). */
const HASHES_CASAL = [
  "277a30cb923503003d6537222e237767b99c8bc9fc798bf14d0dd063e7343869",
  "fa74358b08c0b3bdfa618d435d7b89c1c79c3d332e57627577f0facaa202c620",
];

const PROMPTS = {
  legenda: {
    sistema:
      "Você é o Cupido da Galeria Lenara, app privado do casal Vitor e Lenara (girassóis, Van Gogh). " +
      "Escreva em português brasileiro, tom romântico e simples, sem clichê exagerado. " +
      "Responda só com as legendas pedidas, sem introdução nem explicação.",
    pedido: (texto) =>
      "Sugira 3 legendas curtas (uma por linha, numeradas) para uma foto do casal com este clima descrito pela pessoa: " +
      texto,
    maxTokens: 160,
  },
  poesia: {
    sistema:
      "Você é o Cupido da Galeria Lenara, app privado do casal Vitor e Lenara (girassóis, Van Gogh). " +
      "Escreva em português brasileiro, romântico e simples, como uma mensagem de verdade de quem ama. " +
      "Responda só com o texto pedido, sem introdução nem explicação.",
    pedido: (texto) =>
      "Escreva uma poesia curta (6 a 10 versos) ou mensagem romântica para a Lenara sobre este tema: " + texto,
    maxTokens: 420,
  },
  cupido: {
    sistema:
      "Você é o Cupido da Galeria Lenara, app privado do casal Vitor e Lenara. " +
      "Responda em português brasileiro, com carinho, humor leve e conselhos românticos práticos. " +
      "Seja breve (no máximo 2 parágrafos curtos). Não invente dados sobre o casal além do que foi escrito.",
    pedido: (texto) => texto,
    maxTokens: 320,
  },
};

function deB64u(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(str)) throw new Error("base64url inválido");
  return Buffer.from(str.replace(/=+$/, "").replace(/-/g, "+").replace(/_/g, "/"), "base64");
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
  const usoDia = new Map(); // email -> { dia: "AAAA-MM-DD", total }

  function config() {
    const env = lerEnv() || {};
    const producao = !env.VERCEL_ENV || env.VERCEL_ENV === "production";
    const chave = producao && env.GEMINI_API_KEY ? String(env.GEMINI_API_KEY).trim() : "";
    let modelo = MODELO_PADRAO;
    if (env.GEMINI_MODEL && /^[a-z0-9][a-z0-9.-]{2,60}$/.test(String(env.GEMINI_MODEL).trim())) {
      modelo = String(env.GEMINI_MODEL).trim();
    }
    const projectId = /^[a-z0-9-]{4,40}$/.test(String(env.FIREBASE_PROJECT_ID || "").trim())
      ? String(env.FIREBASE_PROJECT_ID).trim()
      : "galeria-lenara";
    const emailsEnv = String(env.IA_COUPLE_EMAILS || env.PUSH_COUPLE_EMAILS || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const emails = emailsEnv.length === 2 && emailsEnv[0] !== emailsEnv[1] ? emailsEnv : null;
    let limiteDia = LIMITE_DIA_PADRAO;
    const lim = Number(env.IA_LIMITE_DIA);
    if (Number.isInteger(lim) && lim >= 1 && lim <= 500) limiteDia = lim;
    return { chave, modelo, projectId, emails, limiteDia };
  }

  async function fetchComPrazo(url, opts) {
    return fetchFn(url, { ...opts, redirect: "manual", signal: AbortSignal.timeout(PRAZO_FETCH_MS) });
  }

  /* ---- ID token do Firebase (RS256 / JWKS securetoken, igual ao push) ---- */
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

  /* ---- Corpo (mesmo cuidado do push: getter da Vercel pode lançar) ---- */
  async function lerCorpo(req) {
    const tam = Number((req.headers && req.headers["content-length"]) || 0);
    if (tam > MAX_CORPO) throw new ErroHttp(413, "corpo-grande");
    let bruto;
    try {
      bruto = req.body;
    } catch (e) {
      throw new ErroHttp(400, "json");
    }
    if (bruto === undefined && "body" in req) throw new ErroHttp(400, "corpo");
    if (bruto === undefined) {
      bruto = await new Promise((ok, falha) => {
        const partes = [];
        let total = 0;
        req.on("data", (c) => {
          total += c.length;
          if (total > MAX_CORPO) {
            falha(new ErroHttp(413, "corpo-grande"));
            if (req.destroy) req.destroy();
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

  function validarPedido(corpo) {
    if (!Object.keys(corpo).every((k) => k === "tarefa" || k === "texto")) throw new ErroHttp(400, "campos");
    if (!TAREFAS.includes(corpo.tarefa)) throw new ErroHttp(400, "tarefa");
    if (typeof corpo.texto !== "string") throw new ErroHttp(400, "texto");
    const texto = corpo.texto.trim();
    if (!texto || texto.length > MAX_TEXTO) throw new ErroHttp(400, "texto");
    return { tarefa: corpo.tarefa, texto };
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

  async function chamarGemini(cfg, pedido) {
    const prompt = PROMPTS[pedido.tarefa];
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + cfg.modelo + ":generateContent";
    let r;
    try {
      r = await fetchComPrazo(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.chave },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: prompt.sistema }] },
          contents: [{ role: "user", parts: [{ text: prompt.pedido(pedido.texto) }] }],
          generationConfig: { maxOutputTokens: prompt.maxTokens, temperature: 0.9 },
        }),
      });
    } catch (e) {
      throw new ErroHttp(502, "ia-falhou");
    }
    if (r.status === 429) throw new ErroHttp(429, "limite-ia");
    if (!r.ok) throw new ErroHttp(502, "ia-falhou");
    let json = null;
    try {
      json = await r.json();
    } catch (e) {
      json = null;
    }
    const partes =
      json && json.candidates && json.candidates[0] && json.candidates[0].content
        ? json.candidates[0].content.parts
        : null;
    const texto = Array.isArray(partes)
      ? partes
          .map((parte) => (parte && typeof parte.text === "string" ? parte.text : ""))
          .join("")
          .trim()
          .slice(0, MAX_SAIDA_CHARS)
      : "";
    if (!texto) throw new ErroHttp(502, "ia-falhou");
    return { texto, modelo: cfg.modelo };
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
      if (metodo !== "POST") return responder(res, 405, { error: "metodo" }, { Allow: "POST" });
      const cfg = config();
      const auth = String((req.headers && req.headers.authorization) || "");
      const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(auth);
      if (!m) return responder(res, 401, { error: "sem-token" });
      const quem = await verificarIdToken(m[1], cfg);
      const pedido = validarPedido(await lerCorpo(req));
      if (!cfg.chave) return responder(res, 200, { fallback: true });
      consumirLimite(cfg, quem.email);
      return responder(res, 200, await chamarGemini(cfg, pedido));
    } catch (e) {
      if (e instanceof ErroHttp) return responder(res, e.status, { error: e.codigo, ...(e.extra || {}) });
      // Erro inesperado: sem detalhes (nada de token/texto/chave em resposta).
      return responder(res, 500, { error: "interno" });
    }
  };
}

module.exports = criarHandler();
module.exports.criarHandler = criarHandler;
module.exports.__interno = { TAREFAS, MAX_TEXTO, MODELO_PADRAO, LIMITE_DIA_PADRAO };
