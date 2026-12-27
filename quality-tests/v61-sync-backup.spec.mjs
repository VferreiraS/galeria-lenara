// v61 — correções P0/P1 da varredura de 10 agentes (21/12/2026):
// fila de sincronização que não trava, mime de áudio com ;codecs=,
// exportação/importação com chat/comentário/curtida/reação/perfil e
// legenda editada acima do limite da regra (1000) barrada no cliente.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v61-sync-backup.spec.mjs
//
// Como funciona: a fixture (v61-fixture.html) NÃO replica o app. Este spec
// lê app.js / firebase-sync.js e injeta os trechos reais (exportar/importar,
// backupPayload, cleanForRemote/prepareForRemote, flush da fila). Só login,
// Firebase, IndexedDB e rede são stubs — nenhum dado real, nenhuma rede.
// Se um marcador do app mudar de lugar, o spec falha de propósito
// (guarda anti-deriva, mesmo padrão de comments.spec.mjs).
//
// Limitações honestas:
// - A regra do Firestore é avaliada aqui pela regex extraída de
//   firestore.rules (match total/ancorado, conservador). Isso NÃO prova a
//   regra publicada no console nem substitui o emulador de regras.
// - O handler de "Editar legenda" usa prompt() dentro de listeners e não é
//   exposto; a legenda é coberta por invariante de fonte (teto aplicado
//   logo após o prompt) + maxlength da tela + teto da regra. Não prova o
//   toque real nos dois celulares.
// - Não cobre: sync entre dois aparelhos, Apps Script publicado, e-mail de
//   backup chegando, PWA instalada, áudio gravado de verdade no Android/iPhone.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (nome) => fs.readFileSync(path.join(ROOT, nome), "utf8");
const appSrc = ler("app.js");
const syncSrc = ler("firebase-sync.js");
const rulesSrc = ler("firestore.rules");
const appHtml = ler("app/index.html");

/* Extrai uma função nomeada pelo balanceamento de chaves (respeita strings,
   template literals e comentários). Falha alto se a função sumir/mudar de
   nome: é a guarda anti-deriva, não um teste frágil disfarçado. */
function extrairFuncao(src, nome, { opcional = false } = {}) {
  const cab = new RegExp("(async\\s+)?function\\s+" + nome + "\\s*\\(").exec(src);
  if (!cab) {
    if (opcional) return "";
    throw new Error("função não encontrada (marcador mudou?): " + nome);
  }
  let i = src.indexOf("{", cab.index);
  if (i < 0) throw new Error("função sem corpo: " + nome);
  let profundidade = 0;
  let estado = "codigo"; // codigo | simples | dupla | template | linha | bloco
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

/* Const de uma linha, se existir (ajudantes que a correção pode ter criado
   ou renomeado — ausência não quebra o spec, presença entra na fixture). */
function constOpcional(src, nome) {
  const m = new RegExp("const\\s+" + nome + "\\s*=.*").exec(src);
  return m ? m[0] : "";
}

function trechoExportacao() {
  const inicio = appSrc.indexOf("const EXPORT_TYPES") >= 0
    && appSrc.indexOf("const EXPORT_TYPES") < appSrc.indexOf("function exportableItems()")
    ? "const EXPORT_TYPES" : "function exportableItems()";
  return trecho(appSrc, inicio, "function purgeExpiredStories()");
}

/* Código real injetado na fixture, na ordem das dependências. */
function codigoReal() {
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
    extrairFuncao(appSrc, "captionOk", { opcional: true }),
    // Exportar/importar cópia inteiros: EXPORT_TYPES, exportableItems,
    // copySummary, fmtSize, exportCopy, validações e importCopy.
    trechoExportacao(),
    trecho(appSrc, "function backupPayload(", "let backupEmAndamento"),
    extrairFuncao(syncSrc, "normalizeMime", { opcional: true }),
    extrairFuncao(syncSrc, "cleanForRemote"),
    extrairFuncao(syncSrc, "prepareForRemote"),
    // Ajudantes da fila: opcionais para a correção poder renomeá-los sem
    // quebrar o spec; flush() é obrigatório.
    extrairFuncao(syncSrc, "ehTemporario", { opcional: true }),
    extrairFuncao(syncSrc, "agendarRetry", { opcional: true }),
    extrairFuncao(syncSrc, "mensagemSync", { opcional: true }),
    extrairFuncao(syncSrc, "precisaConferirRemoto", { opcional: true }),
    extrairFuncao(syncSrc, "enviarConferindoTombstone", { opcional: true }),
    "var authGen = 0, authUid = 'fixture-uid', auth = null; user.uid = 'fixture-uid';",
    extrairFuncao(syncSrc, "geracaoAtual", { opcional: true }),
    extrairFuncao(syncSrc, "flush"),
  ].join("\n");
}

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.goto("/quality-tests/v61-fixture.html");
  await page.addScriptTag({ content: codigoReal() });
  return erros;
}

