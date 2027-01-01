import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import * as m from "motion/react-m";
import { SPRING_ENTER, rise, stagger } from "../lib/motion.js";
import { UnauthorizedError } from "../lib/chapters.js";
import {
  EXERCISE_STATUS,
  MISTAKES,
  VERDICT_LABELS,
  exercisesToDo,
  fetchProgress,
  pickNext,
} from "../lib/progressApi.js";
import { exerciseTitle } from "../lib/exercises.js";
import { useAuth } from "../lib/authContext.js";
import { useChatSessions } from "../lib/chatSessionsContext.js";
import Alert from "../components/ui/Alert.jsx";
import Badge from "../components/ui/Badge.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Skeleton from "../components/ui/Skeleton.jsx";
import CountUp from "../components/CountUp.jsx";
import { Burst } from "../components/learning/Learning.jsx";
import { chapterNumber, niveauOfChapter } from "../lib/chapterNumber.js";
import { NIVEAUX } from "../lib/profile.js";

const CHECKS_SHOWN = 4;

/**
 * Ma progression: the one exercise to do next, the overall count, then one
 * line per chapter that opens on the next few exercises, the solutions they had checked, and the notation mistakes that keep coming back.
 * Everything comes from GET /progress, which derives it from their discussions.
 */
export default function ProgressPage() {
  const { onUnauthorized } = useAuth();
  const { setActiveId } = useChatSessions();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchProgress()
      .then((d) => !cancelled && setData(d))
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof UnauthorizedError) onUnauthorized();
        else setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [onUnauthorized]);

  /** Back to its discussion if there is one, else a new one with the énoncé. */
  const openDiscussion = (sessionId) => {
    setActiveId(sessionId);
    navigate("/chat");
  };
  const openExercise = (chapterId, exercise) => {
    if (exercise.session_id) openDiscussion(exercise.session_id);
    else
      navigate("/chat", { state: { problem: exercise.question, chapitre: chapterId } });
  };

  return (
    <main className="page page-progress">
      <header className="page-head">
        <h1>Ma progression</h1>
        <p className="page-muted">
          Un exercice est <strong>réussi</strong> quand « Vérifier ma réponse » dit
          Correct : tu l'as résolu toi-même.
        </p>
      </header>

      {failed && (
        <Alert className="page-alert">
          Impossible de charger ta progression. Recharge la page pour réessayer.
        </Alert>
      )}
      {!data && !failed && (
        <div role="status">
          <span className="sr-only">Chargement…</span>
          <div className="prog" aria-hidden="true">
            <Skeleton className="prog-wide" height="13rem" radius="lg" />
            <Skeleton height="18rem" radius="lg" />
            <Skeleton height="18rem" radius="lg" />
          </div>
        </div>
      )}

      {data && (
        <m.div
          className="prog"
          variants={stagger(0.08)}
          initial="hidden"
          animate="show"
        >
          <Hero data={data} onOpen={openExercise} />

          <Chapters data={data} onOpen={openExercise} />

          <div className="prog-side">
            <Checks checks={data.recent_checks} onOpen={openDiscussion} />
            <Mistakes
              mistakes={data.mistakes}
              checked={data.recent_checks.length > 0}
            />
          </div>
        </m.div>
      )}
    </main>
  );
}

const isFinished = (c) => c.total > 0 && c.done === c.total;

/**
 * One line per chapter, one chapter open at a time, the finished ones folded:
 * the section stays about a screen tall however many exercises there are.
 * Grouped by year only for an account that sees several (an admin).
 */
