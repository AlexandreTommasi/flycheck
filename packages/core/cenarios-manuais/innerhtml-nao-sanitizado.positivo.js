// CENÁRIO POSITIVO: innerHTML com valor dinâmico (risco de XSS)
// Esperado: 1+ achados com categoria "innerhtml-nao-sanitizado"

function renderizarMensagem(mensagemUsuario) {
  const container = document.getElementById("mensagens");
  // innerHTML com variável externa — vulnerável a XSS
  container.innerHTML = "<div class='msg'>" + mensagemUsuario + "</div>";
}

function atualizarPerfil(nomeUsuario, bioUsuario) {
  const perfil = document.querySelector(".perfil");
  // Outro padrão: concatenação em template literal com innerHTML
  perfil.innerHTML = `<h2>${nomeUsuario}</h2><p>${bioUsuario}</p>`;
}

module.exports = { renderizarMensagem, atualizarPerfil };
