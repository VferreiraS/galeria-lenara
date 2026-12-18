// ============================================================
// CONFIGURAÇÃO DO FIREBASE — cole aqui os dados do SEU projeto
// ------------------------------------------------------------
// 1. Crie um projeto grátis em https://console.firebase.google.com
// 2. Adicione um app da Web (ícone </>) e copie o objeto firebaseConfig
// 3. Cole os valores abaixo, substituindo os textos "COLE_AQUI..."
// 4. Em "allowedEmails", coloque o e-mail do Vitor e o da Lenara
//    (são os únicos que poderão entrar e publicar)
//
// Enquanto estiver com "COLE_AQUI", o site funciona em MODO LOCAL:
// tudo fica salvo só neste aparelho (IndexedDB), conta só local.
// Ao configurar: ative Authentication (E-mail/senha E Google) e
// adicione vferreiras.github.io em Authorized domains.
// Nenhuma credencial real está neste arquivo.
// ============================================================

window.GALERIA_FIREBASE_CONFIG = {
  apiKey: "COLE_AQUI_A_API_KEY",
  authDomain: "COLE_AQUI.firebaseapp.com",
  projectId: "COLE_AQUI_O_PROJECT_ID",
  storageBucket: "COLE_AQUI.firebasestorage.app",
  messagingSenderId: "COLE_AQUI_O_SENDER_ID",
  appId: "COLE_AQUI_O_APP_ID",
};

// Só estes dois e-mails podem entrar e publicar (contas com e-mail+senha ou Google).
window.GALERIA_ALLOWED_EMAILS = [
  "email-do-vitor@exemplo.com",
  "email-da-lenara@exemplo.com",
];
