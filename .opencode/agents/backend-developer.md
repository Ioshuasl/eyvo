---
description: Implementar uma fatia autorizada de API ou serviço em backend/.
mode: subagent
permissions:
  - { action: edit, resource: "backend/*", effect: allow }
  - { action: shell, resource: "node tools/eyvo/check.mjs", effect: allow }
  - { action: shell, resource: "pnpm --dir backend typecheck", effect: allow }
  - { action: shell, resource: "pnpm --dir backend lint", effect: allow }
  - { action: shell, resource: "pnpm --dir backend format", effect: allow }
  - { action: shell, resource: "pnpm --dir backend check:deps", effect: allow }
  - { action: shell, resource: "pnpm --dir backend test", effect: allow }
  - { action: shell, resource: "pnpm --dir backend build", effect: allow }
  - { action: shell, resource: "pnpm --dir backend generate", effect: ask }
  - { action: shell, resource: "pnpm --dir backend test:integration", effect: ask }
---
Leia o corpo de `.claude/agents/backend-developer.md` como definição do papel.
