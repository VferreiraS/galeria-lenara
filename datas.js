/* datas.js — Frente 2 v95: feriados LOCAIS (tabela nacional embutida) + virada.
   Cartão discreto no feed, logo após #poesiaCard, sem cobrir nada.
   v99 sem bump (ordem Vitor 28/12): API pública de feriados REMOVIDA;
   só cálculo local (fixos nacionais + móveis pelo computus da Páscoa),
   zero rede. Zero HTML montado com dado externo: tudo via textContent.
   API: window.GaleriaDatas = { estado, proximoFeriado, destruir,
   atualizar, feriadosLocais, pascoa } (os 3 últimos p/ teste/refresh).
   Data do casal: NÃO há aniversário/namoro cadastrado no app.js
   (conferido por grep em 26/12/2026) — nada inventado; o cartão mostra
   só próximo feriado + próxima virada. Ver frentes-v95/frente2-datas.md.
   v111: "hoje" calculado em America/Cuiaba (mesma base da poesia;
   antes era o fuso do aparelho e o cartão discordava da poesia perto
   da meia-noite) e número direto, sem contarAte animado de 0
   (resíduo de animação JS contra o clean v110). */
(function () {
  if (window.GaleriaDatas) return;


  let feriados = []; // [{data:"AAAA-MM-DD", nome:"..."}] ordenado
  let fonte = "local"; // api | cache | cache-vencido | local
  let carregado = false;
  let destruido = false;
  let agoraFixo = null; // só p/ teste (atualizar(iso)); null = relógio real
  let cartao = null;
  let elNumero = null;
  let elTexto = null;
  let elVirada = null;
  let elLista = null;
  let elBotao = null;
  let expandido = false;
  let timerMeiaNoite = null;

  function agora() {
    return agoraFixo ? new Date(agoraFixo.getTime()) : new Date();
  }
  /* v111: dia civil em America/Cuiaba, nao no fuso do aparelho. */
  function partesCuiaba(d) {
    try {
      const p = {};
      new Intl.DateTimeFormat("en-CA", { timeZone: "America/Cuiaba",
        year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
      return { ano: Number(p.year), mes: Number(p.month), dia: Number(p.day) };
    } catch (e) {
      return { ano: d.getFullYear(), mes: d.getMonth() + 1, dia: d.getDate() };
    }
  }
  function isoDe(ano, mes, dia) {
    return ano + "-" + String(mes).padStart(2, "0") + "-" +
      String(dia).padStart(2, "0");
  }
  function iso(d) { return isoDe(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  function hojeIso(ref) {
    const p = partesCuiaba(ref);
    return isoDe(p.ano, p.mes, p.dia);
  }
  /* Dias entre duas datas civis (AAAA-MM-DD), via UTC: sem fuso/DST. */
  function diasEntre(deIsoStr, ateIsoStr) {
    const a = String(deIsoStr).split("-").map(Number);
    const b = String(ateIsoStr).split("-").map(Number);
    if (a.length !== 3 || b.length !== 3 ||
        a.some(isNaN) || b.some(isNaN)) return NaN;
    return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) -
      Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
  }

  /* Computus (algoritmo gregoriano anônimo): domingo de Páscoa. */
  function pascoa(ano) {
    const a = ano % 19;
    const b = Math.floor(ano / 100);
    const c = ano % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31);
    const dia = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(ano, mes - 1, dia);
  }
  function somarDias(d, n) {
    const r = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    r.setDate(r.getDate() + n);
    return r;
  }

  /* Fallback embutido: feriados nacionais fixos + móveis da Páscoa. */
  function feriadosLocais(ano) {
    const p = pascoa(ano);
    const lista = [
      [ano + "-01-01", "Confraternização Universal"],
      [iso(somarDias(p, -48)), "Carnaval"],
      [iso(somarDias(p, -47)), "Carnaval"],
      [iso(somarDias(p, -2)), "Sexta-feira Santa"],
      [iso(p), "Páscoa"],
      [ano + "-04-21", "Tiradentes"],
      [ano + "-05-01", "Dia do Trabalho"],
      [iso(somarDias(p, 60)), "Corpus Christi"],
      [ano + "-09-07", "Independência do Brasil"],
      [ano + "-10-12", "Nossa Senhora Aparecida"],
      [ano + "-11-02", "Finados"],
      [ano + "-11-15", "Proclamação da República"],
      [ano + "-11-20", "Dia da Consciência Negra"],
      [ano + "-12-25", "Natal"]
    ];
    return lista
      .map(function (x) { return { data: x[0], nome: x[1] }; })
      .sort(function (x, y) { return x.data < y.data ? -1 : 1; });
  }

  function juntar(anos) {
    const todos = [];
    Object.keys(anos).forEach(function (ano) {
      (anos[ano] || []).forEach(function (f) { todos.push(f); });
    });
    const vistos = {};
    return todos
      .filter(function (f) {
        const chave = f.data + "|" + f.nome;
        if (vistos[chave]) return false;
        vistos[chave] = true;
        return true;
      })
      .sort(function (x, y) { return x.data < y.data ? -1 : x.data > y.data ? 1 : 0; });
  }

  function carregar() {
    /* Só tabela local embutida: ano atual + próximo, sem rede/cache. */
    const ano = partesCuiaba(agora()).ano;
    feriados = juntar({ a: feriadosLocais(ano), b: feriadosLocais(ano + 1) });
    fonte = "local";
    carregado = true;
    renderizar();
    return Promise.resolve();
  }

  function listaPara(ano) {
    const coberto = feriados.some(function (f) {
      return Number(f.data.slice(0, 4)) === ano;
    });
    return coberto ? feriados
      : juntar({ a: feriadosLocais(ano), b: feriadosLocais(ano + 1) });
  }
  function proximoFeriado(ref) {
    const base = ref ? new Date(ref) : agora();
    if (isNaN(base)) return null;
    const hoje = hojeIso(base);
    const lista = listaPara(partesCuiaba(base).ano);
    for (let i = 0; i < lista.length; i++) {
      if (lista[i].data >= hoje) {
        return { nome: lista[i].nome, data: lista[i].data,
          dias: diasEntre(hoje, lista[i].data) };
      }
    }
    return null;
  }
  function proximos(ref, quantos) {
    const base = ref ? new Date(ref) : agora();
    if (isNaN(base)) return [];
    const hoje = hojeIso(base);
    return listaPara(partesCuiaba(base).ano)
      .filter(function (f) { return f.data >= hoje; })
      .slice(0, quantos)
      .map(function (f) {
        return { nome: f.nome, data: f.data, dias: diasEntre(hoje, f.data) };
      });
  }
  function virada(ref) {
    const base = ref ? new Date(ref) : agora();
    if (isNaN(base)) return { data: "", dias: NaN, ano: 0 };
    const ano = partesCuiaba(base).ano + 1;
    const alvo = isoDe(ano, 1, 1);
    return { data: alvo, dias: diasEntre(hojeIso(base), alvo), ano: ano };
  }
  function estado() {
    const prox = carregado || feriados.length ? proximoFeriado() : proximoFeriado();
    return {
      carregado: carregado,
      destruido: destruido,
      fonte: fonte,
      totalFeriados: feriados.length,
      proximo: prox,
      virada: virada(),
      casal: null // sem data do casal cadastrada no app (ver relatório)
    };
  }

  function fmtData(dataIso) {
    const p = String(dataIso).split("-").map(Number);
    if (p.length !== 3 || p.some(isNaN)) return "";
    const diasSemana = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
    const semana = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    return diasSemana[semana] + ", " + String(p[2]).padStart(2, "0") + "/" +
      String(p[1]).padStart(2, "0") + "/" + p[0];
  }
  function textoDias(dias) {
    if (!Number.isFinite(dias)) return "";
    if (dias === 0) return "é hoje 🎉";
    if (dias === 1) return "é amanhã";
    return "em " + dias + " dias";
  }

  /* v111: valor direto, sem animar de 0 (clean, sem animacao). */
  function mostrarNumero(alvo) {
    if (elNumero) elNumero.textContent =
      Number.isFinite(alvo) ? String(alvo) : "–";
  }

  function renderizar() {
    if (destruido || !cartao) return;
    const prox = proximoFeriado();
    const vir = virada();
    if (!prox) {
      cartao.hidden = true;
      return;
    }
    cartao.hidden = false;
    mostrarNumero(prox.dias);
    elTexto.textContent =
      (prox.dias <= 1 ? "Próximo feriado: " + prox.nome + " — " + textoDias(prox.dias)
        : "Próximo feriado: " + prox.nome) +
      " · " + fmtData(prox.data);
    elVirada.textContent = prox.data === vir.data
      ? "🎆 Virada para " + vir.ano
      : "🎆 Virada para " + vir.ano + ": " + textoDias(vir.dias) + " (" + fmtData(vir.data) + ")";
    elLista.textContent = "";
    proximos(null, 4).forEach(function (f) {
      const li = document.createElement("li");
      const nome = document.createElement("span");
      nome.className = "datas-lista-nome";
      nome.textContent = f.nome;
      const quando = document.createElement("span");
      quando.className = "datas-lista-quando";
      quando.textContent = fmtData(f.data) + " · " + textoDias(f.dias);
      li.appendChild(nome);
      li.appendChild(quando);
      elLista.appendChild(li);
    });
    elLista.hidden = !expandido;
    elBotao.setAttribute("aria-expanded", expandido ? "true" : "false");
  }

  function montar() {
    if (cartao || destruido) return true;
    const poesia = document.getElementById("poesiaCard");
    if (!poesia?.parentNode) return false;

    cartao = document.createElement("section");
    cartao.id = "datasCard";
    cartao.className = "datas-card glass";
    cartao.setAttribute("aria-label", "Próximo feriado e virada do ano");
    cartao.hidden = true;

    elBotao = document.createElement("button");
    elBotao.type = "button";
    elBotao.className = "datas-chip";
    elBotao.setAttribute("aria-expanded", "false");
    elBotao.setAttribute("aria-controls", "datasLista");
    elBotao.setAttribute("aria-label", "Ver próximos feriados");

    const ponto = document.createElement("span");
    ponto.className = "datas-ponto";
    ponto.setAttribute("aria-hidden", "true");

    const bloco = document.createElement("span");
    bloco.className = "datas-texto";
    elTexto = document.createElement("strong");
    elTexto.className = "datas-titulo";
    elVirada = document.createElement("small");
    elVirada.className = "datas-virada";
    bloco.appendChild(elTexto);
    bloco.appendChild(elVirada);

    const contador = document.createElement("span");
    contador.className = "datas-contador";
    contador.setAttribute("aria-hidden", "true");
    elNumero = document.createElement("span");
    elNumero.className = "datas-numero";
    elNumero.textContent = "–";
    const rotulo = document.createElement("small");
    rotulo.className = "datas-rotulo";
    rotulo.textContent = "dias";
    contador.appendChild(elNumero);
    contador.appendChild(rotulo);

    elBotao.appendChild(ponto);
    elBotao.appendChild(bloco);
    elBotao.appendChild(contador);
    elBotao.addEventListener("click", function () {
      expandido = !expandido;
      renderizar();
    });

    elLista = document.createElement("ul");
    elLista.id = "datasLista";
    elLista.className = "datas-lista";
    elLista.hidden = true;

    cartao.appendChild(elBotao);
    cartao.appendChild(elLista);
    poesia.parentNode.insertBefore(cartao, poesia.nextSibling);
    return true;
  }

  function agendarMeiaNoite() {
    clearTimeout(timerMeiaNoite);
    if (agoraFixo) return;
    /* v111: meia-noite de America/Cuiaba (UTC-4 fixo), nao do aparelho. */
    const n = new Date();
    const p = partesCuiaba(n);
    const amanha = Date.UTC(p.ano, p.mes - 1, p.dia + 1, 4, 0, 5);
    timerMeiaNoite = setTimeout(function () {
      carregar();
      agendarMeiaNoite();
    }, Math.max(1000, amanha - n.getTime()));
  }
  function aoVoltar() {
    if (!document.hidden && !destruido) { renderizar(); agendarMeiaNoite(); }
  }

  function atualizar(isoAgora) {
    agoraFixo = isoAgora ? new Date(isoAgora) : null;
    if (montar()) renderizar();
    return estado();
  }
  function destruir() {
    destruido = true;
    clearTimeout(timerMeiaNoite);
    document.removeEventListener("visibilitychange", aoVoltar);
    window.removeEventListener("pageshow", aoVoltar);
    if (cartao?.parentNode) cartao.parentNode.removeChild(cartao);
    cartao = null;
    elNumero = elTexto = elVirada = elLista = elBotao = null;
  }

  window.GaleriaDatas = {
    estado: estado,
    proximoFeriado: proximoFeriado,
    destruir: destruir,
    atualizar: atualizar,
    feriadosLocais: feriadosLocais,
    pascoa: function (ano) { return iso(pascoa(ano)); }
  };

  function iniciar() {
    if (!montar()) {
      /* #poesiaCard ainda não existe (ordem de scripts): tenta de novo
         quando o DOM mudar, sem loop infinito. */
      let tentativas = 0;
      const obs = new MutationObserver(function () {
        tentativas += 1;
        if (montar() || tentativas > 50) {
          obs.disconnect();
          if (cartao) { carregar(); agendarMeiaNoite(); }
        }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      return;
    }
    carregar();
    agendarMeiaNoite();
  }
  document.addEventListener("visibilitychange", aoVoltar);
  window.addEventListener("pageshow", aoVoltar);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar);
  } else {
    iniciar();
  }
})();
