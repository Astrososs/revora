import type { AiQuestionDetail } from "./ai-search";

/**
 * One group's pick: a single value, or several for a group the backend marks
 * `multiple`. Only explicit picks (or typed city text) live here.
 */
export type PickValue = string | string[];
/** Selected values per question index → group index. */
export type Picks = Record<number, Record<number, PickValue>>;
/** Visitor edits to a prepared answer, per question index. */
export type Edits = Record<number, string>;

export function optionValue(o: { label: string; answer?: string | undefined }): string {
  return o.answer ?? o.label;
}

/** Preserve text deliberately left out of a one-click preset answer. */
export function retainUnsentDraft(draft: string, custom: string | undefined, sent: string): string {
  const extra = custom?.trim();
  if (!extra || extra === sent.trim() || draft.trim() === extra) return draft;
  return draft ? `${draft}\n${extra}` : extra;
}

/** A group's pick as a list (empty when nothing is picked). */
export function pickList(v: PickValue | undefined): string[] {
  if (v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).map((s) => s.trim()).filter(Boolean);
}

/**
 * Whether answering this question takes more than one click and so needs a
 * "Klart" button: several groups, or a group the backend marks `multiple`.
 * A single-choice question is answered by one click on an option.
 */
export function isMultiAnswer(detail: AiQuestionDetail | null | undefined): boolean {
  if (!detail) return false;
  return detail.groups.length > 1 || detail.groups.some((g) => g.multiple);
}

/** Answer text built from the visitor's picks for one question (groups in order). */
export function composeAnswer(
  detail: AiQuestionDetail | null,
  picks: Record<number, PickValue> | undefined,
): string {
  if (!detail || !picks) return "";
  return detail.groups
    .map((_, g) => pickList(picks[g]).join(", "))
    .filter(Boolean)
    .join(", ");
}

/** Custom "Annat…" answers per question; a defined value means the custom field is open. */
export type Customs = Record<number, string | undefined>;

/** Prepared (editable) answer for each question; empty when nothing was picked or typed. */
export function preparedAnswers(
  details: (AiQuestionDetail | null)[],
  picks: Picks,
  edits: Edits,
  customs: Customs = {},
): string[] {
  return (details ?? []).map((d, i) => {
    if (edits[i] !== undefined) return edits[i].trim();
    if (customs[i] !== undefined) return customs[i].trim();
    return composeAnswer(d, picks[i]).trim();
  });
}

/**
 * Structured details the visitor can answer this turn: only the backend's
 * current (first) question. Answers to separate topics are never combined
 * into one message; the next question arrives with the next response.
 */
export function currentQuestionDetails(
  details: (AiQuestionDetail | null)[] | undefined,
): (AiQuestionDetail | null)[] {
  return (details ?? []).slice(0, 1);
}

/**
 * Build the message sent to the backend: the answer to the current question
 * plus anything the visitor typed. Unselected suggestions are never included.
 */
export function buildMessage(prepared: string[], freeText: string): string {
  const lines = prepared.map((a) => a.trim()).filter(Boolean);
  const extra = freeText.trim();
  if (extra) lines.push(extra);
  return lines.join("\n");
}

/**
 * Backend options that ask for results right away. When picked in a
 * multi-answer question, they are sent on their own: never combined with other
 * picks, a custom answer or typed text.
 */
const SUBMIT_ALONE_LABELS = new Set(["visa förslag nu"]);

export function isSubmitAlone(o: { label: string }): boolean {
  return SUBMIT_ALONE_LABELS.has(o.label.trim().toLowerCase());
}

/** All option values in this question that must be sent alone. */
export function submitAloneValues(detail: AiQuestionDetail | null | undefined): Set<string> {
  const out = new Set<string>();
  detail?.groups.forEach((g) =>
    g.options.forEach((o) => isSubmitAlone(o) && out.add(optionValue(o))),
  );
  return out;
}

/**
 * The value of a picked send-alone option (its `answer`, else its `label`),
 * or null. An edited prepared answer or an open "Annat…" answer wins over picks.
 */
