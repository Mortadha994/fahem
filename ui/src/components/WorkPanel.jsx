import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as m from "motion/react-m";
import { SPRING_ENTER } from "../lib/motion.js";
import { lineKey, runnablePrograms } from "../lib/solution.js";
import { AlgoLine, CopyButton } from "./AlgoCode.jsx";
import Markdown from "./Markdown.jsx";
import NavIcon from "./NavIcon.jsx";
import PythonRunner from "./PythonRunner.jsx";

const TABS = [
  ["tables", "Solution"],
  ["declaration", "Déclaration"],
  ["trace", "Trace"],
];

/**
 * The workspace beside the thread: one answer's solution, kept in view while
 * the student asks about it. Algorithme and Python line against line, then
 * the declaration tables and the trace when the answer has them, and the
 * program to run at the bottom.
 *
 * `sheet`: no room beside the thread, so it opens over it as a dialog.
 * `mark` is the line lit from the thread ({ key, n }, n changing on each
 * click so the same line can be asked for twice). `onAsk` starts a question
 * about a line.
 */
export default function WorkPanel({
  solution,
  streaming,
  sheet,
  mark,
  onAsk,
  onClose,
}) {
  const [tab, setTab] = useState("tables");
  const [seenMark, setSeenMark] = useState(mark);
  const ref = useRef(null);
  const bodyRef = useRef(null);
  const baseId = useId();

  const tabs = TABS.filter(([key]) => solution[key]?.length);
  // A line lit from the thread is in the program, whatever tab was open.
  if (mark !== seenMark) {
    setSeenMark(mark);
    if (mark) setTab("tables");
  }
  const current = tabs.some(([key]) => key === tab) ? tab : "tables";
  const programs = useMemo(() => runnablePrograms(solution.tables), [solution.tables]);

  useEffect(() => {
    if (mark) {
      bodyRef.current
        ?.querySelector(".is-marked")
        ?.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
  }, [mark]);

  useEffect(() => {
    if (!sheet) return undefined;
    const before = document.activeElement;
    ref.current?.querySelector(".work-close")?.focus({ preventScroll: true });
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      // Unless closing already sent it somewhere (a question on a line).
      if (!document.activeElement || document.activeElement === document.body)
        before?.focus?.();
    };
  }, [sheet, onClose]);

  function onKeyDown(e) {
    if (!sheet || e.key !== "Tab") return;
    const all = [
      ...ref.current.querySelectorAll(
        'button:not([disabled]):not([tabindex="-1"]), input, [tabindex="0"]'
      ),
    ];
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? all.at(-1) : all[0]).focus();
    }
  }

  function onTabKey(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = tabs.findIndex(([key]) => key === current);
    const next = tabs[(i + step + tabs.length) % tabs.length][0];
    setTab(next);
    document.getElementById(`${baseId}-${next}`)?.focus();
  }

  let n = 0;
  return (
    <>
      {sheet && (
        <m.div
          className="history-scrim"
          aria-hidden="true"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        />
      )}
      <m.div
        ref={ref}
        className={`work${sheet ? " is-sheet" : ""}`}
        aria-label={`Solution${solution.name ? ` ${solution.name}` : ""}`}
        role={sheet ? "dialog" : "complementary"}
        aria-modal={sheet || undefined}
        onKeyDown={onKeyDown}
        initial={sheet ? { y: "100%" } : { opacity: 0, x: 24 }}
        animate={{
          x: 0,
          y: 0,
          opacity: 1,
          transition: { ...SPRING_ENTER, bounce: 0.1 },
        }}
        exit={
          sheet
            ? { y: "100%", transition: { duration: 0.2 } }
            : { opacity: 0, transition: { duration: 0.1 } }
        }
      >
        <div className="work-head">
          <div className="work-tabs" role="tablist" aria-label="Parties de la solution">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                id={`${baseId}-${key}`}
                type="button"
                role="tab"
                aria-selected={key === current}
                aria-controls={`${baseId}-body`}
                tabIndex={key === current ? 0 : -1}
                className="work-tab"
                onClick={() => setTab(key)}
                onKeyDown={onTabKey}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="chat-tool work-close"
            onClick={onClose}
            aria-label="Fermer la solution"
            title="Fermer"
          >
            <NavIcon name="close" />
          </button>
        </div>

        <div
          ref={bodyRef}
          id={`${baseId}-body`}
          className="work-body"
          role="tabpanel"
          aria-labelledby={`${baseId}-${current}`}
          tabIndex={0}
        >
          {current === "tables" ? (
            solution.tables.map((table, t) => (
              <table key={t} className="work-code">
                <thead>
                  <tr>
                    <th>
                      <span className="sr-only">Ligne</span>
                    </th>
                    <th scope="col">
                      <span className="work-col">
                        Algorithme
                        <CopyButton
                          label="Copier l'algorithme"
                          getText={() => table.rows.map((r) => r.algo).join("\n")}
                        />
                      </span>
                    </th>
                    <th scope="col">
                      <span className="work-col">
                        Python
                        <CopyButton
                          label="Copier le Python"
                          getText={() => table.python}
                        />
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {table.rows.map((row, i) => {
                    n += 1;
                    const text = row.algo.trim() || row.py;
                    const marked =
                      mark &&
                      (lineKey(row.algo) === mark.key || lineKey(row.py) === mark.key);
                    return (
                      <tr key={i} className={marked ? "is-marked" : undefined}>
                        <td className="work-n">
                          <button
                            type="button"
                            onClick={() => onAsk(text)}
                            aria-label={`Ligne ${n} : poser une question`}
                            title="Poser une question sur cette ligne"
                          >
                            {n}
                          </button>
                        </td>
                        <td>
                          <AlgoLine text={row.algo} />
                        </td>
                        <td className="work-py">{row.py}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ))
          ) : (
            <div className="work-md">
              <Markdown>{solution[current]}</Markdown>
            </div>
          )}
        </div>

        {!streaming && programs.length > 0 && (
          <div className="work-run">
            {programs.map((code, i) => (
              <PythonRunner key={`${i}-${code}`} code={code} />
            ))}
          </div>
        )}
      </m.div>
    </>
  );
}
