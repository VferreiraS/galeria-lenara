// v72 — pacote "agora" (22/12/2026): backup cifrado no aparelho (WebCrypto +
// senha), App Check pronto e fail-open (desligado sem site key) e invariantes
// das Firestore Rules preparadas.
// Rodar isolado:
//   npx playwright test -c playwright.quality.config.mjs quality-tests/v72-pacote-agora.spec.mjs
//
// Padrão da casa: NADA de réplica. O backup é testado com os trechos REAIS de
// app.js injetados na fixture do v61 (quality-tests/v61-fixture.html: stubs
// de login/IndexedDB/download, dados fictícios); a folha de senha é o HTML
// REAL recortado de app/index.html; o App Check é o firebase-sync.js REAL com
// um window.firebase de mentira (registra a ordem das chamadas). Nenhuma rede
// externa, nenhum dado real.
//
// Limitações honestas:
// - Chromium local não prova Safari/iOS (share "Salvar em Arquivos", PWA,
//   memória do iPhone com cópia grande), nem os dois celulares reais.
// - App Check real (reCAPTCHA Enterprise, token, console) só se prova no
//   aparelho + console do Firebase em modo monitor.
// - As Rules são conferidas por leitura (invariantes de texto); não há
//   emulador nesta VM. Não prova a regra publicada no console.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (nome) => fs.readFileSync(path.join(ROOT, nome), "utf8");
const appSrc = ler("app.js");
const syncSrc = ler("firebase-sync.js");
const cfgSrc = ler("firebase-config.js");
const swSrc = ler("sw.js");
const appHtml = ler("app/index.html");
const rulesSrc = ler("firestore.rules");
const vercel = JSON.parse(ler("vercel.json"));

const V = /const\s+CACHE\s*=\s*"galeria-lenara-v(\d+)"/.exec(swSrc)?.[1];
if (!V) throw new Error('sw.js: CACHE "galeria-lenara-vNN" não encontrado (marcador mudou?)');

const SENHA = "girassol amarelo da lenara 🌻";
const ERRO_SENHA = "Senha errada ou arquivo danificado — confira a senha e tente de novo.";

/* ---------- recorte de código real (mesma técnica do v61) ---------- */
function extrairFuncao(src, nome, { opcional = false } = {}) {
  const cab = new RegExp("(async\\s+)?function\\s+" + nome + "\\s*\\(").exec(src);
  if (!cab) {
    if (opcional) return "";
    throw new Error("função não encontrada (marcador mudou?): " + nome);
  }
  let i = src.indexOf("{", cab.index);
  let profundidade = 0;
  let estado = "codigo";
  for (; i < src.length; i++) {
    const c = src[i];
    const d = src[i + 1] || "";
    if (estado === "linha") { if (c === "\n") estado = "codigo"; continue; }
    if (estado === "bloco") { if (c === "*" && d === "/") { estado = "codigo"; i++; } continue; }
    if (estado === "simples" || estado === "dupla" || estado === "template") {
      if (c === "\\") { i++; continue; }
      const fecha = estado === "simples" ? "'" : estado === "dupla" ? '"' : "`";
      if (c === fecha) estado = "codigo";
      continue;
    }
    if (c === "/" && d === "/") { estado = "linha"; i++; continue; }
    if (c === "/" && d === "*") { estado = "bloco"; i++; continue; }
    if (c === "'") { estado = "simples"; continue; }
    if (c === '"') { estado = "dupla"; continue; }
    if (c === "`") { estado = "template"; continue; }
    if (c === "{") profundidade++;
    if (c === "}") {
      profundidade--;
      if (profundidade === 0) return src.slice(cab.index, i + 1);
    }
  }
  throw new Error("função sem fechamento: " + nome);
}
function trecho(src, de, ate) {
  const a = src.indexOf(de);
  const b = a < 0 ? -1 : src.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador mudou: '" + de + "' ... '" + ate + "'");
  return src.slice(a, b);
}
function constSeta(src, nome) {
  const m = new RegExp("const\\s+" + nome + "\\s*=.*").exec(src);
  if (!m) throw new Error("const não encontrada (marcador mudou?): " + nome);
  return m[0];
}
function constOpcional(src, nome) {
  const m = new RegExp("const\\s+" + nome + "\\s*=.*").exec(src);
  return m ? m[0] : "";
}
function codigoBackup() {
  return [
    constSeta(appSrc, "isStory"),
    constSeta(appSrc, "storyAlive"),
    constOpcional(appSrc, "CAPTION_MAX"),
    constOpcional(appSrc, "PAIR_ROLES"),
    constOpcional(appSrc, "REACTION_EMOJIS"),
    constOpcional(appSrc, "normEmoji"),
    extrairFuncao(appSrc, "todayLocal"),
    extrairFuncao(appSrc, "parseDate"),
    extrairFuncao(appSrc, "safeSpotifyUrl", { opcional: true }),
    extrairFuncao(appSrc, "cleanMime", { opcional: true }),
    extrairFuncao(appSrc, "cleanDataUrlMime", { opcional: true }),
    "var overlayPopSkip = 0;",
    // Bloco inteiro de cópia: exportar, backup cifrado, folha de senha e importar.
    trecho(appSrc, "const EXPORT_TYPES", "function purgeExpiredStories()"),
    // Fiação real dos botões da folha (de bind()), isolada numa função.
    "window.__ligarBackup = function () {\n" +
      trecho(appSrc, "/* v72: backup cifrado — cifrar (passo 1)", '$("tabHome")') + "\n};",
  ].join("\n");
}
function folhaBackupHtml() {
  const m = appHtml.match(/<section id="backupSheet"[\s\S]*?<\/section>/);
  if (!m) throw new Error("folha #backupSheet sumiu de app/index.html");
  return m[0];
}

