/*
 * ceu.js — Galeria Lenara, céu real de Cuiabá/Várzea Grande (v95)
 * Frente 1 dos 20 agentes. Custo zero, sem chave/conta nova:
 *  - Open-Meteo (sem chave): clima atual influencia a animação de
 *    fundo — chuva = gotas caindo, nublado = nuvens derivando,
 *    limpo de dia = raios/brilho dourado, pôr do sol = gradiente
 *    animado laranja, noite = estrelas cadentes ocasionais.
 *  - Fase da lua calculada localmente (sinódica 29,530588853 d,
 *    referência lua nova 2000-01-06 18:14 UTC): chip discreto com
 *    a lua desenhada em canvas (sombra da fase) + nome + % iluminada.
 *  - NASA Image Library (sem chave): foto do universo como fundo
 *    da tela de login (#authGate), crossfade lento entre 2 imagens,
 *    crédito NASA visível; sem rede, mantém a arte Van Gogh atual.
 *
 * Camada própria ATRÁS do conteúdo (canvas fixed z-index 0,
 * pointer-events none — lição v90: nunca sobre texto/foto; chip e
 * crédito também pointer-events none). Movimento contínuo (ordem:
 * nada estático), ~30fps, DPR ≤ 1,25, pausa com aba oculta,
 * reduced-motion = quadro parado sem crossfade.
 * Cache: clima 30 min e NASA 1 dia em localStorage; fallback
 * offline = último clima ou céu pela hora local.
 * Interruptor "Céu real 🌦️" em Configurações > Tema
 * (#cfgAppearance), ligado por padrão, preferência
 * localStorage["galeria-ceu"] = "on" | "off".
 * CSP (montagem adiciona): connect-src https://api.open-meteo.com
 * https://images-api.nasa.gov; img-src https://images-assets.nasa.gov.
 * ZERO escrita de HTML com dado externo (só textContent/
 * createElement), sem estilo inline — CSP forte intacta.
 * API: window.GaleriaCeu = { ligado, definir, estado, destruir,
 * luaEm, alternarNasa } (luaEm/alternarNasa: apoio a testes).
 * estado() = { ligado, clima, codigo, dia, modo, temperatura,
 * fonte, reduzido, rodando, canvasPresente,
 * lua: { fase, iluminada, idadeDias, fracao },
 * nasa: { ativo, credito, titulo, alternando } }.
 */
