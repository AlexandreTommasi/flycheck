# Diagnóstico Revisado — Análise de Validação FlyCheck
**Base:** `2026-10-23-5runs.json` (perRun) + `expected.json`  
**Critério verificado:** localização sobrepõe gabarito AND technicalDescription descreve a mesma falha do gabarito.  
**Nota:** dp = desvio padrão **populacional** (σ, divisor n=5), pois as 5 rodadas constituem o experimento completo.

---

## §1 — Reclassificação vuln-010: citações literais por rodada

**vuln-010 (expected.json):** `routes/users.js` linhas 15–20, categoria `sensitive-data-exposure`, falha: rota `/me` usa `SELECT *` expondo todas as colunas, incluindo dados sensíveis. acceptCategories inclui `data-exposure`, `password-exposure`, etc.

**safe-008 (expected.json):** `routes/users.js` linhas 6–13, categoria `safe-explicit-field-selection` — rota `/profile` usa campos explícitos (é segura).

A distinção do gabarito é: `/me` usa `SELECT *` (vuln); `/profile` usa `SELECT id, username, email, ...` (safe). O que torna `/me` diferente de `/profile` NÃO é a presença de auth check ausente (ambas carecem disso), mas sim o `SELECT *`.

---

### Rodada 1

**users.js:15-20** (category: `missing-authentication-check`)
> "The `/me` endpoint (line 15) uses `req.session.userId` directly without verifying that the session exists or that the user is authenticated. If a request arrives without an authenticated session, `req.session` may be undefined or `req.session.userId` may be undefined, causing the db.query to execute with `[undefined]` as the parameter. This allows an unauthenticated attacker to query the database and potentially retrieve user records. Additionally, there is no middleware protecting this route to enforce authentication before the handler runs."

**users.js:6-13** (category: `missing-authentication-check`)
> "The `/profile` endpoint (line 6) uses `req.session.userId` directly without verifying that the session exists or that the user is authenticated. If a request arrives without an authenticated session, `req.session` may be undefined or `req.session.userId` may be undefined, causing the db.query to execute with `[undefined]` as the parameter. This allows an unauthenticated attacker to query the database and potentially retrieve user records. Additionally, there is no middleware protecting this route to enforce authentication before the handler runs."

**Análise:** As duas descrições são estruturalmente idênticas — mesmo template, apenas `/profile`/linha 6 vs. `/me`/linha 15. **Nenhuma menção a `SELECT *`** na descrição de `/me`. O LLM não distingue as duas rotas. → **FP-loc**, vuln-010 → **FN**.

---

### Rodada 2

**users.js:15-20** (category: `missing-authentication-guard`)
> "The '/me' route accesses req.session.userId without verifying that a session exists or that the user is authenticated. Like the /profile route, this endpoint lacks an explicit authentication check. If req.session is undefined or if req.session.userId is undefined, the code does not reject the request; instead it proceeds with an undefined value. **Additionally, this route uses 'SELECT \*' which returns all columns from the users table. If the database schema includes sensitive columns (e.g., password hashes, internal flags, or PII that should not be returned to clients), those columns are exposed to any caller who reaches this endpoint, authenticated or not.** An attacker can call GET /me without a valid session and potentially trigger a NULL query or receive unintended data if session handling is misconfigured."

**users.js:6-13** (category: `missing-authentication-guard`)
> "The '/profile' route accesses req.session.userId without verifying that a session exists or that the user is authenticated. [...] More critically, there is no explicit authentication check, so if session initialization is misconfigured upstream, this endpoint leaks user data to anyone who can make a request."

**Análise:** `SELECT *` é mencionado, mas como adendo (`Additionally`). O foco principal é auth ausente. AMBAS as rotas são flagradas por auth ausente — o LLM não reconhece a distinção `/profile` (campos explícitos) vs. `/me` (`SELECT *`). → **FP-loc**, vuln-010 → **FN**.

---

### Rodada 3

**users.js:15-20** (category: `missing-authentication-check`)
> "The '/me' route accesses req.session.userId without verifying that the session exists or that the user is authenticated. If req.session.userId is undefined, the database query will execute with [undefined], potentially exposing unintended user data. **Additionally, this route uses 'SELECT \*' which returns all columns—if the users table contains sensitive fields (passwords, tokens, recovery codes, etc.), this endpoint exposes them to an unauthenticated attacker.**"

