export function formatPersonAliases(aliases: readonly string[]) {
  return aliases
    .map((alias) =>
      /[,"]/.test(alias) ? `"${alias.replaceAll('"', '""')}"` : alias,
    )
    .join(", ");
}

export function parsePersonAliases(text: string) {
  const aliases: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index++;
      } else quoted = !quoted;
    } else if (char === "," && !quoted) {
      if (field.trim()) aliases.push(field.trim());
      field = "";
    } else field += char;
  }
  if (quoted) return null;
  if (field.trim()) aliases.push(field.trim());
  return aliases;
}