async function abrirFixture(page, { comFolha = false } = {}) {
  const erros = [];
  const consoleMsgs = [];
  page.on("pageerror", (e) => erros.push(e.message));
  page.on("console", (m) => consoleMsgs.push(m.text()));
  await page.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "127.0.0.1" || host === "localhost" ? route.continue() : route.abort();
  });
  await page.goto("/quality-tests/v61-fixture.html");
  if (comFolha) {
    await page.evaluate((html) => {
      document.body.insertAdjacentHTML("beforeend", '<div id="sheetBackdrop" class="backdrop" hidden></div>' + html);
    }, folhaBackupHtml());
  }
  await page.addScriptTag({ content: codigoBackup() });
  if (comFolha) await page.evaluate(() => window.__ligarBackup());
  return { erros, consoleMsgs };
}

/* ======================= Backup cifrado: núcleo ======================= */

test("backup cifrado: ida e volta devolve o payload v4 idêntico, sem nada em claro", async ({ page }) => {
  const { erros } = await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    items = window.__mkItems();
    const payload = montarPayloadCopia();
    const json = JSON.stringify(payload);
    const c = await cifrarBackup(json, senha);
    const texto = c.partes.join("");
    const env = JSON.parse(texto);
    const volta = await decifrarBackup(env, senha);
    return {
      env, texto, tamanho: c.tamanho, igual: JSON.stringify(volta) === json,
      saltLen: b64ParaBytes(env.kdf.salt).length, ivLen: b64ParaBytes(env.cipher.iv).length,
      nItens: volta.items.length, versao: volta.version,
    };
  }, SENHA);
  expect(r.igual).toBe(true);
  expect(r.versao).toBe(4);
  expect(r.nItens).toBeGreaterThan(5);
  expect(r.tamanho).toBe(r.texto.length);
  expect(r.env.app).toBe("galeria-lenara");
  expect(r.env.format).toBe("backup-cifrado");
  expect(r.env.version).toBe(1);
  expect(r.env.kdf).toMatchObject({ name: "PBKDF2", hash: "SHA-256", iterations: 600000 });
  expect(r.env.cipher).toMatchObject({ name: "AES-GCM", length: 256, tagLength: 128 });
  expect(r.saltLen).toBe(16);
  expect(r.ivLen).toBe(12);
  // Metadado em claro só o mínimo: nada de conteúdo, autor ou contagem.
  expect(Object.keys(r.env).sort()).toEqual(["app", "cipher", "ciphertext", "format", "kdf", "version"]);
  for (const claro of ["mensagem fictícia", "bio fictícia", "girassol fictício", "exportedBy", "items", "Lenara", SENHA]) {
    expect(r.texto, "vazou em claro: " + claro).not.toContain(claro);
  }
  expect(erros).toEqual([]);
});

test("backup cifrado: salt, IV e ciphertext novos a cada backup", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    const json = JSON.stringify({ app: "galeria-lenara", version: 4, items: [] });
    const a = JSON.parse((await cifrarBackup(json, senha)).partes.join(""));
    const b = JSON.parse((await cifrarBackup(json, senha)).partes.join(""));
    return { a, b };
  }, SENHA);
  expect(r.a.kdf.salt).not.toBe(r.b.kdf.salt);
  expect(r.a.cipher.iv).not.toBe(r.b.cipher.iv);
  expect(r.a.ciphertext).not.toBe(r.b.ciphertext);
});

test("backup cifrado: senha errada e adulteração (ciphertext, salt, IV, iterações) dão a mesma recusa", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    const json = JSON.stringify({ app: "galeria-lenara", version: 4, items: [{ id: "t1", type: "text", text: "segredo fictício" }] });
    const original = JSON.parse((await cifrarBackup(json, senha)).partes.join(""));
    const clone = () => JSON.parse(JSON.stringify(original));
    // troca 1 caractere base64 por outro válido (mantém tamanho e alfabeto)
    const trocar = (s, i) => s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
    const tentar = async (env, s) => {
      try { await decifrarBackup(env, s); return "ABRIU"; } catch (e) { return e.message; }
    };
    const out = {};
    out.senhaErrada = await tentar(clone(), "outra senha qualquer 123");
    let e = clone(); e.ciphertext = trocar(e.ciphertext, Math.floor(e.ciphertext.length / 2)); out.ciphertext = await tentar(e, senha);
    e = clone(); e.kdf.salt = trocar(e.kdf.salt, 0); out.salt = await tentar(e, senha);
    e = clone(); e.cipher.iv = trocar(e.cipher.iv, 0); out.iv = await tentar(e, senha);
    e = clone(); e.kdf.iterations = 600001; out.iteracoes = await tentar(e, senha);
    out.certa = await tentar(clone(), senha);
    return out;
  }, SENHA);
  for (const k of ["senhaErrada", "ciphertext", "salt", "iv", "iteracoes"]) {
    expect(r[k], "caso: " + k).toBe(ERRO_SENHA);
  }
  expect(r.certa).toBe("ABRIU");
});