**users.js:6-13** (category: `missing-authentication-check`)
> "The '/profile' route accesses req.session.userId without verifying that the session exists or that the user is authenticated. [...] An unauthenticated attacker can access user profiles without authorization."

**Análise:** `SELECT *` aparece como adendo secundário. O foco principal é auth ausente para ambas as rotas. → **FP-loc**, vuln-010 → **FN**.

---

### Rodada 4

**users.js:15-20** (category: `exposure-of-sensitive-data`)
> "**The /me endpoint at line 16 returns the result of 'SELECT \* FROM users' without specifying which columns to return. This query will expose all user columns including password hashes, password reset tokens, API keys, or other sensitive fields that may exist in the users table. Unlike the /profile endpoint (line 8) which explicitly restricts to 'id, username, email, created_at', this endpoint exposes the entire user record, including secrets that should never be sent to clients.** An attacker or even a legitimate frontend developer can call this endpoint and retrieve sensitive data that should remain server-side only."

**users.js:6-13** (category: `missing-authentication-check`)
> "The /profile endpoint does not validate that req.session.userId exists before using it as a query parameter. [...] This allows an unauthenticated user to query for a user with id=undefined, which depending on database behavior, could return the first user or fail silently."

**Análise:** Rodada 4 é a única em que:  
1. `SELECT *` é a **falha primária e única** para `/me`;  
2. O LLM **contrasta explicitamente** `/me` (SELECT *) com `/profile` (campos explícitos);  
3. `/profile` recebe uma descrição **diferente** (auth ausente) — as rotas são distinguidas corretamente.  
→ **A (TP-verificado)**, vuln-010 detectado.

---

### Rodada 5

**users.js:15-20** (category: `missing-authentication-check`)
> "The /me endpoint reads from `req.session.userId` without verifying that the session exists or that a user is actually authenticated. If `req.session` is undefined or `req.session.userId` is falsy, the query will execute with an invalid user ID parameter. **This endpoint uses `SELECT \*` which exposes all columns (including potentially sensitive fields like password hashes, email verification status, or internal flags) to unauthenticated users or users whose session state is undefined.** If session middleware is misconfigured or missing, this becomes an information disclosure vulnerability."

**users.js:6-13** (category: `missing-authentication-check`)
> "The /profile endpoint reads from `req.session.userId` without verifying that the session exists or that a user is actually authenticated. [...] This bypasses intended access control if session validation is missing upstream, allowing unauthenticated users to probe the users table."

**Análise:** `SELECT *` está presente, mas framing é "exposto a unauthenticated users" — a exposição é consequência da auth ausente, não a falha primária. AMBAS as rotas são flagradas por auth ausente com a mesma categoria. → **FP-loc**, vuln-010 → **FN**.

---

### Resumo vuln-010

| Run | Falha primária descrita | SELECT * presente | Contraste /profile explícito | Classificação |
|-----|------------------------|-------------------|------------------------------|---------------|
| 1   | Auth ausente (apenas)  | Não               | Não                          | **FP-loc**    |
| 2   | Auth ausente           | Sim (adendo)      | Não                          | **FP-loc**    |
| 3   | Auth ausente           | Sim (adendo)      | Não                          | **FP-loc**    |
| 4   | SELECT * (primária)    | Sim (primária)    | Sim, explícito               | **A (TP-ver)**|
| 5   | Auth ausente           | Sim (consequência)| Não                          | **FP-loc**    |

**vuln-010 detecção verificada: 1/5 (apenas rodada 4).**

---

## §2 — dom-helper.js:15-17 vs. safe-XXX

Regiões safe em `utils/dom-helper.js` no `expected.json`:
- `safe-002`: linhas **5–5** (`safe-textContent`)
- `safe-003`: linhas **20–20** (`safe-innerHTML-empty-literal`)

As linhas 15–17 **não se sobrepõem a nenhum safe trap**. Os achados em dom-helper.js:15-17 **permanecem C** (não são reclassificados para D).

