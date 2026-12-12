import { formatRemaining, formatRetryClock } from "@/lib/http-errors";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardCheck,
  ChevronRight,
  Clock,
  Cog,
  ExternalLink,
  Gauge,
  Info,
  Map as MapIcon,
  MapPin,
  Phone,
  RotateCcw,
  SendHorizontal,
  Store,
  Wrench,
  X,
} from "lucide-react";

import { CarPhoto } from "@/components/bilval/CarPhoto";
import { CarPrice } from "@/components/bilval/CarPrice";
import { CarPhotoGallery } from "@/components/bilval/CarPhotoGallery";
import { CompareButton, CompareTray } from "@/components/bilval/Compare";
import { ListingLink } from "@/components/bilval/ListingLink";
import { RoutesBackground } from "@/components/bilval/RoutesBackground";
import { SiteNav } from "@/components/bilval/SiteNav";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MapPanel } from "@/components/bilval/map/MapPanel";
import { dealerPlaces, workshopPlaces } from "@/lib/map-data";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  AiSearchError,
  ANSWERED_LABELS,
  MAX_MESSAGE_LENGTH,
  requirementLabel,
  nextSendAllowedAt,
  sendAiSearch,
  visibleResults,
  type AiMatch,
  type AiQuestionDetail,
  type AiRequirement,
  type AiSearchResponse,
} from "@/lib/ai-search";
import {
  shortlistCount,
  mixedCount,
  matchesHeading,
  candidatesHeading,
  withheldNote,
  cardBadge,
  requirementChip,
  requirementDetail,
  separateFacts,
  factChip,
  factLabel,
  visibleFacts,
  splitCompromises,
  unverifiedSpaceItems,
} from "@/lib/ai-search-format";
import {
  buildMessage,
  currentQuestionDetails,
  isMultiAnswer,
  optionValue,
  pickedFromAnswer,
  pickedSubmitAlone,
  pickList,
  preparedAnswers,
  retainUnsentDraft,
  setCityPick,
  togglePick,
  type Customs,
  type Edits,
  type PickValue,
  type Picks,
} from "@/lib/quick-answers";
import {
  bodyLabel,
  formatMileageMil,
  formatNumber,
  fuelLabel,
  listingDrivetrainLabel,
  priceView,
  transmissionLabel,
} from "@/lib/listings";

export const Route = createFileRoute("/ai-sok")({
  head: () => ({
    meta: [
      { title: "Fråga Revora – hitta rätt bil genom att berätta vad du behöver" },
      {
        name: "description",
        content:
          "Beskriv din vardag och dina önskemål. Revora hjälper dig att hitta bilar som passar.",
      },
      {
        property: "og:title",
        content: "Fråga Revora – hitta rätt bil genom att berätta vad du behöver",
      },
      {
        property: "og:description",
        content:
          "Beskriv din vardag och dina önskemål. Revora hjälper dig att hitta bilar som passar.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AiSearchPage,
});

/* ---------- Conversation state (kept in this browser tab only) ---------- */

type Turn =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "bilval"; response: AiSearchResponse };

interface Conversation {
  token: string | null;
  expiresAt: string | null;
  turns: Turn[];
}

const STORAGE_KEY = "bilval.ai-sok.v1";
const EMPTY: Conversation = { token: null, expiresAt: null, turns: [] };

function loadConversation(): Conversation {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const c = JSON.parse(raw) as Conversation;
    if (!Array.isArray(c.turns)) return EMPTY;
    if (c.expiresAt && Date.parse(c.expiresAt) < Date.now()) return EMPTY;
    // Conversations saved by an older version lack newer fields; fill them in.
    const turns = c.turns.map((t) =>
      t.role === "bilval"
        ? {
            ...t,
            response: {
              ...t.response,
              questions: Array.isArray(t.response.questions) ? t.response.questions : [],
              questionDetails: Array.isArray(t.response.questionDetails)
                ? t.response.questionDetails
                : [],
            },
          }
        : t,
    );
    return { ...c, turns };
  } catch {
    return EMPTY;
  }
}

function saveConversation(c: Conversation) {
  try {
    if (c.turns.length === 0) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(c));
  } catch {
    /* storage full or blocked — the conversation still works in memory */
  }
}

/**
 * A server-requested wait (429 RATE_LIMITED / 503 BUSY with Retry-After) is
 * kept for this tab so a reload neither restarts nor shortens it. `text` is the
 * unsent message, restored into the text box.
 */
const WAIT_KEY = "bilval.ai-sok.wait.v1";
interface SavedWait {
  until: number;
  text: string;
  kind: "rate_limited" | "busy";
  message: string;
  status?: number | undefined;
  code?: string | null | undefined;
  alone?: boolean;
  draft?: string;
}

function loadWait(): SavedWait | null {
  try {
    const w = JSON.parse(sessionStorage.getItem(WAIT_KEY) ?? "null") as SavedWait | null;
    if (!w || typeof w.until !== "number" || w.until <= Date.now()) return null;
    if (w.kind !== "rate_limited" && w.kind !== "busy") return null;
    return {
      ...w,
      text: typeof w.text === "string" ? w.text : "",
      message: String(w.message ?? ""),
      alone: w.alone === true,
      draft: typeof w.draft === "string" ? w.draft : "",
    };
  } catch {
    return null;
  }
}

function saveWait(w: SavedWait | null) {
  try {
    if (w) sessionStorage.setItem(WAIT_KEY, JSON.stringify(w));
    else sessionStorage.removeItem(WAIT_KEY);
  } catch {
    /* blocked storage — the wait still applies in memory */
  }
}

const newId = () => Math.random().toString(36).slice(2);

/** Clicking an example fills the text box; it is never sent automatically. */
const EXAMPLES = [
  "Familj med två barn, max 250 000 kr",
  "Pendlar 5 mil om dagen, kan ladda hemma",
  "Min första bil – automat och låg budget",
];

/* ---------- Page ---------- */

/**
 * True while the visitor is actively typing (the text changed within the last
 * moment). It stays on through continuous typing, so the glow brightens once
 * instead of flashing on every keystroke.
 */
function useTyping(value: string): boolean {
  const [typing, setTyping] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setTyping(true);
    const id = setTimeout(() => setTyping(false), 900);
    return () => clearTimeout(id);
  }, [value]);
  return typing;
}

/** Whole seconds left until `deadline` (ms epoch); 0 when none or passed. */
function useSecondsUntil(deadline: number | null): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const calc = () => (deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0);
    setLeft(calc());
    if (!deadline) return;
    const id = setInterval(() => {
      const l = calc();
      setLeft(l);
      if (l === 0) clearInterval(id);
    }, 250);
    return () => clearInterval(id);
  }, [deadline]);
  return left;
}

