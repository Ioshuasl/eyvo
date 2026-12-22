# Estado compartilhado • 22/12/2026

- F2 (RF-002) implementada localmente em `feat/backend-f1`, sobre `46f151f`. Rotas `POST` e `GET /api/v1/glucose/readings`; migration `20261222000100_glucose`.
- Validação F2 com Node 26.15.1 (por decisão do responsável; `engines` e CI continuam em Node 24, sem validação da F2 nessa linha) e pnpm 11.25.0: install congelado, prisma validate, generate, typecheck, lint, format, check.mjs, check:deps, test (12), test:integration (PostgreSQL 17, banco limpo e upgrade sobre F1), build, smoke, git diff --check e Gitleaks em backend/src e backend/tests sem achados.
- Audit — override `mysql2: ^3.25.0` (resolvido em 3.27.0; GHSA-f763-mv98-7rv9, transitiva da CLI do Prisma). Depois dele: install congelado, `audit --audit-level high` (só 3 moderadas), validate, generate, typecheck, lint, format, check:deps, test (12), integração (28), build e smoke passaram com Node 26.15.1.
- Backend • F0 concluída em `6b9974d` (`main`). [GitHub Actions — Backend F0](https://github.com/Ioshuasl/eyvo/actions/runs/49145245283) aprovado no mesmo SHA. F1 iniciada sob `docs/Implementation/Eyvo-F1.md`.
- F1.1 • Schema e migration `20261213000100_identity`; T02 confirmou deploy inicial, reaplicação, ausência de drift, unicidade, FK, índice parcial e os CHECKs de expiração e digest em PostgreSQL 17 descartável. O plano local foi usado quando Outline estava indisponível.
- F1.2–F1.3 • Cadastro transacional, Argon2id e login/acesso RS256 compostos sobre o pool da F0. Lockfile validado; amostra local de Argon2id `m=19456,t=2,p=1`: 64 ms.
- F1.4–F1.5 • Rotação, revogação e auditoria na mesma transação por família; escopo por titular, cursor assinado e limites HMAC locais. Revisão estática independente confirmou a ordem dos locks e levou ao ajuste de Unicode e do mapeamento de falhas do banco.
- Publicação F1 • `feat/backend-f1` publicada inicialmente como WIP em `9128bb8f619342c5e64ee051d8ea31cdd4ed04bf`, base da revisão e das correções abaixo. Alterações locais de hooks e da configuração do ambiente ficam fora da entrega.
- Correções F1 • Smoke compilado usa `globalThis.fetch` e preserva asserções e `no-undef`; Prettier formatou somente os 57 arquivos da F1 apontados pelo check. T02 inicialmente passou no banco mas falhou na asserção: Prisma expõe `23514` em `meta.driverAdapterError.cause`. O teste passou após conferir esse SQLSTATE e o nome de cada constraint.
- Validação F1 • Node 24.24.0 portátil e pnpm 11.25.0 (CLI Corepack chamado com Node 24); passaram `install --frozen-lockfile`, `exec prisma validate`, `generate`, `typecheck`, `lint`, `exec prettier --check .`, `format`, `check:deps` (97 módulos), `test` (12/12), `test:integration` (15/15 em PostgreSQL 17 via Testcontainers), `build`, `test:smoke`, `audit --audit-level high` (4 moderadas), `node tools/eyvo/check.mjs` (85 fontes) e `git diff --check`. Lockfile e migrations sem alterações.
- Aceite local F1 • T01–T22 têm evidência nos testes e smoke, incluindo concorrência, revogação, queda e recuperação do banco. O shutdown foi exercitado pela API de fechamento; SIGTERM independente não foi exercitado nesta rodada. Pendem o workflow remoto das correções, incluindo Gitleaks, e a revisão dos quatro alertas moderados.
- Ambiente de IA auditado em 13/12/2026 (Claude Code 2.1.345, app desktop). 7 agentes e 5 skills reconhecidos; rules de backend carregam só ao tocar backend/. A auditoria antecedeu a F0.
- Verificação neste checkout (Windows, Node 24.24.0 portátil, pnpm 11.25.0) — check.mjs, install --frozen-lockfile, generate, typecheck, lint, format, check:deps, test (7), test:integration (1, Testcontainers PostgreSQL 17), build e audit passaram. Compose com API compilada: live/ready 200, 503 com banco parado, recuperação sem reiniciar. Gitleaks sem achados.
- MCPs — Outline e canvas Doop 9LD_nMiMnU lidos via conectores do claude.ai. Os servidores do .mcp.json aguardam aprovação e OAuth (abrir claude na raiz e usar /mcp). Canvas sem frames ready_for_dev.
- Git — branch main, origin github.com/Ioshuasl/eyvo, hooks em .githooks contra atribuição de IA (testados em repositório descartável). Commit inicial com a configuração completa.
- Pendências — atualizar o claude do terminal (2.1.50); configurar Doop no Codex; validar /memory e Codex na prática.
- Limites — encerramento por SIGTERM não exercitado neste Windows. Quatro alertas moderados no audit. A máquina tem Node 22 e pnpm 9.15 globais; o backend exige Node 24.14+ e pnpm 11.25.0.

## Frontend e mobile

Estado não verificado. Manter seções por aplicação e preservar o progresso das outras interfaces.
