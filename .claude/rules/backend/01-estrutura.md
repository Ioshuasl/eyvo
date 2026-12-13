---
paths:
  - "backend/**/*"
---
# Estrutura permitida
- backend/src/app.ts constrói a aplicação sem listen. server.ts inicializa processo, porta e sinais. worker.ts, somente quando houver filas, inicia o processo de jobs com composição própria (documento 08). bootstrap/ compõe dependências. Nada de efeitos de rede ao importar.
- infra/ concentra config, database, http/{middlewares,responses,streaming/sse}, cache, queue, events, storage, security, integrations, observability e health. Exemplo F0 — infra/health/health_controller.ts e health_endpoint.ts. Health é técnico.
- shared/ comporta constants, types, enums, errors, contracts, abstractions, utils, pagination, identifiers e kernel. Antes de mover algo para shared, nomeie os consumidores e demonstre ausência de regra específica. Não é depósito de helpers.
- packages/<contexto>/ usa endpoints, controllers, services, repositories, schemas, models, ports, types, enums, mappers, policies, events, handlers, errors, utils e os dois arquivos de composição e contrato. Crie apenas o que for usado. Adaptadores externos específicos de um contexto ficam em adapters/ (ADR-003: glucose/adapters/xdrip); services, models, policies e ports não os importam. Não criar modules/, routes/, actions/ ou camadas globais de services.
- Prisma em backend/prisma e testes de integração em backend/tests. Não misturar configurações de tooling com src. Respeitar estrutura existente quando compatível. Se houver conflito, documente a migração mínima antes de mover arquivos.