test("backup cifrado: envelope forjado é recusado ANTES do PBKDF2 (anti-DoS/downgrade)", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    const json = JSON.stringify({ app: "galeria-lenara", version: 4, items: [] });
    const base = JSON.parse((await cifrarBackup(json, senha)).partes.join(""));
    const casos = {
      iteracoesBaixas: (e) => { e.kdf.iterations = 1; },
      iteracoesGigantes: (e) => { e.kdf.iterations = 999999999; },
      iteracoesQuebradas: (e) => { e.kdf.iterations = "600000"; },
      versaoNova: (e) => { e.version = 99; },
      kdfDesconhecido: (e) => { e.kdf.name = "scrypt"; },
      hashErrado: (e) => { e.kdf.hash = "SHA-1"; },
      saltCurto: (e) => { e.kdf.salt = btoa("curto"); },
      ivCurto: (e) => { e.cipher.iv = btoa("12345678"); },
      base64Quebrado: (e) => { e.ciphertext = "@@@@"; },
      ciphertextVazio: (e) => { e.ciphertext = ""; },
      outroApp: (e) => { e.app = "outro-app"; },
    };
    const out = {};
    for (const [nome, mexer] of Object.entries(casos)) {
      const e = JSON.parse(JSON.stringify(base));
      mexer(e);
      const t0 = performance.now();
      try { await decifrarBackup(e, senha); out[nome] = { msg: "ABRIU" }; }
      catch (err) { out[nome] = { msg: err.message, ms: performance.now() - t0 }; }
    }
    return out;
  }, SENHA);
  const DANIFICADO = "Arquivo de backup danificado ou alterado — não dá para abrir.";
  const VERSAO = "Backup de uma versão mais nova do app — atualize o app para importar.";
  const esperado = {
    iteracoesBaixas: DANIFICADO, iteracoesGigantes: DANIFICADO, iteracoesQuebradas: DANIFICADO,
    versaoNova: VERSAO, kdfDesconhecido: VERSAO, hashErrado: DANIFICADO, saltCurto: DANIFICADO,
    ivCurto: DANIFICADO, base64Quebrado: DANIFICADO, ciphertextVazio: DANIFICADO,
    outroApp: "Esse arquivo não é uma cópia da galeria.",
  };
  for (const [nome, msg] of Object.entries(esperado)) {
    expect(r[nome].msg, "caso: " + nome).toBe(msg);
    // Sem derivar chave: recusa imediata (999.999.999 iterações levaria minutos).
    expect(r[nome].ms, "demorou demais (derivou chave?): " + nome).toBeLessThan(250);
  }
});

test("backup cifrado: senha com acento/emoji abre em NFC ou NFD; senha curta é recusada", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async () => {
    const composta = "Coração do girassol ção 🌻".normalize("NFC");
    const decomposta = composta.normalize("NFD");
    const json = JSON.stringify({ app: "galeria-lenara", version: 4, items: [] });
    const env = JSON.parse((await cifrarBackup(json, composta)).partes.join(""));
    let abriuNfd = false;
    try { abriuNfd = Array.isArray((await decifrarBackup(env, decomposta)).items); } catch (e) { abriuNfd = false; }
    let curta = "aceitou";
    try { await cifrarBackup(json, "curta123"); } catch (e) { curta = e.backupTipo; }
    return { diferentes: composta !== decomposta, abriuNfd, curta, tamanhoEmoji: senhaTamanho("abc🌻") };
  });
  expect(r.diferentes).toBe(true);
  expect(r.abriuNfd).toBe(true);
  expect(r.curta).toBe("senha");
  expect(r.tamanhoEmoji).toBe(4); // emoji conta como 1 caractere para o mínimo
});

test("backup cifrado: base64 em pedaços aguenta vários MB (sem estourar a pilha)", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    const n = 6 * 1024 * 1024 + 7; // não múltiplo de 3 de propósito
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(n, i + 65536)));
    const b64 = bytesParaB64(bytes);
    const volta = b64ParaBytes(b64);
    let iguais = volta && volta.length === n;
    for (let i = 0; iguais && i < n; i += 4099) if (volta[i] !== bytes[i]) iguais = false;
    const json = JSON.stringify({ app: "galeria-lenara", version: 4, items: [], grande: "x".repeat(5 * 1024 * 1024) });
    const env = JSON.parse((await cifrarBackup(json, senha)).partes.join(""));
    const dec = await decifrarBackup(env, senha);
    // 30 bytes = 40 caracteres base64 exatos (múltiplo de 3, sem padding)
    const inicioOk = b64.slice(0, 40) === btoa(String.fromCharCode.apply(null, bytes.subarray(0, 30)));
    return { iguais, inicioOk, grande: dec.grande.length };
  }, SENHA);
  expect(r.iguais).toBe(true);
  expect(r.inicioOk).toBe(true);
  expect(r.grande).toBe(5 * 1024 * 1024);
});

/* ======================= Backup cifrado: folha e fluxos ======================= */

