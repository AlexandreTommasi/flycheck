// CENÁRIO NEGATIVO: textContent em vez de innerHTML
// Esperado: 0 achados

function renderizarMensagem(mensagemUsuario) {
  const container = document.getElementById("mensagens");
  const div = document.createElement("div");
  div.className = "msg";
  // textContent escapa HTML automaticamente — seguro contra XSS
  div.textContent = mensagemUsuario;
  container.appendChild(div);
}

function atualizarPerfil(nomeUsuario, bioUsuario) {
  const h2 = document.querySelector(".perfil h2");
  const p = document.querySelector(".perfil p");
  h2.textContent = nomeUsuario;
  p.textContent = bioUsuario;
}

module.exports = { renderizarMensagem, atualizarPerfil };