function AiSearchPage() {
  const [conversation, setConversation] = useState<Conversation>(EMPTY);
  const [hydrated, setHydrated] = useState(false);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [pendingText, setPendingText] = useState("");
  /** `alone`: the failed message was a one-click answer sent without the typed draft. */
  const [failed, setFailed] = useState<{
    text: string;
    error: AiSearchError;
    alone?: boolean;
  } | null>(null);
  /** Retry-After deadline (ms epoch); no request is sent before it. */
  const [notBefore, setNotBefore] = useState<number | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const [edits, setEdits] = useState<Edits>({});
  const [customs, setCustoms] = useState<Customs>({});
  const [flash, setFlash] = useState(false);
  /** Turns restored from this tab's storage appear without an entrance animation. */
  const restoredTurns = useRef(0);
  const inFlight = useRef(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sectionRef = useRef<HTMLElement>(null);
  const latestReplyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Was the visitor near the bottom of the page before the latest change? */
  const nearBottom = useRef(true);
  /** The visitor just sent something — follow the conversation down once. */
  const followNext = useRef(false);

  useEffect(() => {
    const loaded = loadConversation();
    restoredTurns.current = loaded.turns.length;
    setConversation(loaded);
    // Restore a server-requested wait: same deadline, same unsent message.
    const wait = loadWait();
    if (wait) {
      setNotBefore(wait.until);
      if (wait.text) {
        setDraft(wait.alone ? (wait.draft ?? "") : wait.text);
        setFailed({
          text: wait.text,
          alone: wait.alone === true,
          error: new AiSearchError(wait.kind, wait.message, {
            status: wait.status,
            code: wait.code ?? null,
            retryAfterSeconds: Math.ceil((wait.until - Date.now()) / 1000),
          }),
        });
      }
    } else {
      saveWait(null);
    }
    setHydrated(true);
    return () => clearTimeout(flashTimer.current);
  }, []);

  useEffect(() => {
    if (hydrated) saveConversation(conversation);
  }, [conversation, hydrated]);

  useEffect(() => {
    const measure = () => {
      const doc = document.documentElement;
      nearBottom.current = doc.scrollHeight - (window.scrollY + window.innerHeight) < 240;
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Auto-scroll only when the visitor is already near the bottom (or has just
  // sent a message), so reading earlier messages or cards is never interrupted.
  useEffect(() => {
    if (!conversation.turns.length && !pending && !failed) return;
    if (!nearBottom.current && !followNext.current) return;
    if (!pending) followNext.current = false;
    const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
    const reply = latestReplyRef.current;
    const newReply = !pending && !failed && conversation.turns.at(-1)?.role === "bilval";
    // A long reply (e.g. recommendations) is shown from its start, not its end.
    if (newReply && reply && reply.getBoundingClientRect().height > window.innerHeight * 0.6) {
      reply.scrollIntoView({ behavior, block: "start" });
    } else {
      sectionRef.current?.scrollIntoView({ behavior, block: "end" });
    }
  }, [conversation.turns.length, pending, failed]);

  const lastTurn = conversation.turns.at(-1);
  const latest = [...conversation.turns]
    .reverse()
    .find((t): t is Extract<Turn, { role: "bilval" }> => t.role === "bilval")?.response;

  const locked = failed?.error.needsRestart ?? false;
  const waitSeconds = useSecondsUntil(notBefore);
  // Server-requested waits show their clock time; the short anti-double-click gap does not.
  const serverWait =
    !!failed &&
    (failed.error.kind === "rate_limited" || failed.error.kind === "busy") &&
    !!failed.error.retryAfterSeconds;
  const retryClock =
    serverWait && waitSeconds > 0 && notBefore ? formatRetryClock(notBefore) : null;
  // Suggestions are only offered on the newest reply, while it can still be
  // answered, and only for the backend's current question.
  const answerable = !pending && !locked && lastTurn?.role === "bilval";
  const details = answerable ? currentQuestionDetails(lastTurn.response.questionDetails) : [];
  // A failed one-click answer is retried exactly as sent, without the typed draft
  // (until the visitor edits or replaces it with "Annat…").
  const retryAlone =
    failed?.alone && edits[0] === undefined && customs[0] === undefined ? failed.text : null;
  const prepared = retryAlone ? [] : preparedAnswers(details, picks, edits, customs);
  // A picked "Visa förslag nu" is sent on its own; typed text stays in the box.
  const alone =
    retryAlone ?? pickedSubmitAlone(details[0], picks[0], edits[0] !== undefined, customs[0]);
  const composed = alone ?? buildMessage(prepared, draft);

  function clearAnswers() {
    setPicks({});
    setEdits({});
    setCustoms({});
  }

  /** `keepDraft`: the typed text was not part of this message, so leave it in the box. */
  async function send(text: string, keepDraft = false, retainedDraft = draft) {
    const message = text.trim();
    // inFlight blocks a second Enter before React has re-rendered.
    if (!message || message.length > MAX_MESSAGE_LENGTH || inFlight.current) return;
    // Honour the backend's Retry-After: nothing is sent before it has passed.
    if (notBefore !== null && Date.now() < notBefore) return;
    inFlight.current = true;
    followNext.current = true;
    setPending(true);
    setPendingText(message);
    setFailed(null);
    setFlash(true);
    clearTimeout(flashTimer.current);
    // Long enough for the highlight to sweep once around the border.
    flashTimer.current = setTimeout(() => setFlash(false), 800);
    try {
      const response = await sendAiSearch(message, conversation.token);
      // Replace the token only after a successful response.
      setConversation((c) => ({
        token: response.conversationToken,
        expiresAt: response.expiresAt || c.expiresAt,
        turns: [
          ...c.turns,
          { id: newId(), role: "user", text: message },
          { id: newId(), role: "bilval", response },
        ],
      }));
      if (!keepDraft) setDraft("");
      clearAnswers();
      setNotBefore(null);
      saveWait(null);
    } catch (err) {
      const error =
        err instanceof AiSearchError
          ? err
          : new AiSearchError("server", "Något gick fel. Försök igen.");
      // Keep the old token, the typed text and the picked answers exactly as
      // they were, so a retry sends the same single answer (never duplicated).
      // Nothing is retried automatically; the visitor decides, after Retry-After
      // or a short minimum gap that stops double-clicks from re-POSTing.
      setFailed({ text: message, error, alone: keepDraft });
      const until = nextSendAllowedAt(error, Date.now());
      setNotBefore(until);
      if ((error.kind === "rate_limited" || error.kind === "busy") && error.retryAfterSeconds) {
        saveWait({
          until,
          text: message,
          kind: error.kind,
          message: error.message,
          status: error.status,
          code: error.code,
          alone: keepDraft,
          draft: retainedDraft,
        });
      } else {
        saveWait(null);
      }
    } finally {
      inFlight.current = false;
      setPending(false);
      inputRef.current?.focus();
    }
  }

  function restart() {
    setConversation(EMPTY);
    setFailed(null);
    // Starting over never shortens the server's wait; only the unsent text is dropped.
    const wait = loadWait();
    if (wait) saveWait({ ...wait, text: "" });
    setDraft("");
    clearAnswers();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function fillExample(text: string) {
    setDraft(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  function setQuestionPicks(q: number, next: Record<number, PickValue>) {
    setPicks((p) => ({ ...p, [q]: next }));
    setEdits(({ [q]: _drop, ...rest }) => rest);
    // Choosing a suggested option replaces an "Annat…" answer for that question.
    setCustoms(({ [q]: _drop, ...rest }) => rest);
  }

  /**
   * Single-choice option: one click sends option.answer (or label) right away
   * with the latest token. The typed draft is not part of it and stays put.
   */
  function answerNow(q: number, g: number, value: string) {
    if (
      pending ||
      inFlight.current ||
      locked ||
      waitSeconds > 0 ||
      (notBefore !== null && Date.now() < notBefore)
    )
      return;
    const retained = retainUnsentDraft(draft, edits[q] ?? customs[q], value);
    setDraft(retained);
    // Kept on screen (selected) so a failed send shows what will be retried.
    setQuestionPicks(q, { [g]: value });
    void send(value, true, retained);
  }

  const multi = isMultiAnswer(details[0]);
  const typedOpen =
    customs[0] !== undefined ||
    Object.entries(picks[0] ?? {}).some(([g, v]) => {
      const values = details[0]?.groups[Number(g)]?.options.map(optionValue) ?? [];
      return pickList(v).some((x) => !values.includes(x));
    });
  const answeredCount = prepared.filter(Boolean).length;
  const quick: QuickAnswerProps = {
    picks,
    customs,
    answeredCount,
    multi,
    typed: typedOpen,
    waitSeconds,
    retryClock,
    canSubmit: answeredCount > 0 && composed.length <= MAX_MESSAGE_LENGTH && waitSeconds === 0,
    onPick: (q, g, value) =>
      multi
        ? setQuestionPicks(q, togglePick(details[q], picks[q], g, value))
        : answerNow(q, g, value),
    onCity: (q, g, text) => setQuestionPicks(q, setCityPick(details[q], picks[q], g, text)),
    onToggleCustom: (q) => {
      setEdits(({ [q]: _drop, ...rest }) => rest);
      setCustoms((c) => {
        if (c[q] !== undefined) {
          const { [q]: _drop, ...rest } = c;
          return rest;
        }
        return { ...c, [q]: "" };
      });
    },
    onCustomText: (q, text) => {
      setEdits(({ [q]: _drop, ...rest }) => rest);
      setCustoms((c) => ({ ...c, [q]: text }));
    },
    // "Klart" / "Skicka svar" under the question sends only the answer; the typed draft stays.
    onSubmit: () => void send(alone ?? buildMessage(prepared, ""), true),
  };

  const started = conversation.turns.length > 0 || pending || failed !== null;
  const glowState: GlowState = flash ? "flash" : pending ? "pending" : "idle";

  return (
    <div className="relative isolate flex min-h-screen flex-col bg-background text-foreground">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-20 bg-background" />
      <RoutesBackground />
      <header className="relative z-10">
        <div className="relative z-10 border-b border-hero-foreground/10 bg-hero text-hero-foreground">
          <SiteNav />
        </div>
        {started ? (
          <div className="mx-auto max-w-3xl px-4 pb-4 pt-7 sm:px-6">
            <h1 className="font-display text-4xl leading-tight text-foreground">Fråga Revora</h1>
          </div>
        ) : null}
      </header>

      <main
        className={
          started
            ? "relative z-10 mx-auto w-full max-w-3xl flex-1 px-4 pb-16 sm:px-6"
            : "w-full flex-1"
        }
      >
        {!started ? (
          <StartCard
            draft={draft}
            setDraft={setDraft}
            inputRef={inputRef}
            glowState={glowState}
            onSubmit={() => void send(draft)}
            onExample={fillExample}
          />
        ) : (
          <div className="space-y-4">
            <ProfileSummary response={latest} />

            <section
              ref={sectionRef}
              aria-label="Konversation"
              className="surface-light surface-panel rounded-2xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2 sm:px-6">
                <h2 className="text-sm font-semibold text-foreground">Samtal med Revora</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={restart}
                  disabled={pending}
                  className="h-8 px-2.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  <RotateCcw aria-hidden /> Börja om
                </Button>
              </div>
              <div className="space-y-7 px-4 py-6 sm:px-6">
                {conversation.turns.map((turn, k) => {
                  const fresh = k >= restoredTurns.current;
                  // The user's bubble already appeared (animated) while waiting; don't replay it.
                  if (turn.role === "user") return <UserBubble key={turn.id} text={turn.text} />;
                  const isLast = turn.id === lastTurn?.id;
                  const next = conversation.turns[k + 1];
                  // Earlier questions keep their chips, disabled, showing what was sent.
                  const frozen: FrozenAnswer | undefined = isLast
                    ? answerable
                      ? undefined
                      : { picks: picks[0], custom: customs[0] }
                    : {
                        picks: pickedFromAnswer(
                          turn.response.questionDetails?.[0],
                          next?.role === "user" ? next.text : "",
                        ),
                        custom: undefined,
                      };
                  return (
                    <div
                      key={turn.id}
                      ref={isLast ? latestReplyRef : undefined}
                      className={`scroll-mt-4 ${fresh ? "animate-msg-in motion-reduce:animate-none" : ""}`}
                    >
                      <BilvalReply
                        response={turn.response}
                        quick={answerable && isLast ? quick : undefined}
                        frozen={frozen}
                        onFollowUp={
                          answerable && isLast && waitSeconds === 0
                            ? (answer) => void send(answer, true)
                            : undefined
                        }
                      />
                    </div>
                  );
                })}

                {pending ? (
                  <>
                    <UserBubble text={pendingText} animate />
                    <Thinking />
                  </>
                ) : null}

                {failed && !pending ? (
                  <TurnError
                    failed={failed}
                    remaining={waitSeconds}
                    deadline={notBefore}
                    onRestart={restart}
                  />
                ) : null}

                {/* After results the page just waits: this is a hint, not a request. */}
                {!pending &&
                !failed &&
                lastTurn?.role === "bilval" &&
                !lastTurn.response.questions.length &&
                !lastTurn.response.nextStep ? (
                  <p className="text-sm text-muted-foreground sm:pl-11">
                    Vill du förfina sökningen? Skriv i rutan nedan när du vill – annars är du klar.
                  </p>
                ) : null}
              </div>

              <Composer
                draft={draft}
                setDraft={setDraft}
                inputRef={inputRef}
                disabled={pending || locked}
                pending={pending}
                canSend={composed.length > 0 && composed.length <= MAX_MESSAGE_LENGTH}
                waitSeconds={waitSeconds}
                retryClock={retryClock}
                isRetry={failed !== null}
                glowState={glowState}
                prepared={prepared}
                onEditPrepared={(q, text) => setEdits((e) => ({ ...e, [q]: text }))}
                onClearPrepared={(q) => {
                  setPicks(({ [q]: _drop, ...rest }) => rest);
                  setEdits(({ [q]: _drop, ...rest }) => rest);
                  setCustoms(({ [q]: _drop, ...rest }) => rest);
                }}
                placeholder={
                  latest?.questions.length ? "Skriv ditt svar…" : "Vill du förfina sökningen?"
                }
                onSubmit={() => void send(composed, alone !== null)}
                above={<CompareTray variant="inline" context="ai" requirements={latest?.profile.requirements ?? []} />}
              />
            </section>
          </div>
        )}
      </main>
      <footer className="relative z-10 border-t border-hero-foreground/10 bg-hero">
        <div className="mx-auto max-w-6xl px-4 py-4 text-xs text-hero-muted sm:px-6">
          Revora · {latest?.demoNotice ?? "Alla bilar och handlare på sidan är fiktiv demodata."}
        </div>
      </footer>
    </div>
  );
}

/* ---------- Starting screen ---------- */

function StartCard({
  draft,
  setDraft,
  inputRef,
  glowState,
  onSubmit,
  onExample,
}: {
  draft: string;
  setDraft: (v: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  glowState: GlowState;
  onSubmit: () => void;
  onExample: (text: string) => void;
}) {
  const typing = useTyping(draft);
  // Grow the input with longer descriptions (up to a comfortable maximum).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 260)}px`;
    // Only allow scrolling once the box has reached its maximum height.
    el.style.overflowY = el.scrollHeight > 260 ? "auto" : "hidden";
  }, [draft, inputRef]);

  return (
    <section className="mx-auto w-full max-w-[960px] px-4 pb-20 pt-14 text-center sm:px-6 sm:pt-24">
      <h1 className="mx-auto text-4xl font-bold leading-[1.1] tracking-tight text-foreground sm:text-5xl lg:whitespace-nowrap lg:text-6xl">
        Din nästa bil börjar här.
      </h1>
      <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
        Berätta vad du behöver. Revora hjälper dig hitta rätt.
      </p>

      <form
        className="surface-light mx-auto mt-10 max-w-3xl text-left"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <label htmlFor="ai-start" className="sr-only">
          Berätta vad du letar efter
        </label>
        <div
          className="glow-field relative shadow-[var(--shadow-panel)]"
          data-state={glowState}
          data-typing={typing || undefined}
          style={{
            borderRadius: "1.75rem",
            ["--glow-level" as string]: Math.min(1, draft.trim().length / 120),
          }}
        >
          <Textarea
            id="ai-start"
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_MESSAGE_LENGTH))}
            onKeyDown={submitOnEnter(onSubmit)}
            placeholder="Berätta vad du letar efter…"
            rows={1}
            className="min-h-16 resize-none overflow-y-hidden rounded-[1.75rem] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-0 bg-transparent py-5 pl-6 pr-20 text-base leading-relaxed text-foreground shadow-none focus-visible:ring-0 md:text-lg"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Skicka"
            disabled={!draft.trim()}
            className="absolute bottom-2.5 right-2.5 size-11 rounded-full border border-transparent hover:bg-primary/85 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
          >
            <ArrowUp className="size-5" aria-hidden />
          </Button>
        </div>
      </form>

      <div
        className="mx-auto mt-6 flex max-w-3xl flex-wrap justify-center gap-2"
        role="group"
        aria-label="Exempel att börja med"
      >
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => onExample(ex)}
            className="rounded-full border border-chip-border bg-chip px-4 py-2 text-sm text-foreground transition-colors hover:border-primary hover:bg-chip-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {ex}
          </button>
        ))}
      </div>
    </section>
  );
}

