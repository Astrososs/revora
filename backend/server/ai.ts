import type { Act, Patch } from "./understand";

export const liveAi = () => false;
export class ModelUnavailable extends Error {}

export interface PhraseInput { customer: string; draft: string; nextQuestion: string | null; act?: Act }

const numbers = (s: string) => new Set((s.replace(/(\d)[   ](?=\d{3}\b)/g, "$1").match(/\d+(?:[.,]\d+)?/g) ?? []));
const CLAIMS = /verifier|garanter|inspekter|kontrollera[dt]|besiktigad|boka[rtd]?(?!\p{L})|bokning|reserver|godkän|lova[rt]?(?!\p{L})/iu;
/** Saying the inventory was searched is only allowed when this turn actually searched it. */
const SEARCHED = /(?<!\p{L})(?:sökt|letat|hittat|hittade|gått igenom|kollat|tittat i|sökte|letade)(?!\p{L})|i lagret/iu;

/** Accept a rewrite only if it adds nothing: no new numbers, names, claims, questions, links or formatting. */
export function validatePhrase(draft: string, candidate: unknown, knownNames: string[] = [], searched = false): string | null {
  if (typeof candidate !== "string" || /[\r\n]/.test(candidate.trim())) return null;
  const text = candidate.replace(/\s+/g, " ").trim();
  if (!text || text.length > Math.max(320, draft.length * 2)) return null;
  if (/[?\n*#<>]|https?:|www\.|@|\[|\]/u.test(text)) return null;
  const allowed = numbers(draft);
  if ([...numbers(text)].some(n => !allowed.has(n))) return null;
  if (CLAIMS.test(text) && !CLAIMS.test(draft)) return null;
  if (SEARCHED.test(text) && !searched && !SEARCHED.test(draft)) return null;
  const lowerDraft = draft.toLocaleLowerCase("sv-SE"), lowerText = text.toLocaleLowerCase("sv-SE");
  if (knownNames.some(n => n.length > 1 && lowerText.includes(n.toLocaleLowerCase("sv-SE")) && !lowerDraft.includes(n.toLocaleLowerCase("sv-SE")))) return null;
  return text;
}
/** Deterministic results win; the model only fills fields the parser left untouched. */
export function mergeModelPatch(base: Patch, model: Patch): Patch {
  const fields = new Set([...base.requirements.map(r => r.field), ...base.clear]);
  const factFields = new Set(base.facts.map(f => f.field));
  return {...base, act: model.act ?? base.act, requirements: [...base.requirements, ...model.requirements.filter(r => !fields.has(r.field))],
    facts: [...base.facts, ...model.facts.filter(f => !factFields.has(f.field))]};
}
