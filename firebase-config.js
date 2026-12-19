/* Configuração do Firebase da Galeria Lenara.
   COLE AQUI a configuração do app Web criado no console do Firebase
   (projeto separado "galeria-lenara", NÃO o do StoK).
   Enquanto estiver com COLE_AQUI, o site funciona 100% local,
   sem erro, e avisa que a sincronização aguarda configuração.
   Esta configuração web é pública por design; a segurança vem das
   regras (firestore.rules / storage.rules) só do casal. */
window.GALERIA_FIREBASE = {
  apiKey: "COLE_AQUI_A_API_KEY",
  authDomain: "COLE_AQUI.firebaseapp.com",
  projectId: "COLE_AQUI_O_PROJECT_ID",
  storageBucket: "COLE_AQUI.firebasestorage.app",
  messagingSenderId: "COLE_AQUI",
  appId: "COLE_AQUI_O_APP_ID",
  /* E-mails Google do casal autorizados a sincronizar.
     Troque pelos e-mails reais e use os MESMOS nas regras. */
  coupleEmails: [
    "EMAIL_DO_VITOR@exemplo.com",
    "EMAIL_DA_LENARA@exemplo.com"
  ]
};
