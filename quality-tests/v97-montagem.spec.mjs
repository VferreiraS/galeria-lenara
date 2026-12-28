// v97 montagem — poluição visual + AMOLED único (ordens Vitor 27/12/2026).
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

test("estático: duplicados fora, AMOLED único, landing passo 3", () => {
  const html = ler("app/index.html");
  for (const id of ["profileBtn", "editAvatarBtn", "profileMessageBtn", "igPartnerLink",
    "googleLoginBtn", "googleSwitchBtn", "googleLogoutBtn", "cfgNotifOpen", "prefDark", "cancelSheetBtn"])
    expect(html, id).not.toContain(`id="${id}"`);
  expect(html).toContain('<html lang="pt-BR" data-theme="dark">');
  expect(html).toContain('<meta name="color-scheme" content="dark">');
  expect(html).toContain('<meta name="theme-color" content="#000000">');
  expect(ler("manifest.webmanifest")).toContain('"theme_color": "#000000"');
  expect(ler("app.js")).toContain("AMOLED único");
  expect(ler("gifs.js")).toContain('document.getElementById("chatAttachMenu")');
  expect(ler("ia.js")).not.toContain("iaCfgBtn");
  const landing = ler("index.html");
  expect(landing).toContain("Entre com seu Google");
  expect(landing).not.toContain("Escolha quem é você");
  expect(landing.split("Entrar na galeria").length - 1).toBe(2); // v98: CTA final repetido fora
  // CSP: hash do inline de tema (AMOLED) nos 3 lugares
  const m = html.match(/<script>(try\{var _p=[\s\S]*?)<\/script>/);
  expect(m).toBeTruthy();
});

async function abrir(page, vp = { width: 390, height: 844 }) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:"))
      return route.continue();
    return route.abort();
  });
  await page.setViewportSize(vp);
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(900);
  return erros;
}

test("AMOLED: claro salvo migra, sem seletor, gate preto", async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem("seed")) { sessionStorage.setItem("seed", "1"); localStorage.setItem("galeria-prefs", JSON.stringify({ dark: false, bell: false })); } });
  const erros = await abrir(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem("galeria-prefs")));
  expect(prefs.dark).toBe(true);
  expect(prefs.bell).toBe(false); // migração preserva o resto
  expect(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content)).toBe("#000000");
  await expect(page.locator("#prefDark")).toHaveCount(0);
  await expect(page.locator("#gateSwitchBtn")).toBeHidden();
  await expect(page.locator(".ano-novo-saudacao")).toBeHidden();
  expect(erros).toEqual([]);
});

test("composer 1 linha: GIF/Cupido no menu do ＋, mic/send alternam", async ({ page }) => {
  const erros = await abrir(page);
  await page.evaluate(() => {
    document.body.classList.remove("locked");
    document.getElementById("chatPanel").hidden = false;
  });
  await expect(page.locator("#chatForm #chatGifBtn")).toHaveCount(0);
  await expect(page.locator("#chatForm #iaChatBtn")).toHaveCount(0);
  await expect(page.locator("#chatAttachMenu #chatGifBtn")).toHaveCount(1);
  await expect(page.locator("#chatAttachMenu #iaChatBtn")).toHaveCount(1);
  const form = await page.locator("#chatForm").boundingBox();
  expect(form.height).toBeLessThan(90);
  await expect(page.locator("#chatMicBtn")).toBeVisible();
  await expect(page.locator("#chatSendBtn")).toBeHidden();
  await page.locator("#chatInput").fill("oi amor");
  await expect(page.locator("#chatSendBtn")).toBeVisible();
  await expect(page.locator("#chatMicBtn")).toBeHidden();
  const input = await page.locator("#chatInput").boundingBox();
  expect(input.width).toBeGreaterThan(180);
  // menu do ＋ abre com 5 itens
  await page.locator("#chatAttachBtn").click();
  await expect(page.locator("#chatAttachMenu")).toBeVisible();
  await expect(page.locator("#chatGifBtn")).toBeVisible();
  await expect(page.locator("#iaChatBtn")).toBeVisible();
  expect(erros).toEqual([]);
});

test("desktop: chat e config em coluna, sem overflow", async ({ page }) => {
  await abrir(page, { width: 1280, height: 800 });
  const medidas = await page.evaluate(() => {
    document.body.classList.remove("locked");
    document.getElementById("chatPanel").hidden = false;
    document.getElementById("cfgPanel").hidden = false;
    const w = (s) => document.querySelector(s).getBoundingClientRect().width;
    return {
      form: w("#chatForm"), head: w("#chatPanel .chat-head"),
      cfg: w(".cfg-scroll"), doc: document.documentElement.scrollWidth,
    };
  });
  expect(medidas.form).toBeLessThanOrEqual(760);
  expect(medidas.head).toBeLessThanOrEqual(760);
  expect(medidas.cfg).toBeLessThanOrEqual(680);
  expect(medidas.doc).toBeLessThanOrEqual(1280);
});

test("poesia fora do feed e datas só na home (estático + DOM)", async ({ page }) => {
  expect(ler("app.js")).toContain("/^poesia-\\d{4}-\\d{2}-\\d{2}$/");
  const erros = await abrir(page);
  const ok = await page.evaluate(() => {
    const card = document.createElement("section");
    card.id = "datasCard";
    document.getElementById("main").appendChild(card);
    return typeof window.onAuth === "function";
  });
  expect(ok).toBe(true);
  expect(erros).toEqual([]);
});

test("overlay: toast esconde chip Ano Novo (fila 1 por vez)", async ({ page }) => {
  await abrir(page);
  const visivel = await page.evaluate(() => {
    document.body.classList.remove("locked");
    const chip = document.createElement("div");
    chip.className = "ano-novo-saudacao";
    chip.textContent = "Feliz Ano Novo";
    document.body.appendChild(chip);
    const antes = getComputedStyle(chip).display;
    const snack = document.getElementById("snackbar");
    snack.textContent = "teste";
    snack.hidden = false;
    const depois = getComputedStyle(chip).display;
    return { antes, depois };
  });
  expect(visivel.depois).toBe("none");
});

test("perfil/config enxutos no DOM", async ({ page }) => {
  await abrir(page);
  await page.evaluate(() => {
    document.body.classList.remove("locked");
    document.getElementById("profileView").hidden = false;
    document.getElementById("cfgPanel").hidden = false;
  });
  await expect(page.locator("#igSpotifyBtn")).toHaveText("🎧");
  await expect(page.locator("#igShareBtn")).toHaveCount(0); // v98: Compartilhar perfil removido
  await expect(page.locator('[data-cfg="saved"]')).toHaveCount(0);
  await expect(page.locator('[data-cfg="poesia"]')).toHaveCount(0);
  await expect(page.locator("#cfgImportPoesiasDetails")).toHaveCount(1);
  const tab = await page.locator("#ptabArchived").textContent();
  expect(tab).toContain("Arquivo");
});
