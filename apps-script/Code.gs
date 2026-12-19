/**
 * Galeria Vitor & Lenara 🌻 — aviso por e-mail (Google Apps Script, grátis)
 *
 * O app chama este Web App quando um dos dois publica foto/texto/story,
 * manda mensagem no chat, curte ou comenta. O script:
 *  - valida o token de login do Firebase (só o casal entra);
 *  - manda e-mail SOMENTE para a outra pessoa do casal (endereço fixo);
 *  - não recebe nem envia conteúdo da galeria (só o tipo do aviso);
 *  - anti-spam: no máximo 1 e-mail a cada 30 minutos por remetente.
 *
 * Como publicar (uma vez, na conta Google do Vitor):
 *  1. script.google.com → Novo projeto → cole este arquivo.
 *  2. Implantar → Nova implantação → App da Web.
 *     Executar como: Eu · Quem tem acesso: Qualquer pessoa.
 *  3. Copie a URL do Web App e cole em firebase-config.js,
 *     no campo notifyEmailUrl. Pronto — sem senha em lugar nenhum.
 */

// Chave pública do app web Firebase (a mesma do firebase-config.js;
// é pública por design, a segurança vem da validação do token abaixo).
var FIREBASE_API_KEY = 'AIzaSyBZzlUz4TMRo4K28eYBZ4VdBNZovK8fD78';
var APP_URL = 'https://vferreiras.github.io/galeria-lenara/app/';

// Casal fixo: e-mail autorizado -> nome. Ninguém fora daqui recebe nada.
var CASAL = {
  'vitorhugoferreirasilva820@gmail.com': 'Vitor',
  'santoslenara71@gmail.com': 'Lenara'
};

var AVISOS = {
  photo: 'publicou uma foto nova',
  text: 'publicou um texto novo',
  story: 'postou um story novo',
  chat: 'mandou uma mensagem no chat',
  like: 'curtiu uma publicação',
  comment: 'comentou numa publicação'
};

var ANTI_SPAM_MS = 30 * 60 * 1000; // 30 minutos

function doGet() {
  return json_({ ok: true, servico: 'galeria-lenara-avisos' });
}

function doPost(e) {
  try {
    var dados = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var tipo = String(dados.type || '');
    if (!AVISOS[tipo]) return json_({ ok: false, erro: 'tipo-invalido' });

    var remetente = validarToken_(String(dados.idToken || ''));
    if (!remetente) return json_({ ok: false, erro: 'nao-autorizado' });

    var destinatario = outroDoCasal_(remetente);
    if (!destinatario) return json_({ ok: false, erro: 'sem-destinatario' });

    // Anti-spam com trava, para chamadas simultâneas não duplicarem.
    var lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      var props = PropertiesService.getScriptProperties();
      var chave = 'ultimo-' + remetente;
      var ultimo = Number(props.getProperty(chave) || 0);
      if (Date.now() - ultimo < ANTI_SPAM_MS) {
        return json_({ ok: true, enviado: false, motivo: 'anti-spam-30min' });
      }
      if (MailApp.getRemainingDailyQuota() <= 0) {
        return json_({ ok: true, enviado: false, motivo: 'cota-diaria' });
      }
      var nome = CASAL[remetente];
      MailApp.sendEmail({
        to: destinatario,
        subject: '🌻 ' + nome + ' ' + AVISOS[tipo] + ' na galeria de vocês',
        body:
          'Oi! 🌻\n\n' +
          nome + ' ' + AVISOS[tipo] + ' na Galeria Vitor & Lenara.\n\n' +
          'Abra para ver: ' + APP_URL + '\n\n' +
          '(Aviso automático da galeria só de vocês dois. ' +
          'No máximo um e-mail a cada 30 minutos.)'
      });
      props.setProperty(chave, String(Date.now()));
      return json_({ ok: true, enviado: true });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, erro: 'interno' });
  }
}

/** Valida o ID token no Firebase Auth e devolve o e-mail do casal, ou null. */
function validarToken_(idToken) {
  if (!idToken) return null;
  var resp = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_API_KEY,
    {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ idToken: idToken }),
      muteHttpExceptions: true
    }
  );
  if (resp.getResponseCode() !== 200) return null;
  var corpo = JSON.parse(resp.getContentText() || '{}');
  var usuario = corpo.users && corpo.users[0];
  if (!usuario || usuario.emailVerified !== true) return null;
  var email = String(usuario.email || '').trim().toLowerCase();
  return CASAL[email] ? email : null;
}

