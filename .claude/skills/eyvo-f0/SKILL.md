---
name: eyvo-f0
description: Implementar exclusivamente a fundação técnica do Eyvo.
disable-model-invocation: true
---
Leia docs/memory/F0.md como referência, não como autorização adicional. Confira a versão vigente do Outline 11 se disponível. Inspecione arquivos e scripts. Mostre plano curto. Execute F0 conforme critérios locais, preservando esta configuração. Não avance para F1. Ao terminar, leia e siga .claude/skills/eyvo-check/SKILL.md e depois .claude/skills/eyvo-handoff/SKILL.md (são comandos manuais; não os invoque pela ferramenta Skill). O exemplo de variáveis se chama env.example, pois .env.* é bloqueado pelas permissões.

Trabalhe em backend/ a partir da raiz eyvo. Leia todas as regras backend. Em F0 configure dependency-cruiser conforme regra 07 e execute node tools/eyvo/check.mjs também na CI.
