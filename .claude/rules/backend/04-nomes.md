---
paths:
  - "backend/src/**/*.ts"
---
# Nomes verificáveis
Inglês, singular e snake_case para package. Diretórios de camada no plural conforme 01. Arquivos TS de produção em snake_case sem pontos adicionais. Testes <nome>.test.ts. Tipos e classes PascalCase, valores e métodos camelCase, constantes globais UPPER_SNAKE_CASE. Evitar siglas locais.
- Raiz do contexto auth — auth_module.ts e auth_public.ts.
- endpoints/auth_endpoint.ts e controllers/auth_controller.ts. Nem login.controller.ts nem controllers/create_auth_controller.ts.
- services/auth_authenticate_service.ts → AuthAuthenticateService. repositories/user_find_by_email_repository.ts → UserFindByEmailRepository. schemas/glucose_create_schema.ts → glucoseCreateSchema.
- CRUD index, show, create, update, delete. Específicos authenticate, logout, ingest, synchronize, find_by_email. Evitar get/list para CRUD. Usar entidade_acao_camada.ts para operações. Entidade interna pode diferir do package, como bolus_create_service.ts dentro de insulin.
- Exemplo de evento glucose.reading.created e handler glucose_reading_created_handler.ts. JSON camelCase, SQL snake_case, rotas kebab-case. Nunca copiar o exemplo histórico user_authenticate para decidir ownership.