/* Regex de mime da regra do repositório, avaliada como match total. */
function regexMimeDaRegra() {
  // v62: padrão montado em padraoMime() por concatenação + parâmetros.
  const fn = trecho(rulesSrc, "function padraoMime()", "function mimeOk()");
  const partes = [...fn.matchAll(/'([^']*)'/g)].map((x) => x[1]);
  if (!partes.length) throw new Error("padraoMime sem literais em firestore.rules");
  return new RegExp("^(?:" + partes.join("") + "(; ?[A-Za-z0-9-]+=[A-Za-z0-9._+-]+)*)$");
}

/* O cliente também pode resolver normalizando o mime ao gravar o áudio
   (antes do prepareForRemote). Detecta só atribuição ao campo mime ou
   helper de normalização — o split(";") do dataUrl não conta. */
function clienteNormalizaMimeAoGravar() {
  return /mime\s*[:=][^,}\n;]*split\(\s*["'];["']\s*\)\s*\[0\]/.test(appSrc)
    || /mime\s*[:=][^,}\n;]*replace\(\s*\/;/.test(appSrc)
    || /normaliz\w*[Mm]ime/.test(appSrc + syncSrc);
}

test("guarda: marcadores do app e da regra existem", async () => {
  expect(() => codigoReal()).not.toThrow();
  expect(() => regexMimeDaRegra()).not.toThrow();
});

test("mime com ;codecs= não é recusado: regra aceita ou cliente normaliza", async ({ page }) => {
  await abrir(page);
  const regra = regexMimeDaRegra();
  const casos = [
    "audio/webm;codecs=opus",
    "audio/mp4;codecs=mp4a.40.2",
    "audio/ogg;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "image/jpeg",
    "application/pdf",
  ];
  // O que realmente iria para a nuvem, pelo prepareForRemote real.
  const preparados = await page.evaluate(async (mimes) => {
    const saida = [];
    for (const mime of mimes) {
      const data = await prepareForRemote({
        id: "audio-fixture", type: "chat", kind: "audio", mediaType: "audio",
        author: "Vitor", text: "", mime, dataUrl: "data:audio/webm;base64,AAAA",
        thumb: "", deleted: false, createdAt: 1, updatedAt: 1,
      });
      saida.push(data.mime || "");
    }
    return saida;
  }, casos);
  const normalizaAoGravar = clienteNormalizaMimeAoGravar();
  casos.forEach((bruto, i) => {
    const enviado = preparados[i];
    const aceito = regra.test(bruto) || regra.test(enviado)
      || (normalizaAoGravar && regra.test(bruto.split(";")[0]));
    expect(aceito, "mime recusado travaria a fila: " + bruto + " (enviado: " + enviado + ")").toBe(true);
  });
  // E a regra continua recusando tipo fora da lista (normalizar não abre a porteira).
  // v70: video/mp4 e video/webm passaram a ser aceitos (vídeo em chunks);
  // outro tipo de vídeo continua fora da lista fechada.
  for (const ruim of ["video/quicktime", "video/x-msvideo", "audio", "audio/", "audio/webm/extra", "../etc/passwd"]) {
    expect(regra.test(ruim), "regra não pode aceitar: " + ruim).toBe(false);
    expect(regra.test(ruim.split(";")[0]), "normalizado não pode aceitar: " + ruim).toBe(false);
  }
});

test("fila não trava: item recusado (permission-denied) não para os seguintes", async ({ page }) => {
  await abrir(page);
  const resultado = await page.evaluate(async () => {
    const mk = (id) => ({
      id, type: "photo", author: "Vitor", caption: "", text: "", place: "",
      dataUrl: "", thumb: "", mediaType: "image", deleted: false,
      pendingSync: true, createdAt: 1, updatedAt: 1,
    });
    items = [mk("ruim"), mk("bom1"), mk("bom2")];
    const tentativas = [];
    const salvos = [];
    db = {
      collection: () => ({
        doc: (id) => ({
          // Conferência de tombstone (exclusão vence): remoto inexistente.
          get: async () => ({ exists: false, data: () => ({}) }),
          set: async () => {
            tentativas.push(id);
            if (id === "ruim") {
              const e = new Error("recusado pela regra (fixture)");
              e.code = "permission-denied";
              throw e;
            }
          },
        }),
      }),
    };
    hooks = {
      getItems: () => items,
      saveItem: async (item) => { salvos.push(item.id); },
    };
    await flush();
    return {
      tentativas,
      salvos,
      estados: items.map((i) => ({
        id: i.id, pendente: !!i.pendingSync,
        estado: i.syncState || "", erro: i.syncLastErrorCode || "",
      })),
    };
  });
  // O coração do P0: bom1 e bom2 foram tentados DEPOIS do recusado.
  expect(resultado.tentativas).toEqual(["ruim", "bom1", "bom2"]);
  const porId = Object.fromEntries(resultado.estados.map((e) => [e.id, e]));
  expect(porId.bom1.pendente).toBe(false);
  expect(porId.bom2.pendente).toBe(false);
  // O recusado continua guardado neste aparelho, marcado com o erro —
  // nunca some em silêncio nem finge que sincronizou.
  expect(porId.ruim.pendente).toBe(true);
  expect(porId.ruim.erro).toBe("permission-denied");
});

test("exportação inclui chat, comentário, curtida, reação e perfil (com os campos)", async ({ page }) => {
  await abrir(page);
  const copia = await page.evaluate(async () => {
    items = window.__mkItems();
    window.__downloadBlob = null;
    await exportCopy();
    if (!window.__downloadBlob) throw new Error("exportCopy não gerou arquivo: " + (window.__snack || ""));
    return JSON.parse(await window.__downloadBlob.text());
  });
  const porId = Object.fromEntries(copia.items.map((i) => [i.id, i]));
  for (const id of ["foto1", "texto1", "chat1", "chat-audio1", "comentario1", "resposta1", "curtida1", "reacao1", "profile-Lenara"]) {
    expect(porId[id], "faltou na exportação: " + id).toBeTruthy();
  }
  // Apagado e story expirado continuam fora.
  expect(porId["foto-apagada"]).toBeFalsy();
  expect(porId["story-expirado"]).toBeFalsy();
  // Campos que fazem a restauração valer: vínculo e conteúdo, não só o tipo.
  expect(porId.chat1.text).toContain("mensagem fictícia");
  expect(porId["chat-audio1"].kind).toBe("audio");
  expect(porId.comentario1.targetId).toBe("foto1");
  expect(porId.resposta1.parentId).toBe("comentario1");
  expect(porId.curtida1.targetId).toBe("foto1");
  expect(porId.reacao1.targetId).toBe("comentario1");
  expect(porId.reacao1.emoji).toBe("\u{1F33B}");
  expect(porId["profile-Lenara"].bio).toContain("bio fictícia");

  // O payload do backup automático também carrega todos os tipos.
  const tiposBackup = await page.evaluate(() => {
    items = window.__mkItems();
    return [...new Set(backupPayload(0).items.map((i) => i.type))].sort();
  });
  for (const tipo of ["chat", "comment", "like", "photo", "profile", "reaction", "text"]) {
    expect(tiposBackup, "faltou no backupPayload: " + tipo).toContain(tipo);
  }
});

test("importação restaura chat, comentário, curtida, reação e perfil", async ({ page }) => {
  await abrir(page);
  const salvos = await page.evaluate(async () => {
    items = [];
    window.__saved.length = 0;
    const payload = {
      app: "galeria-lenara", version: 3, exportedBy: "Lenara",
      items: window.__mkItems().filter((i) => !i.deleted && i.type !== "story"),
    };
    const file = new File([JSON.stringify(payload)], "copia-fixture.json", { type: "application/json" });
    await importCopy({ files: [file], value: "x" });
    return window.__saved.map((i) => ({
      id: i.id, type: i.type, text: i.text || "", targetId: i.targetId || "",
      parentId: i.parentId || "", emoji: i.emoji || "", bio: i.bio || "",
    }));
  });
  const porId = Object.fromEntries(salvos.map((i) => [i.id, i]));
  for (const id of ["foto1", "texto1", "chat1", "comentario1", "resposta1", "curtida1", "reacao1", "profile-Lenara"]) {
    expect(porId[id], "não restaurou: " + id).toBeTruthy();
  }
  expect(porId.chat1.text).toContain("mensagem fictícia");
  expect(porId.resposta1.parentId).toBe("comentario1");
  expect(porId.curtida1.targetId).toBe("foto1");
  expect(porId.reacao1.emoji).toBe("\u{1F33B}");
  expect(porId["profile-Lenara"].bio).toContain("bio fictícia");
});

test("legenda acima de 1000 é barrada no cliente (edição, tela e regra no mesmo teto)", async () => {
  // Teto da regra do repositório.
  const tetoRegra = /tamStr\(d,\s*'caption'\)\s*<=\s*(\d+)/.exec(rulesSrc);
  expect(tetoRegra, "textosOk sem teto de caption em firestore.rules").toBeTruthy();
  expect(Number(tetoRegra[1])).toBe(1000);

  // Tela de publicar já limita; continua <= 1000.
  for (const id of ["captionInput", "storyCaptionInput"]) {
    const m = new RegExp('id="' + id + '"[^>]*maxlength="(\\d+)"').exec(appHtml)
      || new RegExp('maxlength="(\\d+)"[^>]*id="' + id + '"').exec(appHtml);
    expect(m, "sem maxlength em #" + id).toBeTruthy();
    expect(Number(m[1]), "#" + id).toBeLessThanOrEqual(1000);
  }

  // Edição via prompt(): cada "Nova legenda:" precisa aplicar o teto logo
  // em seguida (slice <= 1000, guarda de tamanho ou helper de legenda).
  // Janela curta e cortada no próximo prompt para não pegar o slice do
  // campo vizinho (ex.: lugar, 80) como se fosse o da legenda.
  // Constante do cliente, se existir, no mesmo teto da regra.
  const constante = /const\s+CAPTION_MAX\s*=\s*(\d+)/.exec(appSrc);
  if (constante) expect(Number(constante[1]), "CAPTION_MAX").toBeLessThanOrEqual(1000);

  const prompts = [...appSrc.matchAll(/prompt\(\s*["']Nova legenda/g)];
  expect(prompts.length, "nenhum prompt de editar legenda encontrado").toBeGreaterThan(0);
  for (const p of prompts) {
    let janela = appSrc.slice(p.index, p.index + 600);
    const proximo = janela.indexOf("prompt(", 10);
    if (proximo > 0) janela = janela.slice(0, proximo);
    const slice = /(?:novo|caption|legenda)\w*\s*(?:\.\w+\(\))*\s*\.slice\(\s*0\s*,\s*(\d+)\s*\)/i.exec(janela)
      || /\.slice\(\s*0\s*,\s*(\d+)\s*\)/.exec(janela.split("\n").filter((l) => /caption|legenda/i.test(l)).join("\n"));
    const guarda = /\.length\s*>\s*(1000|CAPTION_MAX)/.test(janela)
      || /(captionOk|legenda\w*|validarLegenda|limitarLegenda)\s*\(/i.test(janela.replace(/Nova legenda[^"']*["']/, ""));
    const tetoOk = (slice && Number(slice[1]) <= 1000) || guarda;
    expect(tetoOk, "editar legenda sem teto de 1000 perto de: " + janela.slice(0, 160)).toBe(true);
  }
});
