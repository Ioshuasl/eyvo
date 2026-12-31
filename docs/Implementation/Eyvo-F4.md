# Eyvo • F4 — Server-Sent Events e reconciliação

Branch `feat/backend-f4`, base `dd520d5` (`main`), publicada em 27/12/2026. Sem PR e sem deploy. Aguarda avaliação externa. Caminhos relativos a `backend/`.

## 1. Resumo executivo

O titular autenticado abre `GET /api/v1/glucose/stream` e recebe avisos de que sua glicemia mudou. O aviso leva só o número da revisão. Os dados continuam vindo de `GET /api/v1/glucose/readings`, que agora informa `meta.revision`, lida no mesmo snapshot da página. O cliente compara os dois números e relê quando está atrasado, então um aviso perdido, repetido ou fora de ordem não deixa a tela errada de forma permanente.

Sem migration e sem dependência nova. PostgreSQL continua sendo a fonte de verdade; Redis só transporta avisos e conta conexões.

## 2. Escopo

Incluído: F4.0 a F4.15 (infraestrutura SSE, endpoint, autorização contínua, Pub/Sub, snapshot, reconciliação, limites, encerramento, observabilidade, OpenAPI, testes, carga, revisões).

Fora: frontend, mobile, WebSocket, replay, novos brokers, cuidadores, alertas, tratamento, F5. Continuam iguais: 39/400, datas futuras e códigos especiais do xDrip+.

## 3. Arquitetura

- `infra/http/streaming/sse`, `infra/cache` e `infra/events` são genéricos: não conhecem glicemia, usuários nem packages. A política de autorização é injetada.
- `shared/contracts/stream.ts` é o contrato entre os módulos que avisam e o transporte.
- `glucose` decide o canal lógico (o `userId` do token) e associa stream a titular. Usa `auth` só por `auth_public.ts`.
- `bootstrap/event_stream.ts` monta tudo. Sem `REDIS_URL`, a API sobe e só `/stream` responde 503.

## 4. Fluxo

```
escrita REST/xDrip ─► PostgreSQL (leitura + revisão + outbox, uma transação)
                          │ worker (F3)
                          ▼
                 Redis Pub/Sub <prefixo>:glucose.changed
                          │ um subscriber por processo da API
                          ▼
   valida ─► streamId → titular (PostgreSQL) ─► canal do titular
                          │ por conexão: guarda só a maior revisão
                          ▼
       revalida sessão e usuário ─► escreve um frame ─► aguarda drain
                          │
cliente: ready/glucose.changed ─► GET /glucose/readings ─► compara meta.revision
```

## 5. Componentes adicionados

| Arquivo (`src/`) | Papel |
|---|---|
| `infra/http/streaming/sse/sse_event_serializer.ts` | frames; recusa nome, id e dado inválidos |
| `infra/http/streaming/sse/sse_response.ts` | cabeçalhos, um frame por vez, `drain`, fim |
| `infra/http/streaming/sse/sse_connection.ts` | laço único de escrita, heartbeat, expiração |
| `infra/http/streaming/sse/sse_connection_manager.ts` | admissão, canais, limites, contadores, encerramento |
| `infra/events/redis_subscriber.ts` | assinatura por processo; sabe quando está surda |
| `infra/cache/redis_leases.ts` | vagas por sessão entre réplicas |
| `infra/config/{fields,stream_environment}.ts` | configuração validada |
| `shared/contracts/stream.ts`, `shared/utils/concurrency_gate.ts` | contrato e limite de concorrência |
| `bootstrap/event_stream.ts` | composição e ordem de encerramento |
| `packages/auth/services/access_verify_service.ts` | revalida um acesso já concedido |
| `packages/glucose/services/glucose_subscribe_service.ts` | assinatura |
| `packages/glucose/services/glucose_change_forward_service.ts` | roteamento do aviso |
| `packages/glucose/models/glucose_channel.ts`, `ports/glucose_subscription.ts`, `adapters/glucose_change_parser.ts` | associação, porta e validação |
| `packages/glucose/repositories/glucose_stream_{index,show}_repository.ts` | streams por titular e revisão |

Fora de `src`: `proxy/nginx.conf`, `tests/streaming.test.ts`, `tests/integration/stream.test.ts`, `tests/load/streams.mjs` e três fixtures.