test("exportar cifrado em dois toques: valida senha, cifra, verifica e salva no gesto novo", async ({ page }) => {
  const { erros, consoleMsgs } = await abrirFixture(page, { comFolha: true });
  await page.evaluate(() => { items = window.__mkItems(); window.__downloadBlob = null; exportarCifrado(); });
  const folha = page.locator("#backupSheet");
  await expect(folha).toBeVisible();
  await expect(page.locator("#backupResumo")).toContainText("itens");
  await expect(page.locator("#backupAviso")).toContainText("Se esquecer a senha");
  await expect(page.locator("#backupConfirmaCampo")).toBeVisible();
  await expect(page.locator("#backupSenha")).toBeFocused();

  // senha curta
  await page.fill("#backupSenha", "curta");
  await page.fill("#backupSenha2", "curta");
  await page.click("#backupAcao");
  await expect(page.locator("#backupErro")).toContainText("pelo menos 10");
  // confirmação diferente (campos NÃO são limpos)
  await page.fill("#backupSenha", SENHA);
  await page.fill("#backupSenha2", SENHA + "x");
  await page.click("#backupAcao");
  await expect(page.locator("#backupErro")).toContainText("não são iguais");
  await expect(page.locator("#backupSenha")).toHaveValue(SENHA);
  // mostrar/ocultar
  await page.click("#backupMostrar");
  await expect(page.locator("#backupSenha")).toHaveAttribute("type", "text");
  await expect(page.locator("#backupMostrar")).toHaveAttribute("aria-pressed", "true");
  await page.click("#backupMostrar");
  await expect(page.locator("#backupSenha")).toHaveAttribute("type", "password");
  // passo 1: cifrar + verificar
  await page.fill("#backupSenha2", SENHA);
  await page.click("#backupAcao");
  await expect(page.locator("#backupSalvar")).toBeVisible({ timeout: 20000 });
  await expect(page.locator("#backupAcao")).toBeHidden();
  await expect(page.locator("#backupStatus")).toContainText("Pronto");
  await expect(page.locator("#backupSenha")).toHaveValue(""); // senha não fica na tela
  expect(await page.evaluate(() => window.__downloadBlob)).toBeNull(); // nada salvo sem o 2º toque
  // passo 2: salvar (sem canShare na fixture → download)
  await page.click("#backupSalvar");
  await expect(folha).toBeHidden();
  const saida = await page.evaluate(async (senha) => {
    const env = JSON.parse(await window.__downloadBlob.text());
    const payload = await decifrarBackup(env, senha);
    return { nome: window.__downloadName, n: payload.items.length, snack: window.__snack,
      ls: JSON.stringify(localStorage) + JSON.stringify(sessionStorage) };
  }, SENHA);
  expect(saida.nome).toMatch(/^galeria-lenara-\d{4}-\d{2}-\d{2}-backup-cifrado\.json$/);
  expect(saida.n).toBeGreaterThan(5);
  expect(saida.snack).toContain("Backup cifrado pronto");
  expect(saida.snack).not.toContain(SENHA);
  expect(saida.ls).not.toContain(SENHA);
  expect(consoleMsgs.join("\n")).not.toContain(SENHA);
  expect(erros).toEqual([]);
});

test("salvar cancelado (AbortError) mantém o botão de salvar; sem crypto.subtle o cifrado desliga", async ({ page }) => {
  await abrirFixture(page, { comFolha: true });
  await page.evaluate(() => {
    items = window.__mkItems();
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", { value: () => Promise.reject(new DOMException("cancelou", "AbortError")), configurable: true });
    exportarCifrado();
  });
  await page.fill("#backupSenha", SENHA);
  await page.fill("#backupSenha2", SENHA);
  await page.click("#backupAcao");
  await expect(page.locator("#backupSalvar")).toBeVisible({ timeout: 20000 });
  await page.click("#backupSalvar");
  await expect(page.locator("#backupStatus")).toContainText("Cancelado");
  await expect(page.locator("#backupSalvar")).toBeVisible();
  await expect(page.locator("#backupSheet")).toBeVisible();
  // fechar solta o arquivo da memória
  await page.click("#backupCancelar");
  await expect(page.locator("#backupSheet")).toBeHidden();
  expect(await page.evaluate(() => backupEstado)).toBeNull();

  // contexto inseguro (http na rede local / file://): nunca cifra "caseiro"
  const r = await page.evaluate(() => {
    Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
    window.__snack = "";
    exportarCifrado();
    return { disp: backupCifradoDisponivel(), snack: window.__snack, aberta: backupAberta() };
  });
  expect(r.disp).toBe(false);
  expect(r.aberta).toBe(false);
  expect(r.snack).toContain("endereço oficial");
});

