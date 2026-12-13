---
name: eyvo-architecture
description: Auditar a arquitetura do backend e planejar uma operação sem escrever código.
disable-model-invocation: true
---
Leia AGENTS.md, regras backend e o estado da fase. Alvo solicitado — $ARGUMENTS. Sem alvo, audite o backend existente. Não gere implementação.
1. Identifique titular dos dados, package, operação e fase. Se F0, limite a infraestrutura.
2. Trace a requisição até o port, adapter e retorno. Liste arquivos propostos, nomes de classes, dependências permitidas e arquivos que devem ser reutilizados. Para integrações, identifique contrato público e dono de cada escrita.
3. Rode node tools/eyvo/check.mjs na raiz. Se houver script de dependency-cruiser, confira seu conteúdo e execute apenas a validação local.
4. Informe achados por arquivo e linha, consequência, correção mínima e teste. Separe falta de fonte, regra proposta e violação comprovada.
