# Eyvo F7 • RF-010, catálogo de alimentos (somente leitura)

Data: 31/12/2026. Branch local `feat/backend-f7`, base `214e97b`. Publicação da branch autorizada pelo PO. **Gates locais aprovados com ressalvas.**

## Escopo

Autorização do PO: pesquisa, detalhes e valores proporcionais por peso, porção e medida caseira, somente no backend. Referências: Outline RF-010, ADR-003 (`nutrition` é dono exclusivo de `Food` e `Nutrient`) e ADR-004 (DI explícita).

O catálogo é compartilhado, exige autenticação e não tem dados privados nem de pacientes. Ficam fora: escrita por API, importação, seed, valores nutricionais reais, recomendações, bolus, qualquer cálculo clínico e F8.

## Contrato

Ambas as rotas exigem `Authorization: Bearer` e não aceitam corpo. Sucesso traz `data` e `meta.requestId`; falhas seguem RFC 9457 com `code` e `requestId`.

### `GET /api/v1/nutrition/foods`

| Parâmetro | Regra |
| --- | --- |
| `q` | Até 80 caracteres, sem controles. Após remover acentos, aparar e colapsar espaços, exige ao menos 2. Todos os termos devem aparecer no nome. `%` e `_` são texto comum |
| `category` | Código exato, `^[a-z][a-z0-9_]{0,39}$` |
| `sourceId` | UUID de uma versão de fonte |
| `limit` | 1 a 100, padrão 25 |
| `cursor` | Opaco, 15 minutos, preso a titular, limite e filtros, por processo |

Só alimentos `published`, ordenados por nome normalizado e id. Resposta: `id`, `name`, `category`, `externalCode`, `source` e `meta.pagination.nextCursor`.

### `GET /api/v1/nutrition/foods/{foodId}`

Sem parâmetros, devolve nutrientes por 100 g, medidas e `proportional: null`. Para o cálculo, enviar **um** dos dois:

- `weightGrams`: positivo, até 5 dígitos inteiros e 3 decimais;
- `measureId` do próprio alimento, com `quantity` opcional (padrão 1, até 4 inteiros e 3 decimais).

Decimais trafegam como texto canônico. A conta é exata (`BigInt`), com um único arredondamento para 4 casas, empate para cima. `null` é desconhecido e difere de `"0"`; nutriente não listado também é desconhecido.

### Erros

| Status | Caso |
| --- | --- |
| 401 | Sessão ausente, inválida, expirada, revogada ou titular desativado |
| 404 | Alimento inexistente, rascunho ou retirado |
| 422 | Parâmetro inválido ou desconhecido, medida de outro alimento, cursor inválido |
| 500 | Falha interna, sem detalhes |
| 503 | Banco indisponível ou consulta cancelada por tempo |

## Exemplo sintético

Alimento fictício com `carbohydrate_test` = `12.3456` g/100 g, outro nutriente desconhecido e uma colher fictícia de `12.345` g.

`GET /api/v1/nutrition/foods/{foodId}?measureId={id}&quantity=2.5`

```json
{
  "weightGrams": "30.8625",
  "measureId": "00000000-0000-4000-8000-0000000000bb",
  "quantity": "2.5",
  "decimalPlaces": 4,
  "rounding": "half_up",
  "nutrients": [
    { "code": "carbohydrate_test", "unit": "g", "amount": "3.8102" },
    { "code": "fiber_test", "unit": "g", "amount": null }
  ]
}
```

O trecho é o campo `data.proportional`. Com `weightGrams=33.333`, o primeiro valor é `4.1152`. É aritmética sobre o catálogo, não recomendação alimentar ou de insulina.

## Persistência

Migration aditiva `20270101000100_nutrition`, sem dados: `nutrition_sources`, `nutrition_foods`, `nutrition_nutrients`, `nutrition_food_nutrients` e `nutrition_food_measures`.

- Quantidade por 100 g: `numeric` sem typmod, `0 <= v < 100000000`, escala máxima 4, `NULL` permitido.
- Peso da medida: `numeric` sem typmod, `0 < v < 100000`, escala máxima 3, obrigatório.
- `search_name`: CHECK repete a normalização da aplicação, inclusive espaços consecutivos.
- Publicação: `draft` sem `published_at`; `published` e `withdrawn` com ele.
- FKs `RESTRICT`; unicidades por fonte e versão, código externo, nutriente por alimento e rótulo de medida por alimento.

## Decisões

1. `numeric` sem typmod: `numeric(12,4)` arredondaria o excesso em silêncio. A escala conta zeros à direita, então `1.00000` é recusado; quem gravar precisa enviar a forma já ajustada.
2. Espaços listados explicitamente no CHECK, porque `\s` do PostgreSQL depende do locale.
3. Ordenação com colação `C`, independente do locale do servidor.
4. Busca por `strpos`, sem curingas.
5. Detalhe lido em transação `RepeatableRead`; páginas não compartilham snapshot.
6. Cursor assinado por processo, no mesmo modelo de instância única das fases anteriores.
7. Sem `nutrition_public.ts` até haver consumidor.

## Matriz de testes

Arquivos: `backend/tests/nutrition.test.ts` (unitário, U) e `backend/tests/integration/nutrition.test.ts` (PostgreSQL 17 em Testcontainers, I). Estado: **8 unitários e 14 integrações da F7 aprovados**.

| Requisito | Cobertura |
| --- | --- |
| Detalhes, nulo, zero, precisão | I |
| Peso, porção, medida, arredondamento | U, I |
| Validação de entrada, medida alheia | U, I |
| Publicação e ausência de escrita | I |
| Busca, acentos, curingas, espaços consecutivos, filtros | U, I |
| Paginação, empate, cursor (titular, filtro, expiração, processo) | U, I |
| Sessões inválidas | I |
| Leitura de um único estado confirmado | I |
| 500 e 503 sanitizados, recuperação, logs | I |
| Constraints, escala, teto, NaN e infinitos | I |
| OpenAPI | I, `health.test.ts` |
| Upgrade povoado desde F6, drift, sem seed | I |
| Processo compilado | `compiled_smoke.mjs` |

