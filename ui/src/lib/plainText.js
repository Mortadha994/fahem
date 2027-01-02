/**
 * A statement as the student should read it. Some exercises are stored with
 * markdown marks (`**details.txt**`, `1\*note1`), and a question bubble or a
 * title shows text, not markdown.
 *
 * Only marks standing around words go: `2**3` and `a * b` are Python.
 */
const BOLD = /(^|[^\w*\\])\*\*(?=\S)((?:\\\*|[^*\n])+?)(?<=\S)\*\*(?![\w*])/g;
const ITALIC = /(^|[^\w*\\)\]])\*(?=\S)((?:\\\*|[^*\n])+?)(?<=\S)\*(?![\w*(])/g;

export const plainText = (text) =>
  String(text ?? "")
    .replace(BOLD, "$1$2")
    .replace(ITALIC, "$1$2")
    .replace(/\\\*/g, "*");

/** A title, which may have been cut before its closing mark. */
export const plainTitle = (text) => plainText(text).replace(/^\*{1,2}(?=\S)/, "");
