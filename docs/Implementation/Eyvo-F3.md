# Eyvo • F3 — Integração xDrip+ e ingestão automatizada (RF-001)

Data: 23/12/2026. Branch `feat/backend-f3`, commit `58f59f0`, base `81f9211` (contém a F2, `faaf4fc`). CI aprovada nesse commit, conforme o responsável ([execução](https://github.com/Ioshuasl/eyvo/actions/runs/51462943217)), incluindo o smoke no Linux com encerramento normal por SIGTERM. **A F3.1 ([`Eyvo-F3.1.md`](Eyvo-F3.1.md)) corrige quatro achados e prevalece sobre este documento no que divergir:** códigos 0–38, posse das entregas, admissão e auditoria. Referências: Outline 11 (F3), RF-001, documentos 03, 06, 09 e 10, ADR-003, ADR-007 e ADR-009/010. As escolhas marcadas como "locais" não são ADRs ratificados (ver `docs/memory/DECISIONS.md`).

Somente dados sintéticos. Compatibilidade verificada por testes de contrato; **não houve validação com aparelho real**, homologação clínica nem certificação.

## 1. Protocolo auditado

Fonte: `NightscoutFoundation/xDrip`, `master`; último commit no uploader `5312bd50e2b621825ae08ccf0298d1bb7ca2d553`. Arquivos em `app/src/main/java/com/eveningoutpost/dexdrip/`:

| Arquivo | O que define |
|---|---|
| `utilitymodels/NightscoutUploader.java` | URL `https://SEGREDO@host/.../v1/`; o segredo sai da URL e vai no cabeçalho `api-secret` como SHA-1 hexadecimal; `POST entries` com array JSON; `date` em ms UTC, `sgv` inteiro em mg/dL, `direction`, `type` (`sgv`, `mbg`, `cal`); sem identificador externo; qualquer 2xx é sucesso, outro status mantém o lote inteiro na fila; gzip só se o servidor o anunciar; timeouts de 30 s e 60 s |
| `utilitymodels/UploaderTask.java` | Até 300 itens pendentes por tipo, do mais antigo ao mais novo |
| `utilitymodels/UploaderQueue.java` | Concluídos são apagados após 24 h; tudo após 7 dias |
| `models/BgReading.java` | 38 marca erro de sensor; faixa reportada de 39 a 400 mg/dL; nomes das tendências |

Não implementamos a API Nightscout completa. `devicestatus`, `status.json` e `treatments` respondem 404; o xDrip+ ignora essas falhas. O modo sem segredo (apiversion 0) não é suportado.

## 2. Contratos

### 2.1 Ingestão (compatibilidade, não é contrato nativo do Eyvo)

`POST /api/v1/glucose/xdrip/v1/entries`, cabeçalho `api-secret`, `Content-Type: application/json` (gzip aceito).

```json
[
  { "type": "sgv", "date": 1798027200000, "sgv": 120, "direction": "Flat", "device": "xDrip-DexcomG6" }
]
```

Resposta 200 (envelope Eyvo; o xDrip+ só olha o status):

```json
{ "data": { "received": 1, "stored": 1, "duplicate": 0, "conflict": 0, "ignored": 0, "sensorError": 0, "rejected": 0 }, "meta": { "requestId": "..." } }
```

Tratamento por item:

| Item | Resultado |
|---|---|
| `sgv` ≥ 39 com `date` inteiro entre 1900 e 9999 | `stored`, `duplicate` ou `conflict`; valor e instante originais, sem arredondar nem converter; unidade `mg/dL` |
| `sgv` de 0 a 38 | código especial: contado em `sensorError` e, desde a F3.1, guardado fora das leituras |
| `mbg`, `cal` e outros tipos | `ignored` |
| Sem `date`/`sgv` válidos | `rejected` |

Um item ruim não bloqueia os demais, porque um status não 2xx reteria a fila do aparelho indefinidamente. Itens não armazenados só aparecem nas contagens.

Erros: 400 `MALFORMED_JSON`; 401 `UNAUTHENTICATED` (mesma resposta para segredo ausente, errado, revogado ou titular inativo); 413 acima de 1 MB descomprimido; 415; 422 corpo que não é array ou com mais de 1500 itens; 429 com `Retry-After`; 500/503 sem detalhes internos.

### 2.2 Fontes e credenciais (nativo, `Authorization: Bearer`)

| Rota | Resposta |
|---|---|
| `POST /api/v1/glucose/sources` | 201 com `id`, `kind`, `createdAt`, `secret` (exibido uma única vez); 409 `SOURCE_LIMIT_REACHED` (5 fontes ativas) |
| `GET /api/v1/glucose/sources` | Todas as ativas e as 95 revogadas mais recentes, sem segredo |
| `POST /api/v1/glucose/sources/{id}/credential` | Rotação: 201 com novo `secret`; a fonte e a deduplicação são preservadas; 404; 409 |
| `DELETE /api/v1/glucose/sources/{id}/credential` | 204 idempotente; 404 se a fonte não é do titular |

Histórico (`GET /api/v1/glucose/readings`): campos acrescentados `source` (`manual` ou `xdrip`) e `trend` (texto ou `null`).

### 2.3 Evento (outbox)

`glucose.reading.created`, versão 1: `eventId`, `type`, `schemaVersion`, `occurredAt`, `streamId` opaco, `streamVersion`, `correlationId`, com referências internas ao titular e à leitura. Sem valor clínico. Leituras manuais (F2) também geram evento; leituras anteriores à migration não.

Efeito do consumidor `glucose.changed_notifier`: publica em Redis Pub/Sub, canal `<prefixo>:glucose.changed`, `{ "version": 1, "eventId", "streamId", "revision", "occurredAt" }`, e grava o recibo. A rota SSE é da F4.

## 3. Autenticação

- Segredo aleatório de 32 bytes (base64url). O cabeçalho SHA-1 equivale a um token; o banco guarda somente SHA-256 desse cabeçalho.
- Uma credencial ativa por fonte (índice único parcial). Escopo exclusivo de ingestão daquela fonte; não vale como sessão, e token de usuário não vale na rota xDrip.
- A autenticação ocorre antes da leitura do corpo.
- Revogação e ingestão disputam o mesmo lock do stream do titular, e a ingestão reconfere a credencial dentro da transação.
- Emissão e revogação geram auditoria (`glucose_credential.issued` e `.revoked`).
- Limites em memória (instância única): 120 requisições por minuto por fonte; 30 falhas por 15 min por endereço de socket. O limite de falhas não bloqueia credencial válida, pois o endereço pode ser o de um proxy ou NAT.

## 4. Idempotência, ordem e transação

- Identidade: `(source_id, external_id)`, com `externalId = sgv:<epoch ms>`. Nunca deduplica só por valor ou só por horário entre fontes.
- Mesmo valor e unidade: `duplicate` (diferença apenas de tendência é ignorada, o app a recalcula). Valor diferente: `conflict`, guardado uma vez em `glucose_ingest_conflicts`, sem sobrescrever.
- Atrasadas e fora de ordem entram pelo instante da medição; `receivedAt` registra o recebimento.
- O lote é atômico: leituras, revisão do stream, conflitos, eventos e entregas na mesma transação, ou nada.
- Se a resposta HTTP se perder, o reenvio devolve 200 com `duplicate`, sem novo evento.
- As escritas de um titular são serializadas pela linha de `glucose_streams`; titulares diferentes não se bloqueiam.

## 5. Outbox, dispatcher e worker

Processo `worker` separado da API (a API não usa Redis):

1. O dispatcher reivindica até 100 entregas com `FOR UPDATE SKIP LOCKED` e lease de 30 s.
2. Enfileira no BullMQ fora da transação, `jobId` = id da entrega, apenas o id no job.
3. Marca `published`. O consumidor (concorrência 4) conta a tentativa, avisa e grava `processed`.

Semântica **at-least-once**: uma queda entre o aviso e o recibo repete o aviso com o mesmo `eventId` e revisão. "Publicado" não é "processado".

| Falha | Recuperação |
|---|---|
| Redis indisponível | API segue ingerindo; entregas ficam `pending`; publicação com backoff até 30 s |
| Queda após reivindicar | O lease expira e outra instância reivindica |
| Queda após publicar, antes de marcar | Republica com o mesmo `jobId` |
| Job perdido no Redis | `published` sem recibo por 60 s é republicado |
| Falha no aviso | Até 5 tentativas, backoff de 2 s dobrando com jitter; depois `failed` |
| Falha de banco ao processar | Log `delivery processing failed`, contador `errors`, republicação posterior |
| Versão de evento desconhecida | `failed` imediato (`UNSUPPORTED_EVENT`) |

Reprocessamento manual das `failed`, após corrigir a causa (registra os `eventId` e incrementa `reprocess_count`), a partir de `backend/`:

```sh
node --env-file=.env dist/src/worker.js --requeue-failed
```

Retenção: eventos `processed` há mais de 7 dias são apagados em lotes de 1000; `failed` permanecem. Leituras e conflitos não são apagados.

## 6. Observabilidade

Logs estruturados, sem valores, segredos ou identificadores de paciente como métrica:

- API, mensagem `ingest`: contagens do lote, `durationMs`, `requestId`.
- Worker, mensagem `outbox` a cada 30 s: `published`, `publishFailed`, `processed`, `retried`, `failed`, `skipped`, `errors`, `redisErrors`, `pending`, fila `published`/`failed` e `oldestPendingMs`.

A saúde da API (`/health/ready`) depende só do PostgreSQL. A saúde assíncrona se acompanha por `oldestPendingMs` e `failed`; não há endpoint de saúde do worker nem OpenTelemetry.

## 7. Banco

Migration aditiva `20261223000100_ingestion`: `glucose_source_credentials`, `glucose_ingest_conflicts`, `glucose_outbox_events`, `glucose_outbox_deliveries`, índice único `(owner_id, id)` em `glucose_streams`, e o CHECK de `security_events_type_check` recriado com os dois tipos novos. Nenhum dado é alterado ou removido. Validada em banco vazio e sobre banco F2 populado.

## 8. Execução

A partir de `backend/`, com Node 24 e pnpm 11.25.0:

```sh
pnpm install --frozen-lockfile
pnpm generate
docker compose up -d --wait
node --env-file=.env node_modules/prisma/build/index.js migrate deploy
pnpm build
pnpm start          # API (terminal 1)
pnpm start:worker   # dispatcher e worker (terminal 2)
```

Variáveis em `backend/env.example`. API e worker encerram de forma independente; cada processo trata SIGINT e SIGTERM.

## 9. Configuração do xDrip+

1. Autentique-se no Eyvo e chame `POST /api/v1/glucose/sources`; copie o `secret`.
2. No xDrip+: Settings → Cloud Upload → Nightscout Sync (REST-API) → Enable.
3. Base URL: `https://SEGREDO@SEU_HOST/api/v1/glucose/xdrip/v1/` (termina em `/v1/`).
4. Confira `GET /api/v1/glucose/readings` e a mensagem `ingest` nos logs.
5. Para trocar o segredo, use a rotação; para encerrar, a revogação.

A API escuta em HTTP. **Fora do ambiente local é obrigatório um proxy com TLS**; o cabeçalho trafega como credencial.

## 10. Matriz de testes

Unitário = `tests/xdrip_adapter.test.ts`; integração com PostgreSQL 17 e Redis 7 reais (Testcontainers).

| ID | Cenário | Evidência | Resultado |
|---|---|---|---|
| T01 | Ingestão autenticada válida | xdrip | Passou |
| T02 | Várias leituras | xdrip | Passou |
| T03 | Credencial inválida | xdrip | Passou |
| T04 | Credencial revogada | xdrip | Passou |
| T05 | Isolamento entre pacientes | xdrip | Passou |
| T06 | Payload malformado | xdrip, adaptador | Passou |
| T07 | Interpretação de unidade | adaptador | Passou |
| T08 | Timestamp original | xdrip, adaptador | Passou |
| T09 | Leitura atrasada | xdrip | Passou |
| T10 | Fora de ordem | xdrip | Passou |
| T11 | Reenvio idempotente | xdrip | Passou |
| T12 | Reenvio de lote | xdrip | Passou |
| T13 | Sobreposição parcial | xdrip | Passou |
| T14 | Duplicatas concorrentes | xdrip (duas instâncias) | Passou |
| T15 | Mesmo id, conteúdo divergente | xdrip | Passou |
| T16 | Dedup isolada por paciente | xdrip | Passou |
| T17 | Isolamento entre fontes | xdrip | Passou |
| T18 | Extremos válidos preservados | adaptador | Passou |
| T19 | Atomicidade leitura/outbox | xdrip (falha injetada) | Passou |
| T20 | Rollback completo | xdrip | Passou |
| T21 | Reenvio sem evento duplicado | xdrip | Passou |
| T22 | Publicação com sucesso | outbox | Passou |
| T23 | Redis temporariamente fora | outbox | Passou |
| T24 | Recuperação | outbox | Passou |
| T25 | Falha entre publicar e confirmar | outbox | Passou |
| T26 | Dispatchers concorrentes | outbox | Passou |
| T27 | Retry transitório | outbox | Passou |
| T28 | Falha permanente | outbox | Passou |
| T29 | Reprocessamento idempotente | outbox | Passou |
| T30 | Reinício do worker com pendências | outbox | Passou |
| T31 | Limites de payload e requisições | xdrip | Passou |
| T32 | Sem segredo nem dado clínico em logs | xdrip, outbox | Passou |
| T33 | OpenAPI válido | xdrip, health | Passou |
| T34 | Encerramento gracioso | outbox, smoke | **Parcial**: encerramento pela API interna; SIGTERM no processo compilado só é verificado fora do Windows (CI ainda não executado) |
| T35 | Payload documentado do xDrip | adaptador, smoke | Passou por contrato; sem aparelho real |
| T36 | Regressão F1/F2 | suíte completa | Passou |
| T37 | Dados F2 após migration | ingestion_upgrade | Passou |
| T38 | Rotação mantém a identidade da fonte | xdrip | Passou |
| T39 | Reenvio após resposta perdida | xdrip | Passou |
| T40 | Jobs perdidos após publicar | outbox | Passou |
| T41 | Precisão decimal | xdrip | Passou |
| T42 | Revisão do stream sob concorrência | xdrip | Passou |
| T43 | Histórico manual + externo | xdrip | Passou |
| T44 | Lote parcialmente inválido | xdrip, adaptador | Passou |
| T45 | Métricas sem dado clínico ou credencial | xdrip, outbox | Passou (métricas são logs; não há traces) |

## 11. Carga (linha de base experimental, sem meta oficial)

`node tests/load/run.mjs` após `pnpm build` (k6 1.3.0 em Docker, uma máquina local Windows, pool da API com 4 conexões). Medida antes das correções da revisão, que não alteram o caminho de ingestão autenticada.

9779 requisições, 159,8 req/s, 0 erros. 52963 leituras gravadas (865/s) e 6151 duplicatas; leituras = identidades distintas = eventos.

| Cenário | p50 | p95 | p99 |
|---|---|---|---|
| Envio periódico (20 VUs) | 114 ms | 143 ms | 168 ms |
| Reenvio (20 VUs) | 63 ms | 78 ms | 117 ms |
| Lotes históricos de 300 (10 VUs) | 1,24 s | 1,52 s | 1,57 s |

Backlog de 52963 entregas com dois workers: 87 s (608/s), 0 falhas. Lotes grandes seguram uma conexão do pool e enfileiram os demais; o lock é por titular.

## 12. Revisão independente

Duas revisões somente leitura (segurança; integridade e outbox). Nenhum achado Crítico. Todos corrigidos e testados:

| Severidade | Achado | Correção |
|---|---|---|
| Alta | Após 100 fontes, uma fonte ativa antiga sumia da listagem, não podia ser revogada e escapava do limite | Posse verificada por consulta própria; listagem sempre inclui as ativas |
| Média | Falhas anônimas bloqueavam credenciais válidas no mesmo IP | Só falhas são limitadas |
| Média | Retenção limitada a 1000 eventos por hora | Continua enquanto o lote vier cheio |
| Baixa | Erro de processamento contado como erro de Redis, sem log | Log e contador próprios |

## 13. Limitações, riscos e pendências

- Sem validação com aparelho e versão reais do xDrip+; se o app mudar o formato, o contrato de teste não detecta.
- TLS depende de proxy, ainda não definido. O limite de falhas por IP precisará de proxy confiável configurado para ser efetivo por cliente.
- Limites de taxa em memória, para instância única.
- O Redis precisa de `noeviction` e persistência; a perda é recuperada pela reconciliação.
- Itens ignorados, rejeitados ou de erro de sensor não são guardados para auditoria.
- Sem resolução de conflitos (tela ou rota) nesta fase.
- Deduplicação por instante em milissegundos: se o app recalcular o horário de uma medição, ela entra como nova.
- Saída do processo do worker compilado com Redis fora não foi verificada.
- `audit`: 3 alertas moderados.