/* ---------- Conversation pieces ---------- */

type GlowState = "idle" | "flash" | "pending";

/** Enter sends; Shift+Enter (or an IME composition) adds a new line. */
function submitOnEnter(onSubmit: () => void) {
  return (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSubmit();
    }
  };
}

function Composer({
  draft,
  setDraft,
  inputRef,
  disabled,
  pending,
  canSend,
  waitSeconds,
  retryClock,
  isRetry,
  glowState,
  prepared,
  onEditPrepared,
  onClearPrepared,
  placeholder,
  onSubmit,
  above,
}: {
  draft: string;
  setDraft: (v: string) => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  disabled: boolean;
  pending: boolean;
  canSend: boolean;
  waitSeconds: number;
  /** Clock time a server-requested wait ends, e.g. "01:00". */
  retryClock: string | null;
  /** The last send failed: the same button resends the kept message. */
  isRetry: boolean;
  glowState: GlowState;
  prepared: string[];
  onEditPrepared: (q: number, text: string) => void;
  onClearPrepared: (q: number) => void;
  placeholder: string;
  onSubmit: () => void;
  /** Shown at the top of the sticky composer (the comparison tray). */
  above?: React.ReactNode;
}) {
  // While a message is on its way it shows once, as the user bubble above; the
  // typed text and picks are kept (hidden here) so a failed send can be retried.
  const hasPrepared = !pending && prepared.some(Boolean);
  const typing = useTyping(draft);
  const multiple = prepared.length > 1;

  return (
    <form
      className="sticky bottom-0 z-10 rounded-b-2xl border-t border-border bg-card p-3 sm:p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {above}
      {hasPrepared ? (
        <div className="mb-3 space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            Dina valda svar – ändra gärna innan du skickar:
          </p>
          {prepared.map((a, i) =>
            a ? (
              <div key={i} className="flex items-center gap-2">
                <label
                  htmlFor={`prepared-${i}`}
                  className="w-24 shrink-0 text-xs text-muted-foreground"
                >
                  {multiple ? `Svar på fråga ${i + 1}` : "Ditt svar"}
                </label>
                <input
                  id={`prepared-${i}`}
                  type="text"
                  value={a}
                  maxLength={300}
                  disabled={disabled}
                  onChange={(e) => onEditPrepared(i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      onSubmit();
                    }
                  }}
                  className="h-9 min-w-0 flex-1 rounded-full px-3.5 text-sm border border-border bg-field text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
                <button
                  type="button"
                  onClick={() => onClearPrepared(i)}
                  disabled={disabled}
                  aria-label={multiple ? `Ta bort svar på fråga ${i + 1}` : "Ta bort svaret"}
                  className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-4" aria-hidden />
                </button>
              </div>
            ) : null,
          )}
        </div>
      ) : null}

      <label htmlFor="ai-message" className="sr-only">
        Ditt meddelande
      </label>
      <div className="flex items-end gap-2">
        <div
          className="glow-field min-w-0 flex-1"
          data-state={glowState}
          data-typing={typing || undefined}
          style={{ ["--glow-level" as string]: Math.min(1, draft.trim().length / 120) }}
        >
          <Textarea
            id="ai-message"
            ref={inputRef}
            value={pending ? "" : draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_MESSAGE_LENGTH))}
            onKeyDown={submitOnEnter(onSubmit)}
            placeholder={hasPrepared ? "Lägg till något mer (valfritt)…" : placeholder}
            rows={2}
            disabled={disabled}
            aria-busy={pending}
            className="min-h-12 resize-none rounded-xl border-0 bg-transparent px-4 py-3 text-base shadow-none focus-visible:ring-0 md:text-base"
          />
        </div>
        <Button
          type="submit"
          className="h-12 shrink-0 rounded-full px-4 font-semibold sm:px-5 border border-transparent hover:bg-primary/85 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
          disabled={disabled || !canSend || waitSeconds > 0}
        >
          {waitSeconds > 0 ? (
            retryClock ? (
              <span aria-label={`Försök igen kl. ${retryClock}`}>
                <span className="sm:hidden" aria-hidden>
                  Kl. {retryClock}
                </span>
                <span className="hidden sm:inline" aria-hidden>
                  Försök igen kl. {retryClock}
                </span>
              </span>
            ) : (
              <span>Vänta…</span>
            )
          ) : isRetry ? (
            <>
              <RotateCcw aria-hidden />
              <span>Skicka igen</span>
            </>
          ) : (
            <>
              <SendHorizontal aria-hidden />
              <span className="sr-only sm:not-sr-only">Skicka</span>
            </>
          )}
        </Button>
      </div>
      <p className="mt-1.5 hidden text-xs text-muted-foreground sm:block">
        Enter skickar · Skift + Enter ger ny rad
      </p>
    </form>
  );
}

