# Falha se o texto na entrada tiver rastro de Claude ou Anthropic.
# Única exceção: os nomes de arquivo CLAUDE.md e .claude/...
has_trace() {
  sed -e 's#CLAUDE\.md##g' -e 's#\(^\|[^A-Za-z0-9_-]\)\.claude/[A-Za-z0-9_./-]*#\1#g' -e 's#\(^\|[^A-Za-z0-9_-]\)\.claude\([^A-Za-z0-9@_-]\|$\)#\1\2#g' | grep -qiE 'claude|anthropic'
}
