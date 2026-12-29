// v67 — memória do feed (frente 3/5): foto CHEIA só perto da tela; longe,
// o src sai (solta o bitmap) e volta o MESMO src ao chegar perto. Grade
// segue miniatura. Lightbox abre cheio e fechar limpa o src.
// Rodar: npx playwright test -c playwright.quality.config.mjs quality-tests/v67-memoria-feed.spec.mjs
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
function trecho(de, ate) {
  const a = appSrc.indexOf(de), b = a < 0 ? -1 : appSrc.indexOf(ate, a + de.length);
  if (a < 0 || b < 0) throw new Error("marcador mudou: " + de);
  return appSrc.slice(a, b);
}
const MEM = trecho("/* v67: memória do feed.", "function searchThumb(p, abrirPublicacao)");
const GRADE = trecho("function searchThumb(p, abrirPublicacao)", "function textTile(p, abrirPublicacao)");
const ASPECTO = trecho("function feedAspect(box, img)", "function postCard(p)");
const CARD = trecho("function postCard(p)", "function renderStories()");
const CARROSSEL = trecho("function carouselEl(p)", "var carouselResizeBound");
const LIGHTBOX = trecho("function openLightbox(id)", "function currentPhoto()");

test("feed/carrossel seguem mediaSrc cheio; grade segue miniatura; src fora de atributo", () => {
  expect(CARD).toContain("img.src = mediaSrc(p)");
  expect(CARD).toContain("memWatch(img)");
  expect(CARD).not.toContain("mediaThumbSrc");
  expect(CARROSSEL).toContain("img.src = mediaSrc(sl)");
  expect(CARROSSEL).toContain("memWatchCarousel(wrap, track)");
  expect(CARROSSEL).not.toContain("mediaThumbSrc");
  expect(GRADE).toContain("img.src = mediaThumbSrc(p)");
  expect(GRADE).toContain("memWatch(img)");
  // string gigante só no WeakMap: nada de dataset.src/setAttribute("data-src")
  expect(MEM).toContain("new WeakMap()");
  expect(MEM).not.toMatch(/dataset\.(src|full|orig)|setAttribute\("data-src/);
  // re-render não vaza no observer
  expect(trecho("function renderNow()", "function searchThumb(p, abrirPublicacao)")).toContain("memForget(el)");
  // fx46/fx49 preferem o fingerprint da criação
  expect(appSrc).toContain("img.dataset.mfp || fp(img.getAttribute(\"src\"))");
  expect(appSrc).toContain("img.dataset.mfp || img.getAttribute(\"src\")");
  // lightbox cheio, prioridade alta, fechar solta o bitmap; idem chat
  expect(LIGHTBOX).toContain("img.src = mediaSrc(p)");
  expect(LIGHTBOX).toContain('setAttribute("fetchpriority", "high")');
  expect(trecho("function closeLightbox(fromPop)", "function showLightbox()")).toContain('$("lbImg").removeAttribute("src")');
  expect(appSrc).toContain('$("chatPhotoImg").removeAttribute("src")');
});

async function montarFeed(page, { semIO = false } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/quality-tests/feed-fixture.html");
  if (semIO) await page.evaluate(() => { delete window.IntersectionObserver; window.IntersectionObserver = undefined; });
  await page.addScriptTag({
    content: [
      "function postHead(){ const h=document.createElement('header'); h.className='post-head'; h.textContent='Vitor'; return h; }",
      "function postActions(){ const a=document.createElement('div'); a.className='post-actions-wrap'; a.style.height='60px'; return a; }",
      "function syncRetryBadge(){ return null; }",
      "function mediaSrc(p){ return p.dataUrl; }",
      "function mediaThumbSrc(p){ return p.thumb; }",
      "function vibrate(){} function toggleLike(){} function openLightbox(){} function carouselResizeHook(){}",
      "function isFav(p){ return !!p.favorite; }",
      "function bindDoubleTap(el,k,s,d){ el.addEventListener('click',s); }",
      "function likeBurstEl(){ const b=document.createElement('span'); b.className='like-burst'; return b; } function doubleTapLike(){}",
      MEM, GRADE, ASPECTO, CARD, CARROSSEL,
    ].join("\n"),
  });
  return page.evaluate(() => {
    // fotos reais (JPEG dataUrl) com proporções diferentes, cada uma única
    const foto = (w, h, i) => {
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      const x = c.getContext("2d");
      x.fillStyle = "hsl(" + (i * 37) % 360 + ",60%,45%)"; x.fillRect(0, 0, w, h);
      x.fillStyle = "#fff"; x.font = "80px sans-serif"; x.fillText("foto " + i, 40, 120);
      return c.toDataURL("image/jpeg", 0.92);
    };
    const g = document.getElementById("gallery"); g.innerHTML = "";
    document.querySelector(".search-grid").remove();
    const posts = [];
    for (let i = 0; i < 30; i++) {
      const paisagem = i % 3 === 2;
      const p = { id: "p" + i, caption: "Foto " + i, author: "Vitor", dataUrl: foto(paisagem ? 1600 : 1080, paisagem ? 1000 : 1350, i), thumb: "" };
      if (i === 1) p._slides = [0, 1, 2, 3, 4].map((k) => ({ id: "s" + k, caption: "Slide " + k, dataUrl: foto(1080, 1350, 100 + k) }));
      posts.push(p);
      const card = postCard(p); card.id = "c" + i; g.appendChild(card);
    }
    window.__fontes = posts.map((p) => p._slides ? p._slides.map((s) => s.dataUrl) : [p.dataUrl]);
    return posts.length;
  });
}

const estado = (page) => page.evaluate(() => [...document.querySelectorAll("#gallery .post-card")].map((c, i) => ({
  i, h: c.querySelector(".post-media, .carousel").getBoundingClientRect().height,
  srcs: [...c.querySelectorAll(".post-media img, .carousel-slide img")].map((im) => im.getAttribute("src")),
  ok: [...c.querySelectorAll(".post-media img, .carousel-slide img")].map((im, k) =>
    im.getAttribute("src") === null || im.getAttribute("src") === window.__fontes[i][k]),
  mfp: [...c.querySelectorAll("img")].every((im) => !!im.dataset.mfp && im.dataset.mfp.length < 120),
  mem: [...c.querySelectorAll("img")].every((im) => im.hasAttribute("src") !== im.classList.contains("mem-off")),
})));
const quadro = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
async function rolarAte(page, id) {
  await page.evaluate((s) => document.getElementById(s).scrollIntoView({ block: "start" }), id);
  await quadro(page); await page.waitForTimeout(150); await quadro(page);
}

test("rolar p/ longe libera o src das distantes, mantém as próximas e restaura o MESMO src sem mudar altura", async ({ page }) => {
  await montarFeed(page);
  // espera fotos do topo decodificarem p/ feedAspect fixar --ar
  await page.waitForFunction(() => [...document.querySelectorAll("#c0 img, #c1 .carousel-slide:first-child img, #c2 img, #c3 img")].every((im) => im.complete && im.naturalWidth > 0));
  await quadro(page); await page.waitForTimeout(150);
  const t0 = await estado(page);
  // topo: 1ª foto segue com src cheio (sem piscar); as do fundo já foram liberadas
  expect(t0[0].srcs[0]).toBe((await page.evaluate(() => window.__fontes[0][0])));
  expect(t0[2].srcs[0]).not.toBeNull();
  expect(t0[29].srcs[0]).toBeNull();
  // carrossel perto (c1): só slide atual ±1 decodificável
  const car0 = t0[1].srcs.map((s) => s !== null);
  expect(car0).toEqual([true, true, false, false, false]);
  // alturas reservadas (--ar já aplicado nas de cima)
  const alturas = Object.fromEntries(t0.map((c) => [c.i, c.h]));

  await rolarAte(page, "c20");
  const t1 = await estado(page);
  expect(t1[0].srcs[0]).toBeNull(); // longe acima: liberada
  expect(t1[1].srcs.every((s) => s === null)).toBe(true); // carrossel longe: tudo solto
  expect(t1[20].srcs[0]).not.toBeNull(); // na tela
  expect(t1[21].srcs[0]).not.toBeNull(); // logo abaixo (pré-carga)
  expect(t1[19].srcs[0]).not.toBeNull(); // logo acima
  for (const c of t1) {
    expect(c.ok.every(Boolean)).toBe(true); // nunca outro src (nem miniatura)
    expect(c.mfp && c.mem).toBe(true);
  }
  // altura das liberadas não mudou (c2 é paisagem: --ar segura sem src)
  for (const i of [0, 1, 2, 3]) expect(Math.abs(t1[i].h - alturas[i])).toBeLessThan(1);

  await rolarAte(page, "c0");
  await page.waitForFunction((src) => document.querySelector("#c0 img").getAttribute("src") === src, t0[0].srcs[0]);
  const t2 = await estado(page);
  expect(t2[0].srcs[0]).toBe(t0[0].srcs[0]); // MESMO src (qualidade idêntica)
  expect(t2[1].srcs.map((s) => s !== null)).toEqual(car0);
  for (const i of [0, 1, 2, 3]) expect(Math.abs(t2[i].h - alturas[i])).toBeLessThan(1);
  // sem alt aparecendo nem ícone: img sem src fica com texto transparente
  const cor = await page.evaluate(() => getComputedStyle(document.querySelector("#c29 img")).color);
  expect(cor).toBe("rgba(0, 0, 0, 0)");
  expect(await page.evaluate(() => document.querySelector("#c29 img").alt)).toBe("Foto 29");
});

test("carrossel: janela acompanha o slide (próximo pronto, distantes soltos)", async ({ page }) => {
  await montarFeed(page);
  await rolarAte(page, "c1");
  await page.evaluate(() => { const t = document.querySelector("#c1 .carousel-track"); t.scrollLeft = t.clientWidth * 2; });
  await page.waitForFunction(() => document.querySelector("#c1 .carousel-track")._idx === 2);
  await quadro(page);
  const s = await page.evaluate(() => [...document.querySelectorAll("#c1 .carousel-slide img")].map((im, k) =>
    im.getAttribute("src") === null ? null : im.getAttribute("src") === window.__fontes[1][k]));
  expect(s).toEqual([null, true, true, true, null]);
});

test("re-render: card removido sai do observer (sem vazar)", async ({ page }) => {
  await montarFeed(page);
  const r = await page.evaluate(async () => {
    const vistos = [];
    const orig = memIO.unobserve.bind(memIO);
    memIO.unobserve = (t) => { vistos.push(t); orig(t); };
    const c = document.getElementById("c2"); const img = c.querySelector("img");
    const car = document.getElementById("c1"); const wrap = car.querySelector(".carousel");
    c.remove(); memForget(c); car.remove(); memForget(car);
    return { img: vistos.includes(img), wrap: vistos.includes(wrap) };
  });
  expect(r).toEqual({ img: true, wrap: true });
});

test("sem IntersectionObserver: src direto como antes", async ({ page }) => {
  await montarFeed(page, { semIO: true });
  await rolarAte(page, "c20");
  const t = await estado(page);
  expect(t.every((c) => c.srcs.every((s) => s !== null) && c.ok.every(Boolean) && c.mfp)).toBe(true);
});

test("grade (searchThumb) usa miniatura e também libera longe", async ({ page }) => {
  await montarFeed(page);
  const r = await page.evaluate(async () => {
    const g = document.getElementById("gallery"); g.innerHTML = ""; g.className = "search-grid";
    for (let i = 0; i < 90; i++) g.appendChild(searchThumb({ id: "t" + i, caption: "T" + i, thumb: "data:image/gif;base64,R0lGODlhAQABAAAAACw=#" + i, dataUrl: "CHEIA" }));
    await new Promise((res) => setTimeout(res, 300));
    const imgs = [...g.querySelectorAll("img")];
    return { primeiro: imgs[0].getAttribute("src"), ultimo: imgs[89].getAttribute("src"), cheia: imgs.some((im) => im.getAttribute("src") === "CHEIA") };
  });
  expect(r.primeiro).toBe("data:image/gif;base64,R0lGODlhAQABAAAAACw=#0");
  expect(r.ultimo).toBeNull();
  expect(r.cheia).toBe(false);
});

test("lightbox abre com src cheio e fechar limpa o src", async ({ page }) => {
  await page.goto("/quality-tests/feed-fixture.html");
  await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend",
      '<div id="lightbox" hidden><button id="lbClose">x</button><img id="lbImg" alt=""><p id="lbCaption"></p>' +
      '<button id="lbFav"></button><button id="lbPrev"></button><button id="lbNext"></button></div>');
  });
  await page.addScriptTag({
    content: [
      "const $ = (id) => document.getElementById(id);",
      "let lightboxList = [], lightboxIndex = 0, lbOpener = null, overlayPopSkip = 0; const profile = { role: 'Vitor' };",
      "const CHEIA = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"3200\" height=\"2400\"><rect width=\"100%\" height=\"100%\" fill=\"#2e5aa8\"/></svg>');",
      "function lightboxListFor(id){ return [{ id, dataUrl: CHEIA, thumb: 'MINI', caption: 'Praia' }]; }",
      "function mediaSrc(p){ return p.dataUrl; }",
      "function isFav(p){ return !!p.favorite; } function hasGeo(){ return false; } function fmtDate(){ return ''; } function openMapView(){}",
      LIGHTBOX,
    ].join("\n"),
  });
  const aberto = await page.evaluate(() => {
    openLightbox("x");
    const im = $("lbImg");
    return { src: im.getAttribute("src") === CHEIA, prio: im.getAttribute("fetchpriority"), dec: im.decoding, vis: !$("lightbox").hidden };
  });
  expect(aberto).toEqual({ src: true, prio: "high", dec: "async", vis: true });
  const fechado = await page.evaluate(() => { closeLightbox(); return { src: $("lbImg").getAttribute("src"), hidden: $("lightbox").hidden }; });
  expect(fechado).toEqual({ src: null, hidden: true });
  // reabrir volta a foto cheia
  expect(await page.evaluate(() => { openLightbox("x"); return $("lbImg").getAttribute("src") === CHEIA; })).toBe(true);
});
