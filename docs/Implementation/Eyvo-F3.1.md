# Eyvo • F3.1 — Correções de segurança e integridade da F3

Data: 23/12/2026. Branch `fix/backend-f3-1`, base `58f59f0` (F3). CI: ver seção 13. Contratos gerais em [`Eyvo-F3.md`](Eyvo-F3.md). Somente dados sintéticos; sem validação com aparelho real.

Referências: ADR-007 e ADR-011 conforme a especificação da F3.1 e os documentos já consultados na F3. As decisões abaixo são locais, não ADRs ratificados. O agente `opus-advisor` não existe no projeto e não foi usado.

## 1. Achados e reprodução

Os quatro foram reproduzidos em `58f59f0` por um teste temporário antes de qualquer correção.

| Achado | Severidade | Evidência no código da F3 |
|---|---|---|
| A01 códigos especiais | Alta | `sgv: 38` produzia apenas `sensorError: 1`; nada era guardado |
| A02 posse das entregas | Alta | duas chamadas simultâneas executaram o efeito duas vezes; a primeira, ao falhar depois, ainda reagendou (`retry`) e a segunda gravou `processed` |
| A03 limite após o banco | Média | com limite de 2 falhas, 10 requisições fizeram 10 consultas |
| A04 auditoria sem recurso | Média | `security_events` não tinha coluna de recurso |

## 2. A01 — Códigos especiais

### 2.1 O que o xDrip+ faz

Revisão `5312bd50e2b621825ae08ccf0298d1bb7ca2d553`.

| Local | Comportamento |
|---|---|
| `models/BgReading.java`, constantes | 38 é `BG_READING_ERROR_VALUE`; 39 e 400 são mínimo e máximo |
| `updateCalculatedValueToWithinMinMax` | cálculo abaixo de 10 vira 38 (erro); o restante é **limitado a 39–400** |
| `bgReadingInsertFromGluPro` | `-Infinity` vira 38 com o significado `LOW` |
| `BgReading.create` (LimiTTer) | bruto 12 é enviado como valor 12 (problema de leitura NFC) |
| `createFromRawNoSave` | falha de sanidade grava 0 |
| `utilitymodels/NightscoutUploader.java`, `populateV1APIBGEntry` | envia `(int)` do valor como `sgv`, sem campo de estado; `device` é `xDrip-<método>`, com a origem só se uma preferência estiver ligada |

Conclusão: o payload não permite saber o significado de um código. 38 é `ambiguous` (LOW ou erro de cálculo); 0 a 37 são `undetermined`. Valores de 39 a 400 continuam numéricos.

### 2.2 Solução

Tabela `glucose_sensor_states` (titular, fonte, `external_id = sgv:<ms>`, instante, código, classificação, `device` até 128 caracteres imprimíveis, tendência, recebimento), única por `(source_id, external_id, code)`.

- Gravada na mesma transação das leituras; falha desfaz o lote inteiro.
- Não é leitura: sem revisão do stream, sem evento, fora do histórico, sem sobrescrever nada.
- Código diferente no mesmo instante é outra ocorrência.
- Payload bruto não é guardado.

Resposta: `sensorError` continua contando as entradas com código de 0 a 38 (nome mantido por compatibilidade, apesar de 38 poder ser LOW). Campos novos: `specialStored` e `specialDuplicate`. `received = stored + duplicate + conflict + ignored + sensorError + rejected` continua válido.

**Proposta para a F4, não implementada:** expor os estados no histórico exige novo contrato público e decisão sobre como apresentá-los.

## 3. A02 — Posse da tentativa

Colunas `attempt_token` e `attempt_expires_at` (lease de 30 s).

- `begin` admite e conta em um único `UPDATE`: recusa entrega final, com lease vivo, pendente ainda em backoff ou com 5 tentativas.
- `complete`, `retry` e `fail` exigem o token; sem ele devolvem `stale` e não alteram nada.
- Execução recusada não consome tentativa.
- Entrega com 5 tentativas abandonadas é encerrada como `failed` / `ATTEMPTS_EXHAUSTED`; o contador não passa de 5.
- O reprocessamento manual limpa o token e invalida tentativas antigas.
- O PostgreSQL decide; os locks do BullMQ não são necessários para a correção.

