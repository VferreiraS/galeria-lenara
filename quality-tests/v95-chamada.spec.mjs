// v95 Frente 5 — chamada de voz WebRTC (sinalização Firestore + STUN grátis).
// A montagem integra chamada.js/css no app/index.html + sw.js; este spec
// carrega os dois arquivos direto sobre /app/ (fixture sintética, sem
// login real, sem dado do casal, rede externa cortada) e prova:
//  - máquina de estados pura (__galeriaChamadaTest.transicao);
//  - UI recebendo -> recusar, recebendo -> atender -> mudo -> encerrar
//    com transporte de sinalização FALSO injetado e mídia de oscilador;
//  - ligar -> aceita -> em chamada com um par WebRTC falso na página
//    (oferta/resposta/ICE reais entre dois RTCPeerConnection);
//  - permission-denied (regras do console ainda sem `chamadas`) mostra
//    "falta ativar as regras da chamada no Firebase" na tela;
//  - loopback em DOIS contextos Playwright com mídia falsa do Chromium
//    (--use-fake-device-for-media-stream): oferta/resposta/ICE conectam.
// O que este spec NÃO prova (honesto): NAT real entre dois celulares
// sem TURN, regras publicadas no console e microfone/alto-falante dos
// aparelhos — teste real dos dois fecha a missão.
import { test, expect, chromium } from "@playwright/test";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ler = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
// Mídia falsa + IP local sem mDNS: sem isso o ICE host dos dois lados
// não se enxerga dentro da VM (candidato .local não resolve aqui).
test.use({
  launchOptions: {
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--autoplay-policy=no-user-gesture-required"
    ]
  }
});
// UDP é bloqueado nesta VM (sendto = Operation not permitted, nem
// loopback; STUN também não volta), então ICE/UDP não conecta aqui —
// limitação do harness, não do app (celular real usa UDP+STUN). Para
// provar oferta/resposta/ICE/DTLS/mídia de verdade, o harness oferece
// um candidato ICE-TCP passivo apontando para um proxy TCP local que
// pareia as duas pontas. Só teste; nada disso vai para o app.
async function proxyIceTcp() {
  const pendentes = [];
  const server = net.createServer((s) => {
    pendentes.push(s);
    if (pendentes.length === 2) {
      const [x, y] = pendentes.splice(0, 2);
      x.pipe(y);
      y.pipe(x);
      x.on("error", () => {});
      y.on("error", () => {});
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { porta: server.address().port, fechar: () => server.close() };
}
const candidatoTcp = (porta, ufrag) =>
  "candidate:424242 1 tcp 1518214911 127.0.0.1 " + porta +
  " typ host tcptype passive generation 0 ufrag " + ufrag + " network-id 1";
const ufragDe = (sdp) => (String(sdp).match(/a=ice-ufrag:(\S+)/) || [])[1];
const EU = { meuEmail: "vitor@fixture.invalid", meuNome: "Vitor", outroEmail: "lenara@fixture.invalid", outroNome: "Lenara" };

async function abrir(page, { escuro = false, reducedMotion = false } = {}) {
  const erros = [];
  page.on("pageerror", (e) => erros.push(e.message));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url) || url.startsWith("data:") || url.startsWith("blob:")) {
      return route.continue();
    }
    return route.abort();
  });
  if (reducedMotion) await page.emulateMedia({ reducedMotion: "reduce" });
  if (escuro) await page.addInitScript(() => localStorage.setItem("galeria-prefs", JSON.stringify({ dark: true })));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/", { waitUntil: "domcontentloaded" });
  await page.addStyleTag({ url: "/chamada.css" });
  await page.addScriptTag({ url: "/chamada.js" });
  await expect.poll(() => page.evaluate(() => typeof window.GaleriaChamada)).toBe("object");
  await expect.poll(() => page.evaluate(() => !!document.getElementById("chamadaBtn"))).toBe(true);
  return { erros };
}

