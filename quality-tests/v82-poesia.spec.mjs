// v82 — poesias pré-publicadas + listener dedicado por documentId:
// as poesias chegam ao aparelho fora da janela principal do sync
// (limit por createdAt), inclusive as de dias futuros. Este spec
// prova, com itens locais sintéticos, que (1) a de hoje aparece no
// cartão mesmo fora da janela principal, (2) a futura pré-publicada
// não aparece em cartão/feed/busca/perfil/notificações, (3) sem a de
// hoje o cartão mostra a anterior mais recente com a data dela e
// (4) o arquivo de anteriores não duplica com entrega repetida.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v82-poesia.spec.mjs
//
// Como funciona (mesmo padrão do v62): a fixture v62-poesia-fixture.html
// NÃO replica o app; este spec lê app.js e injeta os trechos reais
// (cartão, timeline/busca, perfil, notificações e o merge
// applyRemoteCore). Login/sync são stubs: a entrega do listener
// dedicado é simulada chamando applyRemoteCore com o item local, do
// mesmo jeito que a janela principal entrega os dela. Se um marcador
// do app.js mudar de lugar, o spec falha de propósito (anti-deriva).
// Não cobre: Firestore/regras reais, a pré-publicação das poesias,
// e-mail diário nem notificação de curtida/comentário cujo alvo seja
// uma poesia futura. Dados: todos fictícios, sem dado do casal.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// O cartão usa a data de Cuiaba e poesiaFutura usa a data local do
// aparelho: fixar o fuso do casal deixa o spec determinístico em
// qualquer máquina/CI (amanhã em Cuiaba é futuro nas duas leituras).
test.use({ timezoneId: "America/Cuiaba" });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const syncSrc = fs.readFileSync(path.join(ROOT, "firebase-sync.js"), "utf8");

function trecho(de, ate) {
  const a = appSrc.indexOf(de);
  const b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador do app.js mudou: '" + de + "' ... '" + ate + "'");
  return appSrc.slice(a, b);
}

const secaoPoesia = () => trecho("/* ---------------- Poesias 365", "function feedIndex()");
const secaoTimeline = () => trecho("const MONTHS", "function activeStories");
const secaoPerfil = () => trecho("let profileGridSig", "function updateChatBadge");
const secaoNotificacoes = () => trecho("const NOTIF_TYPES", "function notifSeenAt");

function codigoReal() {
  return [
    trecho("function todayLocal()", "let snackTimer"), // todayLocal + poesiaFutura
    secaoTimeline(), // datas + timelineItems (feed e busca)
    secaoPoesia(), // dataCuiaba + poesiasSincronizadas + renderPoesia
    trecho("function feedIndex()", "function keepCommentDraft"), // feedIndex + postSig (perfil)
    secaoPerfil(), // renderProfile
    trecho("async function applyRemoteCore", "async function applyRemote("), // merge por id
    secaoNotificacoes(), // notifications
  ].join("\n");
}

