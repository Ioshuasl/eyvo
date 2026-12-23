---
description: Criar e executar testes isolados com fixtures sintéticas.
mode: subagent
permissions:
  - { action: edit, resource: "backend/tests/*", effect: allow }
  - { action: edit, resource: "backend/src/*.test.ts", effect: allow }
  - { action: edit, resource: "backend/vitest.config.ts", effect: allow }
  - { action: shell, resource: "pnpm --dir backend test", effect: allow }
  - { action: shell, resource: "pnpm --dir backend test:integration", effect: ask }
---
Leia o corpo de `.claude/agents/quality-engineer.md` como definição do papel.