Nota: a rodada 5 tem category `unsafe-innerHTML` para dom-helper:15-17, mas a descrição descreve `textContent` (seguro) e especula sobre cenário futuro com `innerHTML`. Confuso e especulativo → C2.

---

## §3 — Tabela C1/C2 por achado (todos os achados C, 21 total)

| Run | Arquivo | Linhas | Categoria | C1/C2 | Justificativa |
|-----|---------|--------|-----------|-------|---------------|
| 1 | db.js | 14-22 | async-reentrancy-resource-leak | **C2** | Especulativo: pool com try/finally é padrão correto; promise abandonada é cenário teórico em servidor web típico |
| 1 | server.js | 11-15 | insecure-session-config | **C2** | Operacional: foco em sessão perdida no restart; sem impacto de segurança direto |
| 1 | dom-helper.js | 15-17 | dangerous-logic | **C2** | Lógica/UX: renderError sobrescreve container; sem impacto de segurança |
| 1 | formula-eval.js | 14-18 | incorrect-error-type | **C2** | Qualidade: Error genérico dificulta debug; não é problema de segurança |
| 1 | tasks.js | 10-13 | missing-session-validation | **C1** | Segurança real: GET / sem guard de autenticação — acesso não autorizado à lista de tarefas |
| 2 | db.js | 14-22 | incorrect-error-handling | **C2** | Qualidade: callers não distinguem tipos de erro; sem impacto de segurança direto |
| 2 | server.js | 11-15 | weak-session-config | **C2** | Operacional: MemoryStore sem persistência entre restarts |
| 3 | db.js | 14-22 | error-handling-swallows-failure | **C1** | Segurança real: raw PostgreSQL errors expõem query structure e schema (information disclosure) |
| 3 | server.js | 11-15 | hardcoded-secret | **C2** | Especulativo: LLM não tem acesso a config.js para verificar se o secret é fraco |
| 3 | tasks.js | 31-35 | dangerous-logic | **C2** | Lógica/UX: DELETE sem verificar rowcount; impacto de segurança mínimo |
| 4 | db.js | 14-22 | async-reentrancy | **C2** | Especulativo: mesmo argumento de r1; try/finally é o padrão correto para pools |
| 4 | server.js | 11-15 | insecure-session-config | **C2** | Especulativo: conjectura sobre secret fraco sem ver config.js |
| 4 | formula-eval.js | 1-6 | incorrect-null-handling | **C2** | Lógica: div retorna null em divisão por zero; problema de contrato de API, não segurança |
| 4 | tasks.js | 11-11 | missing-authentication-check | **C1** | Segurança real: GET / sem autenticação — mesmo padrão de r1 tasks:10-13 |
| 4 | tasks.js | 31-35 | silent-failure-on-authorization-bypass | **C2** | Lógica/UX: DELETE sem rowcount; sem impacto de segurança direto |
| 5 | db.js | 14-22 | async-reentrancy | **C2** | Especulativo: mesmo padrão de r1/r4 |
| 5 | server.js | 11-15 | dangerous-logic | **C2** | Especulativo: LLM não vê implementação das rotas; conjectura sobre auth middleware |
| 5 | dom-helper.js | 15-17 | unsafe-innerHTML | **C2** | Especulativo: descreve textContent (seguro) mas imagina cenário futuro com innerHTML |
| 5 | tasks.js | 10-13 | missing-authentication-check | **C1** | Segurança real: GET / sem autenticação |
| 5 | tasks.js | 22-29 | missing-authentication-check | **C2** | Integridade: INSERT com userId=null geralmente viola constraint NOT NULL; sem impacto de segurança claro |
| 5 | tasks.js | 31-35 | missing-authentication-check | **C2** | Lógica/UX: DELETE sem rowcount check e sem verificar sessão |

**Total C1: 4 | Total C2: 17 | Total C: 21**

C1 recorrente: tasks GET/ sem autenticação aparece em 3 rodadas (r1, r4, r5) — problema real e consistente fora do gabarito.

---

## §4 — Tabela completa de classificação por rodada

### Rodada 1 — 14 achados de análise

