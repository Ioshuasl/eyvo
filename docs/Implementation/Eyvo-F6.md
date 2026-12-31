# Eyvo F6 • Registro de administrações de insulina (RF-004, primeira fatia)

Data: 31/12/2026. Branch `feat/backend-f6`, base `295a00e`. Autorizada pelo PO. Somente dados sintéticos.

**Entrega funcional 7297a47 publicada com ressalvas. [CI aprovada](https://github.com/Ioshuasl/eyvo/actions/runs/52985970519). Integração à main aguarda o PO.**

## Escopo

Registro e histórico de insulina **efetivamente administrada**. Nada é calculado, recomendado ou administrado. Sugestões e intenções não são armazenadas. Bolus pertence a `insulin`; não há package `bolus`.

## Contrato HTTP

`POST` e `GET /api/v1/insulin/administrations`, com Bearer. O titular vem sempre da sessão. O contrato completo está no OpenAPI.

| Campo | Regra |
|---|---|
| `externalId` | UUID do cliente, permanente e único por titular |
| `administeredAt` | UTC (`Z`), até milissegundos, a partir de 1900 |
| `insulinType` | `rapid_acting`, `short_acting`, `intermediate_acting`, `long_acting`, `premixed`, `other` |
| `dose` | texto decimal positivo, até 8 inteiros e 4 casas; devolvido sem zeros insignificantes |
| `unit` | `U` |
| `method` | `pump`, `pen`, `syringe`, `other` |
| `route` | opcional: `subcutaneous`, `intramuscular`, `intravenous`, `other` |
| `notes` | opcional, 1 a 500 caracteres |

A resposta acrescenta `id` e `createdAt`. Os limites da dose são os da coluna `numeric(12,4)`, não limites clínicos. Para um registro novo, horário posterior ao relógio do servidor retorna 422. Se o relógio do dispositivo estiver adiantado, conferir o instante efetivo antes do reenvio.

Exemplo sintético:

```json
{
  "externalId": "00000000-0000-4000-8000-000000000001",
  "administeredAt": "2026-01-01T12:00:00.000Z",
  "insulinType": "rapid_acting",
  "dose": "1.25",
  "unit": "U",
  "method": "pen"
}
```

Histórico: ordem `administeredAt` e `id` decrescentes; `from` inclusivo e `to` exclusivo; `limit` de 1 a 100 (padrão 25). O cursor vale 15 minutos, vincula titular e filtros e se perde no reinício (422; reler sem cursor). As páginas não compartilham snapshot: um registro atrasado pode cair em página já lida.

## Idempotência e retries

- `Idempotency-Key` obrigatória, por titular e operação, com retenção de 24 h. Mesmo conteúdo devolve o registro original (201); conteúdo diferente devolve 409 `IDEMPOTENCY_KEY_REUSED`.
- `externalId` permanece único depois dos 24 h. Conteúdo divergente devolve 409 `EXTERNAL_ID_CONFLICT`.
- Escritas do titular serializam por advisory lock na transação; índices únicos garantem a invariante no banco.
- Após resposta perdida ou 503, repetir a mesma requisição. Um 409 não deve ser reenviado automaticamente.

Erros em `application/problem+json`: 400, 401, 409, 413, 415, 422, 500 e 503.

## Persistência

Migration `20261231000100_insulin`, somente aditiva: `insulin_administrations` e `insulin_idempotency_keys`, com FKs `RESTRICT`, CHECKs (incluindo exclusão de `NaN`), unicidade e índice de histórico. Nenhuma migration publicada foi alterada.

## Limitações e cobertura do RF-004

**O RF-004 não está coberto por inteiro.** O "gerenciamento" não inclui edição, correção nem exclusão; um erro de registro não pode ser desfeito pela API. Também faltam motivo da aplicação e relação com refeição, citados no requisito de bolus.

Correção futura (proposta, não especificada): registro de correção ou anulação que referencia o original, sem sobrescrever nem apagar, com autor, horário e motivo. A anulação funciona como tombstone na sincronização, e os consumidores passam a contabilizar apenas a versão vigente.

### Requisito BLOQUEANTE antes de qualquer funcionalidade clínica

Antes de qualquer motor clínico consumir estes dados, a correção e a anulação rastreáveis devem existir e **invalidar o registro errado** nos cálculos de:

- insulina ativa;
- previsão glicêmica;
- recomendações terapêuticas.

Sem isso, nenhum desses consumidores pode ser iniciado sobre as administrações de insulina. Requisito registrado em 31/12/2026, **não implementado**.

## Sincronização e consumidores futuros

O protocolo de glicemia da F5 não mudou. Para sincronização bidirecional de insulina faltam: revisão por titular, endpoint incremental com checkpoint, propagação de correções e tombstones, aviso em tempo real e definição de resolução de conflitos.

`clinical_engine`, `report`, `sync` e `caregiver` ainda não consomem estes dados. Não há `insulin_public.ts`: o contrato público deve ser definido com o primeiro consumidor, sem acesso às tabelas internas. Sem eventos, filas ou workers. Sem compartilhamento com médicos ou cuidadores.

## Testes

- `backend/tests/insulin.test.ts`: schemas, digest, serviços e cursor.
- `backend/tests/integration/insulin.test.ts`: PostgreSQL 17 descartável, T01–T17, ordenação e filtros, retenção, rollback, 503 com tabela bloqueada, resposta perdida, constraints, OpenAPI e upgrade de banco F5 povoado, com verificação de drift.
- `backend/tests/health.test.ts`: inventário de rotas.

O upgrade reproduz a F5 aplicando todas as migrations exceto a de insulina. A verificação de drift do Prisma não cobre CHECKs; eles são testados por SQL direto.

## Matriz e evidências locais

| Casos | Evidência | Resultado |
|---|---|---|
| T01–T08 | Schemas, persistência, decimal e relógio do servidor | Passou |
| T09–T14 | Sessão, titular e injeção de campos | Passou |
| T15–T20 | Concorrência, colisão, retenção, rollback e resposta perdida | Passou |
| T21–T28 | Histórico vazio, desempate, atraso, filtros e cursor | Passou |
| T29–T31 | PostgreSQL descartável vazio e upgrade F5 com dados, drift e constraints | Passou |
| T32–T33 | Queda real com 503 sanitizado e recuperação após bloqueio na mesma API | Passou após bloqueio e reinício completo com a mesma API e o mesmo pool |
| T34–T36 | OpenAPI, smoke compilado com reenvio e histórico, regressão completa | Passou |
| T37–T38 | Marcadores sintéticos nos logs, resposta e unicidade após retry, inspeção do escopo | Passou no recorte testado |

Node 24.24.0 e pnpm 11.25.0. Instalação offline congelada, Prisma validate e generate, typecheck, lint, Prettier, dependency-cruiser, 209 arquivos no verificador de arquitetura, 66 unitários, 135 integrações em série (17 da F6), build e smoke aprovados. Gitleaks limpo. Audit no nível alto passou com uma ocorrência baixa e oito moderadas. CI remota depende de autorização de publicação.

### T33 após reinício do PostgreSQL

Autorizada pelo PO. O T33 agora para por completo um PostgreSQL descartável exclusivo e reinicia o mesmo container, com os mesmos dados e porta fixa do host. Mantém os 503, aguarda o banco por até 30 s e, com a mesma API, pool, titular e token, verifica reenvio com a mesma chave e com outra chave, conflitos divergentes, linha inalterada, unicidade e ausência dos marcadores nos logs. O container é removido ao final pelo próprio id.

O teste direcionado passou em 23,92 s incluindo preparação. Durante a parada, POST e GET retornaram 503. Após a retomada, ambos os reenvios retornaram 201 com o registro original, as divergências retornaram 409 e o histórico retornou 200 com um único item. A comparação de todas as colunas confirmou a preservação do registro. A tentativa de duplicação por SQL falhou com 23505. Typecheck, lint e formatação passaram. A CI executou a suíte de integração padrão, incluindo o lote xDrip de 1.500 entradas seguido de reenvio. A falha anterior não se repetiu nessa execução. A causa local permanece inconclusiva.

## Estimativas do PO

Durante a F6, o PO estimou ChatGPT em cerca de 10 pp e Claude Code em cerca de 16 pp. São estimativas do PO, não medições.

## Revisão independente e correções

Revisão estática em sessão separada sem achados críticos ou altos. Médios resolvidos com validação de horário e regressão completa. Baixos tratados com testes de queda real, constraints da chave e logs. A primeira execução paralela falhou no inventário de migrations, na indisponibilidade e no lote xDrip. Atualizamos o inventário e traduzimos códigos conhecidos de falha de socket para 503. O lote passou em série sem mudança na ingestão. A causa da falha paralela local ficou inconclusiva.

Antes da integração, revisar as nove ocorrências do audit, validar o vocabulário técnico com o PO e considerar limitação de frequência. Antes de escalar, decidir chave de cursor compartilhada ou afinidade. Um identificador novo para o mesmo fato pode produzir outro registro. O cliente precisa persistir a identidade original antes de enviar.
