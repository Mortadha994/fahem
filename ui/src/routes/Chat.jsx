import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { PRESS, SPRING_HOVER, rise, stagger } from "../lib/motion.js";
import Message from "../components/Message.jsx";
import Composer from "../components/Composer.jsx";
import NavIcon from "../components/NavIcon.jsx";
import {
  streamSolve,
  extractAttachment,
  GENERIC_ERROR,
  ATTACHMENT_TYPES,
  ATTACHMENT_MAX_BYTES,
} from "../lib/api.js";
import { fetchChatFeatures, sendFeedback, titleFrom } from "../lib/sessions.js";
import {
  ACTION_LABELS,
  PRACTICE_LEVELS,
  MODES,
  currentExercise,
  discussionMode,
  guidedState,
} from "../lib/learning.js";
import { fetchChapters, fetchExercises } from "../lib/chapters.js";
import { exerciseTitle } from "../lib/exercises.js";
import { plainTitle } from "../lib/plainText.js";
import { hasQuestion } from "../lib/sessionGroups.js";
import ChatResume from "../components/ChatResume.jsx";
import WorkPanel from "../components/WorkPanel.jsx";
import { lineKey, splitSolution } from "../lib/solution.js";
import { SolutionContext } from "../lib/solutionContext.js";
import HistoryPanel from "../components/HistoryPanel.jsx";
import { hasRealAlgorithmeSolution } from "../lib/hasRealSolution.js";
import { useAuth } from "../lib/authContext.js";
import { useChatSessions } from "../lib/chatSessionsContext.js";
import { NIVEAU, CHAPITRE, SCOPE_LABEL } from "../config.js";
import { rateLimitMessage } from "../lib/rateLimit.js";
import { chapterNumber, niveauOfChapter } from "../lib/chapterNumber.js";

// For the shortcut hint only; the handler accepts both Ctrl and Cmd anyway.
const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform ?? "");

// The thread and the solution side by side need about this much, sidebar
// included; below it the solution opens over the thread.
const WIDE = "(min-width: 1180px)";

// Messages are replaced, never mutated, so each is taken apart once; only the
// one being written is parsed again as it grows.
const solutions = new WeakMap();
function solutionOf(msg) {
  if (msg.role !== "assistant" || !msg.content || msg.check || msg.practice)
    return null;
  if (msg.route === "CHECK") return null;
  if (!solutions.has(msg)) solutions.set(msg, splitSolution(msg.content));
  return solutions.get(msg);
}

/**
 * What Fahem keeps of this discussion, in one sentence, for the line beside
 * the composer. The backend carries the last three exchanges forward
 * (app/grading/session_memory.py), and saying so is the point: a student whose fourth
 * question gets answered without the first one's context should know why.
 * Nothing to say on an empty or still-loading thread.
 */
function memoryNote(messages, quiet) {
  if (quiet) return undefined;
  const asked = messages.filter((msg) => msg.role === "user").length;
  if (!asked) return undefined;
  const kept = Math.min(3, asked);
  return kept === 1
    ? "Fahem se souvient de l'échange précédent."
    : `Fahem se souvient des ${kept} derniers échanges.`;
}

/**
 * The chat screen.
 *
 * Lifted out of App.jsx in Phase 3b so App can be the auth + router shell.
 * Phase 6 moved the burger and the scope label to the app sidebar and the
 * session list to ChatSessionsProvider. The discussions list itself now lives
 * here again, but as the Historique panel behind the chat header rather than
 * a second sidebar (HistoryPanel.jsx), with recent discussions offered as
 * rows in an empty thread (ChatResume.jsx).
 *
 * What stayed here is what belongs to the conversation: the streaming call,
 * the draft, the autoscroll, the live region, and the abort on unmount.
 */
