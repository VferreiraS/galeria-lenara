/* v95 Frente 6 — Cupido IA 💘 (cliente).
   Painel injetado sem editar app.js/index.html (a montagem só inclui
   ia.css + ia.js): botão discreto no formulário do chat e linha nas
   Configurações, quando esses elementos existem.
   - Nada sai automaticamente: só o texto digitado neste painel, e só ao
     tocar em "Pedir ao Cupido", vai para POST /api/ia (mesma origem;
     connect-src 'self' da CSP já cobre). NENHUMA foto é enviada.
   - Sem chave no servidor ({fallback:true}), sem login ou sem rede:
     modelos românticos locais originais (banco da casa), com variação
     por seed do texto digitado. Nada sai do aparelho nesse modo.
   - Texto da IA/modelo entra SEMPRE via textContent (zero innerHTML).
   - "Usar no chat" só preenche #chatInput, sem enviar.
   API: window.GaleriaIA = { abrir, estado }. */
(function () {
  "use strict";

  var TAREFAS = {
    legenda: {
      rotulo: "Legenda p/ foto 📸",
      campo: "Qual é o clima da foto? (a foto NÃO é enviada, só esta descrição)",
      exemplo: "Ex.: pôr do sol no parque, ela rindo de girassol na mão",
      botao: "Sugerir legendas",
    },
    poesia: {
      rotulo: "Poesia p/ Lenara 💌",
      campo: "Tema da poesia ou mensagem para a Lenara",
      exemplo: "Ex.: saudade, girassóis e o sorriso dela de manhã",
      botao: "Escrever poesia",
    },
    cupido: {
      rotulo: "Cupido responde 💘",
      campo: "Pergunte ou peça uma ideia romântica ao Cupido",
      exemplo: "Ex.: ideia simples e barata de surpresa para sábado?",
      botao: "Perguntar ao Cupido",
    },
  };

  var estadoAtual = { aberto: false, tarefa: "legenda", modo: "desconhecido", ultimoErro: "" };
  var painel = null;
  var refs = {};
  var variacao = 0;
  var gerando = false;
  var focoAnterior = null;

  /* ---------- modelos locais originais (banco da casa) ---------- */
  function seedDe(texto) {
    var h = 2166136261;
    for (var i = 0; i < texto.length; i++) {
      h ^= texto.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function escolher(lista, seed, salto) {
    return lista[(seed + salto * 7) % lista.length];
  }
  function temaCurto(texto) {
    var t = texto.replace(/\s+/g, " ").trim();
    return t.length > 70 ? t.slice(0, 70).trim() + "…" : t;
  }

  function modeloLocal(tarefa, texto, vez) {
    var seed = seedDe(tarefa + "|" + texto.toLowerCase());
    var tema = temaCurto(texto);
    var i;
    if (tarefa === "legenda") {
      var aberturas = [
        "Entre girassóis e céu de Van Gogh,",
        "Se o céu pintou esse momento,",
        "Guardado no nosso cantinho do mundo:",
        "Tem dias que o coração fotografa antes da câmera:",
        "No meio de tanta gente e tanto céu,",
      ];
      var fechos = [
        "meu lugar favorito continua sendo do seu lado. 🌻",
        "é porque sabia que a gente ia passar por aqui. 💛",
        "você, eu e esse sorriso que não sai da cabeça.",
        "e eu escolheria esse instante de novo, mil vezes.",
        "meu olhar sempre encontra você primeiro. 💘",
      ];
      var linhas = [];
      for (i = 0; i < 3; i++) {
        linhas.push(
          String(i + 1) +
            ". " +
            escolher(aberturas, seed, vez + i) +
            " " +
            tema +
            " — " +
            escolher(fechos, seed, vez + i * 3),
        );
      }
      return linhas.join("\n");
    }
    if (tarefa === "poesia") {
      var versos = [
        [
          "Lenara, se o dia amanhece torto,",
          "teu sorriso endireita o céu inteiro;",
          "falo de " + tema + " e já fico bobo,",
          "girassol que vira pro teu cheiro.",
          "Que a vida nos dê tempo e caminho,",
          "mão na mão, sem pressa de chegar:",
          "meu lugar no mundo é o teu carinho,",
          "e é pra lá que eu volto sem pensar. 🌻",
        ],
        [
          "Lenara, pensei em " + tema + " e lembrei de você,",
          "como quem vê o sol depois da chuva;",
          "teu nome mora em tudo que eu vou ser,",
          "tua risada é minha casa, minha rua.",
          "Se Van Gogh pintasse o nosso amor,",
          "seria céu rodando em amarelo:",
          "eu, girassol; você, meu calor —",
          "e o resto do mundo, só cenário belo. 💛",
        ],
        [
          "Lenara, guarda esta verdade simples:",
          "perto de você, até o silêncio canta;",
          tema + " vira festa nos meus dias,",
          "e a saudade, quando vem, logo espanta.",
          "Prometo presença, riso e cuidado,",
          "nos dias de sol e nos de céu fechado;",
          "teu coração é meu endereço certo —",
          "chego nele sempre, de peito aberto. 💘",
        ],
      ];
      return escolher(versos, seed, vez).join("\n");
    }
    var respostas = [
      "Cupido falando 💘: sobre “" +
        tema +
        "”, o segredo não é gastar, é reparar. Um bilhete escrito à mão, a música de vocês e 10 minutos sem celular valem mais que presente caro. Comece hoje, pequeno e sincero — constância apaixona mais que espetáculo.",
      "Olha, Cupido aprova a intenção 💘. Para “" +
        tema +
        "”, faça assim: escolha um detalhe que só ela percebe (o girassol, a frase, o apelido), entregue sem plateia e diga o porquê em uma frase curta. Quem se sente vista, se sente amada.",
      "Conselho do Cupido 💘: “" +
        tema +
        "” pede presença, não performance. Pergunte, escute até o fim e repita o plano com as palavras dela antes de decidir. Casal que se escuta vira time — e time não perde para a rotina.",
    ];
    return escolher(respostas, seed, vez);
  }

  /* ---------- construção do painel (só DOM + textContent) ---------- */
  function el(tag, classe, texto) {
    var n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto != null) n.textContent = texto;
    return n;
  }

  function construir() {
    if (painel) return painel;
    painel = el("div", "ia-fundo");
    painel.hidden = true;

    var caixa = el("section", "ia-painel");
    caixa.setAttribute("role", "dialog");
    caixa.setAttribute("aria-modal", "true");
    caixa.setAttribute("aria-labelledby", "iaTitulo");

    var cab = el("header", "ia-cab");
    var titulo = el("h2", "ia-titulo", "Cupido IA 💘");
    titulo.id = "iaTitulo";
    var fechar = el("button", "ia-fechar", "✕");
    fechar.type = "button";
    fechar.setAttribute("aria-label", "Fechar Cupido IA");
    fechar.addEventListener("click", fecharPainel);
    cab.appendChild(titulo);
    cab.appendChild(fechar);
    caixa.appendChild(cab);

    var aviso = el(
      "p",
      "ia-aviso",
      "Só o texto que você digitar aqui vai para a IA. No plano gratuito, o Google pode usar o conteúdo para melhorar os produtos.",
    );
    caixa.appendChild(aviso);

    var abas = el("div", "ia-abas");
    abas.setAttribute("role", "group");
    abas.setAttribute("aria-label", "O que o Cupido vai fazer");
    refs.abas = {};
    Object.keys(TAREFAS).forEach(function (chave) {
      var b = el("button", "ia-aba", TAREFAS[chave].rotulo);
      b.type = "button";
      b.setAttribute("aria-pressed", chave === estadoAtual.tarefa ? "true" : "false");
      b.addEventListener("click", function () {
        trocarTarefa(chave);
      });
      refs.abas[chave] = b;
      abas.appendChild(b);
    });
    caixa.appendChild(abas);

    var rotulo = el("label", "ia-rotulo");
    rotulo.htmlFor = "iaTexto";
    refs.rotulo = rotulo;
    caixa.appendChild(rotulo);

    var campo = el("textarea", "ia-campo");
    campo.id = "iaTexto";
    campo.maxLength = 2000;
    campo.rows = 4;
    campo.setAttribute("autocomplete", "off");
    refs.campo = campo;
    caixa.appendChild(campo);

    var gerar = el("button", "ia-gerar", TAREFAS[estadoAtual.tarefa].botao);
    gerar.type = "button";
    gerar.addEventListener("click", function () {
      pedir(false);
    });
    refs.gerar = gerar;
    caixa.appendChild(gerar);

    var status = el("p", "ia-status");
    status.setAttribute("aria-live", "polite");
    refs.status = status;
    caixa.appendChild(status);

    var resultado = el("div", "ia-resultado");
    resultado.hidden = true;
    resultado.setAttribute("tabindex", "-1");
    refs.resultado = resultado;
    caixa.appendChild(resultado);

    var acoes = el("div", "ia-acoes");
    acoes.hidden = true;
    refs.acoes = acoes;
    var outra = el("button", "ia-acao", "Outra versão ↻");
    outra.type = "button";
    outra.addEventListener("click", function () {
      pedir(true);
    });
    var copiar = el("button", "ia-acao", "Copiar");
    copiar.type = "button";
    copiar.addEventListener("click", copiarResultado);
    var usar = el("button", "ia-acao ia-usar", "Usar no chat 💬");
    usar.type = "button";
    usar.addEventListener("click", usarNoChat);
    acoes.appendChild(outra);
    acoes.appendChild(copiar);
    acoes.appendChild(usar);
    caixa.appendChild(acoes);

    painel.appendChild(caixa);
    painel.addEventListener("click", function (ev) {
      if (ev.target === painel) fecharPainel();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && estadoAtual.aberto) fecharPainel();
    });
    document.body.appendChild(painel);
    trocarTarefa(estadoAtual.tarefa);
    return painel;
  }

  function trocarTarefa(chave) {
    if (!TAREFAS[chave]) return;
    estadoAtual.tarefa = chave;
    if (!painel) return;
    Object.keys(refs.abas).forEach(function (k) {
      refs.abas[k].setAttribute("aria-pressed", k === chave ? "true" : "false");
      refs.abas[k].classList.toggle("ia-aba-ativa", k === chave);
    });
    refs.rotulo.textContent = TAREFAS[chave].campo;
    refs.campo.placeholder = TAREFAS[chave].exemplo;
    refs.gerar.textContent = TAREFAS[chave].botao;
  }

  function mostrar(texto, status) {
    refs.resultado.textContent = texto;
    refs.resultado.hidden = false;
    refs.acoes.hidden = false;
    refs.status.textContent = status;
  }

  function mostrarLocal(motivo) {
    estadoAtual.modo = "local";
    mostrar(modeloLocal(estadoAtual.tarefa, refs.campo.value.trim(), variacao), motivo);
  }

  function pedir(outraVersao) {
    if (gerando) return;
    var texto = refs.campo.value.trim();
    if (!texto) {
      refs.status.textContent = "Escreva alguma coisinha primeiro 💛";
      refs.campo.focus();
      return;
    }
    variacao = outraVersao ? variacao + 1 : 0;
    gerando = true;
    refs.gerar.disabled = true;
    refs.status.textContent = "O Cupido está pensando… 💘";

    var tokenPromise;
    try {
      tokenPromise =
        window.GaleriaSync && window.GaleriaSync.getIdToken
          ? window.GaleriaSync.getIdToken()
          : Promise.reject(new Error("sem login"));
    } catch (e) {
      tokenPromise = Promise.reject(e);
    }

    tokenPromise
      .then(function (token) {
        return fetch("/api/ia", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
          body: JSON.stringify({ tarefa: estadoAtual.tarefa, texto: texto }),
        });
      })
      .then(function (resposta) {
        return resposta
          .json()
          .catch(function () {
            return {};
          })
          .then(function (dados) {
            return { status: resposta.status, dados: dados };
          });
      })
      .then(function (r) {
        estadoAtual.ultimoErro = "";
        if (r.status === 200 && r.dados.fallback) {
          mostrarLocal("IA ainda não ativada — usando modelos da casa 🌻 (nada saiu do aparelho)");
        } else if (r.status === 200 && typeof r.dados.texto === "string" && r.dados.texto.trim()) {
          estadoAtual.modo = "ia";
          mostrar(r.dados.texto.trim(), "Prontinho 💘 Confira antes de enviar — quem ama é você, não a IA.");
        } else if (r.status === 401) {
          estadoAtual.ultimoErro = "401";
          refs.status.textContent = "Sua sessão expirou. Entre de novo para usar o Cupido IA 🔐";
        } else if (r.status === 403) {
          estadoAtual.ultimoErro = "403";
          refs.status.textContent = "Este login não é do casal, então o Cupido não responde por aqui 🔐";
        } else if (r.status === 429) {
          estadoAtual.ultimoErro = "429";
          mostrarLocal("Limite de pedidos de hoje atingido — usando modelos da casa 🌻");
        } else {
          estadoAtual.ultimoErro = String(r.status);
          mostrarLocal("A IA não respondeu agora — usando modelos da casa 🌻");
        }
      })
      .catch(function () {
        estadoAtual.ultimoErro = "rede";
        mostrarLocal("Sem conexão com a IA agora — usando modelos da casa 🌻 (nada saiu do aparelho)");
      })
      .then(function () {
        gerando = false;
        refs.gerar.disabled = false;
      });
  }

  function copiarResultado() {
    var texto = refs.resultado.textContent;
    if (!texto) return;
    function ok() {
      refs.status.textContent = "Copiado 💛";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(ok, function () {
        refs.status.textContent = "Não consegui copiar — segure o texto para selecionar.";
      });
    } else {
      refs.status.textContent = "Segure o texto para selecionar e copiar.";
    }
  }

  function usarNoChat() {
    var texto = refs.resultado.textContent.trim();
    var chat = document.getElementById("chatInput");
    if (!texto || !chat) {
      refs.status.textContent = "Abra o chat do casal para usar este texto 💬";
      return;
    }
    chat.value = texto.slice(0, 1000);
    chat.dispatchEvent(new Event("input", { bubbles: true }));
    fecharPainel();
    chat.focus();
  }

  function abrir(tarefa) {
    construir();
    if (tarefa && TAREFAS[tarefa]) trocarTarefa(tarefa);
    focoAnterior = document.activeElement;
    painel.hidden = false;
    estadoAtual.aberto = true;
    refs.campo.focus();
  }

  function fecharPainel() {
    if (!painel) return;
    painel.hidden = true;
    estadoAtual.aberto = false;
    if (focoAnterior && focoAnterior.focus && document.contains(focoAnterior)) focoAnterior.focus();
  }

  /* ---------- botões discretos (chat + configurações) ---------- */
  function injetarBotoes() {
    var form = document.getElementById("chatForm");
    if (form && !document.getElementById("iaChatBtn")) {
      var b = el("button", "ia-chat-btn", "💘");
      b.type = "button";
      b.id = "iaChatBtn";
      b.setAttribute("aria-label", "Abrir Cupido IA: legenda, poesia e ideias românticas");
      b.title = "Cupido IA";
      b.addEventListener("click", function () {
        abrir("legenda");
      });
      var mic = document.getElementById("chatMicBtn");
      if (mic && mic.parentNode === form) form.insertBefore(b, mic);
      else form.appendChild(b);
    }
    var poesia = document.querySelector('[data-cfg="poesia"]');
    if (poesia && poesia.parentNode && !document.getElementById("iaCfgBtn")) {
      var linha = el("button", "cfg-row ia-cfg-btn");
      linha.type = "button";
      linha.id = "iaCfgBtn";
      linha.setAttribute("data-search", "cupido ia legenda poesia mensagem romantica");
      var ico = el("span", "cfg-ico", "💘");
      ico.setAttribute("aria-hidden", "true");
      var rot = el("span", "cfg-label", "Cupido IA");
      rot.appendChild(el("small", "", "legenda, poesia e ideias românticas"));
      var chev = el("span", "cfg-chev", "›");
      chev.setAttribute("aria-hidden", "true");
      linha.appendChild(ico);
      linha.appendChild(rot);
      linha.appendChild(chev);
      linha.addEventListener("click", function () {
        abrir("poesia");
      });
      poesia.parentNode.insertBefore(linha, poesia.nextSibling);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injetarBotoes);
  } else {
    injetarBotoes();
  }

  window.GaleriaIA = {
    abrir: abrir,
    estado: function () {
      return {
        aberto: estadoAtual.aberto,
        tarefa: estadoAtual.tarefa,
        modo: estadoAtual.modo,
        ultimoErro: estadoAtual.ultimoErro,
      };
    },
  };
})();
