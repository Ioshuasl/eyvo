# Eyvo • Backend

Use Node 24 LTS (24.14 ou superior na mesma linha), pnpm 11.25.0 e Docker com Compose. Na raiz do monorepo execute `node tools/eyvo/check.mjs`. Os comandos abaixo rodam em backend/.

```sh
pnpm install --frozen-lockfile
pnpm generate
docker compose up -d --wait
cp env.example .env
node scripts/generate_auth_keys.mjs
node --env-file=.env node_modules/prisma/build/index.js migrate deploy
pnpm build
pnpm start
```

No PowerShell, `Copy-Item env.example .env` também cria a configuração local. A URL de exemplo aponta para o PostgreSQL local na porta 15433 (Redis na 16380); são portas próprias do Eyvo, para não colidir com outros projetos. Se você já usava o compose anterior (portas 5433 e 6380), recrie o `.env`; os dados antigos continuam no projeto Compose `backend`. Confira que `.env` aponta para seu banco local descartável antes do comando de migration. Para parar use Ctrl+C e `docker compose down`.

O gerador grava `.env.auth.local` sem imprimir chaves nem substituir arquivos existentes. `pnpm start` carrega os dois arquivos locais; ambos ficam fora do Git. A chave ativa fica em `EYVO_AUTH_PRIVATE_KEY` (PKCS#8), com ID em `EYVO_AUTH_ACTIVE_KID`. `EYVO_AUTH_PUBLIC_KEYS` é um objeto JSON de IDs para chaves SPKI permitidas. Ambas as codificações DER usam base64url. Use RSA de pelo menos 2048 bits e configure `EYVO_AUTH_ISSUER` e `EYVO_AUTH_AUDIENCE`. A inicialização valida a configuração e a correspondência da chave ativa antes de escutar.

Em desenvolvimento a escuta fica em 127.0.0.1:3310. Abra [Swagger](http://127.0.0.1:3310/docs/) ou [OpenAPI](http://127.0.0.1:3310/openapi.json). Fora de development a documentação não é exposta.

- GET /api/v1/health/live retorna 200 enquanto a API atende, mesmo sem banco.
- GET /api/v1/health/ready aguarda SELECT 1 por até dois segundos. Retorna 200 ou 503 com DEPENDENCY_UNAVAILABLE. Compare X-Request-Id com o identificador da resposta e dos logs.
- Para simular uma falha local, use `docker compose stop postgres`, consulte ambas as rotas e recupere com `docker compose up -d --wait`.

## Identidade e sessões

O cadastro (`POST /api/v1/auth/register`) recebe e-mail e senha, não autentica e não confirma posse do endereço. O login (`POST /api/v1/auth/login`) cria uma sessão independente. Use `Authorization: Bearer` para consultar `/api/v1/users/me`, listar `/api/v1/auth/sessions`, encerrar a sessão corrente por `POST /api/v1/auth/logout` ou revogar uma sessão própria por `DELETE /api/v1/auth/sessions/{sessionId}`.

O acesso dura até 10 minutos e exige consulta da sessão a cada requisição. O refresh é opaco, de uso único, e conserva a validade absoluta de 30 dias. Serialize chamadas a `POST /api/v1/auth/refresh`: se perder a resposta, faça novo login. Repetir o token usado encerra a família e invalida até o par recém-emitido. Este transporte JSON é para clientes técnicos de teste.

A listagem usa `limit` (25 por padrão, máximo 100) e `meta.pagination.nextCursor`. O cursor vale 15 minutos, vincula titular e limite e perde validade ao reiniciar o processo. Os limites locais são: cadastro 10 por IP por 15 min; login 30 por IP e 10 por e-mail normalizado por 15 min; refresh 60 por IP por minuto. As variáveis `EYVO_AUTH_*_LIMIT` ajustam os tetos. A aplicação considera o endereço do socket, não cabeçalhos encaminhados. Para múltiplas réplicas, mova o limite para armazenamento compartilhado e configure a confiança no proxy de forma explícita.

## Glicemia manual

`POST /api/v1/glucose/readings` registra uma medição do usuário autenticado e responde 201. Envie o cabeçalho `Idempotency-Key` (8 a 128 caracteres entre letras, números, `.`, `_`, `:` e `-`) e o corpo:

- `externalId`: UUID gerado pelo cliente para a medição.
- `measuredAt`: instante UTC terminado em `Z`, com até milissegundos, a partir de 1900.
- `value`: decimal positivo em texto, com até 8 dígitos inteiros e 4 casas. A resposta remove zeros sem significado; não há arredondamento nem conversão.
- `unit`: `mg/dL` ou `mmol/L`.
- `notes`: opcional, até 500 caracteres.

Gere uma chave e um `externalId` por medição e repita os dois ao reenviar. Por 24 horas, a mesma chave com o mesmo conteúdo devolve o registro original; com outro conteúdo, responde 409 `IDEMPOTENCY_KEY_REUSED`. O `externalId` é permanente por titular: outro conteúdo responde 409 `EXTERNAL_ID_CONFLICT`. Não há faixa clínica nem restrição a horário futuro.

`GET /api/v1/glucose/readings` lista o histórico próprio por `measuredAt` e `id` decrescentes. Aceita `limit` (25, máximo 100), `from` e `to` (intervalo UTC `[from, to)`) e `cursor`. Repita os mesmos `limit`, `from` e `to` ao seguir `meta.pagination.nextCursor`. O cursor vale 15 minutos e perde validade ao reiniciar o processo.

## Ingestão xDrip+ e worker (F3)

Crie uma fonte com `POST /api/v1/glucose/sources` (o segredo aparece uma vez) e configure no xDrip+ a Base URL `https://SEGREDO@SEU_HOST/api/v1/glucose/xdrip/v1/`. Fora do ambiente local, use proxy com TLS. Rotacione com `POST` e revogue com `DELETE` em `/api/v1/glucose/sources/{id}/credential`.

O processamento assíncrono é um processo separado: `docker compose up -d --wait` sobe PostgreSQL e Redis, e `pnpm start:worker` roda o dispatcher e o worker. Entregas com falha permanente voltam com `node --env-file=.env dist/src/worker.js --requeue-failed`.

Códigos especiais do sensor (0 a 38) são guardados à parte e não aparecem no histórico. Os limites da rota de upload usam `EYVO_XDRIP_REQUEST_LIMIT`, `EYVO_XDRIP_FAILURE_LIMIT`, `EYVO_XDRIP_PROBE_LIMIT` e `EYVO_XDRIP_UNKNOWN_LIMIT`, em memória e por instância.

Ao atualizar um banco da F3, pare a API e todos os workers F3 antes de aplicar a migration `20261223000200_hardening`.

Contratos, recuperação de falhas e limitações: [`docs/Implementation/Eyvo-F3.md`](../docs/Implementation/Eyvo-F3.md) e [`Eyvo-F3.1.md`](../docs/Implementation/Eyvo-F3.1.md). Carga experimental: `pnpm build` e `node tests/load/run.mjs` (requer Docker).

## Avisos em tempo real (SSE, F4)

`GET /api/v1/glucose/stream` avisa que a glicemia do titular mudou, sem enviar valores. Depois de `ready` e de cada `glucose.changed`, o cliente lê `GET /api/v1/glucose/readings` e compara `meta.revision` como BigInt. O access token vai só no cabeçalho `Authorization`, portanto use `fetch` com leitura do corpo em partes, e não `EventSource`:

```sh
curl -N -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3310/api/v1/glucose/stream
```

A rota exige Redis. Sem `REDIS_URL`, ou com o Redis fora, ela responde 503 e o restante da API continua. Os limites `EYVO_STREAM_*` estão em `env.example`. `proxy/nginx.conf` é a referência local de proxy sem buffering. O algoritmo de reconciliação e os limites conhecidos estão em `docs/Implementation/Eyvo-F4.md`; `tests/fixtures/glucose_mirror.ts` o implementa. Medição local: `pnpm build` e `node tests/load/streams.mjs`.

## Verificação

```sh
pnpm exec prisma validate
pnpm typecheck
pnpm lint
pnpm format
pnpm check:deps
pnpm test
pnpm test:integration
pnpm build
pnpm test:smoke
pnpm audit --audit-level high
```

Os testes descobrem os arquivos `tests/**/*.test.ts` em duas configurações Vitest: unitários fora de `tests/integration/`, integração nessa pasta. As suítes criam instâncias PostgreSQL 17 e Redis 7 descartáveis com Testcontainers, aplicam migrations e simulam queda e recuperação com um proxy TCP. O smoke test executa a API e o worker compilados contra PostgreSQL e Redis descartáveis (requer Docker). Gere o cliente em `generated/` antes de compilar. O override de `effect` corrige GHSA-7589-6fvf-x4pw até a atualização da cadeia Prisma.