export default function Chat() {
  const { onUnauthorized } = useAuth();
  const {
    sessions,
    setSessions,
    activeId,
    setActiveId,
    createSession,
    patchLast,
    patchMessage,
    ensureLoaded,
    setVersion,
    setChatMode,
    flush,
  } = useChatSessions();
  const location = useLocation();
  const navigate = useNavigate();

  const [draft, setDraft] = useState("");
  // The answer that just finished in front of the student: its celebrations
  // (confetti, the step rail filling) play once, not when a discussion is reopened.
  const [freshId, setFreshId] = useState(null);
  // Answers being written, per discussion. Each discussion has its own stream
  // and its own stop button: switching to another discussion while one answer
  // is written neither blocks it nor lets "Arrêter" hit the wrong one.
  const [streamingIds, setStreamingIds] = useState(() => new Set());
  const streamsRef = useRef(new Map()); // session id -> AbortController
  const startStream = useCallback((sessionId, controller) => {
    streamsRef.current.set(sessionId, controller);
    setStreamingIds((prev) => new Set(prev).add(sessionId));
  }, []);
  const endStream = useCallback((sessionId, controller) => {
    if (controller && streamsRef.current.get(sessionId) !== controller) return;
    streamsRef.current.delete(sessionId);
    setStreamingIds((prev) => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
  }, []);

  /* A photo or PDF of an exercise waiting in the composer:
     { file, url, name, size, kind: "image" | "pdf" }. `url` is an object URL
     for the thumbnail, revoked whenever the attachment changes or goes. */
  const [attachment, setAttachment] = useState(null);
  const [attachError, setAttachError] = useState("");
  useEffect(() => {
    const url = attachment?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [attachment]);
  const acceptFile = useCallback((file) => {
    if (!ATTACHMENT_TYPES.includes(file.type)) {
      setAttachError("Envoie une photo (JPEG, PNG ou WebP) ou un PDF.");
      return;
    }
    if (file.size > ATTACHMENT_MAX_BYTES) {
      setAttachError("Le fichier est trop volumineux (maximum 10 Mo).");
      return;
    }
    const kind = file.type === "application/pdf" ? "pdf" : "image";
    setAttachError("");
    setAttachment({
      file,
      kind,
      name: file.name || (kind === "image" ? "capture.png" : "exercice.pdf"),
      size: file.size,
      url: kind === "image" ? URL.createObjectURL(file) : null,
    });
  }, []);

  /* One short line, replaced once per finished answer. See the live region in
     the markup for why this is not driven off the streaming text. */
  const [announcement, setAnnouncement] = useState("");

  const listRef = useRef(null);
  const fileInputRef = useRef(null);
  const pinnedToBottom = useRef(true);

  // Abort any stream still running when this screen goes away.
  //
  // Phase 3b made this necessary and then forgot it. Before routing, chat was
  // the whole app and the only way to leave a stream was logging out, which
  // App.jsx handled by aborting before it called /auth/logout. Splitting Chat
  // into a route moved the stream's controller here and added a second exit that never
  // existed: clicking "Chapitres" or "Poser une question" mid-generation
  // unmounts this component. Without this cleanup the fetch keeps reading the
  // SSE and the backend keeps generating against Groq for a conversation
  // nobody is watching - burning exactly the budget Phase 2's limiter exists
  // to cap, just through a different door.
  //
  // Empty deps so it runs only on unmount; the ref is read at cleanup time,
  // so it always sees the current controller.
  useEffect(() => {
    const streams = streamsRef.current;
    return () => {
      for (const controller of streams.values()) controller.abort();
      streams.clear();
    };
  }, []);

  const active = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? null,
    [sessions, activeId]
  );
  const messages = active?.messages ?? [];
  const streaming = streamingIds.has(activeId);
  const activeIdRef = useRef(activeId);
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  // The history list arrives light (no answers); a discussion is loaded in
  // full when it is opened. Nothing can be sent into it until then.
  const activeLoading = Boolean(active && active.loaded === false);
  // The id whose load failed (not a flag), so opening another discussion
  // clears the error without an effect resetting it.
  const [failedId, setFailedId] = useState(null);
  const loadFailed = failedId === activeId;
  useEffect(() => {
    if (!activeLoading) return;
    ensureLoaded(activeId).catch(() => setFailedId(activeId));
  }, [activeId, activeLoading, ensureLoaded]);

  // Mode guidé / Vérifier ma réponse, as the admin set them. The starting
  // values are what the server ships (app/core/runtime_settings.py), not the quietest
  // possible chat: /chat/features takes a moment, and while it was answering
  // the composer opened in Solution complète and then flipped to Mode guidé,
  // which is the mode the student actually wanted. A send in that window went
  // as "full" too. A failed fetch now leaves the shipped defaults standing
  // rather than silently turning guided mode off.
  const [features, setFeatures] = useState({
    guided: true,
    check: true,
    defaultMode: "guided",
  });
  useEffect(() => {
    let cancelled = false;
    fetchChatFeatures()
      .then((f) => !cancelled && f && setFeatures(f))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  // A discussion's mode is fixed by its first question (discussionMode).
  // Before that, the mode the student picked for it; otherwise the default.
  const [modeById, setModeById] = useState({});
  const modeFor = useCallback(
    (session) => {
      if (!features.guided) return "full";
      const locked = session ? discussionMode(session.messages) : null;
      if (locked) return locked;
      const picked = session ? modeById[session.id] : modeById.__new__;
      if (picked) return picked;
      return features.defaultMode === "guided" ? "guided" : "full";
    },
    [features, modeById]
  );
  const modeRef = useRef(modeFor);
  useEffect(() => {
    modeRef.current = modeFor;
  }, [modeFor]);

  // Phase 9: the chapters a new discussion can be about. Fetched once; a
  // failure just leaves the picker hidden and the default chapter in place.
  const [chapterList, setChapterList] = useState([]);
  const [chapterChoice, setChapterChoice] = useState(CHAPITRE);
  useEffect(() => {
    let cancelled = false;
    fetchChapters()
      .then((list) => {
        if (cancelled) return;
        const active = list.filter((c) => c.status === "active");
        setChapterList(active);
        // A 3ème or Bac student has no chapter "1" of their own: start on the
        // first chapter their year offers rather than on the 2ème default.
        setChapterChoice((prev) =>
          active.length === 0 || active.some((c) => String(c.id) === String(prev))
            ? prev
            : String(active[0].id)
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // In an empty discussion the picker changes that discussion's chapter; once
  // a message is sent the chapter is fixed, so the answers in one thread never
  // mix two chapters' syntax.
  const currentChapter = active?.chapitre ?? chapterChoice;
  function chooseChapter(id) {
    setChapterChoice(id);
    if (active && active.messages.length === 0) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === active.id
            ? { ...s, chapitre: id, niveau: niveauOfChapter(id) ?? s.niveau }
            : s
        )
      );
    }
  }
  // String on both sides: a session stores its chapter as a string, the API
  // returns ids as numbers, and a strict comparison never matched.
  const currentTitle = chapterList.find(
    (c) => String(c.id) === String(currentChapter)
  )?.title;

  // A few real exercises from the chosen chapter, offered while the thread is
  // empty. Only fetched then, and a failure just means no suggestions - the
  // composer is still the way in.
  const [suggestions, setSuggestions] = useState([]);
  const isEmpty = messages.length === 0;
  // A discussion still being fetched has no messages either, but it is not new.
  const showWelcome = isEmpty && !activeLoading;
  useEffect(() => {
    if (!isEmpty) return undefined;
    let cancelled = false;
    fetchExercises(currentChapter)
      .then(
        (list) => !cancelled && setSuggestions(list.slice(0, 3).map((e) => e.question))
      )
      .catch(() => !cancelled && setSuggestions([]));
    return () => {
      cancelled = true;
    };
  }, [isEmpty, currentChapter]);
  const composerRef = useRef(null);

  // The history panel. Ctrl+K / Cmd+K toggles it from anywhere on this
  // screen - the shortcut chat apps have taught students - and closing it
  // hands focus back to the button, so a keyboard user lands where they were.
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyButtonRef = useRef(null);
  const closeHistory = useCallback(() => {
    setHistoryOpen(false);
    // Next frame, not synchronously: the key press that closed the panel is
    // still being dispatched, and a button focused mid-press can receive it
    // as a click and open the panel straight back up.
    requestAnimationFrame(() => historyButtonRef.current?.focus());
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setHistoryOpen((v) => !v);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const historyCount = sessions.filter(hasQuestion).length;

  // A new question reuses a discussion that is still empty instead of adding
  // another blank one, the same rule as the home screen's button.
  const newDiscussion = () => {
    const blank = sessions.find((s) => !s.messages?.length);
    if (blank) setActiveId(blank.id);
    else createSession(chapterChoice);
    setDraft("");
    composerRef.current?.focus();
  };

  // The other mode, from a discussion already in one: a new discussion in
  // that mode. The draft stays, so a statement typed in the wrong mode is
  // not lost.
  const startInMode = (mode) => {
    const blank = sessions.find((s) => !s.messages?.length);
    const id = blank ? blank.id : createSession(chapterChoice).id;
    if (blank) setActiveId(blank.id);
    setModeById((prev) => ({ ...prev, [id]: mode }));
    composerRef.current?.focus();
  };

  // Only autoscroll when the student is already at the bottom, so scrolling up
  // to re-read the declaration table mid-stream is not fought by the app.
  // The same measure drives the "back to the latest message" button: it shows
  // exactly when autoscroll has let go.
  const [showJump, setShowJump] = useState(false);
  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    pinnedToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    setShowJump(!pinnedToBottom.current);
  }, []);
  const jumpToLatest = () => {
    const el = listRef.current;
    if (!el) return;
    pinnedToBottom.current = true;
    setShowJump(false);
    el.scrollTo({
      top: el.scrollHeight,
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  };

  useEffect(() => {
    if (pinnedToBottom.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  });

  // Stops the answer of the discussion on screen - the one whose stop button
  // was pressed - never another discussion's.
  const handleStop = useCallback(() => {
    const sessionId = activeIdRef.current;
    const controller = streamsRef.current.get(sessionId);
    if (!controller) return;
    controller.abort();
    endStream(sessionId, controller);
    // Keep whatever arrived; mark it as interrupted rather than verified.
    patchLast(sessionId, { status: "stopped" });
  }, [endStream, patchLast]);

  /**
   * Send one problem. Split out of handleSend so an exercise arriving by
   * navigation and a question typed into the composer go through exactly the
   * same request and streaming path - there is deliberately no second way to
   * call the backend.
   */
  const send = useCallback(
    (
      problem,
      session,
      { reuse, note, attachment, mode: askedMode, action, exercise, difficulty } = {}
    ) => {
      const sessionId = session.id;
      // Mode guidé: the exercise under way (its step, the statement it came
      // from) is read from the discussion as it is before this message.
      const mode = askedMode ?? modeRef.current(session);
      const skipIds = new Set(reuse ? [reuse.userId, reuse.assistantId] : []);
      const guided =
        mode === "guided"
          ? guidedState(session.messages.filter((msg) => !skipIds.has(msg.id)))
          : null;
      // Cleared per send so an identical verdict is announced again rather
      // than being swallowed as an unchanged live-region value.
      setAnnouncement("");
      pinnedToBottom.current = true;
      // Ids decided here, not inside the state update: the server saves the
      // exchange under the same ids when the answer ends.
      const stamp = Date.now();
      const userId = reuse?.userId ?? `u_${stamp}`;
      const assistantId = reuse?.assistantId ?? `a_${stamp}`;
      const title =
        session.messages.length <= (reuse ? 2 : 0) ? titleFrom(problem) : session.title;

      // `reuse`: the exchange is already on screen - an attachment was read
      // first (sendAttachment) - so its two messages are filled in rather
      // than appended again.
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          if (reuse) {
            return {
              ...s,
              title: s.messages.length <= 2 ? titleFrom(problem) : s.title,
              updatedAt: Date.now(),
              messages: s.messages.map((msg) =>
                msg.id === reuse.userId
                  ? { ...msg, content: problem, reading: false }
                  : msg.id === reuse.assistantId
                    ? { ...msg, status: "streaming" }
                    : msg
              ),
            };
          }
          return {
            ...s,
            title: s.messages.length === 0 ? titleFrom(problem) : s.title,
            updatedAt: Date.now(),
            messages: [
              ...s.messages,
              {
                id: userId,
                role: "user",
                content: problem,
                // A retried attachment keeps its note and its file chip.
                ...(note ? { note } : {}),
                ...(attachment ? { attachment } : {}),
                ...(mode !== "full" ? { mode } : {}),
              },
              {
                id: assistantId,
                role: "assistant",
                content: "",
                pinned: [],
                retrieved: [],
                warnings: [],
                status: "streaming",
              },
            ],
          };
        })
      );

      const controller = new AbortController();
      startStream(sessionId, controller);

      // Session memory: what was said before this message, from the
      // discussion as it is on screen (an answer that just finished is not
      // saved yet, but it is here). Failed and interrupted answers, and the
      // exchange being filled in (`reuse`), are left out - half an answer
      // would be remembered as a whole one. A student message keeps the
      // question they typed beside an attached file. The server keeps the
      // last exchanges and caps their size.
      const skip = new Set(reuse ? [reuse.userId, reuse.assistantId] : []);
      const history = session.messages
        .filter(
          (msg) =>
            !skip.has(msg.id) &&
            msg.content?.trim() &&
            !(
              msg.role === "assistant" &&
              (msg.error || msg.status === "error" || msg.status === "stopped")
            )
        )
        .slice(-6)
        .map((msg) => ({
          role: msg.role,
          content:
            msg.role === "user" && msg.note
              ? `${msg.content}\n(Question de l'élève : ${msg.note})`
              : msg.content,
        }));

      streamSolve(
        // The session's own chapter, not a global: an older discussion keeps
        // answering in the chapter it was started in.
        {
          problem,
          niveau: niveauOfChapter(session.chapitre) ?? session.niveau ?? NIVEAU,
          chapitre: session.chapitre ?? CHAPITRE,
          note,
          history,
          // Where the exchange belongs: the server saves it when the answer
          // ends, even if this tab is closed before the chat saves it.
          session_id: sessionId,
          user_message_id: userId,
          assistant_message_id: assistantId,
          title,
          attachment,
          mode,
          step: guided?.step,
          action,
          exercise: exercise ?? guided?.exercise,
          difficulty,
          exercise_id: guided?.exerciseId,
        },
        {
          signal: controller.signal,
          // meta arrives once the gatekeeper has classified the message: if that
          // classification was waiting in Groq's queue, the wait is over, so the
          // bubble goes back to "Recherche dans le chapitre…".
          onMeta: (meta) =>
            patchLast(sessionId, (msg) => {
              const next = {
                ...msg,
                pinned: meta.pinned ?? [],
                retrieved: meta.retrieved ?? [],
                ...(meta.route ? { route: meta.route } : {}),
                ...(meta.guided ? { guided: meta.guided } : {}),
              };
              if (msg.status === "waiting") {
                next.status = "streaming";
                delete next.waiting;
              }
              return next;
            }),
          // In the queue: shown in place of "Recherche dans le chapitre…"
          // until the first fragment arrives.
          onWaiting: (waiting) => {
            setAnnouncement(
              "Fahem est très sollicité, ta demande est en file d'attente."
            );
            patchLast(sessionId, (msg) =>
              msg.content
                ? msg
                : {
                    ...msg,
                    status: "waiting",
                    waiting: {
                      position: waiting.position ?? 0,
                      seconds: waiting.seconds ?? null,
                      reason: waiting.reason ?? "queue",
                      kind: waiting.kind ?? null,
                    },
                  }
            );
          },
          onDelta: (t) =>
            patchLast(sessionId, (msg) => {
              const next = { ...msg, content: msg.content + t };
              if (msg.status === "waiting") {
                next.status = "streaming";
                delete next.waiting;
              }
              return next;
            }),
          onDone: (done) => {
            setAnnouncement(
              done.warnings?.length
                ? `Réponse terminée. ${done.warnings.length} point${
                    done.warnings.length > 1 ? "s" : ""
                  } de syntaxe à vérifier.`
                : "Réponse terminée. Syntaxe du chapitre respectée."
            );
            patchLast(sessionId, (msg) => ({
              ...msg,
              // "none" when there's no real Algorithme solution to have
              // checked - e.g. the model asked for the problem statement
              // instead of answering (see app/llm/prompts.py). Zero violations on
              // that isn't "verified", it's "nothing to verify" - see
              // hasRealAlgorithmeSolution's comment. Checked ahead of
              // warned/clean so an empty warnings list doesn't read as a
              // pass on content the checker never meaningfully looked at.
              // A guided hint (steps 1-3) is not a solution to vouch for.
              status:
                !hasRealAlgorithmeSolution(msg.content) ||
                (done.guided && done.guided.step < 4)
                  ? "none"
                  : done.warnings?.length
                    ? "warned"
                    : "clean",
              warnings: done.warnings ?? [],
              ...(done.route ? { route: done.route } : {}),
              ...(done.guided ? { guided: done.guided } : {}),
              ...(done.check ? { check: done.check } : {}),
              ...(done.practice ? { practice: done.practice } : {}),
            }));
            // Cleared once the celebration has played, so coming back to
            // this discussion later does not replay it.
            setFreshId(assistantId);
            setTimeout(
              () => setFreshId((id) => (id === assistantId ? null : id)),
              3000
            );
            // The server saved the exchange; the next save builds on its version.
            setVersion(sessionId, done.session_version);
          },
          onError: (message) => {
            setAnnouncement("La réponse a échoué.");
            patchLast(sessionId, { error: message, status: "error" });
          },
          onUnauthorized: () => {
            patchLast(sessionId, {
              error: "Ta session a expiré. Reconnecte-toi pour continuer.",
              status: "error",
            });
            setAnnouncement("Session expirée.");
            onUnauthorized();
          },
          // Stays in the chat, unlike onUnauthorized: the session is still
          // valid, the student just has to wait. Bouncing them to the sign-in
          // screen would be both wrong and infuriating.
          onRateLimited: (retryAfter) => {
            setAnnouncement(rateLimitMessage(retryAfter));
            patchLast(sessionId, {
              error: rateLimitMessage(retryAfter),
              status: "error",
            });
          },
        }
      )
        .catch(() => patchLast(sessionId, { error: GENERIC_ERROR, status: "error" }))
        .finally(() => {
          endStream(sessionId, controller);
          // A stream that ended without a done frame still needs to leave the
          // pending badge behind - same real-content gate as onDone, since an
          // aborted stream's partial content has no real solution either.
          patchLast(sessionId, (msg) => {
            if (msg.status !== "streaming" && msg.status !== "waiting") return msg;
            const { waiting: _waiting, ...rest } = msg;
            return {
              ...rest,
              status:
                hasRealAlgorithmeSolution(msg.content) &&
                !(msg.guided && msg.guided.step < 4)
                  ? "clean"
                  : "none",
            };
          });
        });
    },
    [patchLast, setSessions, onUnauthorized, startStream, endStream, setVersion]
  );

  /**
   * Send a photo or PDF: show the exchange straight away with a "reading"
   * state, turn the file into the exercise's text (POST /solve/extract), then
   * hand that text to send() like a typed message - so the gatekeeper, the
   * grounded answer and the checker all apply unchanged. The student's own
   * words, if any, travel beside the transcription as `note` - shown in the
   * bubble, and sent apart so the model answers the question in them instead
   * of treating them as more of the statement.
   */
  const sendAttachment = useCallback(
    async (file, kind, name, note, session, { mode } = {}) => {
      const sessionId = session.id;
      const stamp = Date.now();
      const userId = `u_${stamp}`;
      const assistantId = `a_${stamp}`;
      setAnnouncement("");
      pinnedToBottom.current = true;
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                title: s.messages.length === 0 ? titleFrom(note || name) : s.title,
                updatedAt: stamp,
                messages: [
                  ...s.messages,
                  {
                    id: userId,
                    role: "user",
                    // Filled with the exercise text once the file is read;
                    // left empty when it cannot be, so no retry is offered
                    // for a file that has to be attached again.
                    content: "",
                    ...(note ? { note } : {}),
                    attachment: { name, kind },
                    reading: true,
                  },
                  {
                    id: assistantId,
                    role: "assistant",
                    content: "",
                    pinned: [],
                    retrieved: [],
                    warnings: [],
                    status: "reading",
                    readingKind: kind,
                  },
                ],
              }
            : s
        )
      );

      const controller = new AbortController();
      startStream(sessionId, controller);
      const result = await extractAttachment(file, { signal: controller.signal });
      const markRead = () =>
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((msg) =>
                    msg.id === userId ? { ...msg, reading: false } : msg
                  ),
                }
              : s
          )
        );

      // Stopped while reading: handleStop already marked the answer.
      if (result.aborted || streamsRef.current.get(sessionId) !== controller) {
        markRead();
        return;
      }
      endStream(sessionId, controller);

      if (!result.ok) {
        markRead();
        let error = result.error ?? GENERIC_ERROR;
        if (result.unauthorized) {
          error = "Ta session a expiré. Reconnecte-toi pour continuer.";
          onUnauthorized();
        } else if (result.rateLimited) {
          error = rateLimitMessage(result.retryAfter);
        }
        setAnnouncement("Lecture du fichier impossible.");
        patchLast(sessionId, { error, status: "error" });
        return;
      }

      const problem = result.text.slice(0, 2000);
      send(problem, session, {
        reuse: { userId, assistantId },
        note,
        attachment: { name, kind },
        mode,
      });
    },
    [patchLast, setSessions, onUnauthorized, send, startStream, endStream]
  );

  // `mode`: "check" for Vérifier ma réponse; otherwise the discussion's mode.
  const submit = useCallback(
    (mode) => {
      const problem = draft.trim();
      if (streaming || activeLoading) return;
      const session = active ?? createSession(chapterChoice);
      const chosen = mode ?? modeRef.current(active ? session : null);
      if (!active && chosen !== "full" && mode !== "check") {
        // The mode picked before the discussion existed now belongs to it.
        setModeById((prev) => ({ ...prev, [session.id]: chosen, __new__: undefined }));
      }
      if (attachment) {
        setDraft("");
        setAttachment(null);
        setAttachError("");
        sendAttachment(
          attachment.file,
          attachment.kind,
          attachment.name,
          problem,
          session,
          {
            mode: chosen,
          }
        );
        return;
      }
      if (!problem) return;
      setDraft("");
      send(problem, session, { mode: chosen });
    },
    [
      draft,
      streaming,
      activeLoading,
      active,
      createSession,
      send,
      sendAttachment,
      attachment,
      chapterChoice,
    ]
  );
  const handleSend = useCallback(() => submit(), [submit]);
  const handleCheck = useCallback(() => submit("check"), [submit]);

  const chooseMode = useCallback(
    (mode) =>
      setModeById((prev) => ({ ...prev, [activeIdRef.current ?? "__new__"]: mode })),
    []
  );

  /** A guided answer's buttons: the next step, or the whole solution. */
  const guidedAction = useCallback(
    (action) => {
      if (!active || streaming || activeLoading) return;
      send(ACTION_LABELS[action], active, { mode: "guided", action });
    },
    [active, streaming, activeLoading, send]
  );

  /** "Exercice similaire": a new statement on the discussion's exercise. */
  const practiceAction = useCallback(
    (difficulty) => {
      if (!active || streaming || activeLoading) return;
      const exercise = currentExercise(active.messages);
      if (!exercise) return;
      const label = PRACTICE_LEVELS.find((l) => l.value === difficulty)?.label ?? "";
      send(`Exercice similaire (${label.toLowerCase()})`, active, {
        mode: "practice",
        difficulty,
        exercise,
      });
    },
    [active, streaming, activeLoading, send]
  );

  /** A generated exercise, taken on: guided, or solved outright. */
  const startPractice = useCallback(
    (statement, mode) => {
      if (!active || streaming || activeLoading || !statement) return;
      send(statement, active, { mode });
    },
    [active, streaming, activeLoading, send]
  );

  /** "Je propose ma solution": the composer, ready for the student's work. */
  const proposeSolution = useCallback(() => {
    setDraft((current) => current || "Voici ma solution :\n");
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);

  /**
   * "Réessayer" on a failed answer: drop the failed exchange (the question
   * and its error) and send the same question again, through the same send()
   * as everything else. Dropping first keeps the thread from showing the
   * question twice.
   */
  const retryLast = useCallback(() => {
    if (!active || streaming) return;
    const msgs = active.messages;
    const lastUserIndex = msgs.findLastIndex((msg) => msg.role === "user");
    if (lastUserIndex < 0) return;
    const lastUserMsg = msgs[lastUserIndex];
    const question = lastUserMsg.content;
    if (!question) return;
    const kept = msgs.slice(0, lastUserIndex);
    setSessions((prev) =>
      prev.map((s) => (s.id === active.id ? { ...s, messages: kept } : s))
    );
    // The file chip and the note come back with the retried question.
    send(
      question,
      { ...active, messages: kept },
      {
        attachment: lastUserMsg.attachment,
        note: lastUserMsg.note,
        mode: lastUserMsg.mode ?? undefined,
        // A guided button's message is sent again as that button.
        action: Object.keys(ACTION_LABELS).find(
          (key) => lastUserMsg.mode === "guided" && ACTION_LABELS[key] === question
        ),
        // A similar exercise is asked again about the same exercise and level.
        ...(lastUserMsg.mode === "practice"
          ? {
              exercise: currentExercise(kept),
              difficulty:
                PRACTICE_LEVELS.find((l) => question.includes(l.label.toLowerCase()))
                  ?.value ?? "same",
            }
          : {}),
      }
    );
  }, [active, streaming, setSessions, send]);

  /**
   * "Modifier" on the student's last message: the exchange is taken back and
   * its text returns to the composer, to be corrected and sent again.
   */
  const editLast = useCallback(() => {
    if (!active || streaming) return;
    const msgs = active.messages;
    const lastUserIndex = msgs.findLastIndex((msg) => msg.role === "user");
    if (lastUserIndex < 0 || !msgs[lastUserIndex].content) return;
    setDraft(msgs[lastUserIndex].content);
    setSessions((prev) =>
      prev.map((s) =>
        s.id === active.id ? { ...s, messages: msgs.slice(0, lastUserIndex) } : s
      )
    );
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [active, streaming, setSessions]);

  /**
   * 👍 / 👎 on an answer (clicking the same one again takes it back). Shown at
   * once, then sent; an answer the server has not saved yet gets one more try
   * after the chat's own save.
   */
  const giveFeedback = useCallback(
    (messageId, rating) => {
      const sessionId = activeIdRef.current;
      let next = rating;
      patchMessage(sessionId, messageId, (msg) => {
        next = msg.feedback === rating ? 0 : rating;
        return { ...msg, feedback: next || undefined };
      });
      const attempt = (retry) =>
        sendFeedback(sessionId, messageId, next).catch(() => {
          if (retry) {
            flush();
            setTimeout(() => attempt(false), 1500);
          }
        });
      // After the state update, so `next` holds the toggled value.
      setTimeout(() => attempt(true), 0);
    },
    [patchMessage, flush]
  );

  // Retry is offered on the last answer only, and only once nothing is
  // streaming - an older failure further up has been superseded.
  const lastMessageId = messages[messages.length - 1]?.id;
  const lastUserMessageId = messages.findLast((msg) => msg.role === "user")?.id;
  // A photo that could not be read left no text to resend; the student
  // attaches it again (or a better one) instead.
  // The guided exercise under way, if any (its step decides the buttons).
  const activeGuided = useMemo(() => guidedState(active?.messages ?? []), [active]);
  // The mode this discussion is in, once its first question is asked.
  const lockedMode = useMemo(() => discussionMode(active?.messages), [active]);
  const lastUserHasText = Boolean(
    messages.findLast((msg) => msg.role === "user")?.content
  );

  /**
   * An exercise clicked on a chapter page arrives as router state and is sent
   * immediately, in a fresh session.
   *
   * Auto-send rather than pre-fill: the exercise list already shows the full
   * énoncé, so the student has read it before clicking, and clicking an item
   * in a list called "Exercices" is an unambiguous request to solve that one.
   * Pre-filling the box and waiting would make the click look broken - the
   * page changes and then nothing happens. The cost is one rate-limit slot per
   * click, which is the same cost as the student pasting it themselves.
   *
   * The ref guard and the history replace both matter. StrictMode mounts
   * effects twice in development, and the router keeps location.state across a
   * reload - without these, one click could send two generations, or a
   * refresh could silently re-send an old one.
   */
  const prefillSent = useRef(false);
  useEffect(() => {
    const problem = location.state?.problem;
    if (!problem || prefillSent.current) return;
    prefillSent.current = true;
    const chapitre = location.state?.chapitre ?? CHAPITRE;
    navigate("/chat", { replace: true, state: null });
    send(problem, createSession(chapitre));
  }, [location.state, navigate, send, createSession]);

  // The sidebar's Solution complète / Mode guidé entries: that mode, in the
  // open discussion if it is already in it, otherwise in a new discussion.
  const openMode = location.state?.mode;
  useEffect(() => {
    if (openMode !== "full" && openMode !== "guided") return;
    navigate("/chat", { replace: true, state: null });
    if (!features.guided) return;
    if (active && discussionMode(active.messages) === openMode) return;
    startInMode(openMode);
    // Keyed on the navigation: each click on an entry is one request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  /* --- The workspace: one answer's solution beside the thread --------------- */
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const onChange = () => setWide(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  // The student's own choices; each belongs to the solution it was made on, so
  // a new solution starts from the default: shown beside, or closed if it
  // would cover the thread.
  const [picked, setPicked] = useState(null); // { id, after, open }
  const [mark, setMark] = useState(null); // { id, key, n }
  const solved = messages.filter(solutionOf);
  const latestId = solved.at(-1)?.id;
  const choice = picked && picked.after === latestId ? picked : null;
  const shownMessage = solved.find((msg) => msg.id === choice?.id) ?? solved.at(-1);
  const shownId = shownMessage?.id;
  const shownSolution = shownMessage ? solutionOf(shownMessage) : null;
  const workOpen = Boolean(shownSolution) && (choice ? choice.open : wide);

  const openWork = useCallback(
    (id) => setPicked({ id, after: latestId, open: true }),
    [latestId]
  );
  const closeWork = useCallback(
    () => setPicked({ id: shownId, after: latestId, open: false }),
    [shownId, latestId]
  );
  const work = useMemo(() => {
    const lines = new Set(
      (shownSolution?.tables ?? []).flatMap((t) =>
        t.rows.flatMap((r) => [lineKey(r.algo), lineKey(r.py)])
      )
    );
    lines.delete("");
    return {
      openId: workOpen ? shownId : null,
      open: openWork,
      has: (text) => lines.has(lineKey(text)),
      show: (text) => {
        openWork(shownId);
        setMark((prev) => ({ id: shownId, key: lineKey(text), n: (prev?.n ?? 0) + 1 }));
      },
    };
  }, [shownSolution, shownId, workOpen, openWork]);

  /** A question about one line, started from its number in the panel. */
  const askAboutLine = (line) => {
    if (!wide) closeWork();
    fillDraft(`Explique-moi cette ligne : ${line}`);
  };

  /** Text in the composer, with the caret after it. */
  function fillDraft(text) {
    setDraft(text);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  }

  // What the sidebar highlights.
  const shownMode = modeFor(active);
  useEffect(() => {
    setChatMode({ current: shownMode, guided: features.guided });
  }, [shownMode, features.guided, setChatMode]);
  useEffect(
    () => () => setChatMode((prev) => ({ ...prev, current: null })),
    [setChatMode]
  );

  return (
    <main className="chat">
      {/* The discussion's own bar, one line: what this thread is, and the two
          ways out of it - the history and a new question. Its title is the
          page's <h1>, so a screen reader hears which discussion is open. */}
      <header className="chat-head">
        <div className="chat-head-text">
          <h1 className="chat-title">
            {showWelcome ? "Nouvelle discussion" : plainTitle(active.title)}
          </h1>
          {/* An empty thread names its chapter in the picker below instead. */}
          {!showWelcome && (
            <p className="chat-head-meta">
              <span title={currentTitle ?? SCOPE_LABEL}>
                Chapitre {chapterNumber(currentChapter)}
              </span>
              {features.guided && lockedMode && (
                <span title={MODES[lockedMode].title}>{MODES[lockedMode].label}</span>
              )}
            </p>
          )}
        </div>
        <div className="chat-head-actions">
          <m.button
            ref={historyButtonRef}
            type="button"
            className="chat-tool"
            aria-haspopup="dialog"
            aria-expanded={historyOpen}
            aria-keyshortcuts="Control+K Meta+K"
            aria-label={
              historyCount > 0
                ? `Historique, ${historyCount} discussion${historyCount > 1 ? "s" : ""}`
                : "Historique"
            }
            title={`Historique (${IS_MAC ? "⌘K" : "Ctrl K"})`}
            onClick={() => setHistoryOpen(true)}
            whileTap={PRESS}
          >
            <NavIcon name="history" />
            <span className="chat-tool-label">Historique</span>
          </m.button>
          {/* Already on a new one: nothing for the button to do. */}
          {!showWelcome && (
            <m.button
              type="button"
              className="chat-tool is-new"
              onClick={newDiscussion}
              whileTap={PRESS}
              aria-label="Nouvelle discussion"
              title="Nouvelle discussion"
            >
              <NavIcon name="compose" />
              <span className="chat-tool-label">Nouvelle</span>
            </m.button>
          )}
        </div>
      </header>

      <HistoryPanel open={historyOpen} onClose={closeHistory} />

      {/* Announces one short line per finished answer. Deliberately NOT
          aria-live on the message list itself: that streams token by token,
          and a live region there makes a screen reader restart on every
          fragment, which is worse than saying nothing. The full answer is
          long technical markdown, so this reports that it is ready and what
          the checker concluded, and leaves the reading to the user. The
          "searching" half is already covered - Message.jsx's thinking
          indicator carries role="status". */}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      {/* The composer keeps its place in the tree in both states, so the first
          message never remounts it (focus and draft survive). In an empty
          thread the whole body scrolls, with the composer in the middle of it,
          under the prompt; once there are messages, only they scroll. */}
      <div className="chat-body">
        <div className={`chat-col${showWelcome ? " is-empty" : ""}`}>
          <div className="messages-wrap">
            <div className="messages" ref={listRef} onScroll={onScroll}>
              {showWelcome && (
                <m.div
                  className="chat-welcome"
                  variants={stagger(0.06)}
                  initial="hidden"
                  animate="show"
                >
                  {/* h2, not h1: the page-level h1 above is persistent, and this
                prompt only exists while the thread is empty. */}
                  <m.span
                    className="chat-welcome-mark"
                    aria-hidden="true"
                    variants={rise}
                  >
                    ←
                  </m.span>
                  <m.h2 className="chat-welcome-title" variants={rise}>
                    Salut, on s'y met ?
                  </m.h2>
                  {chapterList.length > 1 && (
                    <m.label className="chat-chapter-pick" variants={rise}>
                      <NavIcon name="chapters" />
                      <span className="sr-only">Chapitre</span>
                      <select
                        value={currentChapter}
                        onChange={(e) => chooseChapter(e.target.value)}
                      >
                        {chapterList.map((c) => (
                          <option key={c.id} value={c.id}>
                            Chapitre {chapterNumber(c.id)} — {c.title}
                          </option>
                        ))}
                      </select>
                      <NavIcon name="updown" />
                    </m.label>
                  )}
                  {/* The kinds of message the backend routes
                    (app/llm/gatekeeper.py), as ways in. None of them sends:
                    each leaves the student in the composer, or in the series. */}
                  <m.div className="chat-ways" variants={rise}>
                    <Link
                      className="chat-way is-violet"
                      to={`/chapitre/${currentChapter}`}
                    >
                      <span className="chat-way-icon">
                        <NavIcon name="pencil" />
                      </span>
                      <span className="chat-way-title">Choisir un exercice</span>
                      <span className="chat-way-text">
                        La série du chapitre {chapterNumber(currentChapter)}
                      </span>
                    </Link>
                    <button
                      type="button"
                      className="chat-way is-teal"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <span className="chat-way-icon">
                        <NavIcon name="camera" />
                      </span>
                      <span className="chat-way-title">Photo ou PDF</span>
                      <span className="chat-way-text">Fahem lit l'énoncé pour toi</span>
                    </button>
                    <button
                      type="button"
                      className="chat-way is-amber"
                      onClick={() => fillDraft("Corrige mon programme :\n")}
                    >
                      <span className="chat-way-icon">
                        <NavIcon name="code" />
                      </span>
                      <span className="chat-way-title">Corriger mon code</span>
                      <span className="chat-way-text">Colle ton programme</span>
                    </button>
                    <button
                      type="button"
                      className="chat-way is-blue"
                      onClick={() => fillDraft("Explique-moi ")}
                    >
                      <span className="chat-way-icon">
                        <NavIcon name="chat" />
                      </span>
                      <span className="chat-way-title">Question de cours</span>
                      <span className="chat-way-text">Une notion, une règle</span>
                    </button>
                  </m.div>
                </m.div>
              )}
              {activeLoading && (
                <p className="chat-loading" role="status">
                  {loadFailed ? (
                    <>
                      Impossible de charger cette discussion.{" "}
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => {
                          setFailedId(null);
                          ensureLoaded(activeId).catch(() => setFailedId(activeId));
                        }}
                      >
                        Réessayer
                      </button>
                    </>
                  ) : (
                    "Chargement de la discussion…"
                  )}
                </p>
              )}
              {messages.length === 0 ? null : (
                <>
                  {/* Keyed by discussion with initial={false}: opening a thread shows
                it as it is, and only messages added while watching animate. */}
                  <SolutionContext value={work}>
                    <AnimatePresence initial={false} key={activeId}>
                      {messages.map((msg) => (
                        <Message
                          key={msg.id}
                          message={msg}
                          solution={solutionOf(msg)}
                          // Only the last answer can be streaming: earlier messages
                          // get a constant, so memo() skips them on every token.
                          streaming={msg.id === lastMessageId && streaming}
                          onRetry={
                            msg.id === lastMessageId &&
                            msg.role === "assistant" &&
                            !["streaming", "waiting", "reading"].includes(msg.status) &&
                            lastUserHasText &&
                            !streaming
                              ? retryLast
                              : undefined
                          }
                          onEdit={
                            msg.id === lastUserMessageId && !streaming && msg.content
                              ? editLast
                              : undefined
                          }
                          onFeedback={
                            msg.role === "assistant" ? giveFeedback : undefined
                          }
                          // The guided buttons, on the latest answer of an exercise
                          // still under way.
                          // (also under a solution checked mid-exercise).
                          onGuided={
                            msg.id === lastMessageId &&
                            activeGuided &&
                            activeGuided.step < 4 &&
                            (msg.guided || msg.check) &&
                            !msg.error &&
                            !streaming &&
                            features.guided
                              ? guidedAction
                              : undefined
                          }
                          guidedStep={
                            msg.id === lastMessageId ? activeGuided?.step : undefined
                          }
                          // "Exercice similaire", under the latest answer about an exercise.
                          onPractice={
                            msg.id === lastMessageId &&
                            features.practice &&
                            !streaming &&
                            !msg.error &&
                            [
                              "PROBLEM",
                              "FOLLOW_UP",
                              "GUIDED",
                              "CHECK",
                              "PRACTICE",
                            ].includes(msg.route)
                              ? practiceAction
                              : undefined
                          }
                          onPracticeStart={
                            msg.practice && msg.id === lastMessageId && !streaming
                              ? startPractice
                              : undefined
                          }
                          guidedAvailable={features.guided}
                          discussionMode={features.guided ? lockedMode : null}
                          fresh={msg.id === freshId}
                          live={msg.id === lastMessageId}
                          onPropose={
                            msg.id === lastMessageId &&
                            ((msg.guided && msg.guided.step < 4) || msg.practice) &&
                            features.check &&
                            !streaming
                              ? proposeSolution
                              : undefined
                          }
                        />
                      ))}
                    </AnimatePresence>
                  </SolutionContext>
                </>
              )}
            </div>

            {/* Back to the latest message, once the student has scrolled away
            from it - most useful while an answer is still streaming below. */}
            <AnimatePresence>
              {showJump && messages.length > 0 && (
                <m.button
                  type="button"
                  className="chat-jump"
                  onClick={jumpToLatest}
                  aria-label="Aller au dernier message"
                  initial={{ opacity: 0, y: 12, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_HOVER }}
                  exit={{
                    opacity: 0,
                    y: 12,
                    scale: 0.9,
                    transition: { duration: 0.15 },
                  }}
                  whileTap={PRESS}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 5v14M5.5 12.5 12 19l6.5-6.5" />
                  </svg>
                  {streaming && (
                    <span className="chat-jump-label">Réponse en cours</span>
                  )}
                </m.button>
              )}
            </AnimatePresence>
          </div>

          <Composer
            value={draft}
            onChange={setDraft}
            onSend={handleSend}
            onCheck={features.check ? handleCheck : undefined}
            mode={modeFor(active)}
            onModeChange={features.guided ? chooseMode : undefined}
            modeLocked={Boolean(lockedMode)}
            onSwitchMode={features.guided ? startInMode : undefined}
            onStop={handleStop}
            streaming={streaming}
            disabled={activeLoading}
            // The gatekeeper's cap: 2000 characters in all, and a note beside a
            // file shares it with the text read from the file (up to 1800).
            maxLength={attachment ? 190 : 2000}
            inputRef={composerRef}
            fileInputRef={fileInputRef}
            followUp={!isEmpty}
            // Session memory, said out loud - but beside the box rather than as a
            // band of its own above it. The chapter is not repeated here: the
            // header names it, and "Repartir de zéro" was the header's "Nouvelle"
            // button under a second name.
            note={memoryNote(messages, isEmpty || activeLoading)}
            attachment={attachment}
            attachError={attachError}
            onAttach={acceptFile}
            onRemoveAttachment={() => {
              setAttachment(null);
              setAttachError("");
              composerRef.current?.focus();
            }}
          />

          {showWelcome && (
            <div className="chat-starters">
              {suggestions.length > 0 && (
                <section className="starter-group" aria-labelledby="chat-suggest-title">
                  <h2 id="chat-suggest-title" className="starter-title">
                    Commencer par un exercice
                  </h2>
                  {/* The suggestions arrive after the prompt (they are fetched),
                  so they run their own stagger when they land. */}
                  <m.ul
                    className="starter-list"
                    variants={stagger(0.06)}
                    initial="hidden"
                    animate="show"
                  >
                    {suggestions.map((q) => (
                      <m.li key={q} variants={rise}>
                        {/* Fills the box rather than sending: the student sees the
                        full énoncé in the composer and can edit it or add
                        their own attempt first. */}
                        <button
                          type="button"
                          className="starter-item"
                          title={q}
                          onClick={() => {
                            setDraft(q);
                            composerRef.current?.focus();
                          }}
                        >
                          <span className="starter-icon">
                            <NavIcon name="pencil" />
                          </span>
                          <span className="starter-text">
                            <span className="starter-name">{exerciseTitle(q)}</span>
                          </span>
                        </button>
                      </m.li>
                    ))}
                  </m.ul>
                </section>
              )}
              <ChatResume />
            </div>
          )}
        </div>
        <AnimatePresence>
          {workOpen && (
            <WorkPanel
              // One panel per solution: a tab or a run belongs to its program.
              key={`${shownId}-${wide}`}
              solution={shownSolution}
              streaming={streaming && shownId === lastMessageId}
              sheet={!wide}
              mark={mark?.id === shownId ? mark : null}
              onAsk={askAboutLine}
              onClose={closeWork}
            />
          )}
        </AnimatePresence>
      </div>
    </main>
  );
}
