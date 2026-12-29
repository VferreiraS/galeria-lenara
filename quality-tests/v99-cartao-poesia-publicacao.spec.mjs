// 29/12/2026 — ordens do Vitor: assinatura do cartão só "Para
// Lenara.", curtir e comentar no cartão da poesia, cartão em Liquid
// Glass translúcido e, no perfil, clicar numa postagem da grade abre
// a publicação completa estilo Instagram (visualizar, curtir,
// comentar e opções existentes), voltando à grade ao fechar.
// Rodar isolado: npx playwright test -c playwright.quality.config.mjs quality-tests/v99-cartao-poesia-publicacao.spec.mjs
// Fixture v99-cartao-fixture.html não replica o app: injeta trechos
// reais do app.js (guarda anti-deriva por marcadores). Papel Lenara.
// Não cobre: sync entre aparelhos, regras do Firestore em produção,
// PWA instalada. Dados fictícios.
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const cssSrc = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");

function trecho(de, ate) {
  const a = appSrc.indexOf(de);
  const b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador do app.js mudou: '" + de + "' ... '" + ate + "'");
  return appSrc.slice(a, b);
}

const TRECHOS = [
  ["function todayLocal()", "let snackTimer"],
  ["const MONTHS", "const isStory"],
  ["function timeAgo(", "/* v76: curtida"],
  ["const likesFor", "/* ---------------- Poesias 365"],
  ["/* ---------------- Poesias 365", "function feedIndex()"],
  ["function feedIndex()", "/* Agendador:"],
  ["function searchThumb(", "function renderStories()"],
];

function deslocar(iso, dias) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

async function abrir(page) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quality-tests/v99-cartao-fixture.html");
  await page.addScriptTag({ content: TRECHOS.map(([de, ate]) => trecho(de, ate)).join("\n") });
  const hoje = await page.evaluate(() => dataCuiaba());
  const datas = { hoje, ontem: deslocar(hoje, -1), amanha: deslocar(hoje, 1) };
  await page.evaluate((d) => {
    items = [
      __poesia(d.ontem, "Ontem fictício", "Verso de ontem."),
      __poesia(d.amanha, "Futura secreta", "Ainda não pode aparecer."),
      __poesia(d.hoje, "Girassol de hoje", "Verso de hoje para Lenara."),
      __foto(),
    ];
    document.getElementById("postViewBack")
      .addEventListener("click", () => closePostView());
    renderPoesia();
    const grade = document.getElementById("grade");
    grade.append(
      textTile(items.find((i) => i.id === "poesia-" + d.hoje), true),
      searchThumb(items.find((i) => i.id === "foto1"), true),
    );
  }, datas);
  return { erros, datas };
}

const card = (page) => page.locator("#poesiaCard");

test("guarda: marcadores e Liquid Glass do cartão no CSS", async () => {
  for (const [de, ate] of TRECHOS) expect(() => trecho(de, ate)).not.toThrow();
  expect(cssSrc).toContain('html[data-theme="dark"] #poesiaCard.poesia-card.glass');
  expect(cssSrc).toContain("backdrop-filter:blur(18px) saturate(170%)");
});

test("assinatura só 'Para Lenara.' e curtir/comentar no cartão (hoje e anterior)", async ({ page }) => {
  const { erros, datas } = await abrir(page);
  await expect(card(page).locator(":scope > .poesia-assinatura")).toHaveText("Para Lenara.");
  await expect(card(page)).not.toContainText("— Vitor");
  await expect(card(page)).not.toContainText("Futura secreta");

  // Curtir a poesia de hoje: mesmo sistema dos posts, alvo = id dela.
  const acoes = card(page).locator(":scope > .post-actions-wrap");
  await acoes.locator(".action-btn").first().click();
  await expect(acoes.locator(".post-likes")).toContainText("Lenara curtiu");
  expect(await page.evaluate((hoje) =>
    items.filter((i) => i.type === "like" && !i.deleted && i.targetId === "poesia-" + hoje).length,
  datas.hoje)).toBe(1);
  // Sem estrela de salvar no cartão: só curtir e comentar.
  await expect(acoes.locator(".action-btn.fav")).toHaveCount(0);

  // Comentar no cartão e ver o comentário.
  await acoes.locator(".comment-form input").fill("Amei, amor 💛");
  await acoes.locator(".comment-form button[type=submit]").click();
  await expect(acoes.locator(".comment-list")).toContainText("Amei, amor 💛");
  expect(await page.evaluate((hoje) =>
    items.filter((i) => i.type === "comment" && !i.deleted && i.targetId === "poesia-" + hoje).length,
  datas.hoje)).toBe(1);

  // Anterior no arquivo também tem curtir/comentar e assinatura nova.
  await card(page).locator(".poesia-arquivo summary").click();
  const antiga = card(page).locator(".poesia-arquivo article").first();
  await expect(antiga.locator(".poesia-assinatura")).toHaveText("Para Lenara.");
  await antiga.locator(".post-actions-wrap .action-btn").first().click();
  await expect(antiga.locator(".post-likes")).toContainText("Lenara curtiu");
  expect(erros).toEqual([]);
});

test("grade do perfil: clicar abre a publicação (poesia e foto), curtir/comentar e voltar", async ({ page }) => {
  const { erros } = await abrir(page);
  const tela = page.locator("#postView");

  // Poesia na grade abre formatada, com assinatura nova e ações.
  await page.locator("#grade .text-tile").click();
  await expect(tela).toBeVisible();
  await expect(tela.locator(".poesia-view h2")).toHaveText("Girassol de hoje");
  await expect(tela.locator(".poesia-assinatura")).toHaveText("Para Lenara.");
  await tela.locator(".post-actions-wrap .action-btn").first().click();
  await expect(tela.locator(".post-likes")).toContainText("Lenara curtiu");
  await page.locator("#postViewBack").click();
  await expect(tela).toBeHidden();

  // Foto na grade abre a publicação completa (autor, legenda, ações).
  await page.locator("#grade .search-thumb:not(.text-tile)").click();
  await expect(tela).toBeVisible();
  await expect(tela.locator(".post-head")).toContainText("Vitor");
  await expect(tela.locator(".post-caption")).toContainText("Legenda fictícia");
  await expect(tela.locator(".post-media img")).toHaveCount(1);
  await tela.locator(".comment-form input").fill("Foto linda 🌻");
  await tela.locator(".comment-form button[type=submit]").click();
  await expect(tela.locator(".comment-list")).toContainText("Foto linda 🌻");
  await page.locator("#postViewBack").click();
  await expect(tela).toBeHidden();
  expect(erros).toEqual([]);
});

test("poesia futura não abre na visualização nem aparece; sem contagem para Lenara", async ({ page }) => {
  const { datas } = await abrir(page);
  await page.evaluate((amanha) => openPostView("poesia-" + amanha), datas.amanha);
  await expect(page.locator("#postView")).toBeHidden();
  await card(page).locator(".poesia-arquivo summary").click();
  const visivel = await card(page).evaluate((el) => el.innerText.replace(/\d{2}\/\d{2}\/\d{4}/g, ""));
  expect(visivel).not.toContain("Futura secreta");
  expect(visivel).not.toMatch(/365/);
  expect(visivel).not.toMatch(/\b\d+\s+poesias?\b/i);
});