// Transporte falso + mídia de oscilador, tudo dentro da página.
async function injetarFake(page, modo, portaProxy = 0) {
  await page.evaluate(({ eu, modoFake, porta }) => {
    window.__fakeLog = [];
    window.__midiaFake = () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const dest = ctx.createMediaStreamDestination();
      osc.frequency.value = 330;
      osc.connect(dest);
      osc.start();
      window.__streamTeste = dest.stream;
      return Promise.resolve(dest.stream);
    };
    let docCb = null;
    let candCb = null;
    let pendenteDoc = null;
    const pendentesCand = [];
    const entregarDoc = (doc) => { if (docCb) docCb(doc); else pendenteDoc = doc; };
    const entregarCand = (cand) => { if (candCb) candCb(cand); else pendentesCand.push(cand); };
    let pcPar = null;
    window.__fake = {
      criar: async (doc) => {
        window.__fakeLog.push({ tipo: "criar", doc });
        if (modoFake === "permissao") {
          const e = new Error("Missing or insufficient permissions.");
          e.code = "permission-denied";
          throw e;
        }
        if (modoFake === "par") {
          // o "outro aparelho": PC real que aceita e troca ICE
          pcPar = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
          const ctx = new AudioContext();
          const osc = ctx.createOscillator();
          const dest = ctx.createMediaStreamDestination();
          osc.connect(dest);
          osc.start();
          dest.stream.getTracks().forEach((tr) => { pcPar.addTrack(tr, dest.stream); });
          pcPar.onicecandidate = (ev) => {
            if (ev.candidate) {
              entregarCand({
                de: eu.outroEmail,
                candidate: ev.candidate.candidate,
                sdpMid: ev.candidate.sdpMid,
                sdpMLineIndex: ev.candidate.sdpMLineIndex,
                usernameFragment: ev.candidate.usernameFragment
              });
            }
          };
          await pcPar.setRemoteDescription({ type: doc.offer.type, sdp: doc.offer.sdp });
          const resposta = await pcPar.createAnswer();
          await pcPar.setLocalDescription(resposta);
          entregarDoc({ estado: "aceita", answer: { type: resposta.type, sdp: resposta.sdp } });
          if (porta) {
            const ufragResp = (resposta.sdp.match(/a=ice-ufrag:(\S+)/) || [])[1];
            entregarCand({
              de: eu.outroEmail,
              candidate: "candidate:424242 1 tcp 1518214911 127.0.0.1 " + porta +
                " typ host tcptype passive generation 0 ufrag " + ufragResp + " network-id 1",
              sdpMid: "0", sdpMLineIndex: 0, usernameFragment: ufragResp
            });
            const ufragOferta = (doc.offer.sdp.match(/a=ice-ufrag:(\S+)/) || [])[1];
            await pcPar.addIceCandidate({
              candidate: "candidate:424242 1 tcp 1518214911 127.0.0.1 " + porta +
                " typ host tcptype passive generation 0 ufrag " + ufragOferta + " network-id 1",
              sdpMid: "0", sdpMLineIndex: 0, usernameFragment: ufragOferta
            }).catch(() => {});
          }
        }
        return "chamada-fixture-1";
      },
      atualizar: async (id, patch) => { window.__fakeLog.push({ tipo: "atualizar", id, patch }); },
      ouvirChamada: (_id, cb) => {
        docCb = cb;
        if (pendenteDoc) { const d = pendenteDoc; pendenteDoc = null; setTimeout(() => cb(d), 0); }
        return () => { docCb = null; };
      },
      ouvirRecebidas: () => () => {},
      adicionarCandidato: async (_id, cand) => {
        window.__fakeLog.push({ tipo: "candidato", cand });
        if (pcPar && cand.candidate) {
          try { await pcPar.addIceCandidate({ candidate: cand.candidate, sdpMid: cand.sdpMid, sdpMLineIndex: cand.sdpMLineIndex }); } catch { /* dup */ }
        }
      },
      ouvirCandidatos: (_id, cb) => {
        candCb = cb;
        while (pendentesCand.length) cb(pendentesCand.shift());
        return () => { candCb = null; };
      },
      apagar: async (id) => { window.__fakeLog.push({ tipo: "apagar", id }); }
    };
    window.__galeriaChamadaTest.injetarTransporte(window.__fake, eu);
    window.__galeriaChamadaTest.injetarMidia(window.__midiaFake);
  }, { eu: EU, modoFake: modo, porta: portaProxy });
}

const estado = (page) => page.evaluate(() => window.GaleriaChamada.estado());
const logFake = (page) => page.evaluate(() => window.__fakeLog);

