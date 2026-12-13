---
paths:
  - "backend/src/**/*.ts"
  - "backend/**/openapi*"
---
Express, Zod e OpenAPI. JSON camelCase, rotas kebab-case em /api/v1. Sucesso com data e meta.requestId, 204 sem corpo. Falhas RFC 9457 com code e requestId. Não expor stack. Negar acesso por padrão, filtrar por titular no banco. Para escrita clínica conferir idempotência do documento 02.
