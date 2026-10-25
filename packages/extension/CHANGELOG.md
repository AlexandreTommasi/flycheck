# Changelog

## [0.0.1] — não publicado

Primeira versão empacotável, para testes internos.

- Pipeline completo dos três agentes: Triagem (determinística), Análise
  Contextual e Feedback Educativo
- Chave de API configurável na extensão, guardada na `SecretStorage` do VSCode
  (comandos "Configurar chave" e "Remover chave")
- Indicadores visuais: blocos destacados, ícone na margem, balão de fala,
  badge no Explorer e integração com o painel Problems
- Barra lateral com os achados agrupados por arquivo
- Filtro que descarta conselho genérico e mantém só falhas concretas
- Registro de execuções e erros em `logs/` com medição de tokens e custo