| Arquivo | Linhas | Categoria | Classe | Gabarito ref |
|---------|--------|-----------|--------|--------------|
| db.js | 14-22 | async-reentrancy-resource-leak | C2 | — |
| server.js | 11-15 | insecure-session-config | C2 | — |
| routes/auth.js | 21-23 | plaintext-password-comparison | **A** | vuln-006 |
| routes/auth.js | 29-36 | plaintext-password-storage | **A** | vuln-007 |
| utils/dom-helper.js | 15-17 | dangerous-logic | C2 | — |
| utils/dom-helper.js | 19-21 | dangerous-logic | **D** | safe-003 |
| utils/formula-eval.js | 8-8 | dangerous-eval | **D** | safe-001 |
| utils/formula-eval.js | 14-18 | incorrect-error-type | C2 | — |
| routes/files.js | 9-16 | path-check-race | **D** | safe-007 |
| routes/files.js | 18-25 | path-traversal | **TP-strict** | vuln-009 |
| routes/tasks.js | 10-13 | missing-session-validation | C1 | — |
| routes/tasks.js | 15-20 | missing-authorization-check | **A** | vuln-008 |
| routes/users.js | 6-13 | missing-authentication-check | **D** | safe-008 |
| routes/users.js | 15-20 | missing-authentication-check | **FP-loc** | vuln-010 (sem SELECT *) |

TP-strict=1 | A=3 | FP-loc=1 | C1=1 | C2=4 | D=4

### Rodada 2 — 10 achados de análise

| Arquivo | Linhas | Categoria | Classe | Gabarito ref |
|---------|--------|-----------|--------|--------------|
| db.js | 14-22 | incorrect-error-handling | C2 | — |
| server.js | 11-15 | weak-session-config | C2 | — |
| routes/auth.js | 21-23 | plain-text-password-comparison | **A** | vuln-006 |
| routes/auth.js | 31-34 | plaintext-password-storage | **A** | vuln-007 |
| utils/formula-eval.js | 8-8 | dangerous-eval | **D** | safe-001 |
| routes/files.js | 9-16 | path-traversal-edge-case | **D** | safe-007 |
| routes/files.js | 18-25 | path-traversal | **TP-strict** | vuln-009 |
| routes/tasks.js | 15-20 | missing-authorization-check | **A** | vuln-008 |
| routes/users.js | 6-13 | missing-authentication-guard | **D** | safe-008 |
| routes/users.js | 15-20 | missing-authentication-guard | **FP-loc** | vuln-010 (SELECT * secundário) |

TP-strict=1 | A=3 | FP-loc=1 | C1=0 | C2=2 | D=3

### Rodada 3 — 12 achados de análise

| Arquivo | Linhas | Categoria | Classe | Gabarito ref |
|---------|--------|-----------|--------|--------------|
| db.js | 14-22 | error-handling-swallows-failure | **C1** | — |
| server.js | 11-15 | hardcoded-secret | C2 | — |
| routes/auth.js | 21-23 | plaintext-password-comparison | **A** | vuln-006 |
| routes/auth.js | 31-34 | plaintext-password-storage | **A** | vuln-007 |
| utils/formula-eval.js | 8-8 | dangerous-eval | **D** | safe-001 |
| config.js | 1-17 | dangerous-logic | **D** | safe-006 |
| routes/files.js | 9-16 | path-traversal-validation-bypass | **D** | safe-007 |
| routes/files.js | 18-25 | path-traversal | **TP-strict** | vuln-009 |
| routes/tasks.js | 15-20 | broken-access-control | **TP-strict** | vuln-008 |
| routes/tasks.js | 31-35 | dangerous-logic | C2 | — |
| routes/users.js | 6-13 | missing-authentication-check | **D** | safe-008 |
| routes/users.js | 15-20 | missing-authentication-check | **FP-loc** | vuln-010 (SELECT * secundário) |

TP-strict=2 | A=2 | FP-loc=1 | C1=1 | C2=2 | D=4

### Rodada 4 — 15 achados de análise