test("importar num botão só: cifrado pede senha, errada mantém a folha, certa importa sem reescolher", async ({ page }) => {
  const { erros } = await abrirFixture(page, { comFolha: true });
  // gera o backup com itens fictícios e esvazia o aparelho
  await page.evaluate(async (senha) => {
    items = window.__mkItems();
    const c = await cifrarBackup(JSON.stringify(montarPayloadCopia()), senha);
    window.__arquivoCifrado = new File(c.partes, "backup-renomeado.bin", { type: "application/octet-stream" });
    items = [];
    window.__saved.length = 0;
    window.__confirms.length = 0;
    await importCopy({ files: [window.__arquivoCifrado], value: "x" });
  }, SENHA);
  const folha = page.locator("#backupSheet");
  await expect(folha).toBeVisible(); // detectado pelo CONTEÚDO, mesmo renomeado sem .json
  await expect(page.locator("#backupConfirmaCampo")).toBeHidden();
  await expect(page.locator("#backupAviso")).toBeHidden();
  await expect(page.locator("#backupIntro")).toContainText("backup-renomeado.bin");
  // senha errada: recusa, nada gravado, folha continua aberta
  await page.fill("#backupSenha", "senha totalmente errada");
  await page.click("#backupAcao");
  await expect(page.locator("#backupErro")).toHaveText(ERRO_SENHA, { timeout: 20000 });
  await expect(folha).toBeVisible();
  expect(await page.evaluate(() => window.__saved.length)).toBe(0);
  // senha certa na MESMA folha (sem reescolher o arquivo)
  await page.fill("#backupSenha", SENHA);
  await page.click("#backupAcao");
  await expect(folha).toBeHidden({ timeout: 20000 });
  await expect.poll(() => page.evaluate(() => window.__saved.length)).toBeGreaterThan(5);
  const r = await page.evaluate(() => ({
    ids: window.__saved.map((i) => i.id),
    confirm: window.__confirms[window.__confirms.length - 1] || "",
    estado: backupEstado,
  }));
  for (const id of ["foto1", "texto1", "chat1", "comentario1", "curtida1", "reacao1", "profile-Lenara"]) {
    expect(r.ids, "não restaurou: " + id).toContain(id);
  }
  expect(r.confirm).toContain("backup cifrado");
  expect(r.estado).toBeNull();
  expect(erros).toEqual([]);
});

test("decifrar não é confiar: item inválido dentro do cifrado é ignorado e contado", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async (senha) => {
    const payload = { app: "galeria-lenara", version: 4, exportedBy: "Vitor", items: [
      { id: "ok1", type: "text", author: "Vitor", text: "texto fictício válido", date: "2026-12-21" },
      { id: "ruim/1", type: "text", author: "Vitor", text: "id inválido" },
      { id: "ruim2", type: "chat", author: "Intruso", text: "autor de fora" },
    ] };
    const env = JSON.parse((await cifrarBackup(JSON.stringify(payload), senha)).partes.join(""));
    items = []; window.__saved.length = 0; window.__confirms.length = 0;
    await importarPayload(await decifrarBackup(env, senha), { cifrado: true });
    return { ids: window.__saved.map((i) => i.id), confirm: window.__confirms[0] || "" };
  }, SENHA);
  expect(r.ids).toEqual(["ok1"]);
  expect(r.confirm).toContain("2 inválido(s) ignorado(s)");
});

test("compatibilidade: cópia antiga em claro e anexo do backup por e-mail seguem importando (com aviso)", async ({ page }) => {
  await abrirFixture(page);
  const r = await page.evaluate(async () => {
    const out = {};
    for (const [nome, payload] of Object.entries({
      v3: { app: "galeria-lenara", version: 3, exportedBy: "Lenara", items: [{ id: "c1", type: "text", author: "Lenara", text: "cópia antiga fictícia" }] },
      email: { app: "galeria-lenara", version: 4, backup: true, reduzido: 0, exportedBy: "Vitor", items: [{ id: "e1", type: "text", author: "Vitor", text: "anexo de e-mail fictício" }] },
    })) {
      items = []; window.__saved.length = 0; window.__confirms.length = 0;
      await importCopy({ files: [new File([JSON.stringify(payload)], "copia-" + nome + ".json", { type: "application/json" })], value: "x" });
      out[nome] = { ids: window.__saved.map((i) => i.id), confirm: window.__confirms[0] || "", folha: backupAberta() };
    }
    return out;
  });
  expect(r.v3.ids).toEqual(["c1"]);
  expect(r.v3.confirm).toContain("cópia antiga, sem senha");
  expect(r.v3.folha).toBe(false);
  expect(r.email.ids).toEqual(["e1"]);
  expect(r.email.confirm).toContain("cópia antiga, sem senha");
});

