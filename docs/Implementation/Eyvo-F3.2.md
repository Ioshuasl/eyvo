# Eyvo • F3.2 — Consolidação e homologação do backend

Data: 27/12/2026. Branch `fix/backend-f3-1`, base `230fbac`. Somente dados sintéticos. Sem funcionalidade nova e sem migration nova.

Estados usados aqui, que não são sinônimos: **implementado**, **validado localmente**, **validado na CI**, **publicado**, **integrado à main**, **homologado com aparelho real**, **pendente**.

| Entrega | Commit | Publicado | CI | Em `main` | Aparelho real |
|---|---|---|---|---|---|
| F0 | `6b9974d` | Sim | Aprovada | Sim | Não se aplica |
| F1 | `46f151f` | Sim | Aprovada (#3); reexecução reprovada (#6) no audit, corrigido na F2 | Sim (`c799905`) | Não se aplica |
| F2 | `faaf4fc` | Sim | Aprovada (#5) | Sim (`c799905`) | Não se aplica |
| F3 | `58f59f0` | Sim | Aprovada (#8) | Sim (`c799905`) | Pendente |
| F3.1 | `28e81c8` | Sim | Reprovada (#9, T43) | Sim (`c799905`) | Pendente |
| F3.1.1 | `49408ea`, `230fbac` | Sim | Aprovada (#10, #11) | Sim (`c799905`) | Pendente |
| F3.2 | `f50cc7c` | Sim | Aprovada (#12) | Sim (`c799905`) | Pendente |

## 1. Objetivo

Consolidar F0 a F3.1.1 numa base única e homologada localmente, com plano de integração em `main`, antes da F4.

## 2. Estado inicial

Árvore limpa, sem stash, uma worktree, nenhum PR aberto ou fechado. `main` local e remota em `6b9974d`. Todas as branches locais iguais às remotas. Pastas `.agents/` e `.codex/` não rastreadas, alheias a esta entrega e não alteradas.

## 3. Grafo de branches

Histórico **linear**, sem merges, sem commits exclusivos fora da branch mais recente:

```
983f2b9 ─ 6b9974d ─ 9128bb8 ─ 46f151f ─ d17727b ─ faaf4fc ─ 4f436b8 ─ 81f9211 ─ 58f59f0 ─ 28e81c8 ─ 49408ea ─ 230fbac
          main (F0)           backend-f1           backend-f2           repo-git    backend-f3  └── fix/backend-f3-1 ──┘
```

| Branch | HEAD | À frente de `main` | Exclusivos em relação a `fix/backend-f3-1` | Integração própria |
|---|---|---|---|---|
| `main` | `6b9974d` | 0 | 0 | Destino |
| `feat/backend-f1` | `46f151f` | 2 | 0 | Desnecessária |
| `feat/backend-f2` | `faaf4fc` | 4 | 0 | Desnecessária |
| `chore/repo-git` | `81f9211` | 6 | 0 | Desnecessária |
| `feat/backend-f3` | `58f59f0` | 7 | 0 | Desnecessária |
| `fix/backend-f3-1` | `230fbac` | 10 | 0 | **Candidata** |

## 4. Estratégia de integração

`fix/backend-f3-1` já contém todas as fases por ancestralidade. Um único PR para `main`, com merge commit, preserva os commits de cada fase. Merges em sequência não acrescentariam nada: os PRs intermediários seriam subconjuntos deste, e a ponta da F1 sozinha falha no audit. Nenhuma branch, worktree ou merge local foi necessário.

## 5. Commits abrangidos

Os dez de `9128bb8` a `230fbac`, mais `f50cc7c` (F3.2) e dois só de documentação, `256b9d3` e `4f5e397`: 13 no total. Nenhuma mensagem contém o rastro proibido pelo projeto. `9128bb8` é um `wip` publicado; permanece porque o histórico publicado não é reescrito.

## 6. Auditoria arquitetural

Sem P0 ou P1. Conformes: fronteiras entre packages, ownership das tabelas (inclusive em SQL cru), contratos públicos, services e repositories por ação, ausência de `actions/`, de ciclos, de `any` explícito, supressões e `process.exit`.

Backlog: `check.mjs` e dependency-cruiser não verificam ownership de tabelas, reexportação de repository em `*_public.ts` nem controller que importe repository (P2, sem violação atual); tipo importado de service em `user_show_repository.ts` (P3); `res.locals` sem tipo em dois controllers (P3); agendamento do worker em `bootstrap/` (P3).

## 7. Auditoria de segurança

Sem P0 ou P1. Verificados: cadastro atômico, Argon2id, RS256 com algoritmo, emissor, audiência e `kid` fixados, refresh opaco com rotação sob lock e detecção de reuso, logout e revogação imediatos, isolamento por titular em todas as consultas, credencial da fonte reconferida sob lock, admissão antes do banco, códigos 0 a 38 separados, `/docs` só em desenvolvimento, logs sem segredo nem valor clínico.

Defeitos confirmados foram corrigidos (seção 10). Os que dependem de deploy ou decisão estão nas seções 14 e 16.

## 8. Auditoria de migrations

Quatro migrations em ordem cronológica, cada uma alterada por um único commit. Nenhuma publicada foi modificada. Cenários executados em PostgreSQL 17 descartável:

- **A, instalação limpa:** todas aplicadas, sem drift em relação ao schema Prisma; API, integração e smoke sobre o resultado.
- **B, F3 para `20261223000200_hardening`:** banco populado com os quatro estados de entrega; leituras, credenciais, auditoria e entregas preservadas; sem drift.
- **Evolução:** F1 para a frente e F2 para a frente, também com dados.

O teste B não inicializa a aplicação sobre o banco migrado; isso é coberto só pela igualdade de schema. API e workers F3 precisam parar antes do hardening; agora está no README.

## 9. Auditoria de concorrência e resiliência

Garantias reais:

- Leitura, revisão, evento e entrega são gravados juntos ou não são gravados. Reenvio não duplica leitura nem evento.
- O aviso é entregue **pelo menos uma vez**; pode repetir e chegar fora de ordem, com o mesmo `eventId` e `revision`. Não há garantia de exatamente uma vez.
- `processed` significa que o Redis aceitou a publicação, mesmo sem assinantes. Quem está desconectado perde o aviso e precisa ler o banco.
- Um token por tentativa impede que uma tentativa superada altere o estado.
- Cinco tentativas levam a `failed`, que exige `--requeue-failed`.

| Cenário | Evidência |
|---|---|
| Worker com Redis; sem Redis desde o início; restaurado depois | F3-T22, F3-T23/T24, smoke |
| Redis cai e volta com o worker em execução | novo, integração |
| PostgreSQL cai e volta com o worker em execução; encerrar sem PostgreSQL | novo, integração |
| Encerrar sem Redis, com conexão já usada | smoke reforçado e ensaio de 96 encerramentos |
| Encerrar com job ativo | F3.1.1 |
| Job além dos 5 s de drenagem, recuperado por outro worker | novo, integração |
| Lease expirado e recuperação por outra instância | F3.1-T16/T17 |
| Sem efeito persistente duplicado | F3-T29, F3.1-T11/T12/T18, F3-T14 |

**Recuperação de job abandonado:** 60,4 a 60,6 s em quatro medições em Linux; em uma execução no Windows passou de 90 s. O BullMQ verifica jobs parados a cada 30 s: uma verificação marca e outra libera, e às vezes uma é pulada porque a trava anterior ainda não expirou.

## 10. Correções realizadas

| ID | Sev. | Problema e causa | Solução | Prova |
|---|---|---|---|---|
| C1 | **P1** | O worker que já tinha usado o Redis e o perdia não encerrava. A F3.1.1 era incompleta: depois do fechamento, o laço de busca do BullMQ chama `connect()` na cópia bloqueante, que reconectava para sempre. O T43 antigo derrubava o Redis logo após o início do worker, sem garantir que ele já usava a conexão | `consumer_connection.ts`: o consumidor é dono das cópias e, depois de aposentadas, elas recusam reconexão. Sem `process.exit` nem aumento de prazo | Smoke reforçado falhava em 7 de 8 execuções; teste de integração novo falha no código antigo |
| C2 | P2 | Banco parado, reiniciado ou lento respondia 500 em vez de 503. O código lia `meta.code`, que o Prisma 7 não preenche | `driver_failure.ts` lê SQLSTATE e tipo do adaptador; 57014 incluído | Testes de corte, reinício e timeout |
| C3 | P2 | Instantes dependiam do fuso do banco: em `America/New_York`, 02:30Z foi gravado cinco horas depois e voltou como 03:30Z | `TimeZone=UTC` na sessão | Teste com banco em outro fuso |
| C4 | P2 | Erros 500 e falhas do worker sem causa no log | `error_summary.ts`: classe, código e SQLSTATE; nunca mensagem ou metadados | Teste unitário e asserções de log |
| C5 | P2 | A limpeza do outbox apagaria a entrega pendente de um segundo consumidor. Latente: hoje só há um | Só remove eventos que todos receberam | Teste novo |
| C6 | P3 | Relógio atrasado impedia revogar uma credencial (500 pelo CHECK) | `GREATEST(now, created_at)` | Teste novo |
| C7 | P3 | Entrega concluída durante a publicação desfazia a marcação de todo o lote | Filtro de estado | Teste novo |
| C8 | P3 | Limpeza com falha tomava todos os ciclos do worker | Nova tentativa após 60 s | Sem teste próprio |
| C9 | P3 | Texto do OpenAPI dizia que códigos especiais não são guardados | Descrição corrigida; contrato igual | Validação do OpenAPI |
| C10 | — | Portas locais coincidiam com outros projetos | PostgreSQL 15433, Redis 16380, API 3310 e projeto Compose `eyvo` | `docker compose config`; portas livres |

C2 muda o status de 500 para 503 nessas falhas; 503 já fazia parte do contrato.

Arquivos novos: `infra/queue/consumer_connection.ts`, `infra/database/driver_failure.ts`, `infra/observability/error_summary.ts`, `tests/error_summary.test.ts`. Dependências e lockfile sem alteração.

## 11. Matriz de testes

| Suíte | Antes | Depois | Motivo |
|---|---|---|---|
| Unitários | 29 | 30 | Resumo de erro |
| Integração | 79 | 89 | Dez cenários das seções 9 e 10 |
| Smoke | 1 | 1 | T43 prova a conexão antes da queda |

Nenhum teste ignorado, desabilitado ou enfraquecido. PostgreSQL 17 e Redis 7 reais, por Testcontainers, em portas aleatórias; nenhum banco compartilhado foi usado.

## 12. Evidências de execução

Node 24.24.0, pnpm 11.25.0, `postgres:17-alpine`, `redis:7-alpine`. Windows 11, 8 GB de RAM; Linux em contêiner `node:24-slim`, VM Docker de 3,7 GB.

| Verificação | Windows | Linux |
|---|---|---|
| Install congelado, prisma validate, generate | Passou | — |
| Typecheck, lint, format, check.mjs, check:deps, `git diff --check` | Passou | — |
| Unitários | 30 de 30 | 30 de 30 |
| Integração | 89 de 89 (154 s) | 89 de 89 (244 s, um arquivo por vez) |
| Build e smoke | Passou | Passou |
| Audit | 3 moderadas | — |
| Gitleaks, arquivos e 12 commits do histórico | Sem achados | — |

Encerramento sem Redis, em Linux, com C1:

- Ensaio direto, duas baterias: **96 de 96** com saída 0; 46 ms a 4,7 s, mediana de 2,1 s. Inclui Redis voltando durante o encerramento e Redis disponível.
- Smoke completo: 26 de 27. A falha ocorreu antes do encerramento: a máquina estava sobrecarregada por três pistas simultâneas, uma entrega excedeu o limite do banco e aguardava a reconciliação de 60 s, maior que a espera de 30 s do smoke.
- Uma falha adicional veio do laço de medição antigo, ainda ativo durante a troca do build. Foi descartada por origem ambígua, e a bateria foi repetida em contêiner reiniciado.

Execuções reprovadas no caminho: integração no Windows com 1 falha por limite curto do teste de job abandonado e com 1 falha que revelou parte do C2; integração em Linux com 7 falhas de tempo de conexão, com todos os arquivos em paralelo e a máquina sem memória livre.

## 13. Revisões independentes

| Etapa | Agente | Modelo solicitado | Resultado |
|---|---|---|---|
| Git | Agente principal | Opus 5.6 | Histórico linear; subagente dispensado para não duplicar |
| Arquitetura | `software-architect` | Sonnet | 2 P2, 5 P3 |
| Segurança e concorrência | `security-reviewer` | Opus | 5 P2, 5 P3 |
| Testes e CI | `quality-engineer` | Sonnet | Lacunas de resiliência, cobertas |
| Documentação | `documentation-maintainer` | Sonnet | Divergências, corrigidas ou registradas |
| Revisão A | `security-reviewer` | Opus | Sem P0 ou P1, inclusive no delta do C1 |
| Revisão B | `code-reviewer` | Sonnet | Sem P0 ou P1, inclusive no delta do C1 |

O C1 e a parte principal do C2 não foram vistos pelas auditorias; surgiram da execução. As revisões foram estáticas. O ambiente aceita escolher a família do modelo, sem confirmar a versão exata usada pelo subagente. O Outline não foi consultado nesta etapa; valeram as regras locais do repositório.

## 14. Pendências conhecidas

- **P01, saturação 39 e 400:** guardados como medições exatas, sem marca. No caminho de calibração local o xDrip+ limita o valor a 39–400, então 39 pode ser "abaixo de 39" e 400, "400 ou mais". O próprio Nightscout exclui 39 da média recente (`bgnow.js`, `mgdl > 39`). Hoje nenhum cálculo usa o valor, então não compromete o comportamento atual, mas bloqueia alertas, médias e cálculos. Alternativas: (a) manter e documentar; (b) **recomendada:** expor uma marca `possível limite do sensor`, derivada na leitura, sem mudar o valor guardado; (c) separar como os códigos especiais, o que esconderia hipoglicemias do histórico.
- **P02, aparelho real:** pendente. Roteiro: aparelho de teste sem dados de paciente, ambiente isolado com TLS; cadastrar a fonte; enviar leituras de fonte simulada do xDrip+; conferir valor, instante, fuso e tendência; modo avião e reenvio; revogar e rotacionar a credencial; reiniciar API, worker, Redis e PostgreSQL; comparar a contagem do aparelho com a do banco.
- **P03, carga:** não executada. A máquina tinha menos de 1 GB livre e outros projetos em uso, e o resultado seria tão inconclusivo quanto o anterior. Não há meta aprovada, e o script não tem limites que reprovem.
- **P04, dependências:** três alertas moderados (`minimatch` GHSA-g3hv-75wg-m249 e GHSA-c859-jr93-m5j4; `glob` GHSA-3g3m-2fjr-6pw4), todos transitivos do Testcontainers. `pnpm audit --prod` não encontra nenhum. A correção exige versão principal nova; aguardar o Testcontainers.
- **P05, TLS e proxy:** exigidos na documentação, sem configuração definida. `X-Forwarded-For` é ignorado, então não há spoofing; em troca, atrás de um proxy todos os clientes dividem o mesmo limite por IP (10 cadastros e 30 logins por 15 minutos no total). **Bloqueia deploy.**
- **P06, jobs abandonados:** suficiente para o escopo atual (seção 9). Depende de detalhes internos do BullMQ; repetir smoke e ensaio a cada atualização.
- **P07, `main` sem proteção:** sem regra alguma, em repositório **público**. Proposta: exigir PR e o check `verify`, bloquear force push e exclusão; revisão obrigatória só quando houver um segundo mantenedor.

Backlog sem bloqueio: índice para a limpeza do outbox (exige migration); bloqueio de login por e-mail com dez tentativas erradas; limitador em memória com teto de chaves; auditoria com horário anterior ao da revogação sob relógio atrasado; `options` na `DATABASE_URL` anula o UTC; erros de rede incomuns (EAI_AGAIN, EHOSTUNREACH) ainda saem como 500; ações e imagens da CI sem digest; CI varre só os arquivos atuais; ausência de `Eyvo-F2.md`.

## 15. Riscos residuais

- Um commit cujo resultado se perde com a conexão responde 503. Leituras são idempotentes; um refresh repetido encerra a sessão, e uma fonte criada pode ficar sem segredo entregue.
- Um job acima de 5 s no encerramento é abandonado e leva de 60 a mais de 90 s para voltar.
- Uma leitura com data futura fica no topo do histórico.

## 16. Decisões que exigem aprovação

1. Abertura e merge do PR para `main`: autorizados pelo responsável e feitos em 27/12/2026 (seção 21).
2. Proteção da `main`.
3. Semântica de 39 e 400 (P01) e regra para leitura com data futura, ambas antes de a F4 derivar uma "leitura atual".
4. Proxy confiável e limites por IP, antes de deploy.
5. Migration com índice de limpeza, quando houver volume.

## 17. Plano de integração remota

1. Commit e push da F3.2 em `fix/backend-f3-1`: feito, `f50cc7c`.
2. [CI aprovada em `f50cc7c`](https://github.com/Ioshuasl/eyvo/actions/runs/52133913627), com todas as etapas.
3. Um PR:
   - **Origem e destino:** `fix/backend-f3-1` para `main`.
   - **Título:** `feat(backend): integra identidade, glicemia e ingestão xDrip+ (F1 a F3.2)`.
   - **Descrição:** objetivo, base, commits por fase, verificações da seção 12 e pendências da seção 14.
   - **Dependências:** nenhuma.
   - **Estratégia:** merge commit, sem squash nem rebase.
   - **Gate:** job `verify`.
   - **Risco:** inclui um commit `wip` intermediário; `main` não tem ambiente implantado.
4. CI de `main` após o merge: aprovada (seção 21). O PR foi integrado com o título sem o sufixo de fases, conforme o roteiro de encerramento.
5. Branches antigas permanecem até pedido explícito de exclusão.

## 18. Critérios de aceite

| ID | Estado | Evidência |
|---|---|---|
| AC01–AC04 | PASS | Seções 2 a 5 |
| AC05 | PASS | `.agents/` e `.codex/` intactas |
| AC06, AC07 | PASS | Seção 6; check:deps e check.mjs |
| AC08–AC11 | PASS | Seção 12 |
| AC12 | PASS | Cenário A |
| AC13 | PASS | Cenário B, com a ressalva da seção 8 |
| AC14–AC17 | PASS | Seção 12 |
| AC18 | PASS | T43 reforçado; 96 de 96 encerramentos |
| AC19 | PASS | Seção 9 |
| AC20–AC22 | PASS | Seções 7, 12 e 14 |
| AC23, AC24 | PASS | C1 corrigido; nenhum P0 ou P1 aberto |
| AC25–AC29 | PASS | Seções 13 a 17 e `STATE.md` |
| AC30 | PASS | Publicação, PR, merge e documentação autorizados em 27/12/2026 |
| AC31 | PASS | PR 1 integrado em `c799905` (seção 21) |
| AC32 | PASS | CI da `main` aprovada em `c799905` (seção 21) |
| AC33 | PASS | Seção 20: condição 1 atendida; 2 e 3 são insumos do plano da F4 |

## 19. Status final

**F3.2 CONCLUÍDA — MAIN HOMOLOGADA.** F1 a F3.2 estão em `main` e a CI do merge commit foi aprovada. É uma homologação técnica: não vale como homologação clínica, validação com aparelho real nem prontidão para produção.

## 20. Condições para início da F4

1. PR integrado e CI de `main` aprovada: **atendida em 27/12/2026**.
2. Decisão sobre 39 e 400 e sobre datas futuras, se a F4 exibir uma leitura atual.
3. A F4 deve considerar que o aviso não é durável, traz `streamId` e não o titular, e que o histórico não expõe `revision`: a recuperação precisa vir do banco.
4. O plano da F4 (SSE) ainda precisa definir: reconciliação de eventos, isolamento e autorização das conexões, avisos duplicados ou fora de ordem e recuperação do estado após desconexão.

## 21. Integração em `main`

| Item | Valor |
|---|---|
| PR | [PR 1](https://github.com/Ioshuasl/eyvo/pull/1), `fix/backend-f3-1` para `main` |
| Data | 27/12/2026, 14:10 (UTC−3) |
| Estratégia | Merge commit, sem squash nem rebase |
| `main` anterior | `6b9974d` |
| Candidato | `4f5e397` (13 commits à frente, nenhum atrás) |
| Merge commit | `c799905791d8f4e67f4c34a648f23782f61a26ae` |
| Diferença entre `main` e o candidato | Nenhuma |

| Gate | [CI do PR](https://github.com/Ioshuasl/eyvo/actions/runs/52142521629), `4f5e397` sobre `6b9974d` | [CI da `main`](https://github.com/Ioshuasl/eyvo/actions/runs/52142967947), `c799905` |
|---|---|---|
| Job `verify` | Aprovado | Aprovado |
| Gitleaks | Sem achados | Sem achados |
| Install congelado, prisma validate e generate | Passou | Passou |
| Typecheck, lint, format | Passou | Passou |
| `check.mjs` | 164 arquivos | 164 arquivos |
| `check:deps` | 178 módulos, sem violações | 178 módulos, sem violações |
| Unitários | 30 de 30 | 30 de 30 |
| Integração | 89 de 89 | 89 de 89 |
| Build e smoke | Passou | Passou |
| Audit (limite `high`) | Passou, 3 moderadas | Passou, 3 moderadas |

Nenhum teste ignorado. Branches antigas preservadas; proteção da `main` não alterada. As pendências da seção 14 e os riscos da seção 15 continuam abertos.