function Chapters({ data, onOpen }) {
  const { chapters } = data;
  const [openId, setOpenId] = useState(() => pickNext(data)?.chapter.id ?? null);
  const current = chapters.filter((c) => !isFinished(c));
  const finished = chapters.filter(isFinished);
  const [showFinished, setShowFinished] = useState(current.length === 0);

  const years = NIVEAUX.map((n) => ({
    ...n,
    chapters: current.filter((c) => niveauOfChapter(c.id) === n.id),
  })).filter((y) => y.chapters.length > 0);
  const other = current.filter(
    (c) => !NIVEAUX.some((n) => n.id === niveauOfChapter(c.id))
  );
  if (other.length > 0) years.push({ id: "other", label: "Autres", chapters: other });
  const manyYears = new Set(chapters.map((c) => niveauOfChapter(c.id))).size > 1;

  const row = (c, withYear = false) => (
    <ChapterRow
      key={c.id}
      chapter={c}
      year={
        withYear ? NIVEAUX.find((n) => n.id === niveauOfChapter(c.id))?.label : null
      }
      open={openId === c.id}
      onToggle={() => setOpenId((id) => (id === c.id ? null : c.id))}
      onOpen={onOpen}
    />
  );

  return (
    <m.section
      className="prog-chapters"
      variants={rise}
      aria-labelledby="chapters-title"
    >
      <h2 id="chapters-title" className="prog-section-title">
        Chapitres
      </h2>
      {chapters.length === 0 && (
        <EmptyState size="sm">Aucun chapitre disponible pour l'instant.</EmptyState>
      )}
      {years.map((y) => (
        <div key={y.id} className="prog-year">
          {manyYears && <h3 className="prog-year-title">{y.label}</h3>}
          <ul className="prog-rows surface">{y.chapters.map((c) => row(c))}</ul>
        </div>
      ))}
      {finished.length > 0 && (
        <div className="prog-year">
          <button
            type="button"
            className="prog-toggle"
            aria-expanded={showFinished}
            onClick={() => setShowFinished((v) => !v)}
          >
            <span className="prog-trophy" aria-hidden="true">
              🏆
              <Burst count={16} spread={80} />
            </span>
            {finished.length > 1
              ? `${finished.length} chapitres terminés`
              : "1 chapitre terminé"}
            <span className="prog-chevron" aria-hidden="true" />
          </button>
          {showFinished && (
            <ul className="prog-rows surface">
              {finished.map((c) => row(c, manyYears))}
            </ul>
          )}
        </div>
      )}
    </m.section>
  );
}

