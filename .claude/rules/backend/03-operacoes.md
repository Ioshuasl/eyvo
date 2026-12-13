---
paths:
  - "backend/src/**/*.ts"
---
# Roteiro para uma operação HTTP
1. Verifique se já existem endpoint e controller. Um par por package HTTP. Contexto interno pode não ter nenhum. Registre rota, middleware, validação e autenticação no endpoint. Rotas literais antes de /:id quando houver ambiguidade.
2. Schema por operação com params, query, body e retorno aplicável. Controller recebe entrada validada e contexto, chama o service e adapta a resposta. Sem consultas, cálculos ou tratamento duplicado de erro.
3. Um service por caso de uso, com método execute ou convenção já adotada uniformemente. Coordena autorização por objeto, transação e domínio. Não recebe Request, Response, PrismaClient ou objeto de fila. Não criar service genérico com todo CRUD.
4. Model protege invariantes. Policy decide regra reutilizável. Port pequeno descreve a necessidade do consumidor. Repository implementa uma operação de persistência e pode servir vários casos. Mapper separa registro persistido de domínio e resposta. Não duplicar validação de transporte em domínio.
5. Exemplo futuro F2 — glucose_endpoint.ts → glucose_controller.ts#create → glucose_create_service.ts → porta de escrita → glucose_create_repository.ts. Validar com glucose_create_schema.ts. Reusar controller e endpoint para index. Não implementar na F0.
