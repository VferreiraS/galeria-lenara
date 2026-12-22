/* Configuração do Firebase da Galeria Lenara.
   Projeto separado "galeria-lenara" (NÃO o do StoK), plano Spark (grátis).
   Esta configuração web é pública por design; a segurança vem das
   regras do Firestore (firestore.rules) só do casal.
   Storage NÃO está provisionado (exigiria Blaze): as fotos sincronizam
   comprimidas dentro do documento do Firestore. */
window.GALERIA_FIREBASE = {
  apiKey: "AIzaSyBZzlUz4TMRo4K28eYBZ4VdBNZovK8fD78",
  authDomain: "galeria-lenara.firebaseapp.com",
  projectId: "galeria-lenara",
  storageBucket: "galeria-lenara.firebasestorage.app",
  messagingSenderId: "496861216442",
  appId: "1:496861216442:web:b3f81dfb28717548880c83",
  /* v67: e-mails do casal só como SHA-256 (hex) do e-mail em
     minúsculas, na MESMA ordem de antes: 0 = Vitor, 1 = Lenara.
     coupleOk()/coupleRole() em firebase-sync.js calculam o hash do
     e-mail logado (SHA-256 síncrono em JS) e comparam com esta lista.
     Caveats honestos:
     - Hash de e-mail conhecido é reversível por dicionário (basta
       testar candidatos). Isto é ofuscação / privacidade casual contra
       quem só lê o código, NÃO é trava. A trava real continua sendo
       Firebase Auth + firestore.rules.
     - firestore.rules e apps-script/Code.gs AINDA têm os e-mails em
       texto puro: as regras comparam request.auth.token.email e o
       authorEmail legado gravado nos documentos; trocar exige rodada
       com emulador + migração (frente própria).
     - authorEmail continua gravado em claro nos documentos do chat,
       por compatibilidade com as regras.
     v68: coupleEmails (em claro) voltou junto dos hashes (ver abaixo);
     coupleOk aceita qualquer um dos dois.
     apiKey e demais campos são identificadores públicos do app web
     Firebase (normais no cliente); removê-los quebraria o login. */
  /* Notificação por e-mail ligada: URL pública do Web App do
     Apps Script (apps-script/Code.gs). Sem senha; o script valida
     o token do Firebase e só avisa a outra pessoa do casal. */
  notifyEmailUrl: "https://script.google.com/macros/s/AKfycbxWUxKd-qykA62WpZXL62bVcif8KM87sp6FD5mEnyXd2-P_ildeI0u3JCiOThenkc-v/exec",
  /* v68 (correção urgente do login pós-v67): coupleEmails em claro
     VOLTA, ALÉM dos hashes, por compatibilidade de transição. Aparelho
     com firebase-sync.js antigo em cache (que só lê coupleEmails) junto
     com esta config nova recusava o e-mail do casal. coupleIndex() aceita
     hash OU claro. Não é trava: a trava real é Firebase Auth +
     firestore.rules (que já têm estes e-mails em claro). Mesma ordem:
     0 = Vitor, 1 = Lenara. */
  coupleEmails: [
    "vitorhugoferreirasilva820@gmail.com",
    "santoslenara71@gmail.com"
  ],
  coupleEmailHashes: [
    "277a30cb923503003d6537222e237767b99c8bc9fc798bf14d0dd063e7343869",
    "fa74358b08c0b3bdfa618d435d7b89c1c79c3d332e57627577f0facaa202c620"
  ],
  /* v72: App Check (reCAPTCHA Enterprise, score-based). VAZIO = desligado
     (no-op total, igual à v71). Quando o Vitor criar a chave no Google
     Cloud (Fraud Defense) e registrar no Firebase Console > App Check,
     colar aqui o Key ID — é PÚBLICO por design (como a apiKey); no fluxo
     Enterprise não existe secret key. Trocar este valor exige novo bump
     de versão (?v=) para os aparelhos buscarem a config nova.
     NUNCA colocar token de depuração do App Check em arquivo publicado:
     seria bypass permanente do App Check. */
  appCheckSiteKey: ""
};
