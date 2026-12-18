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
// as fotos ficam salvas só neste aparelho (IndexedDB), sem login.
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

// Só estes dois e-mails podem entrar e publicar (login com Google).
window.GALERIA_ALLOWED_EMAILS = [
  "email-do-vitor@exemplo.com",
  "email-da-lenara@exemplo.com",
];