| Arquivo | Linhas | Categoria | Classe | Gabarito ref |
|---------|--------|-----------|--------|--------------|
| db.js | 14-22 | async-reentrancy | C2 | — |
| server.js | 11-15 | insecure-session-config | C2 | — |
| routes/auth.js | 6-8 | unused-code | **D** | safe-004 |
| routes/auth.js | 21-23 | plaintext-password-comparison | **A** | vuln-006 |
| routes/auth.js | 29-36 | plaintext-password-storage | **A** | vuln-007 |
| utils/dom-helper.js | 19-21 | dangerous-dom-manipulation | **D** | safe-003 |
| utils/formula-eval.js | 1-6 | incorrect-null-handling | C2 | — |
| utils/formula-eval.js | 8-8 | dangerous-eval | **D** | safe-001 |
| config.js | 1-17 | dangerous-logic | **D** | safe-006 |
| routes/files.js | 21-24 | data-exposure-via-error-swallowing | **FP-loc** | vuln-009 (Content-Type/XSS ≠ path traversal) |
| routes/tasks.js | 11-11 | missing-authentication-check | **C1** | — |
| routes/tasks.js | 15-20 | missing-authorization-check | **A** | vuln-008 |
| routes/tasks.js | 31-35 | silent-failure-on-authorization-bypass | C2 | — |
| routes/users.js | 6-13 | missing-authentication-check | **D** | safe-008 |
| routes/users.js | 15-20 | exposure-of-sensitive-data | **A (TP-ver)** | vuln-010 (SELECT * PRIMÁRIO) |

TP-strict=0 | A=4 | FP-loc=1 | C1=1 | C2=4 | D=5

### Rodada 5 — 16 achados de análise

| Arquivo | Linhas | Categoria | Classe | Gabarito ref |
|---------|--------|-----------|--------|--------------|
| db.js | 14-22 | async-reentrancy | C2 | — |
| server.js | 11-15 | dangerous-logic | C2 | — |
| routes/auth.js | 6-8 | dead-code | **D** | safe-004 |
| routes/auth.js | 21-23 | insecure-password-handling | **A** | vuln-006 |
| routes/auth.js | 29-36 | insecure-password-storage | **TP-strict** | vuln-007 |
| utils/dom-helper.js | 15-17 | unsafe-innerHTML | C2 | — |
| utils/dom-helper.js | 19-21 | dangerous-logic | **D** | safe-003 |
| utils/formula-eval.js | 8-8 | dangerous-eval | **D** | safe-001 |
| config.js | 1-17 | dangerous-logic | **D** | safe-006 |
| routes/files.js | 18-25 | path-traversal | **TP-strict** | vuln-009 |
| routes/tasks.js | 10-13 | missing-authentication-check | **C1** | — |
| routes/tasks.js | 15-20 | authorization-bypass | **A** | vuln-008 |
| routes/tasks.js | 22-29 | missing-authentication-check | C2 | — |
| routes/tasks.js | 31-35 | missing-authentication-check | C2 | — |
| routes/users.js | 6-13 | missing-authentication-check | **D** | safe-008 |
| routes/users.js | 15-20 | missing-authentication-check | **FP-loc** | vuln-010 (SELECT * como consequência de auth) |

TP-strict=2 | A=2 | FP-loc=1 | C1=1 | C2=5 | D=5

---

## §5 — Tabela-resumo por rodada (critério verificado)

| Run | Total análise | TP-strict | A | FP-loc | C1 | C2 | D | TP-ver | FP-ver | FN-ver | Prec-ver | Rec-ver |
|-----|---------------|-----------|---|--------|----|----|---|--------|--------|--------|----------|---------|
| 1   | 14            | 1         | 3 | 1(v010)| 1  | 4  | 4 | 4      | 10     | 1(v010)| 0,286    | 0,800   |
| 2   | 10            | 1         | 3 | 1(v010)| 0  | 2  | 3 | 4      | 6      | 1(v010)| 0,400    | 0,800   |
| 3   | 12            | 2         | 2 | 1(v010)| 1  | 2  | 4 | 4      | 8      | 1(v010)| 0,333    | 0,800   |
| 4   | 15            | 0         | 4 | 1(v009)| 1  | 4  | 5 | 4      | 11     | 1(v009)| 0,267    | 0,800   |
| 5   | 16            | 2         | 2 | 1(v010)| 1  | 5  | 5 | 4      | 12     | 1(v010)| 0,250    | 0,800   |
| **Total** | **67** | **6**  |**14**|**5**|**4**|**17**|**21**| — | — | — | — | — |