/** One chapter on one line; open, the next few exercises to do in it. */
function ChapterRow({ chapter: c, year, open, onToggle, onOpen }) {
  const panelId = `prog-panel-${c.id}`;
  const todo = open ? exercisesToDo(c) : [];
  const begun = c.started - c.done - c.solution_seen;
  return (
    <li className="prog-row">
      <button
        type="button"
        className="prog-row-head"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="prog-row-name">
          <span className="prog-row-meta">
            {year && `${year} · `}Chapitre {chapterNumber(c.id)}
          </span>
          <span className="prog-row-title">{c.title}</span>
        </span>
        {c.total > 0 ? (
          <>
            <StackedBar chapter={c} />
            <span className="prog-score">
              <b>{c.done}</b> / {c.total}
              <span className="sr-only"> réussis</span>
            </span>
          </>
        ) : (
          <span className="prog-row-none">Bientôt</span>
        )}
        <span className="prog-chevron" aria-hidden="true" />
      </button>

      <div id={panelId} className="prog-panel" hidden={!open}>
        {c.started > 0 && (
          <p className="prog-legend">
            <span>
              <i className="prog-dot is-done" /> {c.done} réussi{c.done > 1 && "s"}
            </span>
            {c.solution_seen > 0 && (
              <span>
                <i className="prog-dot is-seen" /> {c.solution_seen} avec la solution
              </span>
            )}
            {begun > 0 && (
              <span>
                <i className="prog-dot is-started" /> {begun} à terminer
              </span>
            )}
          </p>
        )}
        {todo.length > 0 && (
          <ul className="prog-todo">
            {todo.map((e) => {
              const status = EXERCISE_STATUS[e.status];
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className="prog-todo-item"
                    onClick={() => onOpen(c.id, e)}
                  >
                    <span className="prog-todo-num">{e.number}</span>
                    <span className="prog-todo-title">{exerciseTitle(e.question)}</span>
                    {status && <Badge tone={status.tone}>{status.label}</Badge>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <Link to={`/chapitre/${c.id}`} className="prog-all">
          {c.total > 1
            ? `Voir le cours et les ${c.total} exercices`
            : "Voir le chapitre"}{" "}
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </li>
  );
}

function Checks({ checks, onOpen }) {
  const [all, setAll] = useState(false);
  const shown = all ? checks : checks.slice(0, CHECKS_SHOWN);
  return (
    <m.section
      className="prog-card surface"
      variants={rise}
      aria-labelledby="checks-title"
    >
      <h2 id="checks-title" className="prog-section-title">
        Mes solutions vérifiées
      </h2>
      {checks.length === 0 ? (
        <p className="page-muted">
          Écris ta propre solution et appuie sur « Vérifier ma réponse » : Fahem la
          corrige ligne par ligne.
        </p>
      ) : (
        <ul className="prog-checks">
          {shown.map((r) => {
            const v = VERDICT_LABELS[r.verdict];
            return (
              <li key={r.session_id}>
                <button
                  type="button"
                  className="prog-check"
                  onClick={() => onOpen(r.session_id)}
                >
                  <span className="prog-check-title">{r.title}</span>
                  <span className="prog-check-meta">
                    Chapitre {chapterNumber(r.chapitre)}
                    {r.checks > 1 ? ` · ${r.checks} essais` : ""}
                  </span>
                  <Badge tone={v?.tone ?? "neutral"}>
                    {v ? `${v.icon} ${v.label}` : "Vérifié"}
                  </Badge>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {checks.length > CHECKS_SHOWN && (
        <button
          type="button"
          className="prog-toggle"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Voir moins" : `Voir les ${checks.length} dernières`}
          <span className="prog-chevron" aria-hidden="true" />
        </button>
      )}
    </m.section>
  );
}

/** What to remember: the notation written, and the one to write instead. */
function Mistakes({ mistakes, checked }) {
  return (
    <m.section
      className="prog-card surface"
      variants={rise}
      aria-labelledby="mistakes-title"
    >
      <h2 id="mistakes-title" className="prog-section-title">
        À retenir
      </h2>
      {mistakes.length === 0 ? (
        <p className="page-muted">
          {checked
            ? "Aucune erreur de notation relevée dans tes solutions. Continue !"
            : "Tes erreurs de notation les plus fréquentes apparaîtront ici."}
        </p>
      ) : (
        <ul className="prog-mistakes">
          {mistakes.map((mk) => {
            const info = MISTAKES[mk.kind];
            return (
              <li key={mk.kind} className="prog-mistake">
                <span className="prog-mistake-head">
                  {info?.label ?? mk.kind}
                  <span className="prog-mistake-count">{mk.count} fois</span>
                </span>
                {info?.wrong && (
                  <span className="prog-fix">
                    <span className="sr-only">Au lieu de </span>
                    <del>{info.wrong}</del>
                    <span className="sr-only"> écris </span>
                    <ins>{info.right}</ins>
                  </span>
                )}
                {info && <span className="prog-mistake-tip">{info.tip}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </m.section>
  );
}

const MOODS = [
  {
    upTo: 0,
    emoji: "🚀",
    title: "C'est parti !",
    sub: "Choisis un exercice et vérifie ta solution : ta première réussite t'attend.",
  },
  {
    upTo: 0.25,
    emoji: "🌱",
    title: "Beau début !",
    sub: "Chaque exercice réussi seul compte. Continue sur ta lancée.",
  },
  {
    upTo: 0.5,
    emoji: "⚡",
    title: "Tu avances bien !",
    sub: "Tu as déjà fait une belle partie du programme.",
  },
  {
    upTo: 0.8,
    emoji: "💪",
    title: "Plus de la moitié !",
    sub: "Le plus gros est derrière toi.",
  },
  {
    // Anything short of all of them: 137 / 138 is not "Champion" yet.
    upTo: 1 - Number.EPSILON,
    emoji: "🔥",
    title: "Plus que quelques-uns !",
    sub: "La ligne d'arrivée est en vue.",
  },
  {
    upTo: 1,
    emoji: "🏆",
    title: "Champion !",
    sub: "Tous les exercices sont réussis. Essaie les exercices similaires plus difficiles !",
  },
];

/** The next exercise, as the page's one main action, beside the overall count. */
function Hero({ data, onOpen }) {
  const { chapters } = data;
  const next = pickNext(data);
  const total = chapters.reduce((n, c) => n + c.total, 0);
  const done = chapters.reduce((n, c) => n + c.done, 0);
  const seen = chapters.reduce((n, c) => n + c.solution_seen, 0);
  const ratio = total ? done / total : 0;
  const mood = MOODS.find((x) => ratio <= x.upTo) ?? MOODS[MOODS.length - 1];
  const r = 44;
  const circumference = 2 * Math.PI * r;
  return (
    <m.section
      className="prog-hero prog-wide surface"
      variants={rise}
      aria-label="Résumé"
    >
      <div className="prog-hero-text">
        {next ? (
          <>
            <p className="prog-hero-mood">
              <span aria-hidden="true">{mood.emoji}</span> {mood.title}
            </p>
            <h2 className="prog-hero-title">{exerciseTitle(next.exercise.question)}</h2>
            <p className="prog-hero-sub">
              {next.exercise.status ? "À terminer" : "Prochain exercice"} · Chapitre{" "}
              {chapterNumber(next.chapter.id)}, {next.chapter.title}
            </p>
            <button
              type="button"
              className="guided-btn is-primary prog-hero-cta"
              onClick={() => onOpen(next.chapter.id, next.exercise)}
            >
              {next.exercise.session_id ? "Reprendre" : "Commencer"}
              <span className="guided-arrow" aria-hidden="true">
                →
              </span>
            </button>
          </>
        ) : (
          <>
            <h2 className="prog-hero-title">
              <span aria-hidden="true">{mood.emoji}</span> {mood.title}
            </h2>
            <p className="prog-hero-sub">{mood.sub}</p>
          </>
        )}
      </div>
      <div className="prog-overall">
        <div
          className="prog-ring"
          role="img"
          aria-label={`${done} exercices réussis sur ${total}`}
        >
          <svg viewBox="0 0 100 100">
            <circle className="prog-ring-track" cx="50" cy="50" r={r} />
            <m.circle
              className="prog-ring-fill"
              cx="50"
              cy="50"
              r={r}
              strokeDasharray={circumference}
              initial={{ strokeDashoffset: circumference }}
              animate={{ strokeDashoffset: circumference * (1 - ratio) }}
              transition={{ ...SPRING_ENTER, visualDuration: 1.1, delay: 0.3 }}
            />
          </svg>
          <span className="prog-ring-text">
            <CountUp className="prog-ring-num" value={done} />
            <span className="prog-ring-total">/ {total}</span>
          </span>
        </div>
        <p className="prog-overall-text">
          <b>{done}</b> {done > 1 ? "réussis" : "réussi"} sans aide
          {seen > 0 && <span>{seen} avec la solution</span>}
        </p>
      </div>
    </m.section>
  );
}

/** Réussis, solution vue and commencés as one bar, out of all the exercises. */
function StackedBar({ chapter }) {
  const total = Math.max(1, chapter.total);
  const parts = [
    ["is-done", chapter.done],
    ["is-seen", chapter.solution_seen],
    ["is-started", chapter.started - chapter.done - chapter.solution_seen],
  ];
  return (
    <span
      className="prog-bar"
      role="img"
      aria-label={`${chapter.done} réussis, ${chapter.solution_seen} avec la solution vue, ${
        chapter.started - chapter.done - chapter.solution_seen
      } commencés, sur ${chapter.total} exercices`}
    >
      {parts.map(([cls, n]) =>
        n > 0 ? (
          <m.span
            key={cls}
            className={`prog-bar-part ${cls}`}
            initial={{ width: 0 }}
            animate={{
              width: `${(n / total) * 100}%`,
              transition: { ...SPRING_ENTER, delay: 0.2 },
            }}
          />
        ) : null
      )}
    </span>
  );
}
