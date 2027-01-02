import { API_URL } from "../config.js";

// The student never sees a status code or a raw error body.
export const GENERIC_ERROR =
  "Une erreur est survenue. Merci de réessayer dans un instant.";
// The same rule, but a different sentence for each thing that can go wrong: they
// call for different moves, and a screenshot then says which one it was.
export const TOO_BIG_ERROR =
  "Cet exercice est trop long pour être traité en une fois. Envoie-le partie par partie.";
export const CHAPTER_ERROR =
  "Le cours de ce chapitre n'est pas disponible pour le moment. Choisis un autre chapitre, ou signale-le à ton professeur.";
export const CONNECTION_ERROR =
  "La connexion avec Fahem a été coupée. Attends quelques secondes, puis réessaie.";
export const MODEL_ERROR =
  "L'IA n'a pas pu répondre cette fois. Merci de réessayer dans un instant.";
export const BUSY_ERROR =
  "Le service est très sollicité en ce moment. Merci de réessayer dans une minute.";

/**
 * POST /solve/stream and dispatch Server-Sent Events as they arrive.
 *
 * SSE frames are separated by a blank line, and a single network chunk can
 * hold several frames or split one in half, so the buffer is only consumed up
 * to the last complete frame.
 *
 * `signal` comes from an AbortController - that is what the stop button uses.
 */
