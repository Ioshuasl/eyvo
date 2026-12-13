---
paths:
  - "backend/src/**/*.ts"
---
# Dependências e propriedade
- shared não importa infra, bootstrap, packages nem SDKs de persistência, HTTP ou filas. infra genérica depende de shared e adaptadores técnicos. Nunca busca um repository ou policy dentro de packages.
- Packages reconhecidos pelo ADR-003 — user, auth, glucose, insulin, therapy, nutrition, clinical_engine, simulator, guardian, caregiver, report, community, education, sync, notification, audit. Um novo contexto requer decisão registrada.
- user mantém cadastro. auth mantém credenciais e sessões. xDrip pertence a glucose. Bolus pertence a insulin. therapy versiona parâmetros. caregiver mantém vínculos, guardian políticas de alerta e notification entregas.
- A só importa de B via B/B_public.ts, inclusive tipos. Exponha capacidade mínima, DTO ou evento versionado. Não reexporte controllers, ORM, instâncias ou factories. Não leia tabela de outro contexto por SQL, include ou join oculto. Solicite dados ao dono do contrato.
- Exemplo — auth recebe uma capacidade exposta por user_public.ts. É proibido importar user/repositories/user_show_repository.ts dentro de auth. Proibidos ciclos, inclusive via barrels. Bootstrap conecta os dois módulos.
