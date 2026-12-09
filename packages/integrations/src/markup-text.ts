import { Parser } from "htmlparser2";

/** Extract plain text from provider markup, skipping script and style content. */
export function extractMarkupText(source: string, paragraphBreaks = false) {
  const chunks: string[] = [];
  let ignoredTag: string | undefined;
  const boundary = (name: string) =>
    paragraphBreaks && ["p", "br", "div"].includes(name) ? "\n" : " ";
  const parser = new Parser(
    {
      onopentag(name) {
        if (ignoredTag) return;
        chunks.push(boundary(name));
        if (name === "script" || name === "style") ignoredTag = name;
      },
      onclosetag(name) {
        if (ignoredTag) {
          if (name === ignoredTag) ignoredTag = undefined;
          return;
        }
        chunks.push(boundary(name));
      },
      ontext(text) {
        if (!ignoredTag) chunks.push(text);
      },
      oncomment() {
        if (!ignoredTag) chunks.push(" ");
      },
    },
    // Keep entity decoding with the consumer's existing text policy.
    { decodeEntities: false },
  );
  parser.end(source);
  return chunks.join("");
}
