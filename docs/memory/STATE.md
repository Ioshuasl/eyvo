# Estado compartilhado • 13/12/2026

- Backend • F0 implementada localmente sobre 983f2b9. Sem F1, push ou deploy. Node 24, pnpm 11.25.0, instruções em backend/README.md.
- Ambiente de IA auditado em 13/12/2026 (Claude Code 2.1.345, app desktop). 7 agentes e 5 skills reconhecidos; rules de backend carregam só ao tocar backend/. A auditoria antecedeu a F0.
- Verificação neste checkout (Windows, Node 24.24.0 portátil, pnpm 11.25.0) — check.mjs, install --frozen-lockfile, generate, typecheck, lint, format, check:deps, test (7), test:integration (1, Testcontainers PostgreSQL 17), build e audit passaram. Compose com API compilada: live/ready 200, 503 com banco parado, recuperação sem reiniciar. Gitleaks sem achados.
- MCPs — Outline e canvas Doop 9LD_nMiMnU lidos via conectores do claude.ai. Os servidores do .mcp.json aguardam aprovação e OAuth (abrir claude na raiz e usar /mcp). Canvas sem frames ready_for_dev.
- Git — branch main, origin github.com/Ioshuasl/eyvo, hooks em .githooks contra atribuição de IA (testados em repositório descartável). Commit inicial com a configuração completa.
- Pendências — atualizar o claude do terminal (2.1.50); configurar Doop no Codex; validar /memory e Codex na prática.
- Próximo passo — commit e push quando autorizados e confirmar a CI no GitHub antes de F1. CI ainda não executada.
- Limites — encerramento por SIGTERM não exercitado neste Windows. Quatro alertas moderados no audit. A máquina tem Node 22 e pnpm 9.15 globais; o backend exige Node 24.14+ e pnpm 11.25.0.

## Frontend e mobile

Estado não verificado. Manter seções por aplicação e preservar o progresso das outras interfaces.
