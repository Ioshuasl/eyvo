# Eyvo F5 — RF-011, sincronização de glicemia

## Plano anterior ao código • 31/12/2026

Base local feat/backend-f5 sobre origin/feat/backend-f4 (4d23aa3), sem merge. [CI F4 aprovada](https://github.com/Ioshuasl/eyvo/actions/runs/52168238433), sem PR ou aceite externo registrado. Sem bloqueio técnico identificado. Fontes consultadas no Outline [09](https://outline.ioshuavps.com.br/doc/09-persistencia-dados-e-sincronizacao-wDKSOOszlJ) (ADR-002, 009 e 010), [11](https://outline.ioshuavps.com.br/doc/11-claude-code-qualidade-e-plano-de-entregas-T1rzyr1Pqb) (ADR-015 e 016), 02, baseline, memória, relatórios F1–F4 disponíveis, schema, migrations e OpenAPI locais.

- Glucose é o único dono. Reutilizar F1 em toda requisição. Em backend/src/packages/glucose, glucoseEndpoint → GlucoseController → GlucoseSynchronizeService → port → GlucoseReadingSynchronizeRepository, composição em glucose_module e contrato no adapter OpenAPI. Sem acesso cruzado, dependência, migration ou tabela nova. Testes em backend/tests.
- Entrada pelo POST /api/v1/glucose/readings existente, uma operação manual por chamada. Cliente persiste UUID externalId como identidade permanente por fonte e usa o mesmo UUID como Idempotency-Key em cada tentativa. Corpo estrito F2. Chave por ator/titular/operação durante 24 h. Digest normalizado divergente gera 409 sem expor valores. Lock do stream serializa leitura, revisão e outbox na mesma transação. Após resposta perdida repetir sem trocar IDs.
- GET /api/v1/glucose/sync?limit=25&cursor=… sem corpo. Máximo 100. Sem cursor começa em zero. data com leituras incluindo revision decimal, meta.revision (teto), meta.currentRevision (observada), meta.pagination.nextCursor nulo no fim, meta.checkpoint somente no fim (null durante paginação). Strings bigint, comparação numérica. Não usar cursor histórico.
- Cursor opaco assinado com domínio próprio, versão, titular, limite, última revisão e teto fixo ou marcador de nova rodada, expiração 24 h. Assinatura efêmera por processo como F4, documentar reinício. Inválido ou expirado retorna 400 e exige recomeçar sem cursor. Revalidar titular antes da consulta. Limitar concorrência por processo e titular, responder 429, sem registrar tokens, URL ou conteúdo.
- RepeatableRead por página, buscar por owner_id e revision > posição e <= teto em ordem crescente com limit+1 pelo índice único existente. Escritas posteriores ficam para o checkpoint seguinte. Imutabilidade e lock por titular tornam o corte estável. Sem depender de SSE ou Redis. Persistir página e cursor juntos, reaplicar por id, manter fila offline durante recuperação.
- Histórico preservado sem expurgo. Edição e exclusão desabilitadas até decisão sobre correções, tombstones, retenção e recuperação. Pendências F4 de proxy, TLS, ACL, vagas de stream, sensor e datas futuras permanecem fora desta fatia.
- Matriz prevista conforme pedido §11. Autenticação ausente/inválida/expirada/revogada/inativa/xDrip e isolamento. Vazio, inicial, incremental, múltiplas páginas, retomada, expiração, bigint, escritas concorrentes, dois dispositivos e titulares. Replay, divergência, rollback, indisponibilidade, limites, logs, revisão/evento único, REST/SSE, OpenAPI, carga e regressão F1–F4.

## Contrato implementado

O cliente mantém uma fila local por conta. Antes de transmitir, fixa o UUID, horário UTC, unidade, valor decimal textual e notas opcionais. Envia uma leitura por vez no POST F2, com Bearer e JSON até 16 KiB. O UUID comum ao cabeçalho e ao corpo é convenção do cliente offline. A rota continua aceitando chaves F2 distintas do UUID. Em 201, associar o id canônico ao externalId e retirar a operação da fila. Em falha de transporte, repetir a mesma intenção. Em 409 IDEMPOTENCY_KEY_REUSED ou EXTERNAL_ID_CONFLICT, separar para revisão, sem sobrescrever, trocar ID ou repetir automaticamente. A chave vencida pode ser reutilizada pelo protocolo legado, mas a unicidade (fonte, externalId) permanece. Não deduplicar por valor ou data.

O GET usa o Bearer da sessão atual. Na raiz do envelope, data contém a representação histórica acrescida de revision por registro. meta contém requestId, revision, currentRevision, pagination.nextCursor e checkpoint. O corte inclui leituras manuais e xDrip, preservando source e trend. O identificador canônico para aplicar a página é id. O cliente não deve usar externalId isoladamente entre fontes. O horário de medição pode retroceder entre páginas.

| Situação | Conduta |
| --- | --- |
| Primeira rodada ou reconstrução | Omitir cursor. Salvar a página e o próximo cursor atomicamente, inclusive se o cliente já reconhece os registros. |
| Há outra página | Reenviar nextCursor com o mesmo limit. checkpoint vem nulo. O teto permanece fixo. |
| Fim, mesmo vazio | nextCursor vem nulo. Salvar checkpoint e usá-lo como cursor da próxima rodada. Se currentRevision superar revision, iniciar logo outra rodada. |
| 400 INVALID_CURSOR | Assinatura, escopo, validade ou posição inválidos. Recomeçar do zero, preservando pendências. |
| 401 ou 422 | Reautenticar ou corrigir a entrada antes de tentar novamente. Cursor vazio ou acima de 512 caracteres viola o schema. |
| 429 ou 503 | Conservar a posição. Respeitar Retry-After de 1 s no 429 e usar espera progressiva com variação nas falhas transitórias. |

O cursor inclui domínio glucose-sync, versão 1, UUID do titular, tamanho, posição exclusiva, teto inclusivo ou nulo e vencimento em milissegundos. Usa o helper HMAC-SHA256 existente e chave aleatória exclusiva da instância. A assinatura protege integridade, sem sigilo do conteúdo. Evitar registro da query também no proxy. A validade de 24 h conta da emissão de cada cursor. Reinício ou troca de instância invalida o cursor. Em múltiplas réplicas sem afinidade, a recuperação pode reiniciar repetidamente. Antes de escalar, definir distribuição e rotação do segredo ou afinidade.

### Concorrência e operação

A escrita serializada no stream impede uma revisão menor de aparecer após o commit de uma maior. A página lê revisão e registros na mesma transação RepeatableRead. Cada página abre uma transação curta própria. O índice (owner_id, revision) atende ao intervalo crescente. O protocolo aceita lacunas numéricas. Só é correto avançar até o teto porque as leituras desta fase são imutáveis e não expiram. Para implementar edições, exclusões ou filtragem futura, rever o protocolo antes de mudar essa premissa.

Admissão após autenticação com até duas consultas de sincronização por titular e três totais por instância, abaixo das quatro conexões do pool. A vaga é liberada em finally. Os limites não cobrem a autenticação nem equivalem a limitação de frequência distribuída. O log HTTP inclui a operação fixa glucose.sync, status, método, duração e requestId, sem query, conteúdo ou identificador do titular. SSE avisa e pode falhar. A rodada REST funciona sem Redis.

## Matriz e rastreabilidade

| Evidência | Cenários |
| --- | --- |
| tests/glucose_sync.test.ts | Limite bigint de PostgreSQL, assinatura, escopo, troca de segredo, TTL exato, posição futura, concorrência global e individual, liberação após falha. |
| tests/integration/glucose.test.ts F5-01 | Sem token, token inválido, sessão expirada com JWT válido, revogação e conta inativa, inclusive escrita. |
| F5-02 | Vazio, duas sessões, três páginas, replay da página interrompida, duas escritas concorrentes incluindo medição antiga, nova rodada sem lacunas e comparação REST. |
| F5-03 e testes F2 | Titulares simultâneos, operações simultâneas, resposta descartada após commit e reenvio, divergência, uma revisão e um evento, retenção de 24 h, rollback, FK, limites, logs e cursor cruzado. |
| F5-04 | Revisão acima de 2^53, expiração com nova sessão, reconstrução completa, no-store e campos OpenAPI. |
| F5-05 | Credencial xDrip recusada no GET e 100 leituras importadas pelo caminho legítimo. |
| F5-06 | 20 pares de requisições, rajada de 12 e recuperação após pressão. |
| F5-07 | Falha injetada no snapshot, 503 sanitizado e sucesso com o mesmo checkpoint. |
| tests/health.test.ts, tests/compiled_smoke.mjs e regressão | SwaggerParser, inventário exato de rotas, emissão do worker, SSE e recuperação incremental pelo binário compilado. |

## Auditoria independente

- CRITICAL e HIGH — nenhum achado na revisão de isolamento, lock, deduplicação, intervalo por revisão e retomada. Não há escrita clínica nova nem SQL fora de glucose.
- MEDIUM — chave efêmera limita o uso com réplicas, conforme descrito acima. Aceitável para a instância local. O cliente deve tratar 400.
- LOW — tipos de meta incompletos, operação indistinguível nos logs e cache-control duplicado. Corrigidos ao retomar a sessão principal uma vez. A lista fechada de rotas do teste de contrato foi ampliada sem retirar as rotas anteriores.
- Execução principal Opus 5.6, testes unitários Sonnet 5.6, em sequência, com modelos confirmados e sem permissões recusadas. Planejamento, testes integrados, auditoria e gates conduzidos pelo líder. Nenhum dado clínico real. A perda da resposta de escrita é simulada descartando o resultado já confirmado pelo servidor.

## Arquivos

Em backend/src/packages/glucose foram criados adapters/signed_sync_cursor.ts, ports/glucose_sync.ts, repositories/glucose_reading_synchronize_repository.ts, schemas/glucose_synchronize_schema.ts e services/glucose_synchronize_service.ts. Foram alterados glucose_module.ts, adapters/glucose_openapi.ts, controllers/glucose_controller.ts e endpoints/glucose_endpoint.ts. A composição existente em bootstrap já injeta o snapshot necessário.

Também alterados backend/src/app.ts, backend/src/infra/http/openapi.ts, backend/src/infra/http/responses/success.ts e, em backend/tests, health.test.ts, integration/glucose.test.ts e compiled_smoke.mjs. Criados backend/tests/glucose_sync.test.ts e este relatório. Atualizados docs/memory/STATE.md e DECISIONS.md na worktree da fase.

## Validação local

Windows, Node 24.24.0, pnpm 11.25.0, Docker Desktop, PostgreSQL 17 e Redis 7 descartáveis. Os comandos pnpm foram executados a partir de backend, com instalação congelada em worktree nova. O comando com --dir na raiz falhou na descoberta do workspace e foi substituído pela execução no diretório da aplicação.

| Verificação | Resultado |
| --- | --- |
| pnpm install --frozen-lockfile, pnpm exec prisma validate e pnpm generate | Aprovados. Nenhuma alteração no lockfile ou schema. |
| pnpm typecheck, pnpm lint, pnpm format, pnpm build | Aprovados. |
| node tools/eyvo/check.mjs na raiz e pnpm check:deps | Aprovados. 188 arquivos e grafo de 202 módulos com 586 dependências. |
| pnpm test --no-file-parallelism | 58/58 em oito arquivos. Primeira passagem com 57/58 pela lista antiga de rotas. SwaggerParser e inventário atualizados e aprovados. |
| pnpm test:smoke | Aprovado com API e worker compilados, revisões 1 e 2, checkpoint, avisos e Redis descartável. Windows não entrega SIGTERM POSIX ao filho. |
| pnpm audit --audit-level high | Exit 0 com oito moderadas e uma baixa. Sem atualização de dependências nesta fase. |

A primeira execução integrada completa começou antes da correção de observabilidade e terminou com 117/118. O teste F5-07 falhou na asserção do marcador de operação. O arquivo de glicemia passou em processo novo (19/19). A execução final em série usa um processo novo para validar toda a árvore estabilizada.

Não executados por escopo ou ambiente — validação local Linux, cliente móvel, carga de produção e aparelho xDrip real. Sem migration F5 a aplicar. Alterações locais de orquestração permanecem isoladas no checkout original.

### Resultado final

- pnpm test:integration --no-file-parallelism --reporter=verbose --silent=false aprovado em 307,16 s, 118/118 em nove arquivos, incluindo banco vazio, diff de schema, upgrades históricos, REST, SSE, rollback e recuperação de dependências.
- F5-06 com uma leitura sintética por página. Nas 40 consultas em pares houve 40 sucessos. Na rajada de 12 houve três sucessos e nove respostas 429 com Retry-After. A consulta de recuperação passou. P95 das 43 respostas 200 medidas foi 30 ms. É uma amostra local com Supertest, sem estimativa de capacidade de produção.
- git diff --check e Gitleaks v8.24.2 em src, tests e prisma aprovados. Nenhum gate local aplicável permaneceu reprovado.

**Parecer — APROVADO COM RESSALVAS** para a fatia local de inclusão e recuperação. O próximo passo é avaliação externa da F4 e da F5 antes de integração ou avanço de fase. A aprovação não abrange operação clínica, produção ou escalabilidade entre réplicas.

## Publicação em 31/12/2026

A implementação foi publicada em [936aaed](https://github.com/Ioshuasl/eyvo/commit/936aaed6f330a9d1ea27408a6e78cc6fcb74bfa0) na branch feat/backend-f5, sobre a F4 em 4d23aa3. A [CI Backend no GitHub Actions](https://github.com/Ioshuasl/eyvo/actions/runs/52896190553) concluiu com sucesso em Ubuntu. Passaram o Gitleaks, a instalação congelada, Prisma, tipagem, lint, formatação, arquitetura, dependências, testes unitários e de integração, build, smoke compilado e auditoria no limite high.

A F5 permanece separada da main, sem PR ou merge. A aprovação da CI não altera as ressalvas técnicas nem inicia a fase seguinte.