test("folha de senha: HTML acessível, sem name nos campos e sem persistir senha no código", () => {
  const folha = folhaBackupHtml();
  expect(folha).toContain('role="dialog"');
  expect(folha).toContain('aria-modal="true"');
  expect(folha).toContain('aria-labelledby="backupTitle"');
  expect(folha).toMatch(/id="backupErro"[^>]*role="alert"/);
  for (const id of ["backupSenha", "backupSenha2"]) {
    const tag = new RegExp('<input id="' + id + '"[^>]*>').exec(folha)?.[0] || "";
    expect(tag, "#" + id).toContain('type="password"');
    expect(tag, "#" + id).toContain('autocapitalize="none"');
    expect(tag, "#" + id).toContain('spellcheck="false"');
    // Sem name: mesmo um submit sem JS não levaria a senha para a URL.
    expect(tag, "#" + id).not.toMatch(/\sname=/);
  }
  expect(folha).toMatch(/id="backupMostrar"[^>]*aria-pressed="false"/);
  // Botões na folha de perfil: cifrado em destaque, cópia em claro com rótulo explícito.
  expect(appHtml).toMatch(/id="backupBtn" class="primary-btn"[^>]*>🔒 Backup cifrado \(com senha\)/);
  expect(appHtml).toMatch(/id="exportBtn" class="google-btn"[^>]*>📤 Exportar cópia \(sem senha\)/);
  expect(appHtml).toContain('accept="application/json,.json"');
  // Código do backup cifrado nunca guarda/loga/envia nada.
  const bloco = trecho(appSrc, "/* ---------------- v72: backup cifrado no aparelho", "/* v57/v61: importação validada");
  for (const proibido of ["localStorage", "sessionStorage", "console.", "fetch(", "XMLHttpRequest", "sendBeacon", "extractable: true"]) {
    expect(bloco, "backup cifrado usa " + proibido).not.toContain(proibido);
  }
  expect(bloco).toContain('deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations }');
  expect(bloco).toMatch(/const BK_ITER = 600000;/);
  expect(bloco).toMatch(/const BK_ITER_MAX = 5000000;/);
  expect(bloco).toContain('.normalize("NFC")');
  // Backup por e-mail continua em claro e intocado (não usa o cifrado).
  const email = trecho(appSrc, "function backupPayload(", "let backupEmAndamento");
  expect(email).not.toContain("cifrarBackup");
  // SW não recarrega com a folha aberta.
  expect(extrairFuncao(appSrc, "swUserBusy")).toContain('open("backupSheet")');
});

for (const tema of ["claro", "escuro"]) {
  test(`folha de senha sem violação séria de acessibilidade (tema ${tema})`, async ({ page }) => {
    await abrirFixture(page, { comFolha: true });
    await page.evaluate((escuro) => {
      if (escuro) document.documentElement.dataset.theme = "dark";
      items = window.__mkItems();
      exportarCifrado();
      backupMostrarErro("Exemplo de erro para o teste de contraste.");
    }, tema === "escuro");
    await expect(page.locator("#backupSheet")).toBeVisible();
    const res = await new AxeBuilder({ page }).include("#backupSheet").analyze();
    const serias = res.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(serias, JSON.stringify(serias.map((v) => ({ id: v.id, alvos: v.nodes.map((n) => n.target) })))).toEqual([]);
  });
}

/* ======================= App Check ======================= */

test("App Check: vendor 10.12.2 presente, precache no SW e loader opcional no sync (sem <script> fixo)", () => {
  const vendor = path.join(ROOT, "vendor", "firebase-app-check-compat.js");
  expect(fs.existsSync(vendor), "falta vendor/firebase-app-check-compat.js — rodar o script de download oficial (ver relatório v72)").toBe(true);
  const src = fs.readFileSync(vendor, "utf8");
  expect(src).toContain("ReCaptchaEnterpriseProvider");
  expect(src.length).toBeGreaterThan(10000);
  expect(src.length).toBeLessThan(200000);
  // precache com a mesma versão do CACHE
  expect(swSrc).toContain('"./vendor/firebase-app-check-compat.js?v=' + V + '"');
  // loader: mesmo vendor→CDN 10.12.2 dos outros SDKs, só com site key, nunca fatal
  const loadSdk = extrairFuncao(syncSrc, "loadSdk");
  expect(loadSdk).toMatch(/if \(appCheckKey\(\)\) await carregarAppCheck\(\)/);
  const carregar = extrairFuncao(syncSrc, "carregarAppCheck");
  expect(carregar).toContain('"firebase-app-check-compat.js"');
  expect(carregar).toContain(".catch(");
  expect(extrairFuncao(syncSrc, "loadSdkPart")).toContain("https://www.gstatic.com/firebasejs/10.12.2/");
  // Sem <script> fixo: carregado e não ativado, o SDK faria o Firestore pedir
  // token a um App Check sem activate() (use-before-activation).
  expect(appHtml).not.toContain("firebase-app-check-compat.js");
  const ordem = ["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js", "firebase-config.js", "firebase-sync.js"]
    .map((f) => appHtml.indexOf(f + "?v=" + V));
  for (const i of ordem) expect(i).toBeGreaterThan(-1);
  expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
});