// Só o estado fora dos trechos reais: login, busca, perfil e os
// renderizadores de tile/card (o filtro/contagem do perfil é o real;
// o tile stub só expõe o texto para a asserção de ausência).
const STUBS = `
  let search = "";
  profileTab = "texts"; // fixture v62 já declara profile/profileWho/etc.
  const PAIR_ROLES = ["Vitor", "Lenara"];
  const REACTION_EMOJIS = [];
  const ID_RE = /^[A-Za-z0-9_-]+$/;
  function syncBlocked() { return false; }
  function pickCanon(a, b) { return b; }
  function normEmoji(e) { return e || ""; }
  function timeAgo() { return "agora"; }
  function fillAvatar() {}
  function renderIgProfile() {}
  function isFav() { return false; }
  function groupCarousel(list) { return list.slice(); }
  function safeImgUrl(v) { return typeof v === "string" ? v : ""; }
  function cleanMime(m) { return m; }
  function cleanDataUrlMime(v) { return v; }
  function safeSpotifyUrl() { return ""; }
  async function idbPut() {}
  function tileStub(p) {
    const el = document.createElement("article");
    el.className = "stub-tile"; el.dataset.id = p.id; el.textContent = p.text || "";
    return el;
  }
  function postCard(p) { return tileStub(p); }
  function postActions() { const el = document.createElement("div"); el.className = "post-actions-wrap"; return el; }
  function textTile(p, abrirPublicacao) { return tileStub(p); }
  function searchThumb(p, abrirPublicacao) { return tileStub(p); }
  const perfilDom = document.createElement("section");
  perfilDom.innerHTML =
    '<span id="profileName"></span><span id="profileAvatar"></span>' +
    '<button id="editAvatarBtn" type="button"></button>' +
    '<button id="profileMessageBtn" type="button"></button>' +
    '<button id="viewVitor" type="button"></button>' +
    '<button id="viewLenara" type="button"></button>' +
    '<span id="countPosts"></span><span id="countTexts"></span>' +
    '<span id="countTextsLabel"></span><span id="countFavs"></span>' +
    '<span id="countLikes"></span>' +
    '<button type="button" data-ptab="grid"></button>' +
    '<button type="button" data-ptab="texts"></button>' +
    '<div id="profileContent"></div>';
  document.body.appendChild(perfilDom);
`;

function deslocar(iso, dias) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
const fmt = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quality-tests/v62-poesia-fixture.html");
  await page.addScriptTag({ content: STUBS });
  await page.addScriptTag({ content: codigoReal() });
  const hoje = await page.evaluate(() => dataCuiaba());
  const datas = {
    hoje,
    ontem: deslocar(hoje, -1),
    anteontem: deslocar(hoje, -2),
    cincoDias: deslocar(hoje, -5),
    amanha: deslocar(hoje, 1),
    futuroDistante: deslocar(hoje, 30),
  };
  return { erros, datas };
}

const card = (page) => page.locator("#poesiaCard");

// Cenário pré-publicado: futura de amanhã e outra distante já estão
// no aparelho (createdAt recente de propósito: nem o relógio de
// chegada pode fazê-las aparecer), ao lado da de hoje e da de ontem.
async function semearPrePublicadas(page, datas) {
  await page.evaluate((d) => {
    const agora = Date.now();
    items = [
      __poesia(d.amanha, "Futura pré-publicada sintética", "segredosintetico de amanhã, ainda não.", {
        item: { createdAt: agora + 60000, updatedAt: agora + 60000 },
      }),
      __poesia(d.futuroDistante, "Futura distante sintética", "segredosintetico distante, ainda não.", {
        item: { createdAt: agora + 120000, updatedAt: agora + 120000 },
      }),
      __poesia(d.hoje, "Girassol de hoje sintético", "Verso de hoje girassolsintetico.", {
        item: { createdAt: 1, updatedAt: 1 },
      }),
      __poesia(d.ontem, "Ontem sintético", "Verso de ontem sintético.", {
        item: { createdAt: 1, updatedAt: 1 },
      }),
      { id: "texto-comum-sintetico", type: "text", author: "Vitor", text: "texto comum sintético",
        date: d.hoje, deleted: false, createdAt: agora - 1000, updatedAt: agora - 1000 },
    ];
    renderPoesia();
  }, datas);
}

test("guarda: listener dedicado por documentId e filtro de futura em cada superfície", async () => {
  expect(() => codigoReal()).not.toThrow();
  // Integração do Capitão (firebase-sync.js): faixa de ids poesia-*,
  // fora da janela principal por createdAt.
  expect(syncSrc).toContain("FieldPath.documentId()");
  expect(syncSrc).toContain('where(docId, ">=", "poesia-")');
  expect(syncSrc).toContain('where(docId, "<", "poesia-~")');
  // Cada superfície filtra a futura no trecho real dela.
  expect(secaoTimeline()).toContain("!poesiaFutura(i)"); // feed/busca
  expect(secaoPerfil()).toContain("!poesiaFutura(i)"); // perfil
  expect(secaoNotificacoes()).toContain("!poesiaFutura(i)"); // notificações
  expect(secaoPoesia()).toContain("i.id.slice(7) <= hoje"); // cartão
});

