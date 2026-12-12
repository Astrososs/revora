import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** Encrypted, tamper-evident conversation state; the browser only ever holds this opaque token. */
export class InvalidConversation extends Error {}

export const configured = () => /^[a-f0-9]{64}$/i.test(process.env.AI_CONVERSATION_SECRET ?? "");
// Domain-separated from the previous backend's tokens, so old tokens can never decode here.
const key = () => createHash("sha256").update(`bilval-v2-conversation:${process.env.AI_CONVERSATION_SECRET}`).digest();
export const MAX_TOKEN_LENGTH = 24000;

export function encode(state: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  const token = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
  if (token.length > MAX_TOKEN_LENGTH) throw new Error("Conversation state too large");
  return token;
}

export function decode<T extends {v: number; expiresAt: number}>(token: string, now = Date.now()): T {
  try {
    const raw = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const state = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")) as T;
    if (state.v !== 2 || typeof state.expiresAt !== "number") throw new Error("version");
    if (state.expiresAt <= now) throw new InvalidConversation("Samtalet har gått ut. Börja en ny sökning.");
    return state;
  } catch (error) {
    if (error instanceof InvalidConversation) throw error;
    throw new InvalidConversation("Samtalet kan inte fortsätta. Börja en ny sökning.");
  }
}