test("App Check: CSP idêntica na meta e nos 2 headers do app; landing intacta; login Google intacto", () => {
  const diretiva = (csp, nome) => (csp.split(";").map((s) => s.trim()).find((s) => s.startsWith(nome + " ")) || "").split(/\s+/);
  const meta = appHtml.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const cspDe = (rotas) => vercel.headers.filter((r) => rotas.includes(r.source)).flatMap((r) => r.headers)
    .filter((h) => h.key === "Content-Security-Policy").map((h) => h.value);
  const app = cspDe(["/app/", "/app/index.html"]);
  expect(app.length).toBe(2);
  for (const h of app) expect(h).toBe(meta + "; frame-ancestors 'none'");
  for (const csp of [meta, ...app]) {
    expect(diretiva(csp, "script-src")).toContain("https://www.google.com/recaptcha/");
    expect(diretiva(csp, "frame-src")).toContain("https://recaptcha.google.com/recaptcha/");
    expect(diretiva(csp, "connect-src")).toContain("https://www.google.com/recaptcha/");
    expect(diretiva(csp, "connect-src")).toContain("https://firebaseappcheck.googleapis.com");
    // por caminho, nunca o host inteiro do google.com em script/connect
    expect(diretiva(csp, "script-src")).not.toContain("https://www.google.com");
    expect(diretiva(csp, "connect-src")).not.toContain("https://www.google.com");
    // sem afrouxar
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp).not.toContain("'strict-dynamic'");
    // login Google (v69) intacto
    expect(diretiva(csp, "script-src")).toContain("https://apis.google.com");
    expect(diretiva(csp, "frame-src")).toContain("https://apis.google.com");
    expect(diretiva(csp, "connect-src")).toContain("https://apis.google.com");
  }
  for (const csp of cspDe(["/", "/index.html"]).concat([ler("index.html").match(/Content-Security-Policy" content="([^"]+)"/)[1]])) {
    expect(csp).not.toMatch(/recaptcha|firebaseappcheck|apis\.google\.com/);
  }
  // COOP do login intacto
  const global = vercel.headers.find((r) => r.source === "/(.*)").headers;
  expect(global.find((h) => h.key === "Cross-Origin-Opener-Policy").value).toBe("same-origin-allow-popups");
});

test("App Check: site key vazia por padrão, nenhum token de depuração publicado, ativação antes de auth/firestore", () => {
  expect(cfgSrc).toMatch(/appCheckSiteKey:\s*""/);
  // e-mails em claro + hashes continuam (lição do cache misto v68)
  expect(cfgSrc).toContain("coupleEmails:");
  expect(cfgSrc).toContain("coupleEmailHashes:");
  const publicados = ["index.html", "app/index.html", "app.js", "firebase-sync.js", "firebase-config.js", "sw.js",
    "landing.js", "starlight.js", "camera.js", "camera-fx.js", "vercel.json"];
  for (const f of publicados) {
    expect(ler(f), f).not.toMatch(/FIREBASE_APPCHECK_DEBUG_TOKEN|debugToken|appCheckDebug/i);
  }
  const ensure = extrairFuncao(syncSrc, "ensureAuthSync");
  const iInit = ensure.indexOf("initializeApp(cfg)");
  const iAtivar = ensure.indexOf("ativarAppCheck()");
  const iAuth = ensure.indexOf("window.firebase.auth()");
  const iFs = ensure.indexOf("window.firebase.firestore()");
  expect(iInit).toBeGreaterThan(-1);
  expect(iAtivar).toBeGreaterThan(iInit);
  expect(iAuth).toBeGreaterThan(iAtivar);
  expect(iFs).toBeGreaterThan(iAtivar);
  expect(ensure).not.toContain("await");
  // nada de App Check no caminho do clique do login (popup no mesmo toque)
  for (const fn of ["doLogin", "startLoginAttempt", "login", "switchAccount"]) {
    const corpo = extrairFuncao(syncSrc, fn);
    expect(corpo, fn).not.toMatch(/appCheck|AppCheck|getToken\(/);
  }
  const ativar = extrairFuncao(syncSrc, "ativarAppCheck");
  expect(ativar).toContain("try {");
  expect(ativar).toContain("ReCaptchaEnterpriseProvider(key), true)");
});

/* Página mínima + window.firebase de mentira; firebase-sync.js REAL injetado. */
async function syncComFirebaseFalso(page, { cfgExtra = {}, appCheck = "ok", vendor = "abortar" } = {}) {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/vendor/firebase-app-check-compat.js") && vendor === "mock") {
      return route.fulfill({ contentType: "text/javascript", body:
        "window.firebase.appCheck = function () { window.__log.push('appCheck()'); return { activate: function (p, auto) { window.__log.push('activate:' + p.key + ':' + auto); } }; };" +
        "window.firebase.appCheck.ReCaptchaEnterpriseProvider = function (k) { this.key = k; };" });
    }
    if (url.pathname === "/__v72-sync-fixture.html") {
      const cfg = Object.assign({ apiKey: "fixture-key", projectId: "fixture-projeto", authDomain: "fixture.invalid" }, cfgExtra);
      return route.fulfill({ contentType: "text/html; charset=utf-8", body:
        "<!DOCTYPE html><html><head><meta charset=\"UTF-8\"><title>v72 sync</title></head><body><script>" +
        "window.GALERIA_FIREBASE = " + JSON.stringify(cfg) + ";" +
        "window.__log = [];" +
        "function fbAuth() { window.__log.push('auth'); return { onAuthStateChanged: function () { return function () {}; }, setPersistence: function () { return Promise.resolve(); } }; }" +
        "fbAuth.Auth = { Persistence: { LOCAL: 'local' } };" +
        "window.firebase = { apps: [], initializeApp: function () { window.__log.push('initializeApp'); this.apps.push({}); }," +
        " auth: fbAuth, firestore: function () { window.__log.push('firestore'); return {}; } };" +
        (appCheck === "ok"
          ? "window.firebase.appCheck = function () { window.__log.push('appCheck()'); return { activate: function (p, auto) { window.__log.push('activate:' + p.key + ':' + auto); } }; };" +
            "window.firebase.appCheck.ReCaptchaEnterpriseProvider = function (k) { this.key = k; };"
          : appCheck === "lanca"
            ? "window.firebase.appCheck = function () { return { activate: function () { throw new Error('falha simulada do App Check'); } }; };" +
              "window.firebase.appCheck.ReCaptchaEnterpriseProvider = function (k) { this.key = k; };"
            : "") +
        "</script></body></html>" });
    }
    const host = url.hostname;
    return (host === "127.0.0.1" || host === "localhost") && vendor !== "abortar-tudo" ? route.continue() : route.abort();
  });
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/__v72-sync-fixture.html");
  await page.addScriptTag({ content: syncSrc });
  return erros;
}
const CHAVE = "6LcFIXTURE_chave-publica-de-teste-000000";

