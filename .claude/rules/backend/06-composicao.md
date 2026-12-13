---
paths:
  - "backend/src/**/*.ts"
---
# ADR-004 e ciclo de vida
- Injetar dependências obrigatórias pelo construtor. Factories recebem dependências explícitas. Sem container global, service locator, decorator de DI ou busca por string. Um service não instancia adaptadores.
- <package>_module.ts liga repositories, ports, services, controllers e endpoint internos. <package>_public.ts apresenta o contrato. Somente bootstrap importa factories de vários packages. app.ts recebe módulos já compostos.
- Reutilizar pool, logger raiz e serviços sem estado por processo. Não guardar titular, sessão, transação ou conexão SSE em singleton. Contexto explícito por operação. Worker possui composição e encerramento próprios quando existir.
- Falha de configuração encerra antes do listen. Em shutdown interromper admissão, drenar requisições com limite e fechar recursos na ordem inversa da inicialização. Testar inicialização sem abrir porta e encerramento isolado.
