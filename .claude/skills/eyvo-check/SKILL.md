---
name: eyvo-check
description: Validar alterações do Eyvo e critérios de entrega.
disable-model-invocation: true
---
Leia git status, diff staged e unstaged e arquivos novos relevantes. Confira package.json antes de executar scripts. Rode apenas verificações locais pertinentes, incluindo testes e build quando disponíveis. Se não houver scripts, registre a lacuna. Compare com critérios da fase e entregue evidências, falhas e riscos. Não edite arquivos manualmente.

Identifique as aplicações alteradas. Para backend rode node tools/eyvo/check.mjs na raiz e confira os scripts com pnpm --dir backend run. Reporte validações estáticas separadamente dos testes reais.
