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
  /* E-mails do casal autorizados (os mesmos das regras publicadas).
     Coleções do código: photos e chat (liberadas nas regras).
     coupleEmails FICA por necessidade, não por descuido: coupleOk()
     em firebase-sync.js compara o e-mail logado com esta lista em
     texto puro — tirar/ofuscar aqui sem mudar coupleOk tranca os
     dois fora do app. E não adiantaria sozinho: os mesmos e-mails
     já estão em firestore.rules e apps-script/Code.gs.
     Eles NÃO são a trava de segurança: quem barra terceiros são as
     regras do Firestore + Firebase Auth; esta lista é só o portão
     de tela do cliente. Para um dia sair do código público, precisa
     mudar junto coupleOk (confiar nas regras/claim) e todos os
     arquivos acima, numa versão só — decisão do Vitor.
     apiKey e demais campos são identificadores públicos do app web
     Firebase (normais no cliente); removê-los quebraria o login. */
  /* Notificação por e-mail ligada: URL pública do Web App do
     Apps Script (apps-script/Code.gs). Sem senha; o script valida
     o token do Firebase e só avisa a outra pessoa do casal. */
  notifyEmailUrl: "https://script.google.com/macros/s/AKfycbxWUxKd-qykA62WpZXL62bVcif8KM87sp6FD5mEnyXd2-P_ildeI0u3JCiOThenkc-v/exec",
  coupleEmails: [
    "vitorhugoferreirasilva820@gmail.com",
    "santoslenara71@gmail.com"
  ]
};
