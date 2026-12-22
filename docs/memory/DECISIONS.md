# Decisões locais

- 2026-12-13 • Memória comum em Git para revisão entre ferramentas. O resumo acompanha a branch. Não importar diretórios pessoais de agentes. Reavaliar ai-memory se houver trocas frequentes de sessão com perda mensurável de contexto.
- 2026-12-13 • Entregas incrementais conforme Outline 11. F0 infraestrutura, F1 identidade, F2 glicemia manual, F3 ingestão e workers, F4 SSE. Aprovação de uma fase não inicia outra.
- 2026-12-13 • Commits, tags, branches e PRs sem atribuição a ferramentas de IA, por decisão do responsável. Regra no AGENTS.md, skill eyvo-commit e hooks em .githooks.
- 2026-12-22 • F2 (RF-002; Outline 02 e 09): escrita exige `Idempotency-Key` (24 h, por ator, titular e operação) e `externalId` UUID permanente por fonte. A linha de `glucose_streams` do titular serializa as escritas numa transação. `value` trafega como texto decimal para não perder precisão. `notes` até 500 caracteres. `glucose_idempotency_keys` pertence a glucose. Sem limite clínico nem bloqueio de horário futuro, por falta de requisito.
