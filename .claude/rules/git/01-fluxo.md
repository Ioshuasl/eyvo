# Git: branches, worktrees e commits

## Uma branch por implementação
- Antes do primeiro arquivo, declare o objetivo em uma frase, a branch e a base. Não implemente em `main` nem em branch de outra fase ou entrega.
- Nome: `<tipo>/<app>-<fase-ou-assunto>`, em minúsculas, com hífen. `app` é `backend`, `frontend`, `mobile` ou `repo`. Exemplos: `feat/backend-f3`, `fix/backend-audit`, `chore/repo-git`.
- Uma fase, uma branch. Correção de uma entrega ainda não integrada fica na branch dela. Assunto sem relação com a fase ganha branch própria.
- Base: `git fetch` e partir de `origin/main`. Se a entrega depende de fase ainda não integrada, partir da branch dessa fase, informar isso no relatório e apontar o PR para ela até a integração.
- Criar branch ou worktree local faz parte de implementar e não exige confirmação. Se houver alterações locais, preserve-as: sem reset, checkout destrutivo ou stash sem pedido.
- Ajuste pequeno pedido sobre a entrega em andamento, consulta e revisão não criam branch.

## Worktrees
- Use worktree quando o checkout atual tiver trabalho não relacionado ou houver duas entregas em paralelo. Nos demais casos basta `git switch -c`.
- Caminho fora do repositório: `git worktree add ../eyvo-worktrees/<app>-<assunto> -b <branch> <base>`.
- Em worktree nova, instale as dependências com lockfile congelado. Não copie `.env` nem chaves; gere configuração local sintética.
- Um responsável por worktree. Remover worktree ou branch exige pedido explícito.

## Commits
- Só com pedido explícito, seguindo a skill `eyvo-commit`.
- Formato: `<tipo>(<app>): <descrição>`, em português, imperativo ou presente, sem ponto final, assunto com até 72 caracteres. Corpo opcional explica o motivo.
- Tipos: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`. Prefixo `wip` apenas para publicação parcial pedida.
- Um objetivo por commit. Migration, código, contrato e testes da mesma entrega ficam juntos; dependências e configuração sem relação, separados.
- Adicione caminhos explícitos, sem `git add -A`. Alterações locais alheias ficam fora.

## Publicação e integração
- Push, PR, merge, tag e exclusão de branch exigem pedido explícito. Sem force push em branch publicada sem confirmação que nomeie a branch.
- O PR informa objetivo, base, verificações executadas e pendências. Integrar em `main` somente com CI aprovado, na ordem das fases.
- Ao publicar ou integrar, registre branch e commit em `docs/memory/STATE.md`.