test("poesia de hoje fora da janela principal aparece no cartão ao chegar pelo listener dedicado", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  // Janela principal simulada: itens recentes comuns e a poesia de
  // ontem; a de hoje (pré-publicada, createdAt antigo) ficou fora.
  await page.evaluate((d) => {
    const agora = Date.now();
    items = [
      { id: "foto-sintetica-1", type: "photo", author: "Lenara", caption: "foto sintética",
        date: d.hoje, deleted: false, createdAt: agora, updatedAt: agora },
      { id: "texto-sintetico-1", type: "text", author: "Vitor", text: "texto sintético recente",
        date: d.hoje, deleted: false, createdAt: agora - 1000, updatedAt: agora - 1000 },
      __poesia(d.ontem, "Ontem sintético", "Verso de ontem sintético.", {
        item: { createdAt: 1, updatedAt: 1 },
      }),
    ];
    renderPoesia();
  }, datas);
  await expect(card(page).locator("h2")).toHaveText("Ontem sintético");

  // Listener dedicado entrega poesia-<hoje> como item local, com
  // createdAt antigo (pré-publicada): o cartão escolhe pela data do
  // id, não pela chegada, e mostra a de hoje sem recarregar.
  const entregas = await page.evaluate(async (d) => {
    const ok = await applyRemoteCore(__poesia(d.hoje, "Hoje fora da janela sintético",
      "Verso de hoje que a janela principal não trouxe.", { item: { createdAt: 1, updatedAt: 1 } }));
    renderPoesia();
    return { ok, copias: items.filter((i) => i.id === "poesia-" + d.hoje).length };
  }, datas);
  expect(entregas).toEqual({ ok: true, copias: 1 });
  await expect(card(page)).toBeVisible();
  await expect(card(page).locator("h2")).toHaveText("Hoje fora da janela sintético");
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.hoje));
  await expect(card(page).locator(":scope > .poesia-texto")).toContainText("janela principal não trouxe");
  await card(page).locator(".poesia-arquivo summary").click();
  const artigos = card(page).locator(".poesia-arquivo article");
  await expect(artigos).toHaveCount(1);
  await expect(artigos.nth(0).locator("h3")).toHaveText("Ontem sintético");
  expect(erros).toEqual([]);
});

test("poesia futura pré-publicada não aparece no cartão, no feed nem na busca", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await semearPrePublicadas(page, datas);

  // Cartão: a de hoje, arquivo só com ontem, nada da futura.
  await expect(card(page).locator("h2")).toHaveText("Girassol de hoje sintético");
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.hoje));
  await card(page).locator(".poesia-arquivo summary").click();
  await expect(card(page).locator(".poesia-arquivo article")).toHaveCount(1);
  await expect(card(page)).not.toContainText("Futura pré-publicada sintética");
  await expect(card(page)).not.toContainText("Futura distante sintética");
  await expect(card(page)).not.toContainText("segredosintetico");

  // Feed (timelineItems na home) e busca (mesma lista, view search):
  // futura fora mesmo buscando pelo token único dela; a de hoje entra.
  const listas = await page.evaluate((d) => {
    view = "home"; search = "";
    const feed = timelineItems().map((i) => i.id);
    view = "search"; search = "segredosintetico";
    const buscaFutura = timelineItems().map((i) => i.id);
    search = "girassolsintetico";
    const buscaHoje = timelineItems().map((i) => i.id);
    view = "home"; search = "";
    return { feed, buscaFutura, buscaHoje, hojeId: "poesia-" + d.hoje,
      amanhaId: "poesia-" + d.amanha, distanteId: "poesia-" + d.futuroDistante };
  }, datas);
  expect(listas.feed).not.toContain(listas.hojeId); // v97 poesia só no cartão/arquivo
  expect(listas.feed).toContain("texto-comum-sintetico");
  expect(listas.feed).not.toContain(listas.amanhaId);
  expect(listas.feed).not.toContain(listas.distanteId);
  expect(listas.buscaFutura).toEqual([]);
  expect(listas.buscaHoje).toEqual([]); // v97 idem na busca
  expect(erros).toEqual([]);
});