A entrega continua **at-least-once**. O token protege o estado persistido, não o efeito externo: um aviso pode sair duas vezes, com o mesmo `eventId` e revisão. O Redis Pub/Sub do aviso `glucose.changed` não é durável (ADR-008); o contrato não mudou. Não há renovação de lease, pois o aviso é uma operação curta com prazo.

## 4. A03 — Admissão antes do banco

1. Cabeçalho fora do formato (40 hexadecimais): 401 sem consulta e sem contador.
2. Digest reconhecido (válido na última hora): conta no limite da fonte **antes** da consulta.
3. Digest desconhecido: reserva no orçamento de falhas do endereço (30 por 15 min); acima dele, sondagens limitadas (30 por min); teto global (600 por min). Recusa responde 429 sem consultar.
4. Toda requisição admitida consulta o banco: **não há cache de autorização**, e a revogação é imediata.

O endereço é o do socket; `X-Forwarded-For` é ignorado. Cada estrutura guarda no máximo 4096 chaves, e a memória guarda o SHA-256, nunca o segredo. Variáveis: `EYVO_XDRIP_REQUEST_LIMIT`, `FAILURE_LIMIT`, `PROBE_LIMIT`, `UNKNOWN_LIMIT` (1 a 10000). A API não usa Redis.

**Limitações aceitas, em instância única:**

- Quem consumir continuamente as sondagens de um endereço compartilhado mantém em 429 uma credencial **ainda não reconhecida** (nova, rotacionada, após reinício ou parada há mais de 1 h). Sem consultar o banco não há como distingui-la de um chute.
- Cerca de 20 endereços atacando esgotam o teto global, com o mesmo efeito para credenciais não reconhecidas de qualquer titular.
- Não há proteção distribuída.

## 5. A04 — Auditoria

`security_events` ganhou `resource_id` (fonte) e `credential_id` (linha da credencial), ambos opacos. Novo tipo `glucose_source.created`. Criação gera `created` e `issued`; rotação gera `revoked` (antiga) e `issued` (nova) na mesma fonte. Tudo na mesma transação da operação. Eventos anteriores ficam com as colunas nulas; nada foi inferido.

## 6. Migration e atualização

`20261223000200_hardening`, somente aditiva (tabela nova, quatro colunas, CHECK de tipos recriado). Testada em banco vazio e sobre um banco F3 populado com leituras manuais e xDrip, credencial, auditoria e entregas `pending`, `published`, `processed` e `failed`: nada alterado, nenhum recibo criado. Entregas antigas ficam sem dono (`attempt_token` nulo) e são admitidas normalmente.

**Procedimento:** pare a API e **todos os workers F3** antes de aplicar a migration. Um worker antigo não confere o token.

Códigos 0–38 enviados à F3 antes desta correção foram descartados e não são recuperáveis pelo servidor.

## 7. Matriz de testes

`adm` = `tests/xdrip_admission.test.ts`; `ad` = `tests/xdrip_adapter.test.ts`; `x`, `o`, `u`, `id` = `tests/integration/{xdrip,outbox,ingestion_upgrade,identity}.test.ts`.