test("arquivos: custo zero, sem gravar, sem innerHTML, regras propostas fechadas", () => {
  const js = ler("chamada.js");
  const css = ler("chamada.css");
  const regras = ler("frentes-v95/firestore-chamadas.rules.txt");
  expect(js).toContain("stun:stun.l.google.com:19302");
  expect(js).not.toMatch(/urls:\s*["']turn:/);
  expect(js).not.toContain("new MediaRecorder");
  expect(js).not.toMatch(/\.innerHTML\s*=/);
  expect(js).not.toContain(".style.");
  expect(js).toContain("echoCancellation: true");
  expect(js).toContain("noiseSuppression: true");
  expect(js).toContain("falta ativar as regras da chamada no Firebase");
  expect(js).toContain("Amor, a ligação ainda está sendo ativada");
  expect(js).toContain('id.meuNome === "Lenara"');
  expect(js).toContain("window.GaleriaChamada");
  expect(js).toContain("__galeriaChamadaTest");
  expect(css).toContain("min-height: 44px");
  // interface AMOLED único (28/12): preto verdadeiro, sem tema claro
  expect(css).toContain("linear-gradient(180deg, #020612 0%, #000 46%, #000 100%)");
  expect(css).not.toContain('html:not([data-theme="dark"]) .chamada-tela');
  expect(css).toContain(".chamada-voz");
  expect(js).toContain("iconeSvg");
  expect(js).toContain("barrasVoz");
  expect(css).toContain("prefers-reduced-motion");
  expect(regras).toContain("match /chamadas/{callId}");
  expect(regras).toContain("match /chamadas/{callId}/candidatos/{candId}");
  expect(regras).toContain("ehDoCasal()");
  expect(regras).toContain("hasOnly");
  expect(regras).toContain("'chamando', 'aceita', 'recusada', 'encerrada'");
  // montagem v95 integrou o bloco no firestore.rules do repo
  expect(ler("firestore.rules")).toContain("match /chamadas/{callId}");
});

test("máquina de estados pura: caminho feliz e recusas", async ({ page }) => {
  await abrir(page);
  const r = await page.evaluate(() => {
    const t = window.__galeriaChamadaTest.transicao;
    return {
      ligar: t("idle", "ligar"),
      receber: t("idle", "receber"),
      aceita: t("chamando", "aceita"),
      conectou: t("conectando", "conectou"),
      recusada: t("chamando", "recusada"),
      semResposta: t("chamando", "semResposta"),
      recusar: t("recebendo", "recusar"),
      atender: t("recebendo", "atender"),
      encerrar: t("em-chamada", "encerrada"),
      invalida: t("idle", "conectou"),
      invalida2: t("em-chamada", "atender"),
      fechar: t("erro", "fechar")
    };
  });
  expect(r).toEqual({
    ligar: "chamando", receber: "recebendo", aceita: "conectando",
    conectou: "em-chamada", recusada: "recusada", semResposta: "sem-resposta",
    recusar: "idle", atender: "conectando", encerrar: "encerrada",
    invalida: "idle", invalida2: "em-chamada", fechar: "idle"
  });
});

test("botão 📞 no cabeçalho do chat, 44px, sem login não finge ligar", async ({ page }) => {
  const { erros } = await abrir(page);
  const caixa = await page.evaluate(() => {
    document.body.classList.remove("locked"); // fixture sem login: só p/ medir
    document.getElementById("chatPanel").hidden = false;
    const b = document.querySelector("#chatPanel .chat-head #chamadaBtn");
    const r = b.getBoundingClientRect();
    return { w: r.width, h: r.height, rotulo: b.getAttribute("aria-label") };
  });
  expect(caixa.w).toBeGreaterThanOrEqual(44);
  expect(caixa.h).toBeGreaterThanOrEqual(44);
  expect(caixa.rotulo).toContain("Ligar por voz");
  await page.evaluate(() => document.getElementById("chamadaBtn").click());
  await expect(page.locator("#chamadaTela")).toBeVisible();
  await expect(page.locator(".chamada-status")).toContainText("Entre com o e-mail do casal");
  expect((await estado(page)).estado).toBe("erro");
  await page.locator(".chamada-encerrar").click();
  await expect(page.locator("#chamadaTela")).toBeHidden();
  expect(erros).toEqual([]);
});

test("recebendo -> recusar: tela animada, atualiza recusada e fecha", async ({ page }) => {
  const { erros } = await abrir(page);
  await injetarFake(page, "simples");
  await page.evaluate((eu) => {
    window.__galeriaChamadaTest.simularRecebida({
      id: "chamada-fixture-2", de: eu.outroEmail, para: eu.meuEmail,
      estado: "chamando", criadaEm: Date.now(), atualizadaEm: Date.now(),
      offer: { type: "offer", sdp: "v=0 fixture" }
    });
  }, EU);
  await expect(page.locator("#chamadaTela")).toBeVisible();
  await expect(page.locator(".chamada-nome")).toHaveText("Lenara");
  await expect(page.locator(".chamada-status")).toContainText("está ligando");
  await expect(page.locator(".chamada-atender")).toBeVisible();
  await expect(page.locator(".chamada-recusar")).toBeVisible();
  // ondas em movimento: dois quadros diferem
  const q1 = await page.evaluate(() => document.querySelector(".chamada-ondas").toDataURL());
  await page.waitForTimeout(450);
  const q2 = await page.evaluate(() => document.querySelector(".chamada-ondas").toDataURL());
  expect(q2).not.toBe(q1);
  await page.locator(".chamada-recusar").click();
  await expect(page.locator("#chamadaTela")).toBeHidden();
  expect((await estado(page)).estado).toBe("idle");
  const log = await logFake(page);
  expect(log.some((l) => l.tipo === "apagar")).toBe(true); // regra publicada: recusar = apagar o doc
  expect(erros).toEqual([]);
});

test("recebendo expirada (>60s) é ignorada e limpa", async ({ page }) => {
  await abrir(page);
  await injetarFake(page, "simples");
  await page.evaluate((eu) => {
    window.__galeriaChamadaTest.simularRecebida({
      id: "chamada-velha", de: eu.outroEmail, para: eu.meuEmail,
      estado: "chamando", criadaEm: Date.now() - 90000, atualizadaEm: Date.now() - 90000,
      offer: { type: "offer", sdp: "v=0 fixture" }
    });
  }, EU);
  await page.waitForTimeout(300);
  await expect(page.locator("#chamadaTela")).toBeHidden();
  expect((await estado(page)).estado).toBe("idle");
});

test("atender -> mudo -> encerrar: answer real, tracks param", async ({ page }) => {
  const { erros } = await abrir(page);
  await injetarFake(page, "simples");
  // oferta WebRTC real gerada na página (o "outro aparelho")
  await page.evaluate(async (eu) => {
    const pc = new RTCPeerConnection();
    const stream = await window.__midiaFake();
    stream.getTracks().forEach((tr) => { pc.addTrack(tr, stream); });
    const oferta = await pc.createOffer();
    await pc.setLocalDescription(oferta);
    window.__galeriaChamadaTest.simularRecebida({
      id: "chamada-fixture-3", de: eu.outroEmail, para: eu.meuEmail,
      estado: "chamando", criadaEm: Date.now(), atualizadaEm: Date.now(),
      offer: { type: oferta.type, sdp: oferta.sdp }
    });
  }, EU);
  await expect(page.locator(".chamada-atender")).toBeVisible();
  await page.locator(".chamada-atender").click({ force: true });
  await expect.poll(async () => (await estado(page)).estado).toMatch(/conectando|em-chamada/);
  const log = await logFake(page);
  const aceita = log.find((l) => l.tipo === "atualizar" && l.patch.estado === "aceita");
  expect(aceita).toBeTruthy();
  expect(aceita.patch.answer.type).toBe("answer");
  expect(aceita.patch.answer.sdp).toContain("m=audio");
  await expect(page.locator(".chamada-mudo")).toBeVisible();
  await page.locator(".chamada-mudo").click();
  await expect(page.locator(".chamada-mudo")).toHaveAttribute("aria-pressed", "true");
  expect((await estado(page)).mudo).toBe(true);
  await page.locator(".chamada-mudo").click();
  await expect(page.locator(".chamada-mudo")).toHaveAttribute("aria-pressed", "false");
  await page.locator(".chamada-encerrar").click();
  await expect.poll(async () => (await estado(page)).estado).toBe("encerrada");
  const trackParou = await page.evaluate(() =>
    window.__streamTeste.getTracks().every((tr) => tr.readyState === "ended"));
  expect(trackParou).toBe(true);
  const log2 = await logFake(page);
  expect(log2.some((l) => l.tipo === "apagar")).toBe(true); // answer+encerrada é negado na regra publicada
  expect(erros).toEqual([]);
});

test("ligar -> par aceita -> em chamada com tempo, encerrar limpa", async ({ page }) => {
  const { erros } = await abrir(page);
  const proxy = await proxyIceTcp();
  try {
  await injetarFake(page, "par", proxy.porta);
  await page.evaluate(() => document.getElementById("chamadaBtn").click());
  await expect(page.locator("#chamadaTela")).toBeVisible();
  await expect.poll(async () => (await estado(page)).estado, { timeout: 15000 }).toBe("em-chamada");
  await expect(page.locator(".chamada-tempo")).toBeVisible();
  await expect(page.locator(".chamada-tempo")).toHaveText(/^\d{2}:\d{2}$/);
  const log = await logFake(page);
  const criada = log.find((l) => l.tipo === "criar");
  expect(criada.doc.de).toBe(EU.meuEmail);
  expect(criada.doc.para).toBe(EU.outroEmail);
  expect(criada.doc.estado).toBe("chamando");
  expect(criada.doc.offer.sdp).toContain("m=audio");
  expect(log.some((l) => l.tipo === "candidato")).toBe(true);
  await page.locator(".chamada-encerrar").click();
  await expect.poll(async () => (await estado(page)).estado).toBe("encerrada");
  await page.locator(".chamada-encerrar").click(); // vira "Fechar"
  await expect(page.locator("#chamadaTela")).toBeHidden();
  expect(erros).toEqual([]);
  } finally { proxy.fechar(); }
});

test("permission-denied: mensagem clara das regras na tela", async ({ page }) => {
  await abrir(page);
  await injetarFake(page, "permissao");
  await page.evaluate(() => window.GaleriaChamada.ligar());
  await expect(page.locator("#chamadaTela")).toBeVisible();
  await expect(page.locator(".chamada-status"))
    .toContainText("falta ativar as regras da chamada no Firebase");
  expect((await estado(page)).regrasPendentes).toBe(true);
  await expect(page.locator(".chamada-aviso")).toBeVisible();
});

test("tema escuro + reduced-motion: tela abre e quadro fica parado", async ({ page }) => {
  await abrir(page, { escuro: true, reducedMotion: true });
  await injetarFake(page, "simples");
  await page.evaluate((eu) => {
    window.__galeriaChamadaTest.simularRecebida({
      id: "chamada-fixture-4", de: eu.outroEmail, para: eu.meuEmail,
      estado: "chamando", criadaEm: Date.now(), atualizadaEm: Date.now(),
      offer: { type: "offer", sdp: "v=0 fixture" }
    });
  }, EU);
  await expect(page.locator("#chamadaTela")).toBeVisible();
  const q1 = await page.evaluate(() => document.querySelector(".chamada-ondas").toDataURL());
  await page.waitForTimeout(450);
  const q2 = await page.evaluate(() => document.querySelector(".chamada-ondas").toDataURL());
  expect(q2).toBe(q1);
  await page.locator(".chamada-recusar").click();
  await expect(page.locator("#chamadaTela")).toBeHidden();
});

test("loopback WebRTC em dois contextos com mídia falsa conecta", async ({ baseURL }) => {
  test.setTimeout(60000);
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--disable-features=WebRtcHideLocalIpsWithMdns",
      "--autoplay-policy=no-user-gesture-required"
    ]
  });
  const proxy = await proxyIceTcp();
  try {
    const ctxA = await browser.newContext({ permissions: ["microphone"] });
    const ctxB = await browser.newContext({ permissions: ["microphone"] });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    for (const p of [a, b]) {
      await p.route("**/*", (route) => {
        const url = route.request().url();
        if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(url)) return route.continue();
        return route.abort();
      });
      await p.goto(baseURL + "/app/", { waitUntil: "domcontentloaded" });
      await p.evaluate(async () => {
        window.__cands = [];
        window.__trackRemota = false;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true }, video: false
        });
        const pc = new RTCPeerConnection({
          iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
        });
        window.__pc = pc;
        stream.getTracks().forEach((tr) => { pc.addTrack(tr, stream); });
        pc.onicecandidate = (ev) => {
          if (ev.candidate) {
            window.__cands.push({
              candidate: ev.candidate.candidate,
              sdpMid: ev.candidate.sdpMid,
              sdpMLineIndex: ev.candidate.sdpMLineIndex
            });
          }
        };
        pc.ontrack = () => { window.__trackRemota = true; };
      });
    }
    const oferta = await a.evaluate(async () => {
      const o = await window.__pc.createOffer();
      await window.__pc.setLocalDescription(o);
      return { type: o.type, sdp: o.sdp };
    });
    expect(oferta.sdp).toContain("m=audio");
    const resposta = await b.evaluate(async (of) => {
      await window.__pc.setRemoteDescription(of);
      const r = await window.__pc.createAnswer();
      await window.__pc.setLocalDescription(r);
      return { type: r.type, sdp: r.sdp };
    }, oferta);
    await a.evaluate(async (resp) => { await window.__pc.setRemoteDescription(resp); }, resposta);
    // candidato ICE-TCP passivo via proxy local (UDP bloqueado na VM)
    await a.evaluate(async (cand) => {
      await window.__pc.addIceCandidate({ candidate: cand, sdpMid: "0", sdpMLineIndex: 0 });
    }, candidatoTcp(proxy.porta, ufragDe(resposta.sdp)));
    await b.evaluate(async (cand) => {
      await window.__pc.addIceCandidate({ candidate: cand, sdpMid: "0", sdpMLineIndex: 0 });
    }, candidatoTcp(proxy.porta, ufragDe(oferta.sdp)));
    // troca ICE nos dois sentidos até conectar
    const trocadosA = new Set();
    const trocadosB = new Set();
    const conectado = async (p) => p.evaluate(() =>
      ["connected", "completed"].includes(window.__pc.iceConnectionState)
      || window.__pc.connectionState === "connected");
    const limite = Date.now() + 20000;
    while (Date.now() < limite) {
      const candsA = await a.evaluate(() => window.__cands);
      const candsB = await b.evaluate(() => window.__cands);
      for (const c of candsA) {
        if (!trocadosA.has(c.candidate)) {
          trocadosA.add(c.candidate);
          await b.evaluate(async (cand) => {
            try { await window.__pc.addIceCandidate(cand); } catch { /* dup */ }
          }, c);
        }
      }
      for (const c of candsB) {
        if (!trocadosB.has(c.candidate)) {
          trocadosB.add(c.candidate);
          await a.evaluate(async (cand) => {
            try { await window.__pc.addIceCandidate(cand); } catch { /* dup */ }
          }, c);
        }
      }
      if ((await conectado(a)) && (await conectado(b))) break;
      await a.waitForTimeout(250);
    }
    expect(await conectado(a)).toBe(true);
    expect(await conectado(b)).toBe(true);
    await expect.poll(() => a.evaluate(() => window.__trackRemota), { timeout: 10000 }).toBe(true);
    await expect.poll(() => b.evaluate(() => window.__trackRemota), { timeout: 10000 }).toBe(true);
    expect(trocadosA.size + trocadosB.size).toBeGreaterThan(0);
  } finally {
    proxy.fechar();
    await browser.close();
  }
});