test("poesia futura pré-publicada não aparece no perfil nem nas notificações", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await semearPrePublicadas(page, datas);

  // Perfil do Vitor (aba textos) visto pela Lenara: grade e
  // contadores só com hoje/ontem/texto comum; futura fora dos dois.
  const perfil = await page.evaluate(() => {
    view = "profile"; profileWho = "Vitor"; profileTab = "texts";
    renderProfile();
    return {
      ids: [...document.querySelectorAll("#profileContent .stub-tile")].map((el) => el.dataset.id),
      texto: document.getElementById("profileContent").textContent,
      posts: document.getElementById("countPosts").textContent,
      textos: document.getElementById("countTexts").textContent,
    };
  });
  expect(perfil.ids).toContain("poesia-" + datas.hoje);
  expect(perfil.ids).toContain("poesia-" + datas.ontem);
  expect(perfil.ids).not.toContain("poesia-" + datas.amanha);
  expect(perfil.ids).not.toContain("poesia-" + datas.futuroDistante);
  expect(perfil.texto).not.toContain("segredosintetico");
  expect(perfil.posts).toBe("3");
  expect(perfil.textos).toBe("3");

  // Notificações da Lenara: a futura é a mais recente de todas e
  // mesmo assim não entra; a de hoje entra (controle do filtro).
  const notifs = await page.evaluate(() => {
    profile.role = "Lenara";
    return notifications().map((i) => i.id);
  });
  expect(notifs).toContain("poesia-" + datas.hoje);
  expect(notifs).not.toContain("poesia-" + datas.amanha);
  expect(notifs).not.toContain("poesia-" + datas.futuroDistante);
  expect(erros).toEqual([]);
});

test("sem poesia de hoje, cartão mostra a anterior mais recente com a data dela", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  // Hoje e ontem não sincronizaram; a futura já está no aparelho e
  // é a "mais recente" no relógio, mas nunca pode ser a escolhida.
  await page.evaluate((d) => {
    items = [
      __poesia(d.cincoDias, "Cinco dias atrás sintético", "Verso mais antigo sintético."),
      __poesia(d.amanha, "Futura pré-publicada sintética", "segredosintetico de amanhã, ainda não.", {
        item: { createdAt: Date.now() + 60000, updatedAt: Date.now() + 60000 },
      }),
      __poesia(d.anteontem, "Anteontem sintético", "Verso de anteontem sintético."),
    ];
    renderPoesia();
  }, datas);
  await expect(card(page)).toBeVisible();
  await expect(card(page).locator("h2")).toHaveText("Anteontem sintético");
  // Data dela, não a de hoje disfarçada.
  await expect(card(page).locator(":scope > .poesia-meta")).toHaveText(fmt(datas.anteontem));
  await expect(card(page).locator(":scope > .poesia-meta")).not.toHaveText(fmt(datas.hoje));
  await card(page).locator(".poesia-arquivo summary").click();
  const artigos = card(page).locator(".poesia-arquivo article");
  await expect(artigos).toHaveCount(1);
  await expect(artigos.nth(0).locator("h3")).toHaveText("Cinco dias atrás sintético");
  await expect(artigos.nth(0).locator(".poesia-meta")).toHaveText(fmt(datas.cincoDias));
  await expect(card(page)).not.toContainText("segredosintetico");
  expect(erros).toEqual([]);
});

