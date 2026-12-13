# Eyvo • F0

Use Node 24 LTS (24.14 ou superior na mesma linha), pnpm 11.25.0 e Docker com Compose. Na raiz do monorepo execute `node tools/eyvo/check.mjs`. Os comandos abaixo rodam em backend/.

```sh
pnpm install --frozen-lockfile
pnpm generate
docker compose up -d --wait
pnpm build
node --env-file=env.example dist/src/server.js
```

O exemplo usa apenas credenciais fictícias para PostgreSQL local na porta 5433. Para personalizar, copie env.example para .env, ajuste o ambiente local e use `pnpm start` após o build. Não versione .env. Para parar use Ctrl+C e `docker compose down`. Não há tabelas de domínio ou migrations nesta fase.

Em desenvolvimento a escuta fica em 127.0.0.1:3000. Abra [Swagger](http://127.0.0.1:3000/docs/) ou [OpenAPI](http://127.0.0.1:3000/openapi.json). Fora de development a documentação não é exposta.

- GET /api/v1/health/live retorna 200 enquanto a API atende, mesmo sem banco.
- GET /api/v1/health/ready aguarda SELECT 1 por até dois segundos. Retorna 200 ou 503 com DEPENDENCY_UNAVAILABLE. Compare X-Request-Id com o identificador da resposta e dos logs.
- Para simular uma falha local, use `docker compose stop postgres`, consulte ambas as rotas e recupere com `docker compose up -d --wait`.

## Verificação

```sh
pnpm typecheck
pnpm lint
pnpm format
pnpm check:deps
pnpm test
pnpm test:integration
pnpm build
pnpm audit --audit-level high
```

O teste de integração usa um PostgreSQL 17 descartável via Testcontainers. Sem Docker, EYVO_TEST_DATABASE_URL pode apontar exclusivamente para um banco local descartável. O teste usa um proxy TCP temporário que interrompe e restaura o acesso. Deixe a variável ausente na CI. O cliente Prisma é gerado em generated/ antes da compilação. O override de effect corrige GHSA-7589-6fvf-x4pw até a atualização da cadeia Prisma. Reavaliar ao atualizar dependências.
