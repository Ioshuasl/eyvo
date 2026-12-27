# Eyvo F1 — Identidade, autenticação e sessões

Plano executável para Claude Code ou OpenCode · 13/12/2026 · base verificada [6b9974d](https://github.com/Ioshuasl/eyvo/commit/6b9974d8e2245b837cffb771c4a54e8a4cfb527c) · monorepo Ioshuasl/eyvo

## Instrução ao agente executor

Implemente a F1 inteira no checkout local. Este é um pedido de execução. Apresente um plano breve e continue até a validação final. Trabalhe em sequência, com um único agente responsável pelas alterações. Não espere confirmação entre as etapas. Se houver falha, identifique a causa, corrija e reteste. Se uma verificação depender de recurso indisponível, avance nas tarefas independentes e relate a limitação. Nunca declare como executado um teste apenas escrito.

Preserve trabalho existente, inclusive alterações não commitadas. Não faça commit, push, PR, deploy, mudança em banco compartilhado ou escrita externa. Não abra arquivos privados de ambiente nem exponha segredos. Não altere hooks ou permissões dos agentes. Não crie frontend, mobile, F2, dados clínicos ou integrações externas. Use somente identidades fictícias e bancos descartáveis. O objetivo é um incremento integrado e revisável em um único diff.

**Resultado esperado** — uma pessoa consegue cadastrar credenciais, autenticar-se em duas sessões independentes, consultar o próprio perfil, renovar a sessão, reconhecer os acessos ativos e revogá-los. Tokens revogados deixam de autorizar requisições novas imediatamente. A F0 continua funcionando.

## 1. Preparação e retomada

1. Leia AGENTS.md, CLAUDE.md quando aplicável, docs/memory/STATE.md, DECISIONS.md, SOURCES.md e todas as regras em .claude/rules/backend/. Use os arquivos diretamente mesmo se os comandos personalizados não estiverem disponíveis. Não execute /eyvo-f0.
2. Confira git status --short, git log -1, git diff, alterações staged e arquivos novos. Se já existir implementação parcial, mapeie o que passa nos critérios abaixo e continue dali. Não faça reset ou checkout destrutivo.
3. Verifique Node 24.14+ na linha 24, pnpm 11.25.0 e Docker. No Windows confira versões do terminal atual antes de confiar no PATH. Não troque versões globais sem permissão. Inspecione os scripts antes de rodar. Use o lockfile do backend.
4. Consulte no Outline apenas os documentos pertinentes. Em caso de indisponibilidade, use os contratos reproduzidos aqui e as regras locais. Registre divergência material antes de escolher. Não carregue o canvas inteiro do Doop. A F1 é de backend.
5. Leia backend/src/app.ts, server.ts, infra/config/environment.ts, infra/database/database.ts, infra/health/, infra/http/responses/problem.ts, prisma.config.ts, prisma/schema.prisma, testes, .dependency-cruiser.cjs, tools/eyvo/check.mjs e .github/workflows/backend.yml.
6. Registre falhas preexistentes separadamente. Ao finalizar cada marco, anote no estado compartilhado o marco, testes e próxima tarefa se houver risco de troca de sessão. Não dependa de memória privada do agente.

### Fontes de projeto

- [09 — Persistência, dados e sincronização](https://outline.ioshuavps.com.br/doc/09-persistencia-dados-e-sincronizacao-wDKSOOszlJ)
- [10 — Identidade, segurança e operação](https://outline.ioshuavps.com.br/doc/10-identidade-seguranca-e-operacao-37ZJEOzklU)
- [11 — Qualidade e plano de entregas](https://outline.ioshuavps.com.br/doc/11-claude-code-qualidade-e-plano-de-entregas-T1rzyr1Pqb)
- [02 — Convenções HTTP](https://outline.ioshuavps.com.br/doc/02-convencoes-de-codigo-e-contratos-http-OZcn0l0ycp), [03 — Comunicação](https://outline.ioshuavps.com.br/doc/03-comunicacao-eventos-e-streaming-sse-LlvVNDx4vQ), [05 — Context Map](https://outline.ioshuavps.com.br/doc/05-ddd-estrategico-e-context-map-VbVRaANbyw) e [08 — Composição](https://outline.ioshuavps.com.br/doc/08-dependency-injection-e-composition-root-ek5CSNEMFE).

### Decisões já aprovadas e escolhas deste plano

| Origem | Decisão |
|---|---|
| Outline | user e auth separados, ownership exclusivo e DI por construtor. PostgreSQL, Prisma 7, Express, TypeScript strict, Zod, Pino e Vitest. |
| Outline | JWT assimétrico de 10 minutos, sessão consultada a cada acesso, refresh opaco de 256 bits, rotação de uso único, sessão absoluta de 30 dias e revogação da família diante de reutilização. Argon2id e isolamento por titular. |
| Plano F1 | Perfil mínimo somente leitura, sem nome adicional. Cadastro separado do login. Sessões listáveis e revogáveis. Cada login cria uma família identificada por sid. Auditoria mínima persistente. |
| Plano F1 | RS256 com jose, node-argon2 via pacote argon2 e crypto nativo para aleatoriedade e digest. Escolher versões compatíveis, fixar no lockfile. Limitação local por processo para ambiente sintético de instância única. |
| Plano F1 | Transporte JSON para clientes técnicos de teste. Não liberar armazenamento de refresh para SPA nem decidir cookies do futuro cliente web. |

As decisões do plano são padrões de implementação delegados, não ratificações retroativas do Outline. Se o checkout tiver uma decisão vigente mais específica, preserve-a e documente a adaptação. Registre apenas decisões duráveis em DECISIONS.md.

## 2. Contrato HTTP a implementar

Prefixo /api/v1. Todas as rotas retornam X-Request-Id e Cache-Control no-store. Sucesso com data e meta.requestId, exceto 204 sem corpo. Datas ISO 8601 UTC. Sem segredo em URL, cabeçalho de resposta, erro, log, telemetria ou exemplo real. Nas rotas protegidas exigir Authorization Bearer.

| Método e rota | Entrada | Resultado |
|---|---|---|
| POST /auth/register | JSON email, password | 200 com data.received igual a true tanto para criação válida quanto para e-mail existente. Não autentica nem altera cadastro existente. |
| POST /auth/login | JSON email, password | 200 com o par de tokens descrito abaixo. |
| POST /auth/refresh | JSON refreshToken | 200 com novo par. Não exigir JWT válido. |
| GET /users/me | Bearer | 200 com id, email, status e createdAt do titular. |
| GET /auth/sessions | Bearer, limit e cursor opcionais | 200 com lista das sessões ativas do titular, cada item com id, createdAt, expiresAt e current. |
| POST /auth/logout | Bearer, sem corpo | 204 após revogar a sessão atual e invalidar seus refresh tokens. Repetição com acesso revogado retorna 401. |
| DELETE /auth/sessions/{sessionId} | Bearer, UUID no caminho | 204 se pertencer ao titular, inclusive se já revogada com outra sessão válida. 404 idêntico para alvo inexistente ou alheio. Pode revogar a própria. |

**Par de tokens** — data contém accessToken, tokenType igual a Bearer, expiresIn em segundos, refreshToken e refreshExpiresAt absoluto. Limite exp do JWT ao menor valor entre agora + 600 s e o fim da sessão. A renovação nunca prolonga os 30 dias. Não retorne perfil, digest ou chave nesses endpoints.

**Lista** — limite padrão 25, máximo 100, ordene por createdAt e id decrescentes. Cursor opaco assinado vinculado ao titular e filtros. Revalide o escopo no banco e retorne meta.pagination.nextCursor nulo no fim. Não exponha IP, identificador físico ou user-agent bruto.

**Entrada** — JSON estrito, 16 KiB nas rotas de identidade. Rejeite campos adicionais inclusive role, status, ownerId e userId. Normalize e-mail com trim e minúsculas, limite 254 caracteres, valide formato e não remova pontos ou sufixos. Senha de cadastro entre 15 e 128 pontos de código, inclusive espaços. Não aplicar trim, truncamento ou composição obrigatória. Se optar por NFC, aplicar a mesma transformação em cadastro e login. Login não reaplica critérios futuros de criação. Não armazenar a senha em objetos de retorno.

| Falha | HTTP e código |
|---|---|
| JSON inválido, corpo excessivo, mídia incorreta | 400 MALFORMED_JSON, 413 PAYLOAD_TOO_LARGE, 415 UNSUPPORTED_MEDIA_TYPE |
| Validação de campos ou cursor | 422 VALIDATION_ERROR com campo e código, sem valores |
| Login recusado, incluindo conta ausente ou inativa | 401 INVALID_CREDENTIALS com mensagem única |
| Bearer ausente, expirado, inválido ou sessão encerrada | 401 UNAUTHENTICATED e WWW-Authenticate adequado |
| Renovação rejeitada, inclusive replay | 401 INVALID_REFRESH_TOKEN sem revelar motivo |
| Sessão alheia ou inexistente | 404 NOT_FOUND |
| Limite excedido | 429 RATE_LIMITED e Retry-After |
| Dependência indisponível ou erro inesperado | 503 DEPENDENCY_UNAVAILABLE ou 500 INTERNAL_ERROR sanitizado |

Centralize Problem Details RFC 9457 com type, title, status, code e requestId. Só inclua detail, instance e errors seguros quando úteis. Preserve a F0. Classifique erros de parsing antes do handler genérico. Limite o parser às rotas necessárias.

## 3. Arquitetura e composição

- user controla users, normalização de e-mail, estado cadastral e visão pública mínima do perfil. auth controla credenciais, hash, JWT, sessão, rotação e revogação. audit controla somente os registros de segurança duráveis. Nada de criar os demais packages.
- auth orquestra register. A criação do titular ocorre por user_public.ts dentro da mesma unidade de trabalho da credencial. user não importa auth. Injete o middleware autenticador nos endpoints protegidos pela composição. O contexto autenticado mínimo carrega userId e sessionId derivados de credenciais já verificadas. Não aceitar identidade enviada no corpo.
- Em backend/src/bootstrap/ conecte factories, recursos por processo e contratos públicos. Preserve app.ts sem listen e server.ts responsável por sinais e encerramento. A F0 expõe apenas probe e close em createDatabase. Evolua essa composição para injetar repositórios usando o mesmo cliente Prisma e o mesmo pool. Nada de segundo pool, cliente global ou transação global.
- Unidade de trabalho por callback com ports vinculados ao mesmo cliente transacional na borda. Não expor Prisma.TransactionClient aos services ou ao shared. Nenhum package importa repository, model, factory ou tabela alheia. Evitar ciclos entre autenticação da rota e consulta de perfil. Use capacidade pública injetada para consultar o estado do titular.
- Um endpoint e controller por package HTTP. Exemplos auth_endpoint.ts, auth_controller.ts, auth_register_service.ts, auth_authenticate_service.ts, auth_refresh_service.ts, auth_logout_service.ts, session_index_service.ts, session_revoke_service.ts e user_show_service.ts. Um schema por operação e um repository por operação de persistência. Nomes específicos nos ports e handlers. Sem actions/, modules/, classe base genérica ou arquivos vazios.
- Adaptadores de domínio em packages/auth/adapters/ quando específicos. Infra genérica não importa internals. Zod no transporte, invariantes no domínio, mappers de saída por lista permitida. Atualize a composição OpenAPI hoje localizada em infra/health/openapi.ts para agregar contratos sem fazer infra importar packages privados.

## 4. Execução contínua

### F1.1 — Persistência

- [ ] Mantenha o gerador e a saída Prisma da F0. Use nomes Prisma idiomáticos com @map e @@map em snake_case. UUID nativo e created_at timestamptz obrigatório em todas as tabelas. Datas de expiração e revogação em UTC. Sem migrations vazias.
- [ ] Crie a primeira migration SQL revisável e migration_lock.toml. Não criar entidades clínicas. Além das quatro tabelas do documento 09, incluir a tabela mínima de auditoria técnica proposta abaixo.

| Tabela | Campos além de id e created_at | Integridade |
|---|---|---|
| users | email_normalized, status, updated_at | UNIQUE email_normalized. Status active ou disabled, padrão active. |
| credentials | user_id, password_hash, changed_at | FK users, UNIQUE user_id. Hash PHC completo. |
| sessions | user_id, expires_at, revoked_at opcional | FK users. Índices para titular e validade, paginação por titular, created_at e id. |
| refresh_tokens | session_id, token_hash, expires_at, used_at e revoked_at opcionais | FK sessions. Digest SHA-256 único em bytes. Índice por session_id e expiração. |
| security_events | event_type, actor_id e session_id opcionais, request_id | Escrita exclusiva de audit. Referências opacas, sem tokens, email, IP ou corpo. Índice por session_id e created_at. |

- [ ] SQL com CHECK de expiração posterior à criação e coerência temporal. Política explícita de FK sem cascata destrutiva. Impor no máximo um refresh não consumido e não revogado por sessão por índice único parcial em session_id onde used_at e revoked_at são nulos. Não usar now() no predicado. Preservar registros consumidos durante a vida da família para detectar reuso.
- [ ] Execute prisma validate, generate e migrate deploy em banco isolado vazio. Repita deploy e confirme ausência de migrations pendentes e de drift relevante. A F0 não possui tabelas de domínio. Teste duplicatas, FK inválida, índice parcial e rollback. Não usar db push ou migrate reset sobre o banco do usuário.
- [ ] Só avance com a modelagem coerente. Se Docker estiver indisponível, escreva os testes e continue com verificações locais possíveis.

### F1.2 — Cadastro atômico

- [ ] Instale argon2 e jose via pnpm, revise o diff do lockfile e os scripts nativos necessários. Preserve as restrições de pnpm-workspace.yaml. Não habilitar builds indiscriminadamente. Verificar instalação limpa e operação real do Argon2id.
- [ ] Use salt aleatório por senha, parâmetros versionados e calibrados. Comece com Argon2id m=19456 KiB, t=2, p=1 ou superior e registre medições. Calcule o hash fora da transação e limite concorrência para não saturar memória.
- [ ] Verifique formato e limite de requisições antes do custo criptográfico. Não exponha disponibilidade do e-mail. Para entrada válida compute hash mesmo se o cadastro já existir. Na unidade de trabalho crie user e credential uma única vez. Trate apenas o conflito específico de e-mail como resultado neutro após rollback. Não mascarar outras falhas de banco. Nunca substituir credencial existente.
- [ ] Prove atomicidade simulando erro na gravação da credencial e concorrência com duas grafias equivalentes do e-mail. Deve restar um titular e uma credencial válida.

### F1.3 — Login, sessão e acesso autenticado

- [ ] Carregue as chaves pela configuração validada. Defina nomes em backend/env.example, documente geração local por script e inclua arquivos privados em .gitignore. Gere chaves efêmeras próprias nos testes. Não commitar chaves ou valores utilizáveis de tokens. Configure chave ativa, kid, conjunto de chaves públicas permitidas, issuer e audience. Falhe antes de listen para configuração inválida, sem imprimir o valor. Atualize as instruções de inicialização da F0.
- [ ] Valide senha e conta com trabalho criptográfico comparável para conta ausente usando um hash fictício pré-calculado. Não manter locks durante Argon2id. Verifique novamente estado e versão da credencial antes de persistir a sessão. Login inválido não cria sessão.
- [ ] Gere refresh com 32 bytes criptograficamente aleatórios, base64url canônico sem padding. Guarde somente o digest. Emita JWT assinado com chave RSA de pelo menos 2048 bits. Exija algoritmo fixo, kid conhecido, assinatura, tipo de acesso definido pela aplicação, iss, aud, sub, sid, iat e exp. Verifique formato, propósito, duração, tempo e nbf quando presente. Não use URLs de chave vindas do token. Nenhuma informação pessoal no payload além dos identificadores estritamente necessários.
- [ ] Gere sessão e primeiro refresh atomicamente. Antes de devolver o par garanta commit e coerência da assinatura. Não faça chamadas externas na transação. Nunca guarde o JWT em texto claro no banco.
- [ ] Para cada rota protegida valide token, depois procure sessão por sid e sub, verifique expiração, revogação e estado do usuário. Não autorizar com cache positivo desatualizado. Se o banco falhar, negar acesso com 503. Preserve liveness independente.
- [ ] Implemente /users/me somente com identidade autenticada. Não expor campos internos por spread de registro Prisma.

### F1.4 — Rotação e concorrência

Implemente este contrato como uma máquina de estados dentro de uma transação curta. Todas as operações de refresh e revogação devem serializar pelo mesmo registro de sessão, em ordem de lock consistente. Use SQL parametrizado no adapter se precisar de SELECT FOR UPDATE. Evite interpolar strings SQL.

1. Valide formato e calcule o digest do refresh recebido. Localize a sessão candidata pelo digest. Se desconhecido, retorne falha genérica sem afetar outra sessão.
2. Bloqueie a sessão, releia o token e o estado do titular dentro da transação. Não use uma leitura anterior ao lock para decidir se o token já foi consumido.
3. Se houve revogação, expiração ou inativação, recuse a troca. Se a família está ativa e o token já foi usado, revogue a sessão e todos os tokens ativos dela. Grave o evento de reutilização atomicamente.
4. **No caminho de reuso, retorne um resultado de domínio que permita o commit da revogação.** Converta esse resultado em 401 somente depois de concluir o commit. Lançar a falha dentro do callback pode desfazer a revogação.
5. No caminho válido, marque o token como usado com atualização condicional. Exija exatamente uma linha. Crie um novo refresh com o mesmo sid e o vencimento absoluto original. Se a inserção falhar, reverta o consumo. Emita o novo acesso com duração remanescente adequada. Nunca devolva tokens antes do commit.
6. Em duas renovações simultâneas do mesmo token, uma pode concluir com 200 e a outra detecta reuso, devolve 401 e encerra a família. Depois das duas respostas, inclusive o par recém-emitido deve falhar. Outras sessões permanecem válidas. Não introduzir tolerância silenciosa ou armazenamento do token bruto para repetir resposta. Documente que o cliente deve serializar renovações e autenticar novamente se perder a resposta.

### F1.5 — Revogação, limites e auditoria

- [ ] Logout encerra só o sid atual. Revogação por identificador usa titular do contexto em todas as consultas e escritas. Nunca confiar em dados do corpo. Em corrida com refresh, o estado final após logout bem-sucedido é revogado. Bloqueie a mesma sessão antes de alterar tokens.
- [ ] Liste apenas sessões ativas, sem duplicar itens em empates de data. Valide o cursor e mantenha o filtro de titular mesmo quando o cursor for válido.
- [ ] Limites iniciais ajustáveis para desenvolvimento em processo único — cadastro 10 por IP em 15 min, login 30 por IP e 10 por identificador em 15 min, refresh 60 por IP por minuto. Use buckets independentes, limpeza por TTL, cardinalidade controlada, identificador protegido por HMAC e erro genérico. Não confiar em X-Forwarded-For arbitrário. Isole o relógio e o estado por teste. Documentar requisito de armazenamento compartilhado antes de múltiplas réplicas.
- [ ] Auditar criação e término de sessão, revogação remota e reuso com eventos mínimos. Falhas anônimas produzem contagem agregada, sem dados de login. Capturar somente campos permitidos. Testar saída Pino, erros do parser, exceções de banco, senha, tokens e Authorization. Não logar corpo ou URL completa.
- [ ] Não implementar recuperação de senha, verificação por email, troca de credenciais, MFA, login social, perfis de terceiros, xDrip ou recursos de produção. Não afirmar que o endereço foi verificado.

### F1.6 — Contrato, automação e entrega

- [ ] Atualizar OpenAPI versionada, com bearerAuth apenas onde exigido, schemas de entrada e saída, erros, paginação, 204 sem corpo, 429 e exemplos sintéticos. Preservar Swagger restrito ao modo local.
- [ ] Corrigir a seleção de testes. Em 6b9974d os scripts enumeram health.test.ts, architecture.test.ts e postgres.test.ts. Use arquivos de configuração Vitest separados ou globs portáveis para Windows e Linux. Mantenha os 8 testes da F0 e garanta execução das novas suítes. Ajuste a asserção que hoje compara a lista de paths exclusivamente às duas rotas de saúde. Verifique a presença das nove rotas, sem remover validações atuais.
- [ ] O teste de arquitetura da F0 usa fixtures fora de src. Inclua testes específicos de imports privados e ciclos user/auth. Preserve o limite da exceção para o cliente Prisma gerado. Não afrouxe ESLint, scripts de segurança ou regras de fronteira.
- [ ] Use PostgreSQL 17 via Testcontainers, aplique migrations com URL do container passada apenas ao subprocesso. Banco ou schema isolado por suíte. Não limpar banco extraído de DATABASE_URL de uso geral. Fechar conexões, servidores, timers e containers em finally. Não usar banco real de usuário nem credenciais reais. Para simular o tempo injete Clock, sem sleeps longos.
- [ ] Atualize workflow da raiz, README e env.example. Documente setup, chaves, bootstrap, testes, limites locais, revogação e recuperação por novo login após perda de resposta. Preserve Gitleaks e audit. Não exigir segredo externo para CI.

## 5. Matriz mínima de aceite

Implemente testes automatizados correspondentes. Os IDs permitem informar progresso entre sessões. Confirme as condições no banco quando indicado. Não limitar a verificação ao código HTTP.

| ID | Cenário | Evidência exigida |
|---|---|---|
| T01 | F0 preservada | Health, timeout, queda, recuperação, shutdown, Swagger local e regras arquiteturais continuam verdes. |
| T02 | Migration limpa e reaplicação | Segundo deploy sem alterações. Constraints e índice parcial rejeitam estados inválidos. |
| T03 | Cadastro válido | Um usuário e uma credencial, PHC Argon2id verificável e sem senha original persistida. |
| T04 | Cadastro concorrente ou repetido | Resposta pública equivalente, um usuário, uma credencial. Repetir cadastro com outra senha não muda o login. |
| T05 | Falha parcial de cadastro | Rollback sem usuário órfão. |
| T06 | Entradas inválidas | Campos extras, senha curta, JSON quebrado, mídia e tamanho incorretos retornam os erros documentados. |
| T07 | Login recusado | Senha incorreta, conta inexistente e inativa indistinguíveis na API, sem emissão de sessão. |
| T08 | Login válido | JWT e refresh válidos, duração correta, somente digest no banco, duas sessões independentes. |
| T09 | Autenticação inválida | Assinatura, algoritmo, kid, emissor, audiência, tipo, sub, sid ou validade incorretos rejeitados. |
| T10 | Titular | /users/me usa o titular autenticado. Sessão de outro sub, conta desativada após login e identidade injetada não concedem acesso. |
| T11 | Rotação | Digest anterior consumido, um único sucessor ativo, sid e validade absoluta preservados. |
| T12 | Reuso confirmado | 401, revogação e evento persistidos, acesso e refresh filhos recusados. Segunda sessão intacta. |
| T13 | Renovação simultânea | Duas requisições independentes com o mesmo token, no máximo um sucesso e família encerrada após ambas. Repetir com conexões distintas. |
| T14 | Falha ao criar sucessor | Rollback sem consumir o token original, sem emissão de resposta de sucesso. |
| T15 | Limites temporais | JWT expirado não acessa /me. Refresh ainda válido funciona. Nenhuma troca após 30 dias e exp nunca ultrapassa a sessão. |
| T16 | Logout e corrida | Logout simples, repetição e logout concorrente com refresh deixam a sessão inutilizável. |
| T17 | Revogação remota | A encerra uma sessão própria sem afetar outra. A não pode listar ou encerrar sessão de B. ID de B e inexistente retornam o mesmo 404. |
| T18 | Paginação | Empates, cursor adulterado, cursor alheio e expiração. Nenhuma sessão de outro titular na resposta. |
| T19 | Rate limit | Limites por IP e conta independentes, 429, Retry-After e recuperação após janela. |
| T20 | Banco indisponível | Nenhuma autorização por cache, 503 sanitizado, live 200 e recuperação sem reiniciar. |
| T21 | Logs e contrato | Respostas reais comparadas ao OpenAPI. Sem segredos em logs, erros e exemplos. Correlação de requestId e cache desativado. |
| T22 | Configuração | Chaves e parâmetros ausentes ou inválidos impedem inicialização antes do listen. Build e execução compilada funcionam com chaves efêmeras. |

## 6. Verificação final e passagem de contexto

Na raiz rode o verificador. Os comandos Prisma devem usar exclusivamente configuração de teste quando houver conexão. A aplicação de migrations no container é responsabilidade do teste de integração.

```sh
node tools/eyvo/check.mjs
cd backend
pnpm install --frozen-lockfile
pnpm exec prisma validate
pnpm generate
pnpm typecheck
pnpm lint
pnpm format
pnpm check:deps
pnpm test
pnpm test:integration
pnpm build
pnpm audit --audit-level high
cd ..
git diff --check
git status --short
```

Rode Gitleaks sobre a cópia de trabalho com saída redigida conforme o workflow. Confira também arquivos novos, pois git diff não os lista por padrão. Valide a inicialização do build, uma requisição protegida e encerramento limpo em ambiente descartável. Liste testes descobertos, inclusive os de banco. Registre alertas moderados separadamente. Não atribua à F1 o resultado da CI do commit F0.

**Ao concluir ou trocar de ferramenta**, atualize a seção backend de docs/memory/STATE.md sem ultrapassar 40 linhas no arquivo. Inclua marco alcançado, tarefas restantes por ID, comandos realmente executados e problemas reproduzíveis. Preserve demais seções. Se a sessão for retomada, confira git status e o diff antes de repetir qualquer migration. Nunca grave segredos ou conversas na memória.

**Resposta final ao responsável** — resumo da entrega, arquivos e migrations, contratos implementados, tabela de testes com aprovados, falhas e não executados, decisões tomadas, comandos de reprodução local e pendências. Se Docker ou outra dependência impediu validação, use “implementada com validação pendente”. Mesmo com testes locais verdes, indique que a CI remota aguarda publicação. Pare na F1.

## Referências técnicas

- [OWASP — armazenamento de senhas](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [NIST SP 800-63B — autenticação e senhas](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [RFC 8725 — práticas de validação JWT](https://www.rfc-editor.org/rfc/rfc8725.html)
- [RFC 9700, seção 4.14 — proteção e rotação de refresh tokens](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14). Referência para a política de rotação, sem introduzir um servidor OAuth na F1.
