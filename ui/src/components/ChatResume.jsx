import { useMemo } from "react";
import * as m from "motion/react-m";
import { useChatSessions } from "../lib/chatSessionsContext.js";
import { ago } from "../lib/relativeTime.js";
import { hasQuestion, statusOf } from "../lib/sessionGroups.js";
import { rise, stagger } from "../lib/motion.js";
import { chapterNumber } from "../lib/chapterNumber.js";
import { plainTitle } from "../lib/plainText.js";
import NavIcon from "./NavIcon.jsx";

/**
 * "Reprendre": the latest discussions as rows, shown in an
 * empty discussion. With the list out of the sidebar, this is the one-click
 * way back into recent work; the full history is the Historique panel.
 *
 * Renders nothing when there is no history yet - a first-time student gets
 * the prompt and the suggested exercises, not an empty section.
 */

const LIMIT = 3;
const VERDICT = { clean: "Corrigé", warned: "À vérifier" };

export default function ChatResume() {
  const { sessions, setActiveId } = useChatSessions();

  const recent = useMemo(
    () =>
      sessions
        .filter(hasQuestion)
        .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
        .slice(0, LIMIT),
    [sessions]
  );

  if (recent.length === 0) return null;

  return (
    <section className="starter-group" aria-labelledby="chat-resume-title">
      <h2 id="chat-resume-title" className="starter-title">
        Reprendre
      </h2>
      <m.ul
        className="starter-list"
        variants={stagger(0.06)}
        initial="hidden"
        animate="show"
      >
        {recent.map((s) => {
          const status = statusOf(s);
          return (
            <m.li key={s.id} variants={rise}>
              <button
                type="button"
                className="starter-item"
                onClick={() => setActiveId(s.id)}
              >
                <span className="starter-icon">
                  <NavIcon name="chat" />
                </span>
                <span className="starter-text">
                  <span className="starter-name">{plainTitle(s.title)}</span>
                  <span className="starter-meta">
                    {[
                      `Chapitre ${chapterNumber(s.chapitre)}`,
                      VERDICT[status],
                      s.updatedAt ? ago(s.updatedAt) : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </button>
            </m.li>
          );
        })}
      </m.ul>
    </section>
  );
}