function outroDoCasal_(email) {
  var emails = Object.keys(CASAL);
  for (var i = 0; i < emails.length; i++) {
    if (emails[i] !== email) return emails[i];
  }
  return null;
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- Poesias 365 dias para Lenara ----------------
 * Todo dia de manhã (05:00, America/Cuiaba) uma poesia diferente,
 * de 19/12/2026 a 18/12/2027, dedicada pelo Vitor, URGENTE/alta
 * prioridade, para santoslenara71@gmail.com (endereço fixo).
 * Fonte única das 365 poesias: poesias.json no repositório público
 * (a mesma que o site usa). Sem duplicar: trava + registro da
 * última data enviada nas propriedades do script.
 *
 * ATIVAÇÃO (uma vez, na conta do Vitor, sem senha nova):
 *  1. Cole este arquivo atualizado no projeto "Notificações
 *     Galeria Lenara" e implante uma NOVA VERSÃO do Web App.
 *  2. Rode a função instalarAgendamentoPoesias uma vez e autorize.
 *  3. (Opcional) Rode enviarPoesiaTesteParaVitor para conferir.
 */
var POESIAS_URL = 'https://raw.githubusercontent.com/VferreiraS/galeria-lenara/main/poesias.json';
var POESIA_PARA = 'santoslenara71@gmail.com';
var POESIA_INICIO = '2026-12-19';
var POESIA_TOTAL = 365;

function instalarAgendamentoPoesias() {
  removerAgendamentoPoesias_();
  ScriptApp.newTrigger('poesiaDiaria')
    .timeBased()
    .atHour(5)
    .nearMinute(0)
    .everyDays(1)
    .inTimezone('America/Cuiaba')
    .create();
  return 'Agendamento criado: poesiaDiaria todo dia 05:00 America/Cuiaba.';
}

function removerAgendamentoPoesias_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'poesiaDiaria') ScriptApp.deleteTrigger(t);
  });
}

function dataCuiaba_() {
  return Utilities.formatDate(new Date(), 'America/Cuiaba', 'yyyy-MM-dd');
}

function indicePoesia_(dataStr) {
  var inicio = new Date(POESIA_INICIO + 'T12:00:00Z').getTime();
  var hoje = new Date(dataStr + 'T12:00:00Z').getTime();
  return Math.round((hoje - inicio) / 86400000);
}

function buscarPoesias_() {
  var resp = UrlFetchApp.fetch(POESIAS_URL, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) throw new Error('poesias.json HTTP ' + resp.getResponseCode());
  var dados = JSON.parse(resp.getContentText());
  if (!dados.poesias || dados.poesias.length !== POESIA_TOTAL) throw new Error('poesias.json incompleto');
  return dados;
}

function enviarPoesia_(poesia, para) {
  MailApp.sendEmail({
    to: para,
    subject: '🚨🌻 Poesia do dia ' + poesia.dia + ' de 365 para Lenara — ' + poesia.titulo,
    body:
      'Bom dia, Lenara! 🌻\n\n' +
      'Poesia do dia ' + poesia.dia + ' de 365 — ' + poesia.titulo + '\n\n' +
      poesia.texto + '\n\n' +
      '— Vitor, para Lenara 💛\n\n' +
      'Ela também está na nossa galeria: ' + APP_URL + '\n' +
      '(Uma poesia nova toda manhã, durante 365 dias.)',
    headers: {
      'X-Priority': '1',
      'Importance': 'high',
      'X-MSMail-Priority': 'High'
    }
  });
}

/** Disparada pelo agendamento diário. Idempotente por data. */
function poesiaDiaria() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var hoje = dataCuiaba_();
    var indice = indicePoesia_(hoje);
    if (indice < 0) return 'Ainda não começou (início ' + POESIA_INICIO + ').';
    var props = PropertiesService.getScriptProperties();
    if (indice >= POESIA_TOTAL) {
      removerAgendamentoPoesias_();
      props.setProperty('poesia-progresso', JSON.stringify({ concluido: true, ultimaData: hoje }));
      return '365 dias concluídos; agendamento removido.';
    }
    if (props.getProperty('poesia-ultima-data') === hoje) {
      return 'Poesia de hoje já enviada; sem duplicar.';
    }
    if (MailApp.getRemainingDailyQuota() <= 0) return 'Sem cota de e-mail hoje.';
    var poesia = buscarPoesias_().poesias[indice];
    enviarPoesia_(poesia, POESIA_PARA);
    var enviadas = Number(props.getProperty('poesia-enviadas') || 0) + 1;
    props.setProperty('poesia-ultima-data', hoje);
    props.setProperty('poesia-enviadas', String(enviadas));
    props.setProperty('poesia-progresso', JSON.stringify({
      ultimaData: hoje, dia: poesia.dia, total: POESIA_TOTAL, enviadas: enviadas
    }));
    return 'Poesia dia ' + poesia.dia + ' enviada para ' + POESIA_PARA + '.';
  } finally {
    lock.releaseLock();
  }
}

/** Teste sem gastar o dia: manda a poesia de hoje (ou a 1ª) só para o Vitor. */
function enviarPoesiaTesteParaVitor() {
  var indice = Math.max(0, Math.min(POESIA_TOTAL - 1, indicePoesia_(dataCuiaba_())));
  var poesia = buscarPoesias_().poesias[indice];
  enviarPoesia_(poesia, 'vitorhugoferreirasilva820@gmail.com');
  return 'Teste da poesia dia ' + poesia.dia + ' enviado ao Vitor.';
}
