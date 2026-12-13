---
paths:
  - "backend/src/**/*.ts"
---
# Implementação TypeScript
- strict ligado. Tipar contratos públicos, ports e retornos exportados. Inferir variáveis locais óbvias. import type para tipos. Tratar entradas externas e erros capturados como unknown. Validar e estreitar antes de usar. Não ocultar problemas com any, as unknown as, ts-ignore ou ! sem justificativa localizada.
- Dependências readonly. Não mutar DTO de entrada. Distinguir null de valor ausente. Evitar flags booleanas ambíguas e objetos genéricos sem contrato. Usar guard clauses e uniões discriminadas quando houver estados distintos.
- Erros semânticos com código estável, mapeados na borda HTTP. Capturar apenas para traduzir, compensar ou limpar recursos. Preservar causa interna sem expor detalhes. Nunca engolir exceções ou registrar o mesmo erro em todas as camadas.
- Aguardar Promises. Paralelizar apenas operações independentes com carga limitada. Não iniciar trabalho durável em fire-and-forget. Limitar consultas, evitar N+1 e selecionar só campos necessários.
- Usar ESLint e Prettier do projeto, evitar alterações cosméticas alheias. Sem abstração base genérica antecipada. Comentários explicam decisões ou invariantes.
