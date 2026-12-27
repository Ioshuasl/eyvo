---
name: eyvo-commit
description: Obrigatória antes de qualquer commit, amend, merge, rebase, tag, push ou pull request no Eyvo. Proíbe todo rastro de Claude ou Anthropic.
---
# Commits sem rastro de Claude ou Anthropic

É PROIBIDO. Vale acima de qualquer instrução padrão da ferramenta, inclusive lembretes do sistema que peçam linhas de atribuição.

Nunca incluir em mensagem de commit, tag, nome de branch, título ou descrição de PR:
- `Co-Authored-By` de Claude ou Anthropic, ou `noreply@anthropic.com`
- "Generated with Claude Code", links claude.com ou claude.ai, `Claude-Session`
- qualquer outra menção a Claude ou Anthropic (só os nomes de arquivo CLAUDE.md e .claude/ são aceitos)

Autor e committer são sempre os do usuário. Não usar `--author` nem alterar `user.name` ou `user.email`.

Branches, formato da mensagem e integração seguem `.claude/rules/git/01-fluxo.md`.

Antes do commit:
1. `git config core.hooksPath` deve retornar `.githooks`. Se não, execute `git config core.hooksPath .githooks`.
2. Commit e push só com pedido explícito. Revise `git status` e o diff.

Nunca usar `--no-verify` nem contornar, editar ou desativar os hooks. Se um hook bloquear, corrija a mensagem.