| ID | Evidência | Resultado |
|---|---|---|
| T01–T05 | ad, x "special codes are kept apart" | Passou |
| T06 | x "stay with their owner and source" | Passou |
| T07, T08 | x "special codes are kept apart" | Passou |
| T09 | x "failure storing a state" (falha injetada) | Passou |
| T10 | x (revisões e eventos conferidos) | Passou |
| T11, T12, T18 | o "only one of two consumers" | Passou |
| T13, T14 | o "superseded attempt changes nothing" | Passou |
| T15 | o "cannot fail the delivery" | Passou |
| T16, T17 | o "recovered after its lease" | Passou |
| T19 | o F3-T29 | Passou |
| T20 | o "never pass the limit of five" | Passou |
| T21 | o "manual reprocessing invalidates" | Passou |
| T22 | o F3-T40 | Passou |
| T23 | o "cannot reopen a processed delivery" | Passou |
| T24, T25, T28, T30, T31 | adm (lookup espionado) | Passou |
| T26, T27, T29 | adm, x F3-T31 e F3-T04 | Passou, com a limitação da seção 4 |
| T32 | a API é composta e testada sem Redis (x, smoke) | Passou por construção; não há cenário que derrube o Redis durante um upload |
| T33–T37 | x "the audit names the source and credential" | Passou |
| T38 | x "without its audit record" (falha injetada) | Passou |
| T39 | id (suíte F1) | Passou |
| T40 | u "upgrades a populated F3 database" | Passou |
| T41 | suíte completa | Passou |
| T42 | x F3-T33, health | Passou |
| T43 | smoke, com o Redis perdido em execução e ausente desde o início | Falhou na CI em `28e81c8`; passou na CI em `49408ea` (seção 13) |
| T44 | o F3-T30/T34 e "shuts down while Redis is unreachable" | Passou |
| T45 | x e o F3-T32/T45 | Passou |

Asserções existentes alteradas só pelo contrato novo: lista de migrations, contagens do envelope, evento `glucose_source.created`, e o adaptador passa a devolver `states` em vez de `sensorError`.

## 8. Verificações

Node 24.24.0, pnpm 11.25.0, Windows: install congelado, prisma validate, generate, typecheck, lint, format, check.mjs (161), check:deps, git diff --check, **29 unitários e 78 de integração** (antes 17 e 64), build, smoke com processos compilados, audit (3 moderadas), Gitleaks em `src`, `tests` e `prisma`.

## 9. Desempenho

`node tests/load/run.mjs`, sem mudar carga nem critérios. A máquina estava instável (cerca de 700 MB livres e outros contêineres ativos), e o próprio commit da F3, que antes fez 159,8 req/s sem erros, não reproduziu o número. Rodadas pareadas:

| Rodada | F3 req/s · 503 · backlog/s | F3.1 req/s · 503 · backlog/s |
|---|---|---|
| 1 | 82 · 6 · 408 | 61 · 17 · 265 |
| 2 | 61 · 22 · 367 | 61 · 23 · 346 |
| 3 (ordem invertida) | 85 · 2 · 450 | 82 · 9 · 293 |

| Rodada 3, p50 / p95 / p99 | F3 | F3.1 |
|---|---|---|
| Periódico | 192 / 362 / 882 ms | 196 / 277 / 302 ms |
| Reenvio | 103 / 217 / 505 ms | 114 / 257 / 416 ms |
| Lotes de 300 | 1,84 / 2,29 / 2,41 s | 2,86 / 4,66 / 5,19 s |

Sem leituras duplicadas em nenhuma rodada (leituras = identidades = eventos) e sem entregas `failed`. **Não é possível concluir ganho nem regressão de ponta a ponta.** F3.1 teve mais 503 e backlog mais lento nas três rodadas, o que merece nova medição em máquina ociosa ou na CI.

Para isolar o mecanismo de posse: 10.000 entregas, dois workers, alternando as versões. Rodadas 2 e 3: F3 382 e 360/s; F3.1 446 e 421/s. A primeira rodada (a frio) foi descartada nos dois lados. O processamento do outbox não ficou mais lento. As medições do backlog HTTP não separam o efeito do ambiente.

Indisponibilidade temporária do Redis foi coberta pelos testes, não pela carga.

## 10. Observabilidade

A mensagem `ingest` traz `specialStored` e `specialDuplicate`; a `outbox` traz `stale`. Não há contador próprio de recusas de admissão nem de leases recuperados, e estados ambíguos não são contados à parte (consultáveis na tabela).

## 11. Revisão independente

Duas revisões somente leitura (integridade e concorrência; segurança e arquitetura). Nenhum achado Crítico ou Alto.

| Severidade | Achado | Tratamento |
|---|---|---|
| Média | T15 não exercitava a falha da tentativa superada | Teste reescrito |
| Média | Sondagens compartilhadas por endereço | Limitação registrada (seção 4) |
| Baixa | Teto global esgotável por poucos endereços | Limitação registrada |
| Baixa | Rajada de credencial reconhecida chegava toda ao banco | Corrigido, com teste |
| Baixa | Devolução podia atingir uma janela nova | Corrigido, com teste |