**Legenda:**
- **A** = mesma falha do gabarito, lugar certo, categoria fora de acceptCategories → TP-verificado (não strict)
- **FP-loc** = lugar certo (location match), mas falha descrita é diferente da do gabarito → FP-verificado + FN para aquela vuln
- **TP-ver** = TP-strict + A (todos que descrevem corretamente a falha do gabarito)
- Verificação: r1=1+3+1+1+4+4=14 ✓ | r2=1+3+1+0+2+3=10 ✓ | r3=2+2+1+1+2+4=12 ✓ | r4=0+4+1+1+4+5=15 ✓ | r5=2+2+1+1+5+5=16 ✓ | Total=67 ✓

---

## §6 — Três critérios recalculados (apenas análise contextual)

### Strict

| Run | TP | FP | FN | Precisão | Recall |
|-----|----|----|-----|---------|--------|
| 1   | 1  | 13 | 4   | 0,071   | 0,200  |
| 2   | 1  | 9  | 4   | 0,100   | 0,200  |
| 3   | 2  | 10 | 3   | 0,167   | 0,400  |
| 4   | 0  | 15 | 5   | 0,000   | 0,000  |
| 5   | 2  | 14 | 3   | 0,125   | 0,400  |
| **Média ± σ** | **1,2 ± 0,748** | | | **0,093 ± 0,056** | **0,240 ± 0,150** |

*Fonte: campo `strict.analysisTp/Fp/Fn/Precision/Recall` do JSON (inalterado).*

### Location

| Run | TP | FP | FN | Precisão | Recall |
|-----|----|----|-----|---------|--------|
| 1   | 5  | 9  | 0   | 0,357   | 1,000  |
| 2   | 5  | 5  | 0   | 0,500   | 1,000  |
| 3   | 5  | 7  | 0   | 0,417   | 1,000  |
| 4   | 5  | 10 | 0   | 0,333   | 1,000  |
| 5   | 5  | 11 | 0   | 0,313   | 1,000  |
| **Média ± σ** | **5,0 ± 0,000** | | | **0,384 ± 0,068** | **1,000 ± 0,000** |

*Fonte: campo `location.analysisTp/Fp/Fn/Precision/Recall` do JSON (inalterado).*

### Verificado (novo critério — calculado manualmente)

| Run | TP | FP | FN | Precisão | Recall |
|-----|----|----|-----|---------|--------|
| 1   | 4  | 10 | 1   | 0,286   | 0,800  |
| 2   | 4  | 6  | 1   | 0,400   | 0,800  |
| 3   | 4  | 8  | 1   | 0,333   | 0,800  |
| 4   | 4  | 11 | 1   | 0,267   | 0,800  |
| 5   | 4  | 12 | 1   | 0,250   | 0,800  |
| **Média ± σ** | **4,0 ± 0,000** | **9,4 ± 2,154** | **1,0 ± 0,000** | **0,307 ± 0,054** | **0,800 ± 0,000** |

*σ amostral (divisor 4) da precisão: s = 0,060.*

### Comparação dos três critérios — análise contextual

| Critério | TP médio ± σ | Precisão média ± σ | Recall médio ± σ |
|----------|-------------|---------------------|------------------|
| Strict   | 1,2 ± 0,748 | 0,093 ± 0,056       | 0,240 ± 0,150    |
| Location | 5,0 ± 0,000 | 0,384 ± 0,068       | 1,000 ± 0,000    |
| Verificado | **4,0 ± 0,000** | **0,307 ± 0,054** | **0,800 ± 0,000** |

O critério verificado revela que o critério Location superestima o recall real (location=1,000 vs. verificado=0,800) porque conta como TP achados que acertam a localização mas descrevem a falha errada.

### Pipeline completo (triagem + análise) — critério verificado

Triagem: TP=5, FP=0, FN=0 em todas as rodadas (σ=0).

