---
paths:
  - "backend/**/*"
---
# Verificações antes de concluir
Execute node tools/eyvo/check.mjs na raiz. O verificador local cobre estrutura, nomes e imports relativos estáticos comuns. Não substitui análise do grafo.
Na F0 instale dependency-cruiser como devDependency do backend e crie script check:deps com resolução do tsconfig. Falhar em ciclos, imports não resolvidos, violação de shared, acesso a internals externos, dependências concretas em services e importação de factories alheias. Incluir aliases, reexports e imports de tipos. Testar fixtures válidos e inválidos fora de src. Rodar ambos na CI.
Além dos checks automáticos revise ownership de tabelas, autorização, cardinalidade por caso real, tratamento de erros e injeção de dependências. Verifique git diff --check, testes e build. Não declarar aprovação com testes ausentes.