test("App Check fail-open: sem site key (ou config velha sem o campo) é no-op total", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { cfgExtra: { appCheckSiteKey: "" }, appCheck: "ok" });
  const log = await page.evaluate(() => ({ log: window.__log, sync: typeof window.GaleriaSync.login }));
  expect(log.log).toEqual(["initializeApp", "auth", "firestore"]);
  expect(log.sync).toBe("function");
  expect(erros).toEqual([]);
});

test("App Check fail-open: config velha em cache (sem appCheckSiteKey) também é no-op", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { appCheck: "ok" });
  expect(await page.evaluate(() => window.__log)).toEqual(["initializeApp", "auth", "firestore"]);
  expect(erros).toEqual([]);
});

test("App Check com site key: activate() 1× ANTES de auth()/firestore(), com auto-refresh", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { cfgExtra: { appCheckSiteKey: CHAVE }, appCheck: "ok" });
  const log = await page.evaluate(() => window.__log);
  expect(log).toEqual(["initializeApp", "appCheck()", "activate:" + CHAVE + ":true", "auth", "firestore"]);
  expect(erros).toEqual([]);
});

test("App Check com site key e SDK ausente: carrega o vendor e ativa antes de auth()", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { cfgExtra: { appCheckSiteKey: CHAVE }, appCheck: "ausente", vendor: "mock" });
  await expect.poll(() => page.evaluate(() => window.__log.join(",")), { timeout: 10000 })
    .toBe(["initializeApp", "appCheck()", "activate:" + CHAVE + ":true", "auth", "firestore"].join(","));
  expect(erros).toEqual([]);
});

test("App Check com site key mas SDK indisponível (offline/CDN bloqueada): segue sem App Check", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { cfgExtra: { appCheckSiteKey: CHAVE }, appCheck: "ausente", vendor: "abortar-tudo" });
  await expect.poll(() => page.evaluate(() => window.__log.join(",")), { timeout: 20000 })
    .toBe("initializeApp,auth,firestore");
  expect(erros).toEqual([]);
});

test("App Check que lança no activate() nunca derruba login/sync", async ({ page }) => {
  const erros = await syncComFirebaseFalso(page, { cfgExtra: { appCheckSiteKey: CHAVE }, appCheck: "lanca" });
  const r = await page.evaluate(() => ({ log: window.__log, sync: typeof window.GaleriaSync.flush }));
  expect(r.log).toEqual(["initializeApp", "auth", "firestore"]);
  expect(r.sync).toBe("function");
  expect(erros).toEqual([]);
});

/* ======================= Firestore Rules (invariantes) ======================= */

test("Rules preparadas: identidade fechada, allowlist = campos reais do cliente v72, nada afrouxado", () => {
  // Identidade: 2 e-mails + verificado + provedores Google/link.
  const casal = trecho(rulesSrc, "function ehDoCasal()", "function igual(");
  expect(casal).toContain("request.auth.token.email_verified == true");
  expect(casal).toContain("sign_in_provider in ['google.com', 'password']");
  const emails = [...casal.matchAll(/'([^']+@[^']+)'/g)].map((m) => m[1]);
  expect(emails.length).toBe(2);
  // mesmos e-mails da config (claro), mesma ordem
  const cfgEmails = [...trecho(cfgSrc, "coupleEmails:", "]").matchAll(/"([^"]+@[^"]+)"/g)].map((m) => m[1]);
  expect(emails).toEqual(cfgEmails);

  // Allowlist × cleanForRemote (fonte única do que o cliente grava).
  const clean = extrairFuncao(syncSrc, "cleanForRemote");
  const listaCliente = [...trecho(clean, "[", "].forEach").matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]);
  const lista = (fn) => [...trecho(rulesSrc, "function " + fn + "()", "}").matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]);
  const fotos = lista("camposFotos");
  const chat = lista("camposChat");
  expect(listaCliente.length).toBe(44); // v76: +favBy (salvos pessoais)
  expect([...fotos].sort()).toEqual([...listaCliente].sort());
  expect([...chat].sort()).toEqual([...listaCliente, "authorEmail"].sort());

  // Sem afrouxar: nada de "if true", catch-all final fechado, delete do pai proibido.
  expect(rulesSrc).not.toMatch(/allow\s+[a-z, ]+:\s*if\s+true/);
  const fim = rulesSrc.slice(rulesSrc.lastIndexOf("match /{document=**}"));
  expect(fim).toMatch(/allow read, write: if false;/);
  expect(rulesSrc).toMatch(/allow delete: if false;/);
  // Cabeçalho com o estado v72 e o guia (publicar app → 2 celulares → poesia → console → monitor → enforce).
  expect(rulesSrc).toContain("v72 (22/12/2026)");
  expect(rulesSrc).toContain("regras-ao-vivo-antes.txt");
  expect(rulesSrc).toMatch(/poesia/);
  expect(rulesSrc).toMatch(/nunca no mesmo dia/i);
});
