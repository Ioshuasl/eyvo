# Estado compartilhado • 13/12/2026

- Backend • Escopo autorizado documentalmente — F0, apenas quando solicitada. Implementação ainda não verificada neste checkout.
- Ambiente de IA auditado em 13/12/2026 (Claude Code 2.1.345, app desktop). 7 agentes e 5 skills reconhecidos; rules de backend carregam só ao tocar backend/. Nenhum código do Eyvo criado.
- Verificador — fixtures sintéticas passaram. No checkout real sai com código 2 (backend/src ausente), o esperado antes da F0.
- MCPs — Outline e canvas Doop 9LD_nMiMnU lidos via conectores do claude.ai. Os servidores do .mcp.json aguardam aprovação e OAuth (abrir claude na raiz e usar /mcp). Canvas sem frames ready_for_dev.
- Git — branch main, origin github.com/Ioshuasl/eyvo, hooks em .githooks contra atribuição de IA (testados em repositório descartável). Commit inicial com a configuração completa.
- Pendências — atualizar o claude do terminal (2.1.50); configurar Doop no Codex; validar /memory e Codex na prática.
- Próximo passo — concluir as pendências, executar /eyvo-context e só então decidir sobre a F0.
- Evidências de execução — preencher comando, resultado e limitações após cada trabalho. Não confundir configuração instalada com testes do backend aprovados.

## Frontend e mobile

Estado não verificado. Manter seções por aplicação e preservar o progresso das outras interfaces.