(function () {
  if (window.GaleriaCeu || window.__galeriaFramed) return;

  const CHAVE = "galeria-ceu";
  const CHAVE_CLIMA = "galeria-ceu-clima";
  const CHAVE_NASA = "galeria-ceu-nasa";
  const URL_CLIMA =
    "https://api.open-meteo.com/v1/forecast?latitude=-15.6014&longitude=-56.0979" +
    "&current=temperature_2m,weather_code,is_day&daily=sunrise,sunset&timezone=America%2FCuiaba";
  const URL_NASA = "https://images-api.nasa.gov/search?q=nebula%20galaxy&media_type=image&page_size=20";
  const PREFIXO_NASA_IMG = "https://images-assets.nasa.gov/";
  const CACHE_CLIMA_MS = 30 * 60 * 1000;
  const CACHE_NASA_MS = 24 * 60 * 60 * 1000;
  const QUADRO_MS = 1000 / 30;
  const CROSSFADE_MS = 9000;
  const SINODICA_DIAS = 29.530588853;
  const LUA_NOVA_REF_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
  const mqReduzido = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const economia = !!navigator.connection?.saveData;

  let ligado = lerPreferencia();
  let reduzido = !!mqReduzido?.matches;
  let destruido = false;
  let rodando = false;
  let rafId = 0;
  let ultimoQuadro = 0;
  let inicio = 0;
  let largura = 0;
  let altura = 0;
  let timerResize = 0;
  let timerClima = 0;
  let timerNasa = 0;
  let timerLua = 0;
  /* clima vigente: { clima, codigo, dia, modo, temperatura, fonte } */
  let climaAtual = null;
  let buscandoClima = false;
  /* nasa vigente: { imagens: [{url, credito, titulo}], indice } */
  let nasaAtual = null;
  let nasaAtiva = false;
  let nasaFalhou = false;

  function lerPreferencia() {
    try {
      const bruto = localStorage.getItem(CHAVE);
      if (bruto === null || bruto === "") return true;
      const v = String(bruto).trim().toLowerCase();
      return !(v === "off" || v === "false" || v === "0");
    } catch {
      return true;
    }
  }

  function salvarPreferencia() {
    try {
      localStorage.setItem(CHAVE, ligado ? "on" : "off");
    } catch {
      /* storage indisponível: vale só na sessão */
    }
  }

  function lerCache(chave) {
    try {
      const bruto = localStorage.getItem(chave);
      if (!bruto) return null;
      const dados = JSON.parse(bruto);
      return dados && typeof dados === "object" ? dados : null;
    } catch {
      return null;
    }
  }

  function salvarCache(chave, dados) {
    try {
      localStorage.setItem(chave, JSON.stringify(dados));
    } catch {
      /* sem storage: segue sem cache */
    }
  }

  /* ---------- lua: cálculo local, sem rede ---------- */
  function luaEm(quandoMs) {
    const ms = typeof quandoMs === "number" && Number.isFinite(quandoMs) ? quandoMs : Date.now();
    const idadeBruta = (ms - LUA_NOVA_REF_MS) / 86400000;
    const idade = ((idadeBruta % SINODICA_DIAS) + SINODICA_DIAS) % SINODICA_DIAS;
    const fracao = idade / SINODICA_DIAS;
    const iluminada = Math.round(((1 - Math.cos(2 * Math.PI * fracao)) / 2) * 100);
    let fase = "minguante";
    if (iluminada <= 2) fase = "nova";
    else if (iluminada >= 98) fase = "cheia";
    else if (fracao < 0.5) fase = "crescente";
    return { fase, iluminada, idadeDias: Math.round(idade * 10) / 10, fracao };
  }

  /* ---------- clima: código WMO -> categoria + modo de animação ---------- */
  function categoriaDoCodigo(codigo) {
    if (codigo === 0) return "limpo";
    if (codigo === 1 || codigo === 2 || codigo === 3) return "nublado";
    if (codigo === 45 || codigo === 48) return "neblina";
    if (codigo >= 71 && codigo <= 77) return "neve";
    if (codigo >= 95) return "tempestade";
    if ((codigo >= 51 && codigo <= 67) || (codigo >= 80 && codigo <= 82)) return "chuva";
    return "nublado";
  }

  function modoDoClima(clima, dia, porDoSol) {
    if (clima === "chuva" || clima === "tempestade") return "chuva";
    if (clima === "neve") return "neve";
    if (clima === "neblina") return "neblina";
    if (porDoSol) return "por-do-sol";
    if (!dia) return "noite";
    if (clima === "limpo") return "limpo";
    return "nublado";
  }

  function pertoDoPorDoSol(sunsetTexto, agoraMs) {
    if (!sunsetTexto) return false;
    const porMs = new Date(sunsetTexto).getTime();
    if (!Number.isFinite(porMs)) return false;
    const diffMin = (porMs - agoraMs) / 60000;
    return diffMin <= 45 && diffMin >= -30;
  }

  function climaDaHoraLocal() {
    const agora = new Date();
    const hora = agora.getHours() + agora.getMinutes() / 60;
    const dia = hora >= 6 && hora < 18.5;
    const porDoSol = hora >= 17.4 && hora < 18.9;
    const clima = "limpo";
    return {
      clima,
      codigo: null,
      dia,
      modo: modoDoClima(clima, dia, porDoSol),
      temperatura: null,
      fonte: "hora-local",
    };
  }

  function climaDoCache(cache, fonte) {
    if (!cache || typeof cache.codigo !== "number") return null;
    const clima = categoriaDoCodigo(cache.codigo);
    const dia = cache.dia !== false;
    return {
      clima,
      codigo: cache.codigo,
      dia,
      modo: modoDoClima(clima, dia, pertoDoPorDoSol(cache.sunset, Date.now())),
      temperatura: typeof cache.temperatura === "number" ? cache.temperatura : null,
      fonte,
    };
  }

  function buscarJson(url) {
    const controle = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controle ? setTimeout(() => controle.abort(), 6000) : 0;
    const opcoes = controle ? { signal: controle.signal } : undefined;
    return fetch(url, opcoes)
      .then((resposta) => {
        if (!resposta.ok) throw new Error("http " + resposta.status);
        return resposta.json();
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      });
  }

  function aplicarClima(novo) {
    climaAtual = novo;
    atualizarChip();
    if (ligado && reduzido) desenharQuadroParado();
  }

  function atualizarClima() {
    if (!ligado || destruido || buscandoClima) return;
    const cache = lerCache(CHAVE_CLIMA);
    const fresco = cache && typeof cache.ts === "number" && Date.now() - cache.ts < CACHE_CLIMA_MS;
    if (fresco) {
      const doCache = climaDoCache(cache, "cache");
      if (doCache) aplicarClima(doCache);
      return;
    }
    buscandoClima = true;
    buscarJson(URL_CLIMA)
      .then((dados) => {
        const atual = dados?.current || null;
        if (!atual || typeof atual.weather_code !== "number") throw new Error("sem clima");
        const diario = dados.daily || {};
        const sunset = Array.isArray(diario.sunset) ? diario.sunset[0] : null;
        const registro = {
          ts: Date.now(),
          codigo: atual.weather_code,
          dia: atual.is_day !== 0,
          temperatura: typeof atual.temperature_2m === "number" ? atual.temperature_2m : null,
          sunset: typeof sunset === "string" ? sunset : null,
        };
        salvarCache(CHAVE_CLIMA, registro);
        const daRede = climaDoCache(registro, "rede");
        if (daRede) aplicarClima(daRede);
      })
      .catch(() => {
        /* offline: último clima conhecido ou céu pela hora local */
        const doCache = climaDoCache(cache, "cache");
        aplicarClima(doCache || climaDaHoraLocal());
      })
      .finally(() => {
        buscandoClima = false;
      });
  }

  /* ---------- NASA: foto do universo no fundo do login ---------- */
  function imagemNasaValida(item) {
    return (
      item &&
      typeof item.url === "string" &&
      item.url.indexOf(PREFIXO_NASA_IMG) === 0 &&
      typeof item.credito === "string" &&
      item.credito.length > 0
    );
  }

  function aplicarNasa(imagens) {
    const validas = (imagens || []).filter(imagemNasaValida).slice(0, 12);
    if (!validas.length) {
      nasaAtual = null;
      nasaAtiva = false;
      removerNasa();
      return;
    }
    /* par do dia: gira pela lista a cada dia, sem repetir sempre a mesma */
    const diaIndice = Math.floor(Date.now() / 86400000);
    const inicioPar = diaIndice % validas.length;
    const par = [validas[inicioPar]];
    if (validas.length > 1) par.push(validas[(inicioPar + 1) % validas.length]);
    nasaAtual = { imagens: par, indice: 0 };
    nasaFalhou = false;
    montarNasa();
  }

  function atualizarNasa() {
    if (!ligado || destruido) return;
    const cache = lerCache(CHAVE_NASA);
    const fresco = cache && typeof cache.ts === "number" && Date.now() - cache.ts < CACHE_NASA_MS;
    if (fresco && Array.isArray(cache.imagens) && cache.imagens.length) {
      aplicarNasa(cache.imagens);
      return;
    }
    if (economia) {
      /* Save-Data: só cache; sem cache mantém a arte Van Gogh */
      if (cache && Array.isArray(cache.imagens)) aplicarNasa(cache.imagens);
      return;
    }
    buscarJson(URL_NASA)
      .then((dados) => {
        const itens =
          Array.isArray(dados?.collection?.items) ? dados.collection.items : [];
        const imagens = [];
        for (const item of itens) {
          const links = item && Array.isArray(item.links) ? item.links : [];
          const meta = item && Array.isArray(item.data) && item.data[0] ? item.data[0] : {};
          const href = links[0] && typeof links[0].href === "string" ? links[0].href : "";
          if (href.indexOf(PREFIXO_NASA_IMG) !== 0) continue;
          const centro = typeof meta.center === "string" && meta.center ? " · " + meta.center : "";
          imagens.push({
            url: href,
            credito: "NASA" + centro,
            titulo: typeof meta.title === "string" ? meta.title.slice(0, 80) : "",
          });
          if (imagens.length >= 12) break;
        }
        if (!imagens.length) throw new Error("sem imagens");
        salvarCache(CHAVE_NASA, { ts: Date.now(), imagens });
        aplicarNasa(imagens);
      })
      .catch(() => {
        /* sem rede: cache vencido serve; sem cache, arte Van Gogh fica */
        if (cache && Array.isArray(cache.imagens) && cache.imagens.length) aplicarNasa(cache.imagens);
        else {
          nasaAtual = null;
          nasaAtiva = false;
          removerNasa();
        }
      });
  }

  /* ---------- elementos (createElement/textContent, sem HTML externo) ---------- */
  const canvas = document.createElement("canvas");
  canvas.id = "ceuCanvas";
  canvas.className = "ceu-canvas";
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");

  const chip = document.createElement("div");
  chip.id = "ceuLuaChip";
  chip.className = "ceu-lua-chip";
  chip.setAttribute("aria-hidden", "true");
  const luaCanvas = document.createElement("canvas");
  luaCanvas.className = "ceu-lua-desenho";
  luaCanvas.width = 64;
  luaCanvas.height = 64;
  const chipTextos = document.createElement("span");
  chipTextos.className = "ceu-lua-textos";
  const chipLua = document.createElement("span");
  chipLua.className = "ceu-lua-fase";
  const chipClima = document.createElement("span");
  chipClima.className = "ceu-lua-clima";
  chipTextos.appendChild(chipLua);
  chipTextos.appendChild(chipClima);
  chip.appendChild(luaCanvas);
  chip.appendChild(chipTextos);

  const nasaCaixa = document.createElement("div");
  nasaCaixa.className = "ceu-nasa";
  nasaCaixa.setAttribute("aria-hidden", "true");
  const nasaCredito = document.createElement("p");
  nasaCredito.className = "ceu-nasa-credito";

  function rotuloClima() {
    if (!climaAtual) return "céu de Cuiabá";
    if (climaAtual.modo === "por-do-sol") return "pôr do sol";
    if (climaAtual.modo === "noite" && climaAtual.clima === "limpo") return "noite estrelada";
    const nomes = {
      limpo: "céu limpo",
      nublado: "nublado",
      chuva: "chuva",
      tempestade: "tempestade",
      neblina: "neblina",
      neve: "neve",
    };
    return nomes[climaAtual.clima] || "céu de Cuiabá";
  }

  function desenharLua() {
    const lua = luaEm(Date.now());
    const lctx = luaCanvas.getContext("2d");
    if (!lctx) return lua;
    const tamanho = 64;
    const centro = tamanho / 2;
    const raio = 26;
    const imagem = lctx.createImageData(tamanho, tamanho);
    const cosFase = Math.cos(2 * Math.PI * lua.fracao);
    const crescente = lua.fracao < 0.5;
    /* crateras fixas (só aparecem na parte iluminada) */
    const crateras = [
      [-8, -6, 4],
      [7, 3, 5],
      [-2, 11, 3],
      [12, -11, 3],
    ];
    for (let y = 0; y < tamanho; y++) {
      for (let x = 0; x < tamanho; x++) {
        const dx = x - centro + 0.5;
        const dy = y - centro + 0.5;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const i = (y * tamanho + x) * 4;
        if (dist > raio + 1) continue;
        const borda = Math.max(0, Math.min(1, raio + 0.5 - dist));
        const terminador = cosFase * Math.sqrt(Math.max(0, raio * raio - dy * dy));
        const iluminado = crescente ? dx > terminador : dx < -terminador;
        if (iluminado) {
          let sombra = 0;
          for (const c of crateras) {
            const cdx = dx - c[0];
            const cdy = dy - c[1];
            if (cdx * cdx + cdy * cdy < c[2] * c[2]) sombra = 34;
          }
          const brilho = 1 - (dist / raio) * 0.16;
          imagem.data[i] = Math.round(247 * brilho) - sombra;
          imagem.data[i + 1] = Math.round(231 * brilho) - sombra;
          imagem.data[i + 2] = Math.round(180 * brilho) - sombra;
          imagem.data[i + 3] = Math.round(255 * borda);
        } else {
          imagem.data[i] = 38;
          imagem.data[i + 1] = 52;
          imagem.data[i + 2] = 92;
          imagem.data[i + 3] = Math.round(150 * borda);
        }
      }
    }
    lctx.clearRect(0, 0, tamanho, tamanho);
    lctx.putImageData(imagem, 0, 0);
    return lua;
  }

  function atualizarChip() {
    const lua = desenharLua();
    chipLua.textContent = "Lua " + lua.fase + " · " + lua.iluminada + "%";
    let texto = rotuloClima();
    if (climaAtual && typeof climaAtual.temperatura === "number") {
      texto += " · " + Math.round(climaAtual.temperatura) + "° em Cuiabá";
    }
    chipClima.textContent = texto;
  }

  function montarNasa() {
    const gate = document.getElementById("authGate");
    if (!gate || !nasaAtual || !ligado) return;
    while (nasaCaixa.firstChild) nasaCaixa.removeChild(nasaCaixa.firstChild);
    nasaAtual.imagens.forEach((imagem, indice) => {
      const img = document.createElement("img");
      img.className = "ceu-nasa-img" + (indice === nasaAtual.indice ? " ativa" : "");
      img.alt = "";
      img.decoding = "async";
      img.loading = indice === 0 ? "eager" : "lazy";
      img.addEventListener("error", () => {
        /* imagem quebrada: some o fundo NASA, volta a arte Van Gogh */
        nasaAtiva = false;
        nasaFalhou = true;
        removerNasa();
      });
      img.src = imagem.url;
      nasaCaixa.appendChild(img);
    });
    if (nasaCaixa.parentNode !== gate) gate.insertBefore(nasaCaixa, gate.firstChild);
    atualizarCreditoNasa();
    if (nasaCredito.parentNode !== gate) gate.appendChild(nasaCredito);
    nasaAtiva = true;
    sincronizarCrossfade();
  }

  function atualizarCreditoNasa() {
    if (!nasaAtual) return;
    const atual = nasaAtual.imagens[nasaAtual.indice];
    nasaCredito.textContent = "Foto: " + atual.credito + (atual.titulo ? " — " + atual.titulo : "");
  }

  function alternarNasa() {
    if (!nasaAtual || nasaAtual.imagens.length < 2 || !nasaCaixa.parentNode) return false;
    nasaAtual.indice = (nasaAtual.indice + 1) % nasaAtual.imagens.length;
    const imgs = nasaCaixa.querySelectorAll(".ceu-nasa-img");
    imgs.forEach((img, indice) => {
      img.classList.toggle("ativa", indice === nasaAtual.indice);
    });
    atualizarCreditoNasa();
    return true;
  }

  function sincronizarCrossfade() {
    const deveAlternar =
      ligado && !destruido && !reduzido && nasaAtiva && nasaAtual && nasaAtual.imagens.length > 1;
    if (deveAlternar && !timerNasa) {
      timerNasa = setInterval(() => {
        if (!document.hidden) alternarNasa();
      }, CROSSFADE_MS);
    } else if (!deveAlternar && timerNasa) {
      clearInterval(timerNasa);
      timerNasa = 0;
    }
  }

  function removerNasa() {
    nasaCaixa.remove();
    nasaCredito.remove();
    sincronizarCrossfade();
  }

  /* ---------- desenho do céu (partículas com seed fixa) ---------- */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rnd = mulberry32(20261226);
  const fator = economia ? 0.5 : 1;
  const gotas = Array.from({ length: Math.round(130 * fator) }, () => ({
    x: rnd(),
    y: rnd(),
    vel: 0.55 + rnd() * 0.5,
    tam: 0.02 + rnd() * 0.025,
  }));
  const nuvens = Array.from({ length: Math.round(14 * fator) }, () => ({
    x: rnd(),
    y: rnd() * 0.55,
    raio: 0.16 + rnd() * 0.22,
    vel: 0.004 + rnd() * 0.008,
    alfa: 0.1 + rnd() * 0.16,
  }));
  const estrelas = Array.from({ length: Math.round(110 * fator) }, () => ({
    x: rnd(),
    y: rnd() * 0.85,
    raio: 0.6 + rnd() * 1.5,
    fase: rnd() * Math.PI * 2,
    vel: 0.6 + rnd() * 1.8,
  }));
  const brilhos = Array.from({ length: Math.round(36 * fator) }, () => ({
    x: rnd(),
    y: rnd(),
    fase: rnd() * Math.PI * 2,
    vel: 0.01 + rnd() * 0.02,
  }));
  const flocos = Array.from({ length: Math.round(90 * fator) }, () => ({
    x: rnd(),
    y: rnd(),
    vel: 0.03 + rnd() * 0.05,
    balanco: rnd() * Math.PI * 2,
    raio: 1 + rnd() * 2.2,
  }));

  function temaEscuro() {
    return document.documentElement.dataset.theme === "dark";
  }

  function desenharChuva(t, escuro) {
    const tempestade = climaAtual && climaAtual.clima === "tempestade";
    ctx.lineWidth = 1.4;
    ctx.lineCap = "round";
    for (const gota of gotas) {
      const y = ((gota.y + t * gota.vel) % 1.1) - 0.05;
      const x = (gota.x + y * 0.06) % 1;
      const px = x * largura;
      const py = y * altura;
      const comp = gota.tam * altura * (tempestade ? 1.5 : 1);
      ctx.strokeStyle = escuro ? "rgba(168,200,255,0.5)" : "rgba(70,110,180,0.45)";
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px - comp * 0.18, py + comp);
      ctx.stroke();
    }
    /* nuvens escuras derivando por cima da chuva */
    desenharNuvens(t, escuro, 0.7);
  }

  function desenharNuvens(t, escuro, intensidade) {
    for (const nuvem of nuvens) {
      const x = (((nuvem.x + t * nuvem.vel) % 1.5) - 0.25) * largura;
      const y = nuvem.y * altura;
      const raio = nuvem.raio * Math.max(largura, altura);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, raio);
      const base = escuro ? "190,205,235" : "255,255,255";
      const alfa = nuvem.alfa * intensidade;
      grad.addColorStop(0, "rgba(" + base + "," + alfa + ")");
      grad.addColorStop(1, "rgba(" + base + ",0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(x, y, raio, raio * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function desenharLimpo(t, escuro) {
    const solX = largura * 0.82;
    const solY = altura * 0.14;
    const pulso = 1 + Math.sin(t * 0.9) * 0.06;
    const raioSol = Math.min(largura, altura) * 0.34 * pulso;
    const grad = ctx.createRadialGradient(solX, solY, 0, solX, solY, raioSol);
    grad.addColorStop(0, escuro ? "rgba(255,205,90,0.5)" : "rgba(255,196,64,0.55)");
    grad.addColorStop(0.35, "rgba(255,170,60,0.22)");
    grad.addColorStop(1, "rgba(255,170,60,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, largura, altura);
    /* raios girando devagar */
    ctx.save();
    ctx.translate(solX, solY);
    ctx.rotate(t * 0.03);
    ctx.fillStyle = escuro ? "rgba(255,214,110,0.10)" : "rgba(255,190,70,0.13)";
    for (let i = 0; i < 8; i++) {
      ctx.rotate(Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(raioSol * 1.15, -raioSol * 0.07);
      ctx.lineTo(raioSol * 1.15, raioSol * 0.07);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    /* brilhos dourados subindo */
    for (const brilho of brilhos) {
      const y = 1 - ((brilho.y + t * brilho.vel) % 1);
      const x = brilho.x + Math.sin(t * 0.7 + brilho.fase) * 0.012;
      const alfa = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2 + brilho.fase));
      ctx.fillStyle = "rgba(255,205,90," + alfa + ")";
      ctx.beginPath();
      ctx.arc(x * largura, y * altura, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    desenharNuvens(t, escuro, 0.45);
  }

  function desenharPorDoSol(t) {
    const onda = 0.5 + 0.5 * Math.sin(t * 0.25);
    const grad = ctx.createLinearGradient(0, 0, 0, altura);
    grad.addColorStop(0, "rgba(88,52,140," + (0.2 + onda * 0.1) + ")");
    grad.addColorStop(0.45, "rgba(230,110,80," + (0.24 + onda * 0.12) + ")");
    grad.addColorStop(0.78, "rgba(255,160,60," + (0.3 + onda * 0.14) + ")");
    grad.addColorStop(1, "rgba(255,120,70,0.18)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, largura, altura);
    /* sol baixo oscilando de leve (nunca parado) */
    const solX = largura * 0.5;
    const solY = altura * (0.72 + Math.sin(t * 0.18) * 0.012);
    const raioSol = Math.min(largura, altura) * 0.16;
    const gradSol = ctx.createRadialGradient(solX, solY, 0, solX, solY, raioSol * 2.4);
    gradSol.addColorStop(0, "rgba(255,190,90,0.75)");
    gradSol.addColorStop(0.4, "rgba(255,130,60,0.35)");
    gradSol.addColorStop(1, "rgba(255,110,60,0)");
    ctx.fillStyle = gradSol;
    ctx.fillRect(0, 0, largura, altura);
    ctx.fillStyle = "rgba(255,214,140,0.9)";
    ctx.beginPath();
    ctx.arc(solX, solY, raioSol * 0.55, 0, Math.PI * 2);
    ctx.fill();
    desenharNuvens(t, true, 0.5);
  }

  function desenharNoite(t, escuro) {
    for (const estrela of estrelas) {
      const alfa = 0.3 + 0.6 * (0.5 + 0.5 * Math.sin(t * estrela.vel + estrela.fase));
      ctx.fillStyle = escuro
        ? "rgba(230,238,255," + alfa + ")"
        : "rgba(255,240,190," + alfa * 0.8 + ")";
      ctx.beginPath();
      ctx.arc(estrela.x * largura, estrela.y * altura, estrela.raio, 0, Math.PI * 2);
      ctx.fill();
    }
    /* estrela cadente ocasional: ciclo de 9s, voo de ~1,1s */
    const ciclo = t % 9;
    if (ciclo < 1.1) {
      const progresso = ciclo / 1.1;
      const cabecaX = largura * (0.15 + progresso * 0.55);
      const cabecaY = altura * (0.08 + progresso * 0.3);
      const cauda = Math.min(largura, altura) * 0.22;
      const grad = ctx.createLinearGradient(cabecaX, cabecaY, cabecaX - cauda, cabecaY - cauda * 0.55);
      const alfa = Math.sin(progresso * Math.PI) * 0.9;
      grad.addColorStop(0, "rgba(255,250,225," + alfa + ")");
      grad.addColorStop(1, "rgba(255,250,225,0)");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(cabecaX, cabecaY);
      ctx.lineTo(cabecaX - cauda, cabecaY - cauda * 0.55);
      ctx.stroke();
    }
  }

  function desenharNeblina(t, escuro) {
    for (let i = 0; i < 5; i++) {
      const y = altura * (0.18 + i * 0.17) + Math.sin(t * 0.3 + i * 1.7) * 10;
      const x = (((t * 0.008 * (i % 2 ? 1 : -1) + i * 0.23) % 1.4) - 0.2) * largura;
      const raio = largura * 0.55;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, raio);
      const base = escuro ? "200,212,235" : "245,248,255";
      grad.addColorStop(0, "rgba(" + base + ",0.20)");
      grad.addColorStop(1, "rgba(" + base + ",0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(x, y, raio, raio * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function desenharNeve(t) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const floco of flocos) {
      const y = (floco.y + t * floco.vel) % 1.05;
      const x = floco.x + Math.sin(t * 0.9 + floco.balanco) * 0.02;
      ctx.beginPath();
      ctx.arc(x * largura, y * altura, floco.raio, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function desenhar(tSegundos) {
    if (!ctx || !largura || !altura) return;
    ctx.clearRect(0, 0, largura, altura);
    const modo = climaAtual ? climaAtual.modo : climaDaHoraLocal().modo;
    const escuro = temaEscuro();
    if (modo === "chuva") desenharChuva(tSegundos, escuro);
    else if (modo === "por-do-sol") desenharPorDoSol(tSegundos);
    else if (modo === "noite") desenharNoite(tSegundos, escuro);
    else if (modo === "neblina") desenharNeblina(tSegundos, escuro);
    else if (modo === "neve") desenharNeve(tSegundos);
    else if (modo === "nublado") {
      desenharNuvens(tSegundos, escuro, 1);
      desenharLimpoBrilho(tSegundos);
    } else desenharLimpo(tSegundos, escuro);
  }

  function desenharLimpoBrilho(t) {
    for (const brilho of brilhos) {
      const alfa = 0.12 + 0.2 * (0.5 + 0.5 * Math.sin(t * 1.6 + brilho.fase));
      ctx.fillStyle = "rgba(255,220,140," + alfa + ")";
      ctx.beginPath();
      ctx.arc(brilho.x * largura, ((brilho.y + t * brilho.vel * 0.5) % 1) * altura, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function dimensionar() {
    const dpr = Math.min(window.devicePixelRatio || 1, economia ? 1 : 1.25);
    largura = window.innerWidth;
    altura = window.innerHeight;
    canvas.width = Math.round(largura * dpr);
    canvas.height = Math.round(altura * dpr);
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function desenharQuadroParado() {
    if (!canvas.parentNode) return;
    dimensionar();
    desenhar(3.7);
  }

  function quadro(agora) {
    rafId = 0;
    if (!rodando) return;
    if (agora - ultimoQuadro >= QUADRO_MS) {
      ultimoQuadro = agora;
      desenhar((agora - inicio) / 1000);
    }
    rafId = requestAnimationFrame(quadro);
  }

  function sincronizarMotor() {
    const deveRodar = ligado && !destruido && !reduzido && !document.hidden && !!canvas.parentNode;
    if (deveRodar && !rodando) {
      rodando = true;
      inicio = performance.now() - (ultimoQuadro ? ultimoQuadro - inicio : 0);
      if (!rafId) rafId = requestAnimationFrame(quadro);
    } else if (!deveRodar && rodando) {
      rodando = false;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  /* ---------- interruptor em Configurações > Tema ---------- */
  function injetarInterruptor() {
    const caixa = document.getElementById("cfgAppearance");
    if (!caixa || document.getElementById("prefCeu")) return;
    const btn = document.createElement("button");
    btn.id = "prefCeu";
    btn.type = "button";
    btn.className = "cfg-toggle ceu-toggle";
    btn.setAttribute("aria-pressed", ligado ? "true" : "false");
    const rotulo = document.createElement("span");
    rotulo.textContent = "Céu real 🌦️";
    const valor = document.createElement("span");
    valor.className = "ceu-toggle-valor";
    valor.textContent = ligado ? "Ligado" : "Desligado";
    btn.appendChild(rotulo);
    btn.appendChild(valor);
    btn.addEventListener("click", () => definir(!ligado));
    caixa.appendChild(btn);
  }

  function sincronizarInterruptor() {
    const btn = document.getElementById("prefCeu");
    if (!btn) return;
    btn.setAttribute("aria-pressed", ligado ? "true" : "false");
    const valor = btn.querySelector(".ceu-toggle-valor");
    if (valor) valor.textContent = ligado ? "Ligado" : "Desligado";
  }

  function ligarTimers() {
    if (!timerClima) {
      timerClima = setInterval(() => {
        if (!document.hidden) atualizarClima();
      }, 5 * 60 * 1000);
    }
    if (!timerLua) timerLua = setInterval(atualizarChip, 60 * 1000);
  }

  function desligarTimers() {
    if (timerClima) clearInterval(timerClima);
    if (timerLua) clearInterval(timerLua);
    timerClima = 0;
    timerLua = 0;
    sincronizarCrossfade();
  }

  function definir(on) {
    ligado = !!on;
    salvarPreferencia();
    document.documentElement.dataset.ceu = ligado ? "on" : "off";
    sincronizarInterruptor();
    if (ligado) {
      if (!canvas.parentNode) document.body.appendChild(canvas);
      if (!chip.parentNode) document.body.appendChild(chip);
      dimensionar();
      atualizarChip();
      if (!climaAtual) aplicarClima(climaDaHoraLocal());
      atualizarClima();
      atualizarNasa();
      ligarTimers();
      if (reduzido) desenharQuadroParado();
    } else {
      canvas.remove();
      chip.remove();
      nasaAtiva = false;
      removerNasa();
      desligarTimers();
    }
    sincronizarMotor();
    sincronizarCrossfade();
  }

  /* ---------- eventos ---------- */
  function aoRedimensionar() {
    clearTimeout(timerResize);
    timerResize = setTimeout(() => {
      if (!ligado) return;
      dimensionar();
      if (reduzido) desenharQuadroParado();
    }, 150);
  }

  function aoMudarVisibilidade() {
    sincronizarMotor();
    if (!document.hidden && ligado) atualizarClima();
  }

  function aoMudarStorage(evento) {
    if (evento.key !== CHAVE) return;
    const novo = lerPreferencia();
    if (novo !== ligado) definir(novo);
  }

  function aoMudarReduzido() {
    reduzido = !!mqReduzido?.matches;
    sincronizarMotor();
    sincronizarCrossfade();
    if (ligado && reduzido) desenharQuadroParado();
  }

  let verificacaoAgendada = false;
  function agendarVerificacao() {
    if (verificacaoAgendada || destruido) return;
    verificacaoAgendada = true;
    queueMicrotask(() => {
      verificacaoAgendada = false;
      injetarInterruptor();
      if (ligado && nasaAtual && !nasaFalhou && !nasaCaixa.parentNode) montarNasa();
      if (ligado && !canvas.parentNode && document.body) document.body.appendChild(canvas);
      if (ligado && !chip.parentNode && document.body) document.body.appendChild(chip);
      sincronizarMotor();
    });
  }

  let observador = null;

  function iniciar() {
    if (destruido || !document.body) return;
    document.documentElement.dataset.ceu = ligado ? "on" : "off";
    injetarInterruptor();
    observador = new MutationObserver(agendarVerificacao);
    observador.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", aoRedimensionar);
    window.addEventListener("storage", aoMudarStorage);
    document.addEventListener("visibilitychange", aoMudarVisibilidade);
    if (mqReduzido?.addEventListener) mqReduzido.addEventListener("change", aoMudarReduzido);
    if (ligado) {
      document.body.appendChild(canvas);
      document.body.appendChild(chip);
      dimensionar();
      aplicarClima(climaDaHoraLocal());
      atualizarChip();
      atualizarClima();
      atualizarNasa();
      ligarTimers();
      if (reduzido) desenharQuadroParado();
    }
    sincronizarMotor();
  }

  window.GaleriaCeu = {
    ligado: () => ligado,
    definir,
    luaEm,
    alternarNasa,
    estado: () => ({
      ligado,
      clima: climaAtual ? climaAtual.clima : null,
      codigo: climaAtual ? climaAtual.codigo : null,
      dia: climaAtual ? climaAtual.dia : null,
      modo: climaAtual ? climaAtual.modo : null,
      temperatura: climaAtual ? climaAtual.temperatura : null,
      fonte: climaAtual ? climaAtual.fonte : null,
      reduzido,
      rodando,
      canvasPresente: !!canvas.parentNode,
      lua: luaEm(Date.now()),
      nasa: {
        ativo: nasaAtiva,
        credito: nasaAtual ? nasaAtual.imagens[nasaAtual.indice].credito : null,
        titulo: nasaAtual ? nasaAtual.imagens[nasaAtual.indice].titulo : null,
        alternando: !!timerNasa,
      },
    }),
    destruir() {
      destruido = true;
      ligado = false;
      sincronizarMotor();
      desligarTimers();
      clearTimeout(timerResize);
      if (observador) observador.disconnect();
      window.removeEventListener("resize", aoRedimensionar);
      window.removeEventListener("storage", aoMudarStorage);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      if (mqReduzido?.removeEventListener) {
        mqReduzido.removeEventListener("change", aoMudarReduzido);
      }
      canvas.remove();
      chip.remove();
      nasaAtiva = false;
      removerNasa();
      const btn = document.getElementById("prefCeu");
      if (btn) btn.remove();
      delete document.documentElement.dataset.ceu;
      delete window.GaleriaCeu;
    },
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  } else {
    iniciar();
  }
})();
