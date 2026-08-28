# FlyCheck

Extensão VSCode que analisa código gerado com apoio de IA e devolve feedback
educativo através de um personagem: uma mosca que pousa nos trechos
problemáticos do código, guiando o aprendizado de quem ainda não tem domínio
técnico.

Projeto desenvolvido como Trabalho de Conclusão de Curso (Engenharia de
Software, INATEL).

## Estrutura do projeto

- `packages/core` — lógica de análise: pipeline de agentes (triagem, análise
  contextual, feedback educativo) e integração com provedores de IA (BYOK).
- `packages/extension` — a extensão VSCode em si: sidebar, badges nos
  arquivos, decorations e o painel de explicação.
- `docs/` — especificação completa do projeto (`flycheck-spec.md`) e roadmap.

## Como rodar localmente

```bash
npm install
npm run build
```

Abra a pasta `packages/extension` no VSCode e pressione F5 para rodar a
extensão em modo de desenvolvimento.

## Documentação

Veja o design completo em [`docs/flycheck-spec.md`](docs/flycheck-spec.md).
