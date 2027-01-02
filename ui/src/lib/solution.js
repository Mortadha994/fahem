import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { stripAbsentTableNotes } from "./algoNotation.js";
import remarkAlgoTable, { extractCellText } from "./remarkAlgoTable.js";

/**
 * Takes an answer apart for the workspace: the program, its declaration
 * tables and its trace go to the panel (components/WorkPanel.jsx), the
 * explanation stays in the thread.
 *
 * Only a whole program moves - a table with an `Algorithme`, `Fonction`,
 * `Procédure` or `Debut` row (app/llm/prompts.py §6). A two-line example inside an
 * explanation stays where it is read. Whatever is not recognised stays in the
 * thread too, so nothing the model wrote can disappear.
 */

const parser = unified().use(remarkParse).use(remarkGfm);
const markTables = remarkAlgoTable();

const PROGRAM = /^\s*(algorithme|fonction|proc[ée]dure|d[ée]but)(\s|$|:)/i;
const TRACE = /\btrace\b|ex[ée]cution/i;
const AFTER_TRACE = /explication|remarque|conclusion|retenir|pourquoi/i;
const DECLARATION_HEADER = /objet|nature|\btypes?\b/i;

/** { before, after, tables, declaration, trace, name } or null. */
export function splitSolution(markdown) {
  if (!markdown || !markdown.includes("|") || !/algorithme/i.test(markdown))
    return null;
  const text = stripAbsentTableNotes(markdown);
  const tree = parser.parse(text);
  markTables(tree);
  const nodes = tree.children;
  if (!nodes.some(isProgram)) return null;

  const slice = (node) =>
    text.slice(node.position.start.offset, node.position.end.offset);
  const before = [];
  const after = [];
  const tables = [];
  const declaration = [];
  const trace = [];
  // Titles wait to see what follows: a title whose table leaves the thread
  // leaves with it.
  let titles = [];
  const thread = () => (tables.length ? after : before);
  const release = () => {
    thread().push(...titles.map(slice));
    titles = [];
  };

  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (isTitle(node)) {
      if (tables.length && TRACE.test(plain(node))) {
        release();
        for (i += 1; i < nodes.length && !endsTrace(nodes[i], node); i += 1) {
          trace.push(slice(nodes[i]));
        }
        i -= 1;
      } else titles.push(node);
    } else if (isProgram(node)) {
      tables.push(readTable(node));
      titles = [];
    } else if (isDeclaration(node)) {
      // The tab is already called Déclaration; "T.D.O.L" still says which.
      declaration.push(
        ...titles.filter((t) => !/d[ée]claration/i.test(plain(t))).map(slice),
        slice(node)
      );
      titles = [];
    } else {
      release();
      thread().push(slice(node));
    }
  }
  release();

  return {
    before: before.join("\n\n"),
    after: after.join("\n\n"),
    tables,
    declaration: declaration.join("\n\n"),
    trace: trace.join("\n\n"),
    name: programName(tables),
  };
}

/**
 * The programs to run. Sub-programs come in tables of their own next to the
 * main one that calls them, so they run together, definitions first; several
 * main programs are several solutions, run apart.
 */
export function runnablePrograms(tables) {
  const isMain = (t) => t.rows.some((r) => /^\s*algorithme\s/i.test(r.algo));
  const mains = tables.filter(isMain);
  const all = (list) =>
    list
      .map((t) => t.python)
      .filter((code) => code.trim())
      .join("\n\n");
  if (mains.length > 1) return mains.map((t) => t.python).filter((c) => c.trim());
  const code = all([...tables.filter((t) => !isMain(t)), ...mains]);
  return code ? [code] : [];
}

/** How a line is compared: spaces do not count (`a←b` is `a ← b`). */
export const lineKey = (text) => String(text).replace(/\s+/g, "");

/**
 * Indentation for display: a markdown cell loses its leading spaces, and a
 * loop body flush with its loop hides the structure the lesson is about.
 */
export function indentRows(rows) {
  let level = 0;
  return rows.map(({ algo, py }) => {
    const lines = algo.split("\n").map((raw) => {
      const line = raw.trim();
      if (/^(fin\s*(si|pour|tant|selon)|jusqu)/i.test(line))
        level = Math.max(0, level - 1);
      const branch = /^sinon\b/i.test(line);
      const out = "  ".repeat(Math.max(0, level - (branch ? 1 : 0))) + line;
      if (
        /^(pour|tant\s*que)\b.*\bfaire\b|^r[ée]p[ée]ter\b|^si\b.*\balors\s*$/i.test(
          line
        )
      )
        level += 1;
      return out;
    });
    return { algo: lines.join("\n"), py };
  });
}

function readTable(table) {
  const [header, ...body] = table.children;
  const names = header.children.map((c) => extractCellText(c).trim().toLowerCase());
  const a = names.indexOf("algorithme");
  const p = names.indexOf("python");
  const python = table.data.hProperties["data-python-code"];
  // The program is these cells in order, indented: each takes its lines back.
  const indented = python.split("\n");
  const rows = body
    .map((row) => ({
      algo: row.children[a]?.data?.hProperties?.["data-algo-text"] ?? "",
      py: extractCellText(row.children[p] ?? { children: [] })
        .split("\n")
        .filter((line) => line.trim())
        .map(() => indented.shift() ?? "")
        .join("\n"),
    }))
    .filter((r) => r.algo.trim() || r.py);
  return { rows: indentRows(rows), python };
}

function programName(tables) {
  for (const { rows } of tables) {
    for (const { algo } of rows) {
      const found = algo.match(/^\s*algorithme\s*:?\s*(\S+)/i);
      if (found) return found[1].replaceAll("_", " ");
    }
  }
  return "";
}

const plain = (node) =>
  node.value ?? (node.children ?? []).map(plain).join(node.type === "list" ? " " : "");

const isAlgoTable = (node) =>
  node.type === "table" && node.data?.hProperties?.["data-python-code"] !== undefined;

function isProgram(node) {
  if (!isAlgoTable(node)) return false;
  return node.children
    .slice(1)
    .some((row) =>
      row.children.some((cell) =>
        PROGRAM.test(cell.data?.hProperties?.["data-algo-text"] ?? "")
      )
    );
}

const isDeclaration = (node) =>
  node.type === "table" &&
  !isAlgoTable(node) &&
  node.children[0].children.some((c) => DECLARATION_HEADER.test(extractCellText(c)));

/** A heading, or a line the model set as one: all bold, or "3. La solution". */
function isTitle(node) {
  if (node.type === "heading") return true;
  const text = plain(node).trim();
  if (!text || text.length > 80) return false;
  if (node.type === "paragraph") {
    return (
      node.children[0].type === "strong" &&
      node.children.every(
        (c) => c.type === "strong" || /^[\s:.–-]*$/.test(c.value ?? "x")
      )
    );
  }
  return node.type === "list" && node.ordered && node.children.length === 1;
}

function endsTrace(node, title) {
  if (title.type !== "heading") {
    return isTitle(node) || (startsBold(node) && AFTER_TRACE.test(plain(node)));
  }
  if (node.type === "heading") return node.depth <= title.depth;
  return startsBold(node) && AFTER_TRACE.test(plain(node).slice(0, 40));
}

const startsBold = (node) =>
  node.type === "paragraph" && node.children[0]?.type === "strong";