export function pickedSubmitAlone(
  detail: AiQuestionDetail | null | undefined,
  picks: Record<number, PickValue> | undefined,
  edited = false,
  custom: string | undefined = undefined,
): string | null {
  if (!detail || !picks || edited || custom !== undefined) return null;
  const alone = submitAloneValues(detail);
  return (
    Object.values(picks)
      .flatMap(pickList)
      .find((v) => alone.has(v)) ?? null
  );
}

/**
 * Picks after the visitor clicks option `value` in group `g`. In a single-choice
 * group a click selects (or, clicking the selected option again, clears); in a
 * `multiple` group it toggles. A send-alone option clears every other pick for
 * the question; any other option clears a previously picked send-alone option.
 */
export function togglePick(
  detail: AiQuestionDetail | null | undefined,
  current: Record<number, PickValue> | undefined,
  g: number,
  value: string,
): Record<number, PickValue> {
  const alone = submitAloneValues(detail);
  const was = pickList(current?.[g]);
  if (alone.has(value)) return was.includes(value) ? {} : { [g]: value };
  const next = withoutAlone(current, alone);
  if (detail?.groups[g]?.multiple) {
    const list = pickList(next[g]);
    const toggled = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    if (toggled.length) next[g] = toggled;
    else delete next[g];
  } else if (was.includes(value)) {
    delete next[g];
  } else {
    next[g] = value;
  }
  return next;
}

/** Picks after typing a city in group `g`: replaces earlier typed text, keeps picked options. */
export function setCityPick(
  detail: AiQuestionDetail | null | undefined,
  current: Record<number, PickValue> | undefined,
  g: number,
  text: string,
): Record<number, PickValue> {
  const next = withoutAlone(current, submitAloneValues(detail));
  const group = detail?.groups[g];
  const optionValues = new Set(group?.options.map(optionValue) ?? []);
  const typed = text.trimStart() ? [text] : [];
  if (group?.multiple) {
    const list = [...pickList(next[g]).filter((v) => optionValues.has(v)), ...typed];
    if (list.length) next[g] = list;
    else delete next[g];
  } else if (typed.length) {
    next[g] = text;
  } else {
    delete next[g];
  }
  return next;
}

/** Same as before, kept for callers that set or clear one group's single value. */
export function applyPick(
  detail: AiQuestionDetail | null | undefined,
  current: Record<number, PickValue> | undefined,
  g: number,
  value: string | null,
): Record<number, PickValue> {
  const alone = submitAloneValues(detail);
  if (value !== null && value !== "" && alone.has(value)) return { [g]: value };
  const next = withoutAlone(current, alone);
  if (value === null || value === "") delete next[g];
  else next[g] = value;
  return next;
}

function withoutAlone(
  current: Record<number, PickValue> | undefined,
  alone: Set<string>,
): Record<number, PickValue> {
  const next: Record<number, PickValue> = {};
  for (const [k, v] of Object.entries(current ?? {})) {
    const kept = pickList(v).filter((x) => !alone.has(x));
    if (!kept.length) continue;
    next[Number(k)] = Array.isArray(v) ? kept : kept[0]!;
  }
  return next;
}

/**
 * Which suggested options a past answer used, so an earlier question can show
 * its chips as answered (and disabled). Only exact option values count — a
 * free-text answer that merely mentions an option is not treated as a pick.
 */
export function pickedFromAnswer(
  detail: AiQuestionDetail | null | undefined,
  answer: string,
): Record<number, PickValue> {
  if (!detail || !answer.trim()) return {};
  const lines = answer
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const parts = new Set([...lines, ...lines.flatMap((l) => l.split(/,\s*/).map((p) => p.trim()))]);
  const out: Record<number, PickValue> = {};
  detail.groups.forEach((g, gi) => {
    const hits = g.options.map(optionValue).filter((v) => parts.has(v));
    if (!hits.length) return;
    out[gi] = g.multiple ? hits : hits[0]!;
  });
  return out;
}