Também atualizados: inventário de migrations em `identity.test.ts` e cópia F5 em `insulin.test.ts`, que agora exclui a migration nova.

## Revisão

Revisão estática independente em sessão separada: sem achados críticos, altos ou médios. Dois baixos corrigidos: excesso de escala no SQL e descrição de `q` no OpenAPI.

## Riscos e limites

- Catálogo vazio: nada foi validado com dados reais nem por profissional.
- Desempenho não medido. A busca não usa índice textual.
- Cursor se perde no reinício e não vale entre réplicas.
- Publicação e retirada não têm versionamento, trilha de auditoria ou transições impostas pelo banco; a API não escreve, mas o papel do banco usado por ela não é restrito a leitura.
- Sem limite de taxa próprio nestas rotas.
- A migration ainda não tem commit. Um banco local que aplicou versão anterior dela deve ser recriado.
- **Bloqueio clínico mantido:** antes de qualquer funcionalidade clínica, correção e anulação rastreáveis de insulina precisam invalidar o registro errado nos cálculos de insulina ativa, previsão glicêmica e recomendações.

## Requisitos para importação futura

Nenhuma importação está autorizada. Antes dela:

1. **Licença:** fonte e licença aprovadas, com uso, redistribuição e atribuição documentados.
2. **Origem:** fornecedor, versão, data de obtenção e hash do arquivo original; o mesmo hash deve reproduzir o mesmo resultado.
3. **Normalização:** mapa explícito de nutrientes e unidades; conversões revisadas; precisão e arredondamento definidos e registrados, sem truncamento silencioso.
4. **Desconhecidos:** ausência, traço ou "não analisado" nunca viram zero; tratamento documentado por marcador.
5. **Proveniência e conversões:** toda medida com evidência e fonte; densidade ou peso por medida validados, sem estimativa sem origem.
6. **Isolamento:** processo separado da API, área de preparação, papel de banco próprio, arquivo tratado como dado não confiável e nenhum dado de paciente.
7. **QA:** validação de esquema, faixas, duplicidades e diferenças contra a versão anterior; amostra revisada por responsável qualificado.
8. **Rollback:** carga transacional e identificável por versão, com retirada sem apagar histórico.
9. **Publicação:** entrada como `draft`; publicação por aprovação explícita e auditada.
10. **Desempenho:** ensaio com volume representativo, medindo carga, busca e paginação, com metas definidas antes.

## Pendências

A integração à main depende de CI aprovada e autorização do PO. Manter as pendências operacionais da F6 e o bloqueio clínico. A validação com catálogo de produção exige outra autorização.

## Evidências da entrega local

A F6 entrou pelo [PR 6](https://github.com/Ioshuasl/eyvo/pull/6), com [CI aprovada](https://github.com/Ioshuasl/eyvo/actions/runs/52988670959). A memória entrou pelo [PR 7](https://github.com/Ioshuasl/eyvo/pull/7). A [CI da base](https://github.com/Ioshuasl/eyvo/actions/runs/52990011877) passou antes da criação da branch.

| Verificação | Evidência |
| --- | --- |
| Instalação e banco | Node 24.24.0, pnpm 11.25.0 offline com lockfile congelado, Prisma validate e generate aprovados. PostgreSQL descartável, migrations em base vazia, upgrade da F6 povoada, replay e drift aprovados |
| Estrutura | Verificador local em 225 arquivos. Dependency-cruiser sem violações. Typecheck, ESLint, Prettier e git diff --check passaram |
| Testes | 74 unitários e 149 integrações aprovados. Integrações em série, 11 arquivos em 345,22 segundos. Build e smoke compilado aprovados |
| Segurança | Gitleaks com redação sem achados. pnpm audit --audit-level high passou com 1 ocorrência baixa e 8 moderadas, mesma contagem da F6 |
| Regressões corrigidas | Seleção Prisma de medidas com ordenação compatível, busca com espaços consecutivos e limites de escala no banco. Regressões dirigidas passaram após correção |

O grafo de dependências exigiu gerar o cliente Prisma na worktree nova. O teste direcionado emitiu aviso de descontinuação do pg sobre consultas concorrentes no mesmo cliente. Rever antes de adotar pg 9.

## Orquestração V2.1

Coordenação, gates e conferência do diff pelo Codex. Opus conduziu desenho, migration, código e um ciclo de correção. Sonnet escreveu testes, documentação e memória e revisou em sessão independente. Sete chamadas incluindo duas sondagens, duas retomadas e uma revisão isolada. Uso percentual e consumo direto do coordenador N/D. As estimativas anteriores do PO são específicas da F6.

Contagem reportada por sessão, usando somente o último acumulado das sessões retomadas e incluindo as sondagens.

| Modelo | Chamadas | Entrada | Saída | Cache criado | Cache lido |
| --- | ---: | ---: | ---: | ---: | ---: |
| claude-opus-5-6 | 3 | 16 | 35.518 | 117.257 | 390.190 |
| claude-sonnet-5-6 | 4 | 22 | 39.151 | 178.711 | 692.071 |

Estimativa de tabela somada de US$ 2,90. A métrica de tabela não representa cobrança. Autenticação oficial Pro com uso extra desativado conforme declaração do PO. Tempos observados da revisão independente e retomadas de correção funcional e de documentação/testes, respectivamente, 20,5 s, 37,0 s e 56,6 s. Duração total por modelo N/D.