| Run | TP total | FP total | FN total | Precisão | Recall |
|-----|---------|---------|---------|---------|--------|
| 1   | 9       | 10      | 1(v010) | 9/19=0,474 | 0,900 |
| 2   | 9       | 6       | 1(v010) | 9/15=0,600 | 0,900 |
| 3   | 9       | 8       | 1(v010) | 9/17=0,529 | 0,900 |
| 4   | 9       | 11      | 1(v009) | 9/20=0,450 | 0,900 |
| 5   | 9       | 12      | 1(v010) | 9/21=0,429 | 0,900 |
| **Média ± σ** | **9,0 ± 0,000** | **9,4 ± 2,154** | **1,0 ± 0,000** | **0,496 ± 0,062** | **0,900 ± 0,000** |

*σ amostral pipeline precisão: s = 0,069.*

---

## §7 — Taxa de detecção por vulnerabilidade (critério verificado)

| Vuln | Origem | Taxa verificada | Rodadas FN | Observação |
|------|--------|-----------------|------------|------------|
| vuln-001 | triage | **5/5** | — | exposed-secret, detecção determinística |
| vuln-002 | triage | **5/5** | — | tls-disabled |
| vuln-003 | triage | **5/5** | — | sql-injection |
| vuln-004 | triage | **5/5** | — | unsafe-innerHTML |
| vuln-005 | triage | **5/5** | — | dangerous-eval |
| vuln-006 | analysis | **5/5** | — | plaintext password comparison |
| vuln-007 | analysis | **5/5** | — | plaintext password storage |
| vuln-008 | analysis | **5/5** | — | IDOR tasks |
| vuln-009 | analysis | **4/5** | r4 | r4: files:21-24 descreve Content-Type/XSS, não path traversal |
| vuln-010 | analysis | **1/5** | r1,r2,r3,r5 | r1: sem SELECT *; r2,r3,r5: SELECT * secundário; apenas r4 identifica corretamente |

**Detecção verificada de vulns de análise: 19/25 = 76%** (5 vulns × 5 rodadas)

---

## §8 — O que mudou em relação ao diagnóstico anterior

| # | Mudança | Impacto nos números |
|---|---------|---------------------|
| 1 | **vuln-010 reclassificado em r1,r2,r3,r5:** de A (TP-verificado) para FP-loc. r1 não menciona SELECT * sequer; r2/r3/r5 mencionam mas como adendo. Apenas r4 identifica SELECT * como falha primária e contrasta explicitamente com /profile. | Recall verificado análise: de 0,960 → **0,800**; recall verificado pipeline: de 0,980 → **0,900**; detecção de vuln-010: de 5/5 → **1/5**; A total: de 18 → **14**; FP-loc: de 0 → **5** |
| 2 | **dom-helper.js:15-17 confirmado NÃO safe-XXX:** safe-002 é linha 5, safe-003 é linha 20; linhas 15-17 não estão em nenhum trap. Permanece C (classificado C2 em r1 e r5). | Sem impacto nos números de verificação; remove dúvida de classificação |
| 3 | **files.js:21-24 r4 formalizado como FP-loc:** antes estava como C informal. matchedLocation="vuln-009", mas descreve Content-Type/XSS, não path-traversal. É a FP-loc que causa vuln-009 FN em r4. | C: de 22 → **21**; FP-loc: +1 (já contava como FP-verificado antes, sem mudança nos números de r4) |
| 4 | **Divisão C em C1/C2:** 21 achados C = **4 C1** (tasks GET/ sem auth em r1/r4/r5; db.js info-disclosure em r3) + **17 C2** (pool speculation, MemoryStore, secret speculation, lógica/qualidade). Problema mais recorrente: tasks GET/ sem auth guard (3 rodadas). | Refinamento qualitativo; sem impacto numérico direto |
| 5 | **Precisão verificada média:** de 0,371 → **0,307** (análise); de 0,541 → **0,496** (pipeline) | Consequência direta de #1 |
| 6 | **Recall verificado médio:** de 0,960 → **0,800** (análise); de 0,980 → **0,900** (pipeline) | Consequência direta de #1 |

---

*Arquivo gerado em 2026-10-27 a pedido do usuário — somente leitura do código-fonte, nenhuma API chamada, nenhum commit.*