export async function streamSolve(
  {
    problem,
    niveau,
    chapitre,
    note,
    history,
    k = 5,
    // Where the exchange belongs (the server saves it when the answer ends).
    session_id,
    user_message_id,
    assistant_message_id,
    title,
    attachment,
    // Mode guidé / Vérifier ma réponse (see app/main.py learning_route).
    mode,
    step,
    action,
    exercise,
    exercise_id,
    difficulty,
  },
  {
    onMeta,
    onWaiting,
    onDelta,
    onDone,
    onError,
    onUnauthorized,
    onRateLimited,
    signal,
  } = {}
) {
  let response;
  try {
    response = await fetch(`${API_URL}/solve/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Sends the httpOnly session cookie. /solve/stream requires a signed-in
      // user since Phase 1, so without this every request is anonymous and
      // 401s.
      credentials: "include",
      // `note`: the student's own words sent with an attached exercise, kept
      // apart from the exercise text so the question in it gets answered.
      // `history`: the discussion's earlier messages - the tutor's session
      // memory (app/grading/session_memory.py compacts and caps it on the server).
      body: JSON.stringify({
        problem,
        niveau,
        chapitre,
        note: note || undefined,
        history: history?.length ? history : undefined,
        k,
        session_id,
        user_message_id,
        assistant_message_id,
        title,
        attachment: attachment || undefined,
        mode: mode && mode !== "full" ? mode : undefined,
        step: step || undefined,
        action: action || undefined,
        exercise: exercise ? exercise.slice(0, 2000) : undefined,
        exercise_id: exercise_id || undefined,
        difficulty: difficulty || undefined,
      }),
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") return;
    onError?.(CONNECTION_ERROR);
    return;
  }

  // 401 is handled apart from the generic error path: the session expired or
  // was cleared in another tab, and the fix is to sign in again, not to
  // retry. Showing GENERIC_ERROR here would leave the student pressing send
  // against a wall with no way to learn what is wrong.
  //
  // The backend rejects before the stream opens (the dependency resolves
  // ahead of the handler body), so this branch is reachable on a plain JSON
  // 401 and never mid-frame.
  if (response.status === 401) {
    onUnauthorized?.();
    return;
  }

  // 429 is the per-user rate limit (Phase 2), and it is separate from the
  // generic error path for the same reason 401 is: retrying immediately
  // cannot work, and the student needs to be told to wait rather than left
  // pressing send. Retry-After carries how long, in seconds.
  //
  // Like the 401, the backend rejects before the stream opens, so this is a
  // plain JSON response and never a half-read stream.
  if (response.status === 429) {
    const header = Number(response.headers.get("Retry-After"));
    onRateLimited?.(Number.isFinite(header) && header > 0 ? header : null);
    return;
  }

  // 503 with a sentence: an admin control (the AI paused, the daily budget
  // guard) refused the request before any model call. Shown as it is.
  if (response.status === 503) {
    onError?.(await controlMessage(response));
    return;
  }

  if (!response.ok) {
    onError?.(GENERIC_ERROR);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let split;
      while ((split = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);

        let event = "message";
        const dataLines = [];
        for (const line of frame.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7).trim();
          else if (line.startsWith("data: ")) dataLines.push(line.slice(6));
        }
        if (!dataLines.length) continue;

        let payload;
        try {
          payload = JSON.parse(dataLines.join("\n"));
        } catch {
          continue;
        }

        if (event === "meta") onMeta?.(payload);
        // Fahem is saturated: the request is in Groq's queue (position), or
        // holding its slot while Groq's rate limit resets (reason
        // "rate_limited"). Always before the first delta.
        else if (event === "waiting") onWaiting?.(payload);
        else if (event === "delta") onDelta?.(payload.t);
        else if (event === "done") onDone?.(payload);
        else if (event === "error") {
          onError?.(streamError(payload));
          return;
        }
      }
    }
  } catch (err) {
    // An abort mid-stream is the stop button, not a failure.
    if (err.name !== "AbortError") onError?.(CONNECTION_ERROR);
  }
}

/**
 * An `error` frame as a sentence. `status` is the model's own HTTP status, or
 * 422 when the chapter's course could not be read (app/main.py solve_stream).
 */
function streamError({ message, status }) {
  if (message === "busy") return BUSY_ERROR;
  if (status === 413) return TOO_BIG_ERROR;
  if (status === 422) return CHAPTER_ERROR;
  return MODEL_ERROR;
}

/**
 * The sentence an admin control sent with its 503 ({detail: {code, message}},
 * app/llm/ai_control.py), or the busy message if there is none.
 */
async function controlMessage(response) {
  try {
    const body = await response.json();
    const message = body?.detail?.message;
    return typeof message === "string" && message ? message : BUSY_ERROR;
  } catch {
    return BUSY_ERROR;
  }
}

/** The file types /solve/extract reads, and its size cap (app/core/config.py). */
export const ATTACHMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * POST /solve/extract: read the exercise out of a photo or a PDF.
 *
 * Returns the text only; the chat then sends it through streamSolve like a
 * typed message. The raw file is the body (its own Content-Type), not
 * multipart - the backend checks the real type from the bytes anyway.
 *
 * Resolves to one of:
 *   { ok: true, text, source, pages }
 *   { ok: false, unauthorized: true }
 *   { ok: false, rateLimited: true, retryAfter }
 *   { ok: false, error }        - a sentence the student can act on
 *   { aborted: true }           - the stop button
 * The backend's own 413/415/422 details are written for the student (see
 * app/routes/attachments.py), so they are shown as they are; anything else is generic.
 */
export async function extractAttachment(file, { signal } = {}) {
  let response;
  try {
    response = await fetch(`${API_URL}/solve/extract`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
      signal,
    });
  } catch (err) {
    if (err.name === "AbortError") return { aborted: true };
    return { ok: false, error: GENERIC_ERROR };
  }

  if (response.status === 401) return { ok: false, unauthorized: true };
  if (response.status === 429) {
    const header = Number(response.headers.get("Retry-After"));
    return {
      ok: false,
      rateLimited: true,
      retryAfter: Number.isFinite(header) && header > 0 ? header : null,
    };
  }

  if (response.status === 503) {
    return { ok: false, error: await controlMessage(response) };
  }

  let body = null;
  try {
    body = await response.json();
  } catch {
    // Non-JSON error page: fall through to the generic message.
  }
  if (!response.ok) {
    const readable = [413, 415, 422].includes(response.status);
    return {
      ok: false,
      error: readable && typeof body?.detail === "string" ? body.detail : GENERIC_ERROR,
    };
  }
  if (!body?.text) return { ok: false, error: GENERIC_ERROR };
  return { ok: true, text: body.text, source: body.source, pages: body.pages };
}