const CHIP_ON =
  "inline-flex min-h-9 items-center gap-1 rounded-full border border-primary bg-primary px-3.5 py-1 text-sm font-semibold text-primary-foreground shadow-chip transition-[background-color,border-color,color,box-shadow] duration-200 ease-out motion-reduce:transition-none enabled:hover:bg-primary/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default disabled:opacity-80 disabled:shadow-none";
const CHIP_OFF =
  "inline-flex min-h-9 items-center gap-1 rounded-full border border-chip-border bg-chip px-3.5 py-1 text-sm text-foreground shadow-chip transition-[background-color,border-color,color,box-shadow] duration-200 ease-out motion-reduce:transition-none enabled:hover:border-primary enabled:hover:bg-chip-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none";
const CHIP_INPUT =
  "h-9 rounded-full border border-input bg-field px-3.5 text-sm text-foreground shadow-chip placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:border-border disabled:text-muted-foreground disabled:shadow-none";

function QuestionSuggestions({
  index,
  multiple,
  detail,
  picks,
  custom,
  disabled = false,
  onPick,
  onCity,
  onToggleCustom,
  onCustomText,
  onEnter = noop,
}: {
  index: number;
  /** More than one question in this reply — only then are labels numbered. */
  multiple: boolean;
  detail: AiQuestionDetail;
  picks: Record<number, PickValue> | undefined;
  custom: string | undefined;
  /** Already answered or awaiting a reply: shown, but nothing can be changed. */
  disabled?: boolean;
  onPick: (q: number, g: number, value: string) => void;
  onCity: (q: number, g: number, text: string) => void;
  onToggleCustom: (q: number) => void;
  onCustomText: (q: number, text: string) => void;
  /** Enter in a typed field ("Annat…" or a city) sends the answer. */
  onEnter?: () => void;
}) {
  const customOpen = custom !== undefined;
  const which = multiple ? ` för fråga ${index + 1}` : "";
  const customRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (customOpen && !disabled) customRef.current?.focus();
  }, [customOpen, disabled]);
  const enterSends = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onEnter();
    }
  };

  return (
    <div className="space-y-2" aria-disabled={disabled || undefined}>
      {detail.groups.map((group, gi) => {
        const selected = pickList(picks?.[gi]);
        const values = group.options.map(optionValue);
        const typed = selected.find((v) => !values.includes(v)) ?? "";
        return (
          <div
            key={gi}
            role="group"
            aria-label={group.label ?? `Svarsförslag${which}`}
            className="flex flex-wrap items-center gap-2"
          >
            {group.label ? (
              <span className="mr-1 basis-full text-xs font-medium text-muted-foreground sm:basis-auto">
                {group.label}
              </span>
            ) : null}
            {group.cityInput && (!disabled || typed) ? (
              <input
                type="text"
                value={typed}
                maxLength={60}
                disabled={disabled}
                onChange={(e) => onCity(index, gi, e.target.value)}
                onKeyDown={enterSends}
                placeholder={group.cityInput.placeholder ?? "Skriv ort"}
                aria-label={`${group.cityInput.label}${which}`}
                className={`${CHIP_INPUT} w-44`}
              />
            ) : null}
            {group.options.map((o) => {
              const value = optionValue(o);
              const on = selected.includes(value);
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => onPick(index, gi, value)}
                  className={on ? CHIP_ON : CHIP_OFF}
                >
                  {on ? <Check className="size-3.5" aria-hidden /> : null}
                  {o.label}
                </button>
              );
            })}
          </div>
        );
      })}
      {!disabled || customOpen ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={customOpen}
            aria-controls={`custom-${index}`}
            disabled={disabled}
            onClick={() => onToggleCustom(index)}
            className={customOpen ? CHIP_ON : CHIP_OFF}
          >
            {customOpen ? <Check className="size-3.5" aria-hidden /> : null}
            Annat…
          </button>
          {customOpen ? (
            <input
              id={`custom-${index}`}
              ref={customRef}
              type="text"
              value={custom}
              maxLength={300}
              disabled={disabled}
              onChange={(e) => onCustomText(index, e.target.value)}
              onKeyDown={enterSends}
              placeholder="Skriv ditt eget svar"
              aria-label={multiple ? `Eget svar på fråga ${index + 1}` : "Eget svar"}
              className={`${CHIP_INPUT} min-w-0 flex-1 basis-48`}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Light-grey Revora message bubble. */
const BUBBLE =
  "w-fit max-w-full rounded-2xl bg-bubble px-4 py-3.5 text-[0.95rem] leading-relaxed text-foreground sm:max-w-[92%] sm:px-5 sm:py-4";

/** Numbered list for several questions; a plain block for a single one. */
function QuestionList({
  multiple,
  children,
  ...rest
}: { multiple: boolean } & React.HTMLAttributes<HTMLElement>) {
  return multiple ? <ol {...rest}>{children}</ol> : <div {...rest}>{children}</div>;
}

function QuestionItem({
  multiple,
  children,
  ...rest
}: { multiple: boolean } & React.HTMLAttributes<HTMLElement>) {
  return multiple ? <li {...rest}>{children}</li> : <div {...rest}>{children}</div>;
}

function BilvalAvatar() {
  return (
    <span
      aria-hidden
      className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-sm font-bold text-field"
    >
      B
    </span>
  );
}

function UserBubble({ text, animate = false }: { text: string; animate?: boolean }) {
  return (
    <div
      className={`flex justify-end ${animate ? "animate-msg-in motion-reduce:animate-none" : ""}`}
    >
      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-bubble-user px-4 py-3 text-[0.95rem] leading-relaxed text-bubble-user-foreground sm:px-5">
        <span className="sr-only">Du: </span>
        {text}
      </p>
    </div>
  );
}

/** The single, compact waiting indicator. */
function Thinking() {
  return (
    <div
      role="status"
      className="animate-msg-in motion-reduce:animate-none flex items-center gap-2.5 sm:gap-3"
    >
      <BilvalAvatar />
      <span className="inline-flex items-center gap-2 rounded-full bg-bubble px-3.5 py-1.5 text-sm text-muted-foreground">
        <span className="flex gap-1" aria-hidden>
          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none" />
          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none [animation-delay:200ms]" />
          <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground motion-reduce:animate-none [animation-delay:400ms]" />
        </span>
        Revora funderar…
      </span>
    </div>
  );
}

interface QuickAnswerProps {
  picks: Picks;
  customs: Customs;
  answeredCount: number;
  canSubmit: boolean;
  /** Several groups or a `multiple` group: answers are finished with "Klart". */
  multi: boolean;
  /** A typed answer ("Annat…" or a city) is open, so it needs a send button. */
  typed: boolean;
  /** Seconds left before the backend accepts another request (Retry-After). */
  waitSeconds: number;
  retryClock: string | null;
  onPick: (q: number, g: number, value: string) => void;
  onCity: (q: number, g: number, text: string) => void;
  onToggleCustom: (q: number) => void;
  onCustomText: (q: number, text: string) => void;
  onSubmit: () => void;
}

const noop = () => {};

/** Picks to show on a question that can no longer be answered. */
interface FrozenAnswer {
  picks: Record<number, PickValue> | undefined;
  custom: string | undefined;
}

function BilvalReply({
  response: r,
  quick,
  frozen,
  onFollowUp,
}: {
  response: AiSearchResponse;
  /** Present only on the latest reply while it can still be answered. */
  quick?: QuickAnswerProps | undefined;
  /** Earlier (or currently sent) question: show its chips disabled. */
  frozen?: FrozenAnswer | undefined;
  /** Latest reply only: send an optional next-step answer as a normal message. */
  onFollowUp?: ((answer: string) => void) | undefined;
}) {
  // Opt-in map of exactly the cards shown in this reply; loads only when opened.
  const [showMap, setShowMap] = useState(false);
  // Limitations show whenever supplied (also during a question); car cards
  // wait until `questions` is empty.
  const results = visibleResults(r);
  const showCandidates = results.candidates.length > 0;
  const showLimitations = results.limitations.length > 0;
  // Verified matches and unchecked candidates together: shown as two groups.
  const mixed = results.matches.length > 0 && showCandidates;
  // Exactly the cards rendered — every count is derived from these.
  const shownCards = results.matches.length ? results.matches : results.candidates;
  const shownCount = results.matches.length + results.candidates.length;
  // Neutral heading: suitability is only ever stated by the backend's own text.
  const heading = "Förslag från Revora";
  const nextStep = !r.questions.length ? r.nextStep : undefined;

  const multiple = r.questions.length > 1;

  return (
    <div className="space-y-5">
      {r.message || r.summary?.length || r.questions.length || showLimitations ? (
        <div className="flex items-start gap-2.5 sm:gap-3">
          <BilvalAvatar />
          <div className="min-w-0 flex-1 space-y-3">
            <span className="sr-only">Revora: </span>
            {r.message ? (
              <div className={`${BUBBLE} rounded-tl-md`}>
                <p>{r.message}</p>
              </div>
            ) : null}
            {/* The backend's own summary before asking for approval; shown as sent. */}
            {r.summary?.length ? (
              <div className={`${BUBBLE} ${!r.message ? "rounded-tl-md" : ""}`}>
                {r.summary.length === 1 ? (
                  <p className="whitespace-pre-line">{r.summary[0]}</p>
                ) : (
                  <ul className="list-disc space-y-1 pl-5">
                    {r.summary.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {/* Shown before any question, so the visitor reads it before answering. */}
            {showLimitations ? <Limitations items={results.limitations} /> : null}
            {r.questions.length ? (
              // Every question the backend sends is shown, in order. A single
              // question is not presented as a numbered list.
              <QuestionList
                multiple={multiple}
                className="space-y-4"
                aria-label={multiple ? "Frågor från Revora" : "Fråga från Revora"}
              >
                {r.questions.map((q, i) => {
                  const detail = r.questionDetails?.[i] ?? null;
                  return (
                    <QuestionItem key={i} multiple={multiple} className="space-y-2.5">
                      <div
                        className={`${BUBBLE} flex gap-2.5 ${!r.message && !r.summary?.length && i === 0 ? "rounded-tl-md" : ""}`}
                      >
                        {multiple ? (
                          <span className="tabular mt-[0.2rem] grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.7rem] font-bold text-primary-foreground">
                            {i + 1}
                          </span>
                        ) : null}
                        <span className="font-medium">{q}</span>
                      </div>
                      {/* Only the backend's current (first) question can be answered with chips. */}
                      {quick && detail && i === 0 ? (
                        <>
                          <QuestionSuggestions
                            index={i}
                            multiple={multiple}
                            detail={detail}
                            picks={quick.picks[i]}
                            custom={quick.customs[i]}
                            disabled={quick.waitSeconds > 0}
                            onPick={quick.onPick}
                            onCity={quick.onCity}
                            onToggleCustom={quick.onToggleCustom}
                            onCustomText={quick.onCustomText}
                            onEnter={quick.onSubmit}
                          />
                          {/* Single-choice options send on click; a button is only needed
                              to finish a multi-part answer or a typed one. */}
                          {quick.multi || quick.typed ? (
                            <div className="flex flex-wrap items-center gap-3 pt-1">
                              <Button
                                type="button"
                                onClick={quick.onSubmit}
                                disabled={!quick.canSubmit}
                                className="h-10 rounded-full px-5 font-semibold border border-transparent hover:bg-primary/85 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
                              >
                                {quick.multi ? (
                                  <>
                                    <Check aria-hidden /> Klart
                                  </>
                                ) : (
                                  <>
                                    <SendHorizontal aria-hidden /> Skicka svar
                                  </>
                                )}
                              </Button>
                              <span className="text-xs text-muted-foreground" aria-live="polite">
                                {quick.waitSeconds > 0
                                  ? quick.retryClock
                                    ? `Du kan skicka kl. ${quick.retryClock}.`
                                    : "Vänta ett ögonblick…"
                                  : quick.answeredCount === 0
                                    ? "Välj ett eller flera svar."
                                    : quick.multi
                                      ? "Tryck Klart när du har valt."
                                      : "Tryck Enter eller Skicka svar."}
                              </span>
                            </div>
                          ) : quick.waitSeconds > 0 && quick.retryClock ? (
                            <p className="text-xs text-muted-foreground" aria-live="polite">
                              Du kan svara kl. {quick.retryClock}.
                            </p>
                          ) : null}
                        </>
                      ) : !quick && frozen && detail && i === 0 ? (
                        // Already answered (or awaiting a reply): chips stay visible but disabled.
                        <QuestionSuggestions
                          index={i}
                          multiple={multiple}
                          detail={detail}
                          picks={frozen.picks}
                          custom={frozen.custom}
                          disabled
                          onPick={noop}
                          onCity={noop}
                          onToggleCustom={noop}
                          onCustomText={noop}
                        />
                      ) : null}
                    </QuestionItem>
                  );
                })}
              </QuestionList>
            ) : null}
          </div>
        </div>
      ) : null}

      {shownCount || results.withheld ? (
        <section className="space-y-4 sm:pl-11" aria-label={heading}>
          {/* The backend's introduction (`message`) and the shared limitations sit above, in the reply. */}
          <div>
            <h2 className="font-display text-3xl text-foreground">{heading}</h2>
            {shownCount ? (
              <p className="mt-1 text-sm text-muted-foreground">
                {/* Counts come from the cards rendered below, never from the reply text. */}
                <span className="tabular font-medium text-foreground">
                  {mixed
                    ? mixedCount(results.matches.length, results.candidates.length)
                    : shortlistCount(shownCount, showCandidates)}
                </span>
                {r.sorting ? ` · ${r.sorting.text}` : null}
              </p>
            ) : null}
            {showCandidates && !mixed ? (
              <p className="mt-1 text-sm text-muted-foreground">{CANDIDATE_CAVEAT}</p>
            ) : null}
            {results.withheld ? (
              <p className="mt-1 text-sm text-muted-foreground">{withheldNote(results.withheld)}</p>
            ) : null}
            {shownCount ? (
              <button
                type="button"
                className={`${LINK_BUTTON} mt-3`}
                aria-expanded={showMap}
                onClick={() => setShowMap((v) => !v)}
              >
                <MapIcon className="size-4" aria-hidden />
                {showMap ? "Dölj kartan" : "Visa på karta"}
              </button>
            ) : null}
          </div>
          {showMap && shownCount ? (
            <ShortlistMap listings={[...results.matches, ...results.candidates].map((m) => m.listing)} />
          ) : null}
          {mixed ? (
            <>
              <ResultGroup
                title={matchesHeading(results.matches.length)}
                description="Uppfyller alla krav som Revora kan kontrollera i annonsuppgifterna."
                cards={results.matches}
                candidate={false}
                requirements={r.profile.requirements}
              />
              <ResultGroup
                title={candidatesHeading(results.candidates.length)}
                description={CANDIDATE_CAVEAT}
                cards={results.candidates}
                candidate
                requirements={r.profile.requirements}
              />
            </>
          ) : shownCount ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {shownCards.map((m) => (
                <RecommendationCard
                  key={m.listing.id}
                  match={m}
                  candidate={showCandidates}
                  requirements={r.profile.requirements}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* The backend's optional suggestion; nothing is sent until the visitor writes. */}
      {nextStep ? (
        <div className="flex items-start gap-2.5 sm:gap-3">
          <BilvalAvatar />
          <div className={`${BUBBLE} rounded-tl-md`}>
            <span className="sr-only">Förslag på nästa steg: </span>
            <p>{nextStep}</p>
          </div>
        </div>
      ) : null}

      {r.checklist ? <ChecklistPanel checklist={r.checklist} /> : null}
      {r.workshops ? <WorkshopsPanel workshops={r.workshops} /> : null}
      {r.followUp && onFollowUp && !r.questions.length ? (
        <FollowUpOffer followUp={r.followUp} onPick={onFollowUp} />
      ) : null}

      {/* Only a reply that searched the inventory may say so; greetings, questions and next steps did not. */}
      {r.inventory && SEARCHED_STATUSES.has(r.status) ? (
        <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground sm:pl-11">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{`Sökte bland ${formatNumber(r.inventory.totalScanned)} bilar.`}</span>
        </p>
      ) : null}
    </div>
  );
}

/* ---------- Optional "Nästa steg inför köpet" ---------- */

const PANEL = "rounded-2xl border border-border bg-field p-4 shadow-card sm:p-5";

/** The offer after a shortlist. Optional: ignoring it keeps the conversation as it was. */
function FollowUpOffer({
  followUp,
  onPick,
}: {
  followUp: NonNullable<AiSearchResponse["followUp"]>;
  onPick: (answer: string) => void;
}) {
  return (
    <section aria-label="Nästa steg inför köpet" className="sm:pl-11">
      <p className="text-sm font-semibold text-foreground">Nästa steg inför köpet</p>
      <p className="mt-1 text-sm text-muted-foreground">{followUp.text}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {followUp.options.map((o) => (
          <button key={o.label} type="button" className={CHIP_OFF} onClick={() => onPick(o.answer)}>
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}

function ChecklistPanel({ checklist }: { checklist: NonNullable<AiSearchResponse["checklist"]> }) {
  const car = `${checklist.car.make} ${checklist.car.model}${checklist.car.year ? ` (${checklist.car.year})` : ""}`;
  return (
    <section aria-label={`Checklista inför visningen av ${car}`} className={`${PANEL} sm:ml-11`}>
      <h3 className="flex items-center gap-2 font-semibold text-foreground">
        <ClipboardCheck className="size-4 text-primary" aria-hidden />
        Checklista inför visningen
      </h3>
      <p className="mt-0.5 text-sm text-muted-foreground">{car}</p>
      {checklist.sections.map((s) => {
        const modelSpecific = s.title === "Modellspecifikt";
        return (
          <div
            key={s.title}
            className={`mt-4 ${modelSpecific ? "border-t border-border pt-3" : ""}`}
          >
            <h4 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              {s.title}
            </h4>
            <ul className="mt-1.5 space-y-1.5 text-sm text-foreground">
              {s.items.map((item) => (
                <li key={item} className="flex gap-2">
                  <Check className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <p className="mt-4 flex gap-2 rounded-xl bg-secondary px-3 py-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {checklist.note}
      </p>
    </section>
  );
}

const LINK_BUTTON =
  "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-chip-border bg-chip px-3.5 py-1 text-sm text-foreground shadow-chip hover:border-primary hover:bg-chip-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Only the cars in this reply; cars without a known dealer location are counted, not placed. */
function ShortlistMap({ listings }: { listings: AiMatch["listing"][] }) {
  const { places, missing } = dealerPlaces(listings);
  return (
    <MapPanel
      label="Karta över förslagen"
      places={places}
      missing={missing}
      emptyText="Ingen av de föreslagna bilarna har en känd plats ännu, så kartan har inget att visa."
    />
  );
}

function WorkshopsPanel({ workshops }: { workshops: NonNullable<AiSearchResponse["workshops"]> }) {
  const [showMap, setShowMap] = useState(false);
  const mapped = workshopPlaces(
    workshops.results.flatMap((w) =>
      w.lat !== undefined && w.lon !== undefined
        ? [{ name: w.name, address: w.address, distanceText: w.distanceText, bookingUrl: w.bookingUrl, lat: w.lat, lon: w.lon }]
        : [],
    ),
  );
  return (
    <section aria-label="Närmaste verkstäder i vårt urval" className={`${PANEL} sm:ml-11`}>
      <h3 className="flex items-center gap-2 font-semibold text-foreground">
        <Wrench className="size-4 text-primary" aria-hidden />
        Närmaste verkstäder i vårt urval
      </h3>
      {workshops.origin ? (
        <p className="mt-0.5 text-sm text-muted-foreground">
          Räknat från {workshops.origin.label}
          {workshops.origin.kind === "prefix" ? (
            <span className="ml-2 inline-flex rounded-full border border-warning bg-warning/15 px-2 py-0.5 text-xs font-semibold text-foreground">
              Större postnummerområde
            </span>
          ) : null}
        </p>
      ) : null}
      {workshops.results.length ? (
        <ol className="mt-3 space-y-3">
          {workshops.results.map((w) => (
            <li key={w.sourceUrl} className="rounded-xl bg-secondary px-3.5 py-3 text-sm">
              <p className="font-semibold text-foreground">{w.name}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-muted-foreground">
                <MapPin className="size-3.5 shrink-0" aria-hidden />
                {w.address} · {w.distanceText}
              </p>
              <p className="mt-1.5 text-foreground">{w.inspectionNote}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <a
                  className={LINK_BUTTON}
                  href={w.bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <CalendarDays className="size-3.5" aria-hidden /> Boka tid hos verkstaden
                </a>
                {w.telephone ? (
                  <a className={LINK_BUTTON} href={`tel:${w.telephone.replace(/[^\d+]/g, "")}`}>
                    <Phone className="size-3.5" aria-hidden /> {w.telephone}
                  </a>
                ) : null}
                <a
                  className={LINK_BUTTON}
                  href={w.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="size-3.5" aria-hidden /> Verkstadens sida
                </a>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="mt-3">
          <a
            className={LINK_BUTTON}
            href={workshops.finderUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink className="size-3.5" aria-hidden /> Mekonomens verkstadssökare
          </a>
        </div>
      )}
      {mapped.length ? (
        <div className="mt-3 space-y-3">
          <button type="button" className={LINK_BUTTON} aria-expanded={showMap} onClick={() => setShowMap((v) => !v)}>
            <MapIcon className="size-4" aria-hidden />
            {showMap ? "Dölj kartan" : "Visa på karta"}
          </button>
          {showMap ? (
            <MapPanel label="Karta över verkstäderna" places={mapped} emptyText="Inga verkstäder att visa." />
          ) : null}
        </div>
      ) : null}
      <div className="mt-3 space-y-1 text-xs text-muted-foreground">
        {workshops.results.length ? <p>{workshops.distanceNote}</p> : null}
        <p>{workshops.bookingNote}</p>
        <p>{workshops.directoryNote}</p>
        {workshops.attribution ? <p>{workshops.attribution}</p> : null}
      </div>
    </section>
  );
}

/** The backend's limitations, always expanded so they are read before answering. */
function Limitations({ items }: { items: string[] }) {
  return (
    <section
      aria-label="Det här kan Revora inte kontrollera"
      className="rounded-xl border border-warning bg-warning/15 px-3.5 py-2.5 text-sm text-foreground"
    >
      <p className="flex items-center gap-2 font-semibold">
        <Info className="size-4 shrink-0" aria-hidden />
        Det här kan Revora inte kontrollera
      </p>
      {items.length === 1 ? (
        <p className="mt-1 pl-6 leading-relaxed">{items[0]}</p>
      ) : (
        <ul className="mt-1 list-disc space-y-0.5 pl-10 leading-relaxed">
          {items.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Reply statuses that come from an actual inventory search. */
const SEARCHED_STATUSES = new Set<string>(["matches", "needs_verification", "no_matches"]);

const CANDIDATE_CAVEAT =
  "Revora har inte kunnat kontrollera alla dina krav och har inte bekräftat att bilarna finns kvar hos handlaren.";

/** One group in a mixed reply: verified matches or unchecked candidates. */
function ResultGroup({
  title,
  description,
  cards,
  candidate,
  requirements,
}: {
  title: string;
  description: string;
  cards: AiMatch[];
  candidate: boolean;
  requirements: AiRequirement[];
}) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex items-start gap-2 border-b border-border pb-2">
        <span
          className={`mt-1.5 size-2.5 shrink-0 rounded-full ${candidate ? "bg-warning" : "bg-primary"}`}
          aria-hidden
        />
        <div>
          <h3 className="tabular font-semibold text-foreground">{title}</h3>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {cards.map((m) => (
          <RecommendationCard
            key={m.listing.id}
            match={m}
            candidate={candidate}
            requirements={requirements}
            headingLevel={4}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * "Fördelar för dig", "Att tänka på" and "Behöver kontrolleras", exactly as the backend sent them.
 * An empty section is left out; missing information never appears as a trade-off.
 */
function CarInsights({ insights }: { insights: NonNullable<AiMatch["insights"]> }) {
  const sections = [
    { key: "pros", title: "Fördelar för dig", items: insights.pros, marker: "text-primary" },
    { key: "considerations", title: "Att tänka på", items: insights.considerations, marker: "text-foreground" },
    { key: "checks", title: "Behöver kontrolleras", items: insights.checks, marker: "text-warning" },
  ].filter((s) => s.items.length);
  if (!sections.length) return null;
  return (
    <div className="mt-3 space-y-2.5 text-sm">
      {sections.map((s) => (
        <section key={s.key} aria-label={s.title}>
          <p className="font-semibold text-foreground">{s.title}</p>
          <ul className="mt-1 space-y-0.5">
            {s.items.map((item, i) => (
              <li key={i} className="flex gap-2 text-muted-foreground">
                <span className={`mt-[0.45rem] size-1.5 shrink-0 rounded-full bg-current ${s.marker}`} aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function RecommendationCard({
  match,
  candidate,
  requirements,
  headingLevel = 3,
}: {
  match: AiMatch;
  /** From the backend's `candidates` list (unchecked), not `matches`. */
  candidate: boolean;
  requirements: AiRequirement[];
  /** 4 when the card sits inside a group heading (mixed replies). */
  headingLevel?: 3 | 4;
}) {
  const Heading = headingLevel === 4 ? "h4" : "h3";
  const car = match.listing;
  const spaceItems = unverifiedSpaceItems(match, requirements);
  // One badge per card; the space badge summarises those items, any other
  // unverified requirement stays visible under "Att tänka på".
  const badge = cardBadge(match, candidate, spaceItems);
  // Supporting entries (e.g. the demo-car note) live in the details preview.
  const { important } = splitCompromises(match, spaceItems);

  // Detail preview: hovering opens it for a look; "Visa detaljer" pins it open
  // (a bottom sheet on phones). Only one car's details are open at a time.
  const id = useId();
  const isMobile = useIsMobile();
  const preview = useCarPreview();
  const open = preview?.id === id;
  const pinned = open && preview?.pinned === true;
  const timer = useRef<number | undefined>(undefined);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The photo has its own image preview; while the pointer is on it, "Visa detaljer" stays closed.
  const onPhoto = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (pinned && !isMobile) requestAnimationFrame(() => closeRef.current?.focus());
  }, [pinned, isMobile]);

  function keepOpen() {
    window.clearTimeout(timer.current);
  }
  function hoverOpen(e: React.PointerEvent) {
    if (e.pointerType !== "mouse" || isMobile) return;
    keepOpen();
    if (open) return;
    timer.current = window.setTimeout(() => {
      if (!carPreview?.pinned && !onPhoto.current) setCarPreview({ id, pinned: false });
    }, 350);
  }
  function hoverClose(e: React.PointerEvent) {
    onPhoto.current = false;
    if (e.pointerType !== "mouse") return;
    keepOpen();
    timer.current = window.setTimeout(() => {
      if (carPreview?.id === id && !carPreview?.pinned) setCarPreview(null);
    }, 200);
  }
  /** `returnFocus`: closed with Escape or the close button, so go back to "Visa detaljer". */
  function closePreview(returnFocus = false) {
    keepOpen();
    if (carPreview?.id !== id) return;
    const wasPinned = carPreview.pinned;
    setCarPreview(null);
    if (returnFocus && wasPinned) requestAnimationFrame(() => triggerRef.current?.focus());
  }
  function toggleDetails(e: React.MouseEvent) {
    // We decide open/closed ourselves; stop the trigger's own toggle.
    e.preventDefault();
    keepOpen();
    if (pinned) closePreview();
    else setCarPreview({ id, pinned: true });
  }

  return (
    <>
    <Popover open={open && !isMobile} onOpenChange={(next) => (next ? undefined : closePreview())}>
    <PopoverAnchor asChild>
    <article
      onPointerEnter={hoverOpen}
      onPointerLeave={hoverClose}
      onPointerOver={(e) => {
        const photo = !!(e.target as HTMLElement).closest?.("[data-car-photo]");
        if (photo === onPhoto.current) return;
        onPhoto.current = photo;
        if (photo) {
          keepOpen();
          if (open && !pinned) closePreview();
        } else hoverOpen(e);
      }}
      className={`flex flex-col rounded-2xl border border-border border-t-4 bg-field p-4 shadow-card sm:p-5 ${
        badge.tone === "warning"
          ? "border-t-warning"
          : badge.tone === "primary"
            ? "border-t-primary"
            : "border-t-input"
      }`}
    >
      <p className="mb-3">
        <span
          className={
            badge.tone === "warning"
              ? "inline-flex items-center gap-1 rounded-full border border-warning bg-warning/15 px-2.5 py-0.5 text-xs font-semibold text-foreground"
              : badge.tone === "primary"
                ? "inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground"
                : "inline-flex items-center gap-1 rounded-full border border-border bg-secondary px-2.5 py-0.5 text-xs font-semibold text-foreground"
          }
        >
          {badge.tone === "primary" ? <Check className="size-3" aria-hidden /> : null}
          {badge.label}
        </span>
        {badge.hidden ? <span className="sr-only">, {badge.hidden}</span> : null}
      </p>

      <CarPhotoGallery
        urls={car.image_urls}
        alt={`${car.make} ${car.model}`}
        className="mb-3 aspect-[4/3] w-full rounded-xl"
      />

      <Heading className="text-foreground">
        <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {car.make}
        </span>
        <span className="font-display text-3xl leading-tight">{car.model}</span>
        {car.variant ? (
          <span className="ml-2 text-base text-muted-foreground">{car.variant}</span>
        ) : null}
      </Heading>

      <div className="mt-1">
        <CarPrice car={car} srLabel="Pris: " className="tabular text-2xl font-semibold text-foreground" />
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-secondary px-3 py-2.5 text-sm">
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Gauge className="size-3.5" aria-hidden /> Miltal
          </dt>
          <dd className="tabular font-medium text-foreground">
            {formatMileageMil(car.mileage_km)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <CalendarDays className="size-3.5" aria-hidden /> Årsmodell
          </dt>
          <dd className="tabular font-medium text-foreground">{car.year ?? "Okänd"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Store className="size-3.5" aria-hidden /> Handlare
          </dt>
          <dd className="break-words font-medium text-foreground">
            {car.dealer_name ?? "Okänd handlare"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="size-3.5" aria-hidden /> Ort
          </dt>
          <dd className="truncate font-medium text-foreground">{car.location ?? "Okänd ort"}</dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="flex items-center gap-1 text-xs text-muted-foreground">
            <Cog className="size-3.5" aria-hidden /> Drivning
          </dt>
          <dd className="font-medium text-foreground">{listingDrivetrainLabel(car.drivetrain)}</dd>
        </div>
      </dl>

      {/* The backend's own factual explanation, as sent. */}
      {match.explanation ? (
        <p className="mt-4 text-sm leading-relaxed text-foreground">{match.explanation}</p>
      ) : null}

      {match.insights ? (
        <CarInsights insights={match.insights} />
      ) : important.length ? (
        <div className="mt-3 text-sm">
          <p className="font-semibold text-foreground">Att tänka på</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
            {important.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 text-sm">
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            onClick={toggleDetails}
            aria-haspopup="dialog"
            aria-expanded={pinned}
            className="inline-flex items-center gap-1 rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Visa detaljer
            <ChevronRight className="size-4" aria-hidden />
            <span className="sr-only">
              {" "}
              om {car.make} {car.model}
            </span>
          </button>
        </PopoverTrigger>
        <CompareButton
          listing={car}
          origin="ai"
          ai={{ explanation: match.explanation, compromises: match.compromises, unverifiedRequirements: match.unverifiedRequirements, insights: match.insights }}
        />
        <ListingLink car={car} />
      </div>
    </article>
    </PopoverAnchor>
    <PopoverContent
      side="right"
      align="center"
      sideOffset={10}
      collisionPadding={12}
      aria-label={`Detaljer om ${car.make} ${car.model}`}
      // Hover opens it without taking focus; "Visa detaljer" moves focus inside.
      onOpenAutoFocus={(e) => e.preventDefault()}
      // Focus is handed back in closePreview, only when closed from the keyboard or ✕.
      onCloseAutoFocus={(e) => e.preventDefault()}
      onEscapeKeyDown={(e) => {
        e.preventDefault();
        closePreview(true);
      }}
      onPointerEnter={keepOpen}
      onPointerLeave={hoverClose}
      className="surface-light flex max-h-[min(36rem,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border-border p-0 shadow-card-hover"
    >
      <div className="overflow-y-auto overscroll-contain p-4">
        <CarDetails
          match={match}
          candidate={candidate}
          badge={badge}
          closeRef={closeRef}
          onClose={() => closePreview(true)}
        />
      </div>
    </PopoverContent>
    </Popover>

    {isMobile ? (
      <Drawer
        open={pinned}
        onOpenChange={(next) => (next ? undefined : closePreview())}
        shouldScaleBackground={false}
      >
        <DrawerContent className="surface-light max-h-[88dvh] border-border bg-card">
          <DrawerTitle className="sr-only">
            Detaljer om {car.make} {car.model}
          </DrawerTitle>
          <DrawerDescription className="sr-only">
            Bilens uppgifter, vad som stämmer och vad Revora inte har kunnat kontrollera.
          </DrawerDescription>
          <div className="overflow-y-auto overscroll-contain px-4 pb-6 pt-3">
            <CarDetails
              match={match}
              candidate={candidate}
              badge={badge}
              onClose={() => closePreview(true)}
            />
          </div>
        </DrawerContent>
      </Drawer>
    ) : null}
    </>
  );
}

/* ---------- Car detail preview (one open at a time) ---------- */

type CarPreviewState = { id: string; pinned: boolean } | null;
let carPreview: CarPreviewState = null;
const carPreviewListeners = new Set<() => void>();
function setCarPreview(next: CarPreviewState) {
  carPreview = next;
  carPreviewListeners.forEach((l) => l());
}
function useCarPreview(): CarPreviewState {
  return useSyncExternalStore(
    (l) => {
      carPreviewListeners.add(l);
      return () => carPreviewListeners.delete(l);
    },
    () => carPreview,
    () => null,
  );
}

/**
 * Everything about one recommended car: listing facts and the backend's own
 * explanation, compromises and unchecked requirements, shown as sent. Missing
 * listing facts read "Uppgift saknas"; nothing is filled in by the page.
 */
function CarDetails({
  match,
  candidate,
  badge,
  closeRef,
  onClose,
}: {
  match: AiMatch;
  candidate: boolean;
  badge: { label: string; hidden: string | null };
  closeRef?: React.Ref<HTMLButtonElement>;
  onClose: () => void;
}) {
  const car = match.listing;
  const unchecked = match.unverifiedRequirements.filter((u) => !match.compromises.includes(u));
  // The price cell spans both columns when it carries a fee breakdown or a VAT note.
  const priceWide = priceView(car).kind !== "plain";
  const specs: [string, React.ReactNode][] = [
    ["Pris", <CarPrice key="pris" car={car} noteClassName="text-xs font-normal text-muted-foreground" />],
    ["Årsmodell", car.year ?? "Uppgift saknas"],
    ["Miltal", formatMileageMil(car.mileage_km)],
    ["Bränsle", car.fuel_type ? fuelLabel(car.fuel_type) : "Uppgift saknas"],
    ["Växellåda", car.transmission ? transmissionLabel(car.transmission) : "Uppgift saknas"],
    ["Kaross", bodyLabel(car.body_type) || "Uppgift saknas"],
    ["Drivning", listingDrivetrainLabel(car.drivetrain)],
    ["Handlare", car.dealer_name ?? "Uppgift saknas"],
    ["Ort", car.location ?? "Uppgift saknas"],
  ];
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {car.make}
          </p>
          <p className="font-display text-2xl leading-tight text-foreground">
            {car.model}
            {car.variant ? (
              <span className="ml-1.5 font-sans text-sm text-muted-foreground">{car.variant}</span>
            ) : null}
          </p>
          <p className="mt-1 text-xs font-medium text-muted-foreground">
            {badge.label}
            {badge.hidden ? <> · {badge.hidden}</> : null}
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Stäng detaljer"
          className="-mr-1 -mt-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {candidate ? (
        <p className="mt-3 rounded-lg border border-warning/60 bg-warning/10 px-3 py-2 text-sm text-foreground">
          <span className="font-semibold">Preliminärt alternativ</span> – Revora har inte kunnat
          kontrollera alla dina krav för den här bilen och har inte bekräftat att den finns kvar hos
          handlaren.
        </p>
      ) : null}

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg bg-secondary px-3 py-2.5 text-sm">
        {specs.map(([k, v]) => (
          <div key={k} className={k === "Pris" && priceWide ? "col-span-2 min-w-0" : "min-w-0"}>
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="tabular break-words font-medium leading-snug text-foreground">{v}</dd>
          </div>
        ))}
      </dl>

      {/* Everything below is the backend's own text, shown as sent. */}
      {match.explanation ? (
        <div className="mt-3 text-sm">
          <p className="font-semibold text-foreground">Det här stämmer</p>
          <p className="mt-0.5 leading-relaxed text-foreground">{match.explanation}</p>
        </div>
      ) : null}
      {/* Insights already hold the compromises and unchecked requirements, worded per car. */}
      {match.insights ? (
        <CarInsights insights={match.insights} />
      ) : (
        <>
          {match.compromises.length ? (
            <div className="mt-3 text-sm">
              <p className="font-semibold text-foreground">Att tänka på</p>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {match.compromises.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {unchecked.length ? (
            <div className="mt-3 text-sm">
              <p className="font-semibold text-foreground">Inte kontrollerat</p>
              <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
                {unchecked.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}

      <ListingLink car={car} className="mt-3" />

      {/* Real dealer listings: never call them fictional. */}
      <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
        Pris och tillgänglighet måste bekräftas med handlaren.
      </p>
    </>
  );
}

function TurnError({
  failed,
  remaining,
  deadline,
  onRestart,
}: {
  failed: { text: string; error: AiSearchError };
  /** Seconds left of the backend's Retry-After wait. */
  remaining: number;
  /** When sending is allowed again (ms epoch). */
  deadline: number | null;
  onRestart: () => void;
}) {
  const { error } = failed;
  // Temporary waits (request limit, busy service): a calm, compact notice.
  const limited = error.kind === "rate_limited" || error.kind === "busy";
  const title =
    error.kind === "connection"
      ? "Ingen kontakt med AI-sökningen"
      : error.kind === "timeout"
        ? "Inget svar i tid"
        : error.kind === "rate_limited"
          ? "Tillfällig gräns för förfrågningar"
          : error.kind === "busy"
            ? "AI-sökningen är upptagen"
            : error.kind === "unavailable" || error.kind === "ai_unavailable"
              ? "Tillfälligt otillgängligt"
              : error.needsRestart
                ? "Samtalet kan inte fortsätta"
                : "Meddelandet kunde inte skickas";
  const canResend =
    !error.needsRestart && error.kind !== "origin_denied" && error.kind !== "invalid_request";
  const d = error.diagnostics;

  return (
    <div
      role="alert"
      className={`animate-msg-in motion-reduce:animate-none flex gap-2.5 rounded-xl border px-3.5 py-3 text-sm sm:ml-11 ${
        limited ? "border-border bg-secondary" : "border-destructive/40 bg-destructive/5"
      }`}
    >
      {limited ? (
        <Clock className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      ) : (
        <Info className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className={limited ? "font-semibold text-foreground" : "font-semibold text-destructive"}>
          {title}
        </p>
        <p className="text-foreground">{error.message}</p>
        {limited ? (
          remaining > 0 && deadline && error.retryAfterSeconds ? (
            <p className="text-foreground">
              <span className="font-semibold">
                Du kan försöka igen kl. {formatRetryClock(deadline)}.
              </span>{" "}
              <span className="text-muted-foreground">{formatRemaining(remaining)}</span>
            </p>
          ) : (
            <p className="text-foreground">
              {error.retryAfterSeconds
                ? "Du kan skicka igen nu."
                : "Vänta en stund och försök sedan igen."}
            </p>
          )
        ) : null}
        {canResend ? (
          <p className="text-muted-foreground">
            Ditt meddelande finns kvar – skicka igen med knappen nedan.
          </p>
        ) : null}
        {d ? (
          <details className="pt-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Tekniska detaljer
            </summary>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
              <dt>Adress</dt>
              <dd className="break-all">
                {d.method} {d.url}
              </dd>
              <dt>Tid</dt>
              <dd>{(d.durationMs / 1000).toFixed(1)} s</dd>
              <dt>Status</dt>
              <dd>{d.status ?? "Inget svar från tjänsten"}</dd>
              <dt>Avbruten</dt>
              <dd>{d.cancelledBy === "timeout" ? "Ja, tidsgränsen nåddes" : "Nej"}</dd>
              {d.browserError ? (
                <>
                  <dt>Webbläsarfel</dt>
                  <dd className="break-all">{d.browserError}</dd>
                </>
              ) : null}
            </dl>
          </details>
        ) : null}
        {/* Retrying uses the main send button only; a dead conversation needs a fresh start. */}
        {error.needsRestart ? (
          <Button size="sm" className="mt-2" onClick={onRestart}>
            <RotateCcw /> Börja en ny sökning
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- Chips + "Det här har jag förstått" ---------- */

function ProfileSummary({ response }: { response: AiSearchResponse | undefined }) {
  const reqs = separateFacts(response?.profile.requirements ?? []).filter((r) =>
    requirementChip(r),
  );
  const essential = reqs.filter((r) => r.priority === "essential");
  const preference = reqs.filter((r) => r.priority !== "essential");
  const answered = response?.profile.answered ?? [];
  const facts = visibleFacts(response?.profile.facts);

  // Nothing confirmed yet: no empty placeholder panel.
  if (!response || (!reqs.length && !facts.length)) return null;

  return (
    <div className="surface-light surface-panel rounded-2xl px-4 py-3 sm:px-5">
      <ul className="flex flex-wrap gap-1.5" aria-label="Det du har berättat">
        {essential.map((r, i) => (
          <li
            key={`e-${r.field}-${i}`}
            className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground"
          >
            <span className="sr-only">Krav: </span>
            {requirementChip(r)}
          </li>
        ))}
        {facts.map((f) => (
          <li
            key={`f-${f.field}`}
            className="rounded-full border border-primary/40 bg-background px-3 py-1 text-xs font-medium text-foreground"
          >
            <span className="sr-only">{factLabel(f.field)}: </span>
            {factChip(f)}
          </li>
        ))}
        {preference.map((r, i) => (
          <li
            key={`p-${r.field}-${i}`}
            className="rounded-full border border-border bg-chip px-3 py-1 text-xs font-medium text-foreground"
          >
            <span className="sr-only">Önskemål: </span>
            {requirementChip(r)}
          </li>
        ))}
      </ul>

      <details className="group mt-2 text-sm">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          Det här har jag förstått
          <ChevronDown
            className="size-4 transition-transform motion-reduce:transition-none group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <div className="mt-3 grid gap-4 pb-1 sm:grid-cols-2 lg:grid-cols-4">
          <ProfileGroup title="Krav" items={essential} empty="Inga krav ännu." />
          <ProfileGroup title="Önskemål" items={preference} empty="Inga önskemål ännu." />
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Om din vardag
            </h3>
            {facts.length ? (
              <ul className="space-y-1">
                {facts.map((f) => (
                  <li key={f.field} className="text-foreground">
                    <span className="text-muted-foreground">{factLabel(f.field)}: </span>
                    {factChip(f)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">Inget ännu.</p>
            )}
          </div>
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Besvarade frågor
            </h3>
            {answered.length ? (
              <p className="text-foreground">
                {answered.map((a) => ANSWERED_LABELS[a] ?? a).join(", ")}
              </p>
            ) : (
              <p className="text-muted-foreground">Inga ännu.</p>
            )}
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Stämmer något inte? Skriv det i chatten, till exempel ”budgeten är 200 000 kr”.
        </p>
      </details>
    </div>
  );
}

function ProfileGroup({
  title,
  items,
  empty,
}: {
  title: string;
  items: AiRequirement[];
  empty: string;
}) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {title}
      </h3>
      {items.length ? (
        <ul className="space-y-1">
          {items.map((r, i) => (
            <li key={`${r.field}-${i}`} className="text-foreground">
              <span className="text-muted-foreground">{requirementLabel(r.field)}: </span>
              {requirementDetail(r)}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}
