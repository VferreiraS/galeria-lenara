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
  /* E-mails Google do casal autorizados a sincronizar (os mesmos de
     firestore.rules). Falta só publicar as regras no console: até lá o
     Firestore (modo produção) nega leitura/escrita. */
  coupleEmails: [
    "vitorhugoferreirasilva820@gmail.com",
    "santoslenara71@gmail.com"
  ]
};