test("conserto ligação: push de chamada, STUN diverso, restart e regras", () => {
  const chamada = ler("chamada.js");
  const push = ler("api/push.js");
  const sw = ler("sw.js");
  const rules = ler("firestore.rules");
  expect(chamada).toContain("stun.cloudflare.com");
  expect(chamada).toContain("atenderReconexao");
  expect(chamada).toContain("GaleriaPushAvisar");
  expect(chamada).toContain("TIMEOUT_CONECTANDO_MS");
  expect(push).toContain('"call"');
  expect(sw).toContain("está ligando para você");
  expect(rules).toContain("restartAnswer");
  expect(rules).toContain("d.estado == 'encerrada' && 'answer' in a");
  /* 28/12 noite: não tocava nela — 'call' fora do lastType das rules
     negava o push e o cooldown de 15s bloqueava a chamada. */
  expect(rules).toContain("'test', 'call']");
  expect(push).toContain('tipo !== "call"');
  expect(sw).toContain("getNotifications");
});

test("payloads cabem na regra PUBLICADA (26/12): sem restart, sem answer+encerrada", () => {
  const chamada = ler("chamada.js");
  // regra transcrita: create exatamente 6 campos; update só aceita+answer
  // (answer presente exige estado aceita); delete do participante livre.
  const criarOk = (d) => Object.keys(d).sort().join() ===
    "atualizadaEm,criadaEm,de,estado,offer,para" && d.estado === "chamando";
  expect(criarOk({ de: "a", para: "b", estado: "chamando", criadaEm: 1,
    atualizadaEm: 1, offer: { type: "offer", sdp: "x".repeat(30) } })).toBe(true);
  expect(chamada).not.toContain("restart: {");
  expect(chamada).not.toContain("restartAnswer: {");
  expect(chamada).not.toContain('estado: "encerrada", atualizadaEm');
  expect(chamada).not.toContain('estado: "recusada", atualizadaEm');
  expect(chamada).toContain('estado: "aceita"');
});