test("arquivo de anteriores sem duplicar com entrega repetida, re-render e abre/fecha", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await page.evaluate((d) => {
    items = [
      __poesia(d.hoje, "Hoje sintético", "Verso de hoje sintético."),
      __poesia(d.ontem, "Ontem sintético", "Verso de ontem sintético."),
      __poesia(d.anteontem, "Anteontem sintético", "Verso de anteontem sintético."),
    ];
    renderPoesia();
  }, datas);

  // Janela principal e listener dedicado entregam os mesmos docs de
  // novo: mesma versão (no-op) e versão mais nova do mesmo id
  // (merge no item local) — nunca uma segunda cópia em items.
  const copias = await page.evaluate(async (d) => {
    await applyRemoteCore(__poesia(d.ontem, "Ontem sintético", "Verso de ontem sintético."));
    await applyRemoteCore(__poesia(d.anteontem, "Anteontem sintético", "Verso de anteontem sintético."));
    await applyRemoteCore(__poesia(d.ontem, "Ontem sintético", "Verso de ontem sintético.", {
      item: { updatedAt: 99 },
    }));
    renderPoesia();
    const ids = items.map((i) => i.id);
    return { total: ids.length, unicos: new Set(ids).size };
  }, datas);
  expect(copias).toEqual({ total: 3, unicos: 3 });

  const arquivo = card(page).locator(".poesia-arquivo");
  await arquivo.locator("summary").click();
  await expect(arquivo.locator("article")).toHaveCount(2);
  await expect(arquivo.locator("article h3")).toHaveText(["Ontem sintético", "Anteontem sintético"]);

  // Fecha e reabre: preencherArquivo não empilha artigos de novo.
  await arquivo.locator("summary").click();
  await arquivo.locator("summary").click();
  await expect(arquivo.locator("article")).toHaveCount(2);

  // Re-render do cartão (poesia de hoje editada chega de novo) com o
  // arquivo aberto: continua aberto, mesmos dois artigos, uma vez cada.
  await page.evaluate(async (d) => {
    await applyRemoteCore(__poesia(d.hoje, "Hoje sintético", "Verso de hoje sintético, revisado.", {
      item: { updatedAt: 99 },
    }));
    renderPoesia();
  }, datas);
  await expect(card(page).locator(":scope > .poesia-texto")).toContainText("revisado");
  await expect(card(page).locator(".poesia-arquivo article")).toHaveCount(2);
  await expect(card(page).locator(".poesia-arquivo article h3"))
    .toHaveText(["Ontem sintético", "Anteontem sintético"]);
  expect(erros).toEqual([]);
});

test("grade do perfil: poesias liberadas aparecem pela data, futura fora (29/12)", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await semearPrePublicadas(page, datas);
  // Foto de ontem com createdAt de agora: pela ordenação antiga
  // (só createdAt) ela e tudo o mais enterravam a poesia de hoje
  // (createdAt fixo antigo da pré-publicação) no fim da grade.
  const ids = await page.evaluate((d) => {
    items.push({ id: "foto-ontem-sintetica", type: "photo", author: "Vitor",
      caption: "foto de ontem sintética", date: d.ontem, deleted: false,
      createdAt: Date.now(), updatedAt: Date.now() });
    view = "profile"; profileWho = "Vitor"; profileTab = "grid";
    profileGridSig = "";
    renderProfile();
    return [...document.querySelectorAll("#profileContent .stub-tile")].map((el) => el.dataset.id);
  }, datas);
  expect(ids).toContain("poesia-" + datas.hoje); // nova na grade
  expect(ids).toContain("poesia-" + datas.ontem); // antiga na grade
  expect(ids).not.toContain("poesia-" + datas.amanha); // futura fora
  expect(ids).not.toContain("poesia-" + datas.futuroDistante);
  // Pela data do item: a de hoje vem antes da foto de ontem.
  expect(ids.indexOf("poesia-" + datas.hoje)).toBeLessThan(ids.indexOf("foto-ontem-sintetica"));
  expect(erros).toEqual([]);
});
