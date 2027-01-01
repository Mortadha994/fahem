import { useContext } from "react";
import { SolutionContext } from "../lib/solutionContext.js";
import NavIcon from "./NavIcon.jsx";

/** Where the solution was in the answer: what it is, and the way to it. */
export default function SolutionCard({ id, solution, streaming }) {
  const work = useContext(SolutionContext);
  const shown = work?.openId === id;
  const count = solution.tables.reduce((n, t) => n + t.rows.length, 0);
  return (
    <button
      type="button"
      className={`work-card${shown ? " is-open" : ""}`}
      aria-expanded={shown}
      onClick={() => work?.open(id)}
    >
      <span className="starter-icon">
        <NavIcon name="code" />
      </span>
      <span className="starter-text">
        <span className="starter-name">
          Solution{solution.name ? ` : ${solution.name}` : ""}
        </span>
        <span className="starter-meta">
          {streaming
            ? `Fahem l'écrit… ${count} lignes`
            : `${count} lignes · ${shown ? "affichée" : "ouvrir"}`}
        </span>
      </span>
      {!shown && <NavIcon name="arrow" />}
    </button>
  );
}
