/**
 * Markdown mínimo y seguro para las respuestas del asistente de ayuda.
 *
 * Ops usa react-markdown con `skipHtml` y sin imágenes; acá el asistente solo escribe párrafos, listas
 * y **negrita** (lo pide el prompt), así que alcanza con este lector propio y no se suma una
 * dependencia. Nunca produce HTML: devuelve bloques que la web dibuja como texto, así que ni una
 * etiqueta ni un enlace del modelo llegan al DOM.
 */

export type HelpInline = { type: "text"; text: string } | { type: "strong"; text: string } | { type: "code"; text: string };

export type HelpBlock =
  | { type: "p"; inlines: HelpInline[] }
  | { type: "ul"; items: HelpInline[][] }
  | { type: "ol"; items: HelpInline[][]; start: number };

/** Negrita (**texto**) y código (`texto`); un `**` sin cerrar (a mitad del streaming) queda como texto. */
export function parseHelpInline(text: string): HelpInline[] {
  const out: HelpInline[] = [];
  const pattern = /\*\*([^*\n]+?)\*\*|`([^`\n]+)`/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ type: "text", text: text.slice(last, index) });
    if (match[1] !== undefined) out.push({ type: "strong", text: match[1] });
    else out.push({ type: "code", text: match[2] });
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
/** Títulos (# …) que el prompt no pide pero un modelo puede escribir: se leen como párrafo en negrita. */
const HEADING = /^\s*#{1,6}\s+(.*)$/;

export function parseHelpMarkdown(source: string): HelpBlock[] {
  const blocks: HelpBlock[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[]; start: number } | null = null;

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "p", inlines: parseHelpInline(paragraph.join("\n")) });
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map(parseHelpInline);
    blocks.push(list.type === "ul" ? { type: "ul", items } : { type: "ol", items, start: list.start });
    list = null;
  };

  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flushParagraph();
      const type = bullet ? "ul" : "ol";
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [], start: numbered ? Number(numbered[1]) : 1 };
      }
      list.items.push(bullet ? bullet[1] : numbered![2]);
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    // Una línea sangrada justo después de un ítem lo continúa.
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
      continue;
    }
    flushList();
    const heading = HEADING.exec(line);
    paragraph.push(heading ? `**${heading[1].replace(/\*\*/g, "")}**` : line);
  }
  flushParagraph();
  flushList();
  return blocks;
}
