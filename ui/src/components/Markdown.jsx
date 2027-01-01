import { useContext } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import remarkAlgoTable from "../lib/remarkAlgoTable.js";
import { stripAbsentTableNotes } from "../lib/algoNotation.js";
import { AlgoHeaderCell, AlgoBodyCell } from "./AlgoCode.jsx";
import PythonRunner from "./PythonRunner.jsx";
import { SolutionContext } from "../lib/solutionContext.js";

// Highlighting is deliberately tag-only (`detect: false`, the default, set
// explicitly here so nobody "fixes" it later).
//
// Checked against real output before choosing: across all seven test answers
// there are 12 fenced blocks and every one is UNTAGGED, and every one is a
// program-output transcript ("La somme des carrés est 14"), not source. With
// detection on, highlight.js would guess a language and colourise that output
// as if it were code.
//
// The actual code lives in markdown tables - the two-column Algorithme|Python
// layout - which a highlighter never touches. The Algorithme column is not a
// language highlight.js knows anyway: `Lire (x)`, `Ecrire`, `←`, `div`, `mod`.
// So tables are styled in CSS instead, and only an explicitly tagged block
// (```python) gets highlighted.
const REHYPE_PLUGINS = [[rehypeHighlight, { detect: false, ignoreMissing: true }]];

// remarkAlgoTable runs before rendering and marks the Algorithme column of
// the Algorithme|Python solution table (app/llm/prompts.py §6); AlgoHeaderCell/
// AlgoBodyCell read those markers and are the only th/td instances that
// render any differently - every other table (declaration table,
// GroundingStrip) is untouched. See remarkAlgoTable.js and AlgoCode.jsx.
const REMARK_PLUGINS = [remarkGfm, remarkAlgoTable];

// Tables scroll inside a wrapper rather than being display:block themselves.
// A block-level <table> shrink-wraps its columns, so the Algorithme|Python
// panel could never span the answer's width however much room there was;
// with the wrapper doing the scrolling, the table stays a real table.
//
// The Algorithme|Python table also gets "Exécuter le Python" under it
// (remarkAlgoTable.js hands over the Python column as data-python-code).
function ScrollTable({ node: _node, "data-python-code": pythonCode, ...rest }) {
  return (
    <>
      <div className="md-table">
        <table {...rest} />
      </div>
      {pythonCode ? <PythonRunner code={pythonCode} /> : null}
    </>
  );
}

// A line quoted in the explanation (`a ← b`) that is in the solution on show:
// pressing it lights the line up in the panel (WorkPanel.jsx).
function InlineCode({ node: _node, children, ...rest }) {
  const work = useContext(SolutionContext);
  const text = typeof children === "string" ? children : "";
  if (!work || !text || rest.className || !work.has(text))
    return <code {...rest}>{children}</code>;
  return (
    <button
      type="button"
      className="line-ref"
      onClick={() => work.show(text)}
      title="Voir cette ligne dans la solution"
    >
      <code>{children}</code>
    </button>
  );
}

const COMPONENTS = {
  code: InlineCode,
  th: AlgoHeaderCell,
  td: AlgoBodyCell,
  table: ScrollTable,
};

export default function Markdown({ children }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={COMPONENTS}
      >
        {typeof children === "string" ? stripAbsentTableNotes(children) : children}
      </ReactMarkdown>
    </div>
  );
}
