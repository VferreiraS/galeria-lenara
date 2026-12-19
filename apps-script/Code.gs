/**
 * Galeria Vitor & Lenara 🌻 — aviso por e-mail (Google Apps Script, grátis)
 *
 * O app chama este Web App quando um dos dois publica foto/texto/story,
 * manda mensagem no chat, curte ou comenta. O script:
 *  - valida o token de login do Firebase (só o casal entra);
 *  - manda e-mail SOMENTE para a outra pessoa do casal (endereço fixo);
 *  - não recebe nem envia conteúdo da galeria (só o tipo do aviso);
 *  - anti-spam: no máximo 1 e-mail a cada 30 minutos por remetente.
 *  - backup a cada login (type:'backup'): anexo JSON (teto 8 MB) só
 *    para os dois e-mails fixos, máx. 1/hora/pessoa, hash sem mudança não reenvia.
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
var BACKUP_MAX_BYTES = 8 * 1024 * 1024; // teto do anexo JSON (cliente e servidor)
var BACKUP_MIN_MS = 60 * 60 * 1000; // anti-spam backup: no máximo 1/hora por pessoa
var BACKUP_MAX_ITENS = 5000;

function doGet() {
  return json_({ ok: true, servico: 'galeria-lenara-avisos' });
}

function doPost(e) {
  try {
    var bruto = (e && e.postData && e.postData.contents) || '{}';
    if (bruto.length > BACKUP_MAX_BYTES + 65536) return json_({ ok: false, erro: 'grande-demais' });
    var dados = JSON.parse(bruto);
    var tipo = String(dados.type || '');
    if (tipo !== 'backup' && !AVISOS[tipo]) return json_({ ok: false, erro: 'tipo-invalido' });

    var remetente = validarToken_(String(dados.idToken || ''));
    if (!remetente) return json_({ ok: false, erro: 'nao-autorizado' });
    if (tipo === 'backup') return backupEmail_(remetente, String(dados.backup || ''));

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


/**
 * Backup automático a cada login: anexo JSON enviado SOMENTE aos dois
 * e-mails fixos do casal (destinatários nunca vêm do cliente). O corpo
 * não traz conteúdo da galeria — só contagem/tamanho. Anti-spam: trava,
 * no máximo 1/hora por pessoa e conteúdo idêntico (hash) não reenvia.
 */
