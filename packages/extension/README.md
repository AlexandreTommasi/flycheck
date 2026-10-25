# FlyCheck

Analisa código JavaScript/TypeScript gerado com apoio de IA e devolve feedback
educativo através de um personagem: uma mosca que pousa nos trechos
problemáticos do código.

Pensado para quem ainda não tem domínio técnico — estudantes iniciantes e
criadores de MVP sem formação em programação ("vibe coding"). Em vez de só
apontar o erro, o FlyCheck explica o que está errado, por que importa e faz
uma pergunta para você pensar antes de ver a correção.

## Como usar

1. Abra a pasta do projeto que você quer analisar.
2. Configure sua chave de API: `Ctrl+Shift+P` → **FlyCheck: Configurar chave**.
   A chave fica no cofre de credenciais do sistema operacional, nunca no seu
   projeto. Se você pular este passo, a análise vai oferecer configurar.
3. `Ctrl+Shift+P` → **FlyCheck: Analisar código**.

Os achados aparecem como blocos destacados no editor, com a mosca na margem,
no painel Problems e na barra lateral do FlyCheck. Clique num achado para ver
a explicação didática.

## Comandos

| Comando | O que faz |
| ------- | --------- |
| FlyCheck: Analisar código | Roda a análise na pasta aberta |
| FlyCheck: Configurar chave | Salva sua chave de API no cofre do sistema |
| FlyCheck: Remover chave | Apaga a chave salva |
| FlyCheck: Limpar achados | Remove as marcações do editor |

## Chave de API (BYOK)

O FlyCheck usa seu próprio provedor de IA, então não há custo de operação para
quem desenvolve a extensão — e sua chave nunca sai da sua máquina. Hoje o
provedor suportado é a **Anthropic (Claude)**; OpenAI e Google estão previstos.

A análise chama a API e gera custo na sua conta. Uma execução típica num
projeto pequeno fica na casa de poucos centavos de dólar.

## Como funciona

Três agentes em sequência:

1. **Triagem** — determinística, sem IA. Varre o projeto procurando segredos
   expostos e padrões perigosos conhecidos (eval, SQL injection por
   concatenação, innerHTML não sanitizado, TLS desabilitado).
2. **Análise Contextual** — usa IA para encontrar problemas mais sutis que a
   análise estática não pega sozinha.
3. **Feedback Educativo** — transforma cada achado técnico numa explicação em
   linguagem simples, com uma pergunta socrática e uma sugestão de correção.

## Requisitos

- VSCode 1.85.0 ou superior
- Uma chave de API da Anthropic

## Projeto

Trabalho de Conclusão de Curso em Engenharia de Software — INATEL.
Código em [github.com/AlexandreTommasi/flycheck](https://github.com/AlexandreTommasi/flycheck).
