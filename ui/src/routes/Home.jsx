import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as m from "motion/react-m";
import { rise, stagger } from "../lib/motion.js";
import { UnauthorizedError } from "../lib/chapters.js";
import {
  EXERCISE_STATUS,
  exercisesToDo,
  fetchProgress,
  pickNext,
} from "../lib/progressApi.js";
import { exerciseTitle } from "../lib/exercises.js";
import { chapterNumber } from "../lib/chapterNumber.js";
import { useAuth } from "../lib/authContext.js";
import { useChatSessions } from "../lib/chatSessionsContext.js";
import Badge from "../components/ui/Badge.jsx";
import Skeleton from "../components/ui/Skeleton.jsx";
import HomeWelcome from "../components/HomeWelcome.jsx";
import NavIcon from "../components/NavIcon.jsx";
import RecentSessions from "../components/RecentSessions.jsx";
import StreakCard from "../components/StreakCard.jsx";
import WeeklyGoalCard from "../components/WeeklyGoalCard.jsx";

const NEXT_SHOWN = 3;

/**
 * Accueil (/): where a student lands after signing in.
 *
 * It answers "what now?": resume the last discussion, one of three ways to
 * start, the next exercises of the chapter they are in, their recent
 * discussions. The full chapter list is its own page (ChaptersPage.jsx).
 *
 * Layout: a main column and a supporting one (streak, weekly goal) that moves
 * under it when the space beside the sidebar gets narrow. Every number is
 * derived from the API or the student's own history; none is decorative.
 */
export default function Home() {
  return (
    // Two elements on purpose. .page is the scroll container, so it has a
    // fixed height; a grid with a fixed height shrinks its rows to fit, which
    // once cut the welcome card short. The grid lives inside instead.
    <main className="page page-home">
      <div className="home">
        {/* Sections rise in one after another (lib/motion.js). */}
        <m.div
          className="home-main"
          variants={stagger(0.08)}
          initial="hidden"
          animate="show"
        >
          <HomeWelcome />
          <StartActions />
          <NextExercises />
          <RecentSessions />
        </m.div>

        <m.aside
          className="home-side"
          aria-label="Ton rythme"
          variants={stagger(0.1, 0.15)}
          initial="hidden"
          animate="show"
        >
          <StreakCard />
          <WeeklyGoalCard />
        </m.aside>
      </div>
    </main>
  );
}

/** The ways in, each to a real screen. Mode guidé only when the admin has it on. */
function StartActions() {
  const { chatMode } = useChatSessions();
  const actions = [
    {
      to: "/chat",
      state: chatMode.guided ? { mode: "full" } : undefined,
      icon: "chat",
      title: "Poser une question",
      text: "Colle ton exercice, reçois la solution expliquée.",
    },
    chatMode.guided && {
      to: "/chat",
      state: { mode: "guided" },
      icon: "guide",
      title: "Être guidé",
      text: "Des indices, étape par étape, avant la solution.",
    },
    {
      to: "/chapitres",
      icon: "chapters",
      title: "Choisir un chapitre",
      text: "Le cours et les exercices de ta classe.",
    },
  ].filter(Boolean);

  return (
    <m.section className="home-section" aria-labelledby="start-title" variants={rise}>
      <h2 id="start-title" className="section-title">
        Que veux-tu faire ?
      </h2>
      <ul className="start-grid">
        {actions.map((a) => (
          <li key={a.title}>
            <Link
              to={a.to}
              state={a.state}
              className="start-card surface surface-interactive"
            >
              <span className="start-icon">
                <NavIcon name={a.icon} />
              </span>
              <span>
                <span className="start-title">{a.title}</span>
                <span className="start-text">{a.text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </m.section>
  );
}

/**
 * The next few exercises of the chapter the student is in - the same choice
 * as Ma progression makes. An extra: if it cannot be loaded, or there is
 * nothing left to do, the section is simply not there.
 */
function NextExercises() {
  const { onUnauthorized } = useAuth();
  const { setActiveId } = useChatSessions();
  const navigate = useNavigate();
  const [state, setState] = useState("loading"); // loading | none | progress

  useEffect(() => {
    let cancelled = false;
    fetchProgress()
      .then((p) => !cancelled && setState(p))
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof UnauthorizedError) onUnauthorized();
        else setState("none");
      });
    return () => {
      cancelled = true;
    };
  }, [onUnauthorized]);

  if (state === "none") return null;
  const chapter = state === "loading" ? null : pickNext(state)?.chapter;
  if (state !== "loading" && !chapter) return null;

  const open = (exercise) => {
    if (exercise.session_id) {
      setActiveId(exercise.session_id);
      navigate("/chat");
    } else {
      navigate("/chat", {
        state: { problem: exercise.question, chapitre: chapter.id },
      });
    }
  };

  return (
    <m.section className="home-section" aria-labelledby="next-title" variants={rise}>
      <header className="section-head">
        <div>
          <h2 id="next-title" className="section-title">
            À faire ensuite
          </h2>
          {chapter && (
            <p className="section-lead">
              Chapitre {chapterNumber(chapter.id)} · {chapter.title} · {chapter.done}{" "}
              sur {chapter.total} réussi{chapter.done > 1 ? "s" : ""}
            </p>
          )}
        </div>
      </header>
      {chapter ? (
        <div className="next-list surface">
          <ul className="prog-todo">
            {exercisesToDo(chapter, NEXT_SHOWN).map((e) => {
              const status = EXERCISE_STATUS[e.status];
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className="prog-todo-item"
                    onClick={() => open(e)}
                  >
                    <span className="prog-todo-num">{e.number}</span>
                    <span className="prog-todo-title">{exerciseTitle(e.question)}</span>
                    {status && <Badge tone={status.tone}>{status.label}</Badge>}
                  </button>
                </li>
              );
            })}
          </ul>
          <Link to="/progression" className="prog-all">
            Voir ma progression <span aria-hidden="true">→</span>
          </Link>
        </div>
      ) : (
        <div role="status">
          <span className="sr-only">Chargement…</span>
          <Skeleton height="9.5rem" radius="lg" />
        </div>
      )}
    </m.section>
  );
}
