import { API_URL } from "../config.js";
import { ChapterError, UnauthorizedError } from "./chapters.js";

/**
 * The student's progress (GET /progress, see app/routes/progress.py): per chapter each
 * exercise's status, the counts and the next exercise; the latest checked
 * solutions; the recurring notation mistakes. Same errors as lib/chapters.js.
 */
export async function fetchProgress() {
  let response;
  try {
    response = await fetch(`${API_URL}/progress`, { credentials: "include" });
  } catch (err) {
    throw new ChapterError(`network failure on /progress: ${err.message}`);
  }
  if (response.status === 401) throw new UnauthorizedError("/progress");
  if (!response.ok) throw new ChapterError(`/progress returned ${response.status}`);
  return response.json();
}

/** How an exercise's status reads to a student. */
export const EXERCISE_STATUS = {
  done: { label: "Réussi", short: "✓ Réussi", tone: "success" },
  solution_seen: { label: "Solution vue", short: "Solution vue", tone: "warning" },
  started: { label: "Commencé", short: "Commencé", tone: "neutral" },
};

export const VERDICT_LABELS = {
  correct: { label: "Correct", icon: "✓", tone: "success" },
  presque: { label: "Presque", icon: "≈", tone: "warning" },
  a_revoir: { label: "À revoir", icon: "✗", tone: "danger" },
};

/** app/grading/answer_check.py's finding kinds, in words - and what to remember. */
export const MISTAKES = {
  operator: {
    label: "Opérateur Python dans l'algorithme",
    wrong: "a // b",
    right: "a div b",
    tip: "En algorithme : div, mod, ≠, ≤, ≥, ET, OU, NON - jamais //, %, !=, <=, and, or.",
  },
  assignment: {
    label: "Affectation écrite avec =",
    wrong: "somme = a + b",
    right: "somme ← a + b",
    tip: "En algorithme, on affecte toujours avec ←.",
  },
  lire: {
    label: "Type écrit dans Lire",
    wrong: "Lire (x : entier)",
    right: "Lire (x)",
    tip: "Lire (x) seulement : le type va dans le tableau de déclaration.",
  },
  declaration: {
    label: "Tableau de déclaration oublié",
    tip: "Avant l'algorithme : le tableau Objet | Nature/type avec chaque variable.",
  },
};

/**
 * The one exercise to offer first: in the chapter the student last worked on
 * (their latest checked solution), else the first chapter they have begun,
 * else the first with anything left. Inside it, an exercise left half-way
 * comes before a new one. null when everything is solved.
 */
export function pickNext({ chapters, recent_checks }) {
  const open = chapters.filter((c) => c.next_exercise);
  const last = recent_checks[0]?.chapitre;
  const chapter =
    open.find((c) => String(c.id) === String(last)) ??
    open.find((c) => c.started > 0) ??
    open[0];
  if (!chapter) return null;
  return {
    chapter,
    exercise:
      chapter.exercises.find((e) => e.status === "started") ?? chapter.next_exercise,
  };
}

// Left half-way first, then not tried yet, then to redo without the solution.
const TODO_ORDER = ["started", null, "solution_seen"];

/**
 * The few exercises of a chapter worth showing here, with their number in it.
 * Bounded on purpose: a chapter can hold 75 of them, and its own page is the
 * full list.
 */
export function exercisesToDo(chapter, limit = 5) {
  const numbered = chapter.exercises.map((e, i) => ({ ...e, number: i + 1 }));
  return TODO_ORDER.flatMap((status) =>
    numbered.filter((e) => (e.status ?? null) === status)
  ).slice(0, limit);
}