function backupEmail_(remetente, backupJson) {
  if (!backupJson || backupJson.length > BACKUP_MAX_BYTES) {
    return json_({ ok: false, erro: 'backup-grande-demais' });
  }
  var payload;
  try { payload = JSON.parse(backupJson); } catch (e) { return json_({ ok: false, erro: 'backup-invalido' }); }
  if (!payload || payload.app !== 'galeria-lenara' || !Array.isArray(payload.items) ||
      payload.items.length > BACKUP_MAX_ITENS) {
    return json_({ ok: false, erro: 'backup-invalido' });
  }
  for (var i = 0; i < payload.items.length; i++) {
    if (!payload.items[i] || typeof payload.items[i].id !== 'string') {
      return json_({ ok: false, erro: 'backup-invalido' });
    }
  }
  var hash = Utilities.base64Encode(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, backupJson, Utilities.Charset.UTF_8));
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var agora = Date.now();
    var ultimo = Number(props.getProperty('backup-ultimo-' + remetente) || 0);
    if (agora - ultimo < BACKUP_MIN_MS) return json_({ ok: true, enviado: false, motivo: 'anti-spam-1h' });
    if (props.getProperty('backup-hash') === hash) return json_({ ok: true, enviado: false, motivo: 'sem-mudanca' });
    if (MailApp.getRemainingDailyQuota() < 2) return json_({ ok: true, enviado: false, motivo: 'cota-diaria' });
    var data = Utilities.formatDate(new Date(), 'America/Cuiaba', 'yyyy-MM-dd-HHmm');
    var nomeArquivo = 'galeria-lenara-backup-' + data + '.json';
    var anexo = Utilities.newBlob(backupJson, 'application/json', nomeArquivo);
    var mb = (backupJson.length / (1024 * 1024)).toFixed(2).replace('.', ',');
    MailApp.sendEmail({
      to: Object.keys(CASAL).join(','),
      subject: '🌻 Backup automático da Galeria Vitor & Lenara — ' + data,
      body:
        'Oi! 🌻\n\n' +
        'Backup automático gerado no login de ' + CASAL[remetente] + '.\n' +
        'Itens no anexo: ' + payload.items.length + ' · tamanho: ' + mb + ' MB' +
        (payload.reduzido ? ' (versão reduzida para caber no e-mail)' : '') + '.\n\n' +
        'Guarde este e-mail: o anexo JSON é a cópia de segurança da galeria ' +
        'e pode ser importado no app (Configurações → Central de Contas → Importar cópia).\n' +
        'Ele foi enviado somente para vocês dois.\n\n' + APP_URL,
      attachments: [anexo]
    });
    props.setProperty('backup-ultimo-' + remetente, String(agora));
    props.setProperty('backup-hash', hash);
    return json_({ ok: true, enviado: true, itens: payload.items.length });
  } finally {
    lock.releaseLock();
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
 * Todo dia de manhã (06:20, America/Cuiaba) uma poesia diferente,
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
    .atHour(6)
    .nearMinute(20)
    .everyDays(1)
    .inTimezone('America/Cuiaba')
    .create();
  return 'Agendamento criado: poesiaDiaria todo dia 06:20 America/Cuiaba.';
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

function escaparHtml_(t) {
  return String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
function artePoesia_(dados, indice) {
  var artes = (dados && dados.artes) || [];
  if (!artes.length) return { titulo: 'Girassóis', url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9d/Vincent_van_Gogh_-_Sunflowers_-_VGM_F458.jpg/500px-Vincent_van_Gogh_-_Sunflowers_-_VGM_F458.jpg', credito: 'Girassóis, Vincent van Gogh (domínio público, via Wikimedia Commons)' };
  var i = ((indice % artes.length) + artes.length) % artes.length;
  return artes[i];
}
function htmlAcrostico_(poesia) {
  if (!poesia.acrostico) return '';
  var linhas = String(poesia.acrostico).split('\n').map(function (linha) {
    return '<p style="font-family:Georgia,serif;font-size:18px;line-height:1.65;color:#26355c;margin:0;"><strong style="color:#b07d10;font-size:21px;">' +
      escaparHtml_(linha.charAt(0)) + '</strong>' + escaparHtml_(linha.slice(1)) + '</p>';
  }).join('');
  return '<div style="margin:22px 0 4px;padding:16px 18px;border:2px solid #f5b921;border-radius:18px;background:#fff3cf;">' +
    '<p style="font-family:Georgia,serif;font-weight:bold;letter-spacing:3px;text-align:center;color:#b07d10;margin:0 0 10px;">🌻 L · E · N · A · R · A 🌻</p>' + linhas + '</div>';
}
function htmlPoesia_(poesia, arte, saudacao) {
  var tpl = "<!doctype html>
<html lang=\"pt-BR\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">
<title>{{TITULO}}</title></head>
<body style=\"margin:0;padding:0;background:#14264c;\">
<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#14264c;background-image:linear-gradient(180deg,#14264c 0%,#2e5aa8 55%,#14264c 100%);\">
<tr><td align=\"center\" style=\"padding:28px 14px 36px;\">
<table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;max-width:600px;border-radius:28px;overflow:hidden;background:#fff8e6;box-shadow:0 18px 50px rgba(0,0,0,.45);border:3px solid #f5b921;\">
<tr><td style=\"padding:0;\"><img src=\"{{ARTE_URL}}\" alt=\"{{ARTE_TITULO}}, de Vincent van Gogh\" width=\"600\" style=\"display:block;width:100%;height:auto;\"></td></tr>
<tr><td align=\"center\" style=\"padding:26px 30px 6px;background:#fff8e6;\">
<div style=\"font-family:'Segoe Script','Brush Script MT',cursive;font-size:34px;color:#2e5aa8;\">V &amp; L</div>
<div style=\"font-family:Georgia,'Times New Roman',serif;font-size:15px;letter-spacing:3px;text-transform:uppercase;color:#b07d10;margin-top:6px;\">🌻 Para Lenara 🌻</div>
<h1 style=\"font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.25;color:#14264c;margin:14px 0 4px;\">{{TITULO}}</h1>
<div style=\"font-size:20px;color:#f5b921;letter-spacing:8px;\">✦ ✦ ✦</div>
</td></tr>
<tr><td style=\"padding:14px 38px 8px;background:#fff8e6;\">
<p style=\"font-family:Georgia,'Times New Roman',serif;font-size:19px;color:#3d2c00;margin:0 0 16px;\">{{SAUDACAO}}, Lenara! 🌻</p>
<p style=\"font-family:Georgia,'Times New Roman',serif;font-size:21px;line-height:1.75;color:#26355c;margin:0;white-space:pre-wrap;\">{{TEXTO}}</p>
{{ACROSTICO}}
<p style=\"font-family:'Segoe Script','Brush Script MT',cursive;font-size:26px;color:#b07d10;margin:26px 0 4px;\">— Vitor, para Lenara 💛</p>
</td></tr>
<tr><td align=\"center\" style=\"padding:18px 30px 30px;background:#fff8e6;\">
<a href=\"https://vferreiras.github.io/galeria-lenara/app/\" style=\"display:inline-block;background:#f5b921;color:#14264c;font-family:Georgia,serif;font-weight:bold;font-size:17px;text-decoration:none;padding:14px 28px;border-radius:999px;border:2px solid #14264c;\">🌻 Abrir nossa galeria</a>
<p style=\"font-family:Georgia,serif;font-size:12px;color:#7a6a45;margin:18px 0 0;\">{{ARTE_CREDITO}}</p>
</td></tr>
</table>
<p style=\"font-family:Georgia,serif;font-size:13px;color:#ffe9a8;margin:18px 0 0;\">Feito com carinho por Vitor e Lenara · Inspirado em Van Gogh 🌻</p>
</td></tr></table>
</body></html>
";
  arte = arte || artePoesia_(null, 0);
  return tpl.split('{{SAUDACAO}}').join(escaparHtml_(saudacao || 'Bom dia'))
            .split('{{TITULO}}').join(escaparHtml_(poesia.titulo))
            .split('{{TEXTO}}').join(escaparHtml_(poesia.texto))
            .split('{{ARTE_URL}}').join(arte.url)
            .split('{{ARTE_TITULO}}').join(escaparHtml_(arte.titulo))
            .split('{{ARTE_CREDITO}}').join(escaparHtml_(arte.credito))
            .split('{{ACROSTICO}}').join(htmlAcrostico_(poesia));
}
function enviarPoesia_(poesia, para, arte, saudacao) {
  MailApp.sendEmail({
    to: para,
    subject: '🌻 Para Lenara — ' + poesia.titulo,
    body:
      (saudacao || 'Bom dia') + ', Lenara! 🌻

' +
      poesia.titulo + '

' +
      poesia.texto + '

' +
      '— Vitor, para Lenara 💛

' +
      'Ela também está na nossa galeria: ' + APP_URL +
      (arte ? '

🎨 ' + arte.credito : ''),
    htmlBody: htmlPoesia_(poesia, arte, saudacao),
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
    var dados = buscarPoesias_();
    var poesia = dados.poesias[indice];
    enviarPoesia_(poesia, POESIA_PARA, artePoesia_(dados, indice), 'Bom dia');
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
  var dados = buscarPoesias_();
  var poesia = dados.poesias[indice];
  enviarPoesia_(poesia, 'vitorhugoferreirasilva820@gmail.com', artePoesia_(dados, indice), 'Bom dia');
  return 'Teste da poesia dia ' + poesia.dia + ' enviado ao Vitor.';
}