O heartbeat não ganhou arquivo próprio: precisa ser serializado com as outras escritas e ficou no laço da conexão.

## 6. Componentes modificados

- `auth`: `AccessAuthentication` devolve também a expiração; nova capacidade pública `AccessVerification`. A autenticação REST passou a usar o mesmo serviço, sem segundo validador.
- `glucose`: rota `/stream` no endpoint existente, `subscribe` no controller único, snapshot no `GlucoseIndexService`.
- `infra/database/database.ts`: operação `snapshot` (RepeatableRead) e transação expirada classificada como 503.
- `infra/http/responses/success.ts`: metadados `pagination` e `revision`.
- `infra/queue/redis_deadline.ts` virou `shared/utils/deadline.ts`.
- `server.ts`: encerra os streams antes do HTTP e o banco por último.

## 7. Contrato HTTP

`GET /api/v1/glucose/stream`, `Authorization: Bearer`, `Accept: text/event-stream`.

200: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-store, no-transform`, `X-Accel-Buffering: no`, `X-Request-Id`.

| Resposta antes do stream | Quando |
|---|---|
| 401 `UNAUTHENTICATED` | sem token, inválido, expirado, refresh token, credencial xDrip, sessão revogada, usuário inativo |
| 405 `METHOD_NOT_ALLOWED` | `HEAD` |
| 406 `NOT_ACCEPTABLE` | `Accept` não admite `text/event-stream` |
| 422 `VALIDATION_ERROR` | qualquer query (inclusive token, titular ou canal) ou corpo |
| 429 `STREAM_LIMIT_REACHED` | limite por sessão ou por titular; `Retry-After: 30` |
| 503 `DEPENDENCY_UNAVAILABLE` | Redis ou PostgreSQL fora, limite do processo, encerramento |

Depois dos cabeçalhos não há JSON de erro: o stream termina. O motivo aparece só nos logs.

O navegador deve usar `fetch` com leitura incremental. `EventSource` não envia `Authorization`, e token na URL é recusado.

## 8. Contrato de eventos

```
event: ready
data: {"version":1,"timestamp":"2026-12-27T12:00:00.000Z","payload":{}}

event: glucose.changed
id: 42
data: {"version":1,"timestamp":"2026-12-27T12:00:05.000Z","payload":{"revision":"42"}}