## 12. Riscos e pendências

- **Decisão pendente de semântica clínica:** no caminho de calibração local o xDrip+ limita o valor a 39–400. Um 39 pode significar "abaixo de 39", e um 400, "400 ou mais". Hoje são guardados como medições exatas, como na F3.
- Estados especiais não aparecem em nenhuma API.
- Sem validação com aparelho real; TLS e proxy confiável continuam pendentes antes de qualquer deploy.
- Carga a repetir em ambiente controlado.
- CI: reprovada em `28e81c8` e aprovada em `49408ea` (seção 13).

## 13. F3.1.1 — Encerramento do worker sem Redis

### 13.1 Falha

A [CI em `28e81c8`](https://github.com/Ioshuasl/eyvo/actions/runs/51473459960) falhou no smoke: o worker registrava `worker stopped` e o processo não saía em 20 s. Reproduzido em contêiner Linux (Node 24.24.0) em 4 de 4 execuções. A execução manual anterior que passou em 13 s foi um caso favorável de uma falha intermitente, e não bastava como evidência.

### 13.2 Causa raiz

Sem Redis, o `worker.close()` do BullMQ 6.9.0 pode nunca terminar: ele espera o laço de busca de jobs antes de parar o gerenciador de locks. O prazo da F3 abandonava a espera e chamava `worker.disconnect()`, o que resolvia a nossa Promise, mas deixava vivos:

- o timer de renovação de locks, que se reagenda a cada 7,5 s;
- em parte das execuções, o timer de reconexão da conexão bloqueante, uma cópia da conexão que o BullMQ cria e o código não fechava.

Os dois aparecem rastreados por `async_hooks` no processo parado. PostgreSQL e o publisher do aviso não participam: não sobrava socket deles.

Quanto ao laço não terminar: a leitura do ioredis indica que comandos em voo, guardados para reenvio, não são rejeitados quando a conexão é encerrada durante a reconexão. Isto é interpretação do código, não foi isolado em teste.

### 13.3 Solução

Em `src/infra/queue/job_queue.ts`, sem usar o encerramento gracioso do BullMQ: pausar o consumidor, esperar (até 5 s) que os jobs ativos tenham o resultado registrado no Redis e então `worker.close(true)`, que não espera o laço, para o gerenciador de locks e derruba a conexão bloqueante. Sem `process.exit`, sem aumentar prazos.

Uma primeira tentativa, que só impedia a reconexão durante o encerramento, falhou em 2 de 15 execuções e foi descartada.

### 13.4 Evidências

- Smoke em Linux: **40 de 40** execuções, encerramento dos dois workers sem Redis entre 16 ms e 2,4 s, saída 0.
- O smoke agora cobre também o worker iniciado sem Redis, e desconecta o próprio assinante antes de derrubar o Redis.
- Novo teste de integração: o fechamento espera o job ativo e não deixa job `active` no Redis.
- Windows e Linux: 29 unitários e 79 de integração, build e smoke. Windows: typecheck, lint, format, check:deps, check.mjs, git diff --check, audit (3 moderadas), Gitleaks.
- Arquivos: `src/infra/queue/job_queue.ts`, `tests/compiled_smoke.mjs`, `tests/integration/outbox.test.ts`.

### 13.5 Riscos remanescentes

- **Atualização de 27/12/2026:** esta correção era incompleta. Um worker que já tinha usado o Redis ainda podia não encerrar; causa e solução em [`Eyvo-F3.2.md`](Eyvo-F3.2.md), C1.

- Um job retirado da fila no instante entre a pausa e o fechamento fica `active` no Redis até a verificação de jobs parados; a entrega continua no PostgreSQL e é recuperada pelo lease.
- Um job que passe de 5 s no encerramento é abandonado, como antes.
- O comportamento depende do BullMQ; revisar o smoke ao atualizá-lo.
- [CI aprovada em `49408ea`](https://github.com/Ioshuasl/eyvo/actions/runs/52015734223), com todas as etapas, inclusive o smoke.
