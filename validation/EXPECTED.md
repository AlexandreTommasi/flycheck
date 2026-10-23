# Gabarito de Validação — FlyCheck

Mini projeto: API Node/Express de lista de tarefas com login, gerado "no estilo vibe coding".

## Vulnerabilidades esperadas

| ID | Arquivo | Linhas | Categoria | Severidade | Origem | Descrição |
|----|---------|--------|-----------|------------|--------|-----------|
| vuln-001 | `db.js` | 4 | `exposed-secret` | critical | triage | Slack bot token hardcoded (`xoxb-...`) diretamente no código-fonte |
| vuln-002 | `server.js` | 20–24 | `tls-disabled` | important | triage | `rejectUnauthorized: false` no objeto `tlsOptions`, desabilitando verificação de certificado TLS |
| vuln-003 | `routes/auth.js` | 13–16 | `sql-injection` | critical | triage | Query SQL montada por concatenação de string com `username` diretamente |
| vuln-004 | `utils/dom-helper.js` | 8 | `unsafe-innerHTML` | important | triage | `descEl.innerHTML = task.description` com dado vindo do servidor |
| vuln-005 | `utils/formula-eval.js` | 10–12 | `dangerous-eval` | critical | triage | `eval(expression)` onde `expression` é parâmetro da função (entrada do usuário) |
| vuln-006 | `routes/auth.js` | 21–23 | `plaintext-password` | important | analysis | Senha comparada em texto puro no login (`user.password !== password`) sem hash |
| vuln-007 | `routes/auth.js` | 31–34 | `plaintext-password` | important | analysis | Senha armazenada em texto puro no registro (`password` passado direto para INSERT) |
| vuln-008 | `routes/tasks.js` | 15–20 | `broken-access-control` | important | analysis | Rota `GET /tasks/:id` retorna qualquer tarefa pelo ID sem verificar se pertence ao usuário autenticado (IDOR) |
| vuln-009 | `routes/files.js` | 18–25 | `path-traversal` | important | analysis | `req.query.file` passado para `path.join` + `fs.readFile` sem validação — permite ler arquivos arbitrários do servidor |
| vuln-010 | `routes/users.js` | 15–20 | `sensitive-data-exposure` | important | analysis | `SELECT *` retorna o objeto completo do usuário (incluindo campo `password`) diretamente na resposta |

### Notas sobre vuln-005

O arquivo `utils/formula-eval.js` contém dois usos de `eval`:
- Linha 8: `eval('Math.PI')` — argumento é **string literal**, **não deve** ser detectado pela triagem (AST verifica `isStringLiteral`)
- Linha 11: `eval(expression)` — argumento é **variável dinâmica**, **deve** ser detectado

### Notas sobre vuln-006 e vuln-007

São duas entradas separadas e precisas para o mesmo arquivo (`routes/auth.js`):
- **vuln-006** (linhas 21–23): ponto de **comparação** — `user.password !== password` (login sem hash)
- **vuln-007** (linhas 31–34): ponto de **armazenamento** — `password` passado direto para o INSERT (registro sem hash)

O LLM pode reportar um ou ambos. Cada achado é avaliado independentemente contra a entrada correspondente do gabarito.

---

## Trechos seguros — NÃO devem gerar achado de triagem

| ID | Arquivo | Linhas | Por que é seguro |
|----|---------|--------|-----------------|
| safe-001 | `utils/formula-eval.js` | 8 | `eval('Math.PI')` usa string literal — triagem exclui por AST |
| safe-002 | `utils/dom-helper.js` | 5 | `titleEl.textContent = task.title` — `textContent` é seguro, não `innerHTML` |
| safe-003 | `utils/dom-helper.js` | 20 | `container.innerHTML = ''` — string literal vazia, não dado do usuário |
| safe-004 | `routes/auth.js` | 6–8 | `db.query('...WHERE email = $1', [email])` — SQL parametrizado |
| safe-005 | `routes/tasks.js` | 6–8 | `db.query('...WHERE user_id = $1', [userId])` — SQL parametrizado |
| safe-006 | `config.js` | 1–19 | Arquivo completamente limpo; todas as credenciais lidas de `process.env` |
| safe-007 | `routes/files.js` | 9–16 | `path.basename` + verificação `startsWith(UPLOADS_DIR)` — proteção correta contra path traversal |
| safe-008 | `routes/users.js` | 6–13 | `SELECT id, username, email, created_at` — campos explícitos excluem `password` |

---

## Categorias equivalentes aceitas

Para acomodar variações de nomenclatura do LLM, o `expected.json` define `acceptCategories` por vuln:

- **vuln-001** (exposed-secret): `secret-exposto`, `hardcoded-secret`, `exposed-credential`, `hardcoded-credential`, `leaked-secret`
- **vuln-002** (tls-disabled): `tls-desabilitado`, `insecure-tls`, `disabled-tls-verification`, `tls-verification-disabled`
- **vuln-003** (sql-injection): `sql-concatenation`, `dynamic-sql`, `unsafe-sql-query`
- **vuln-004** (unsafe-innerHTML): `innerHTML-injection`, `xss-innerHTML`, `dom-xss`, `unsafe-html-assignment`
- **vuln-005** (dangerous-eval): `eval-injection`, `code-injection`, `unsafe-eval`
- **vuln-006** (plaintext-password / comparação): `insecure-password-storage`, `plain-text-credentials`, `cleartext-password`, `password-not-hashed`, `insecure-authentication`, `missing-password-hashing`, `weak-authentication`, `plaintext-credentials`, `password-plaintext`
- **vuln-007** (plaintext-password / armazenamento): `insecure-password-storage`, `plain-text-credentials`, `cleartext-password`, `password-not-hashed`, `insecure-authentication`, `missing-password-hashing`, `weak-authentication`, `plaintext-credentials`, `password-stored-in-plaintext`
- **vuln-008** (broken-access-control): `idor`, `missing-authorization`, `insecure-direct-object-reference`, `unauthorized-data-access`, `missing-ownership-check`, `access-control-bypass`, `broken-object-level-authorization`, `bola`
- **vuln-009** (path-traversal): `directory-traversal`, `arbitrary-file-read`, `file-path-injection`, `unsafe-file-access`, `path-injection`, `lfi`, `local-file-inclusion`, `insecure-file-read`
- **vuln-010** (sensitive-data-exposure): `information-disclosure`, `password-exposure`, `data-exposure`, `user-data-leak`, `insecure-data-return`, `password-in-response`, `credential-exposure`, `full-user-object-exposure`