: heartbeat
```

- `ready`: hora do servidor. Sai depois que o canal já guarda avisos.
- `glucose.changed`: `timestamp` é o `occurredAt` do evento gravado. `revision` é texto decimal de até 2^63−1.
- Dentro de uma conexão as revisões só crescem e podem saltar números. `Last-Event-ID` é ignorado.

## 9. Autenticação

A mesma da F1: JWT RS256, mais usuário ativo e sessão ativa no PostgreSQL. Titular e sessão vêm só do token verificado.

## 10. Autorização contínua

Usuário e sessão são consultados na abertura, imediatamente antes do `ready`, antes de cada aviso e antes de cada heartbeat (20 s). Um aviso que chega durante uma verificação ganha verificação própria. A expiração do token tem timer próprio.

Encerram o stream: `expired`, `unauthorized`, `authorization_unavailable` (consulta falhou ou passou de 5 s), `events_unavailable`, `lease_lost`, `slow_client`, `shutdown`, `failed`.

**Limite de atomicidade.** Não existe transação entre o PostgreSQL e o socket. Uma revogação confirmada entre a consulta e a escrita não impede aquele frame, que contém só a revisão. Sem avisos, a revogação é percebida no heartbeat seguinte, em até 20 s mais o tempo da consulta.

## 11. Isolamento

- O canal é o `userId` do token; não há parâmetro que o escolha.
- A mensagem do Redis traz `streamId`. O titular vem do PostgreSQL (`glucose_streams.owner_id`, único), nunca da mensagem.
- Mensagens são validadas por esquema estrito e 1.024 caracteres e nunca repassadas em bruto.
- Titular ainda sem stream: a conexão entra antes da consulta, e o primeiro aviso desconhecido consulta os titulares pendentes. Se essa consulta falhar, as conexões pendentes são encerradas para recomeçar.

## 12. Snapshot e revisão

Página e revisão são lidas em uma transação RepeatableRead dedicada de duas leituras. O isolamento padrão não mudou. A revisão é a do stream inteiro, mesmo com filtro; `"0"` se ele não existe. Duas páginas não compartilham snapshot.

## 13. Reconciliação no cliente

1. Abrir o stream e esperar `ready`.
2. Ler o snapshot; durante a leitura, guardar a maior revisão recebida.
3. Se ela for maior que `meta.revision`, ler de novo. Uma leitura por vez.
4. Nunca trocar um snapshot por outro de revisão menor.
5. Repetir em toda reconexão e a cada 60 s com a tela ativa.
6. Se falhar, marcar os dados como desatualizados.
7. Reconectar com recuo exponencial e variação aleatória, de 1 a 30 s. Renovar o token se expirou; parar se o acesso for negado.

`tests/fixtures/glucose_mirror.ts` implementa esse algoritmo e é exercitado contra a API real. Não é código de produto.

## 14. Backpressure

Cada conexão tem um laço de escrita e, no máximo, um frame pendente. Novos avisos substituem o pendente. A escrita espera o callback e o `drain`; depois de 10 s o socket é destruído. Um cliente lento não atrasa os outros.

## 15. Limites distribuídos

- Por sessão: 3, em conjunto ordenado do Redis com script atômico e relógio do Redis. A vaga dura 30 s e é renovada a cada 10 s. Renovação não confirmada encerra o stream. Liberação não confirmada é refeita na reconexão.
- Por titular: 15 em cada processo. Acrescentado após a revisão de segurança, para que uma conta com muitas sessões não ocupe todas as vagas.
- Por processo: 500.
- Falha do Redis recusa a abertura; nunca libera sem contar.

## 16. Configurações

| Variável | Padrão |
|---|---|
| `REDIS_URL` | opcional na API |
| `EYVO_QUEUE_PREFIX` | `eyvo`; igual no worker |
| `EYVO_STREAM_HEARTBEAT_MS` | 20000 |
| `EYVO_STREAM_BLOCKED_MS` | 10000 |
| `EYVO_STREAM_SESSION_LIMIT` | 3 |
| `EYVO_STREAM_OWNER_LIMIT` | 15 |
| `EYVO_STREAM_PROCESS_LIMIT` | 500 |
| `EYVO_STREAM_LEASE_MS` | 30000 |

## 17. Falhas e degradação

| Falha | Efeito |
|---|---|
| Redis fora | streams encerrados, novos com 503; REST, ingestão e outbox seguem |
| Redis volta | assinatura refeita; clientes reconectam e releem |
| Conexão Redis cortada em silêncio | ping de 5 s na assinatura e prazo de 2 s nos leases forçam a reconexão |
| PostgreSQL fora | streams encerram na próxima verificação; readiness 503, liveness 200 |
| Processo morto | vagas voltam quando o lease expira |

Observabilidade: linha `streams` a cada 30 s com contadores agregados e `stream closed` com motivo e duração. Sem identificadores.

## 18. Encerramento

Parar conexões novas, recusar admissões, encerrar streams, liberar leases, encerrar a assinatura, esperar o HTTP, fechar o banco. Idempotente e limitado: 2 s para streams, 2 s para leases, 5 s até o corte de conexões.

## 19. Reverse proxy

`proxy/nginx.conf` é referência local: sem buffering, cache ou compressão na rota e tempo de leitura de 75 s. T44 a executa. Não é configuração de produção; TLS continua obrigatório fora do ambiente local.

## 20. Matriz de testes

U = `tests/streaming.test.ts`; I = `tests/integration/stream.test.ts` (PostgreSQL 17 e Redis 7 reais, HTTP real); S = `tests/compiled_smoke.mjs`.

| Teste | Onde | Teste | Onde | Teste | Onde |
|---|---|---|---|---|---|
| T01 abre e recebe ready | I | T17 isolamento A/B | I | T33 Last-Event-ID | I |
| T02 sem token | I | T18 duas réplicas | I | T34 reconexão em outra réplica | I |
| T03 JWT inválido | I | T19 heartbeat | I | T35 Redis fora | I |
| T04 JWT expirado | I | T20 expira conectado | I | T36 Redis volta | I |
| T05 sessão revogada | I | T21 revogação com aviso | U, I | T37 PostgreSQL fora | I |
| T06 usuário inativo | I | T22 revogação sem aviso | I | T38 payload inválido | U, I |
| T07 token na query | I | T23 autorização falha | U, I | T39 revisão grande | U, I |
| T08 credencial xDrip | I | T24 limite de três | I | T40 SIGTERM | I, S |
| T09 outro titular | I | T25 admissões concorrentes | I | T41 ciclos repetidos | U, I |
| T10 sem stream | I | T26 desconexão e nova vaga | I | T42 sem dados sensíveis | I |
| T11 primeira leitura | I | T27 cliente lento | U | T43 paginação e filtros | I |
| T12 registro manual | I | T28 bloqueio além do prazo | U | T44 proxy sem buffering | I |
| T13 xDrip | I | T29 rajada | U | T45 processo morto | I, S |
| T14 duplicado | I | T30 escrita durante snapshot | I | T46 lease não renovado | I |
| T15 entrega repetida | I | T31 mudança no primeiro GET | I | T47 corrida do primeiro stream | U, I |
| T16 fora de ordem | I | T32 aviso perdido | I | | |

T27 e T28 usam o gerenciador real sobre HTTP real, mas com frames de 8 MB: os da F4 têm cerca de 100 bytes e não encheriam o buffer do sistema.

**Totais.** Base `dd520d5`: 30 unitários e 89 de integração. Agora:

| Suíte | Resultado |
|---|---|
| Unitários, Windows | 48 aprovados (18 novos) |
| Integração completa, Windows, em série | 111 aprovados (22 novos), 9 arquivos, 475 s |
| Streams, autenticação e health unitários, Linux | 29 aprovados |
| `stream.test.ts`, Linux | 21 aprovados; T44 não executado |
| Smoke compilado, Windows e Linux | aprovado |

T44 não rodou no contêiner Linux porque ele não tem o Docker CLI. SIGTERM real só foi exercitado em Linux: três streams abertos terminaram de forma limpa e o processo saiu com código 0. No Windows, `kill` termina o processo abruptamente.

Nenhum teste foi desabilitado. Testes anteriores alterados: `auth.test.ts` (o acesso agora inclui a expiração) e `health.test.ts` (rota nova no OpenAPI).

Falhas encontradas no caminho e corrigidas nos testes: T27 supunha bloqueio na primeira escrita, o que não vale no Windows; o cliente de referência reconectava durante a limpeza do T47; T31 conferia o estado um instante antes de o ciclo terminar.

## 21. Carga

`node tests/load/streams.mjs`: API compilada, PostgreSQL e Redis em contêiner, gerador no mesmo computador. Windows 11, Node 24.24.0, 12 CPUs lógicas, 7,9 GB de RAM, **só 233 MB livres**. Heartbeat de 2 s, dez vezes mais frequente que o padrão, para pressionar a autorização. Uma execução, 59 s.

| Streams | Abertura p95 | REST p95 | Entrega p95 | CPU (de 1 núcleo) | Memória |
|---|---|---|---|---|---|
| 10 | 140 ms | 32 ms | 72 ms | 20% | 94 MB |
| 50 | 245 ms | 21 ms | 266 ms | 18% | 122 MB |
| 100 | 936 ms | 21 ms | 149 ms | 22% | 145 MB |
| 100, reabertos | 327 ms | 73 ms | 178 ms | 21% | 155 MB |

- Rajada de 50 avisos por stream: todos convergiram em até 346 ms, com um frame por conexão.
- Nenhum erro, revisão regressiva ou stream encerrado antes da hora.
- Vagas liberadas em até 108 ms após a desconexão.
- Cerca de 45 autorizações por segundo não degradaram o REST de forma visível com o pool de 4. No heartbeat padrão, 500 streams geram cerca de 25 por segundo.
- A CPU inclui as leituras REST do próprio teste. São números de desenvolvimento, sem valor de capacidade de produção.

## 22. Quality gates

| Verificação | Resultado |
|---|---|
| `install --frozen-lockfile`, `prisma validate`, `generate` | aprovado |
| `typecheck`, `lint`, `format`, `build` | aprovado |
| `check:deps` | 197 módulos, sem violação |
| `check.mjs` | 183 arquivos, aprovado |
| `test`, `test:integration`, `test:smoke` | aprovado |
| `audit --audit-level high` | aprovado; 3 moderadas preexistentes (Testcontainers) |
| Gitleaks 8.24.2 em `src`, `tests`, `prisma`, `proxy` | sem achados |
| OpenAPI (Swagger Parser) | válido |
| `git diff --check` | aprovado |
| Lockfile, `package.json`, migrations, workflow | sem alteração |

Resultados locais, anteriores à publicação. A CI do GitHub deve ser conferida no commit publicado.

## 23. Revisões independentes

Agentes somente leitura: `software-architect` e `security-reviewer` (Opus), `database-engineer` e `code-reviewer` (Sonnet). Nenhum CRITICAL ou HIGH. A implementação e os testes foram feitos pelo agente principal, e não por `backend-developer` e `quality-engineer`, porque os contratos eram muito acoplados; `documentation-maintainer` também não foi usado.

| Achado | Severidade | Situação |
|---|---|---|
| Prazo de autorização na abertura respondia 500 | MEDIUM | corrigido: 503 |
| Conexão de leases não percebia corte silencioso | MEDIUM | corrigido e testado |
| Uma conta podia ocupar todas as vagas do processo | MEDIUM | corrigido por processo; ver seção 25 |
| Cliente que some sem fechar mantém a vaga | MEDIUM | documentado; decisão pendente |
| T27, T30, T45 e reenvio de liberações mal cobertos | MEDIUM | testes reforçados ou criados |
| Aviso usava verificação iniciada antes dele | LOW | corrigido e testado |
| Consulta da assinatura fora do limite de concorrência | LOW | corrigido |
| Lote de avisos perdido em falha de consulta; aviso retido | LOW | corrigido |
| Transação expirada respondia 500 | LOW | corrigido, sem teste próprio |
| Log de erros do nginx podia conter a query | LOW | corrigido |
| Abertura sem limite de frequência | LOW | não corrigido |
| Quem publica no Redis pode silenciar uma conexão | LOW | ACL do Redis em produção |

As correções não passaram por segunda revisão independente; foram verificadas pelos testes.

## 24. Decisões técnicas locais

Não são ADR ratificado e não divergem dos ADR-006, 007 e 008.

- Aviso com revisão e snapshot por REST, sem replay.
- Redis opcional na API, com 503 só no stream.
- Perda da assinatura encerra todos os streams, em vez de manter conexões surdas com heartbeat.
- Autorizações de streams usam no máximo 2 das 4 conexões do pool; o pool não aumentou.
- Limite por titular de 15 por processo.

## 25. Riscos residuais

- **Vaga presa.** Um celular que troca de rede sem fechar a conexão mantém a vaga até o sistema perceber ou o token expirar (10 min). Três trocas seguidas levam a 429. Alternativa: a nova abertura substituir a mais antiga.
- **Limite por titular é local.** Com várias réplicas, multiplica-se pelo número delas.
- **Sem limite de frequência de aberturas.** Cada tentativa autenticada custa consultas ao banco.
- **Autorização congestionada fecha streams.** Se a fila passar de 5 s, eles encerram e os clientes reconectam.
- **ACL do Redis** deve impedir publicação por quem não é o worker.

## 26. Limitações do ambiente

- CI do GitHub não executada até a redação deste relatório.
- T44 não verificado em Linux; na CI, ele baixa `nginx:1.28-alpine` do Docker Hub.
- Carga feita uma vez, com quase toda a memória ocupada; 500 streams simultâneos não foram medidos.
- Proxy verificado sem TLS. Nenhum navegador ou aplicativo real foi usado.


## 27. Pendências clínicas e de produto

39/400, datas futuras, códigos especiais e xDrip+ em aparelho real seguem pendentes. Sem homologação clínica nem prontidão para produção.

## 28. Recomendações

1. Decidir sobre a substituição da conexão mais antiga antes do cliente móvel.
2. Definir proxy com TLS e ACL do Redis antes de qualquer deploy.
3. Repetir a carga em ambiente controlado, com mais de 100 conexões.
