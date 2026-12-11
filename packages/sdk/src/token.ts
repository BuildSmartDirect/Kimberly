import { jwtVerify, SignJWT } from "jose";
import { UnauthorizedError } from "./errors";

/**
 * Kimberly -> Agent tool calls use OAuth 2.1 client-credentials in spirit: a
 * short-lived, agent-scoped access token. There's no third-party authorization
 * server here — Kimberly and the agent already share a secret (shown once at
 * registration, per docs/kimberly-agent-spec.md), so the token is a symmetric
 * HS256 JWT. Kimberly issues it with createAccessToken(); the agent's SDK
 * verifies it with verifyAccessToken() inside createAgentServer()'s auth
 * middleware.
 */
const MAX_TTL_SECONDS = 15 * 60;

function scopeFor(agentId: string): string {
  return `agent:${agentId}`;
}

export interface CreateAccessTokenOptions {
  agentId: string;
  secret: string;
  /** Requested lifetime; silently clamped to 15 minutes per the spec's "15 minutes or less". */
  ttlSeconds?: number;
}

export async function createAccessToken({
  agentId,
  secret,
  ttlSeconds = MAX_TTL_SECONDS,
}: CreateAccessTokenOptions): Promise<string> {
  const clampedTtl = Math.max(1, Math.min(ttlSeconds, MAX_TTL_SECONDS));
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ scope: scopeFor(agentId) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(agentId)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + clampedTtl)
    .sign(key);
}

export interface VerifyAccessTokenOptions {
  token: string;
  agentId: string;
  secret: string;
}

export interface VerifiedAccessToken {
  agentId: string;
  exp: number;
}

export async function verifyAccessToken({
  token,
  agentId,
  secret,
}: VerifyAccessTokenOptions): Promise<VerifiedAccessToken> {
  const key = new TextEncoder().encode(secret);
  let payload;
  try {
    ({ payload } = await jwtVerify(token, key, { subject: agentId }));
  } catch {
    throw new UnauthorizedError("Access token is missing, expired, or has an invalid signature");
  }
  if (payload.scope !== scopeFor(agentId) || typeof payload.exp !== "number") {
    throw new UnauthorizedError("Access token is not scoped to this agent");
  }
  return { agentId, exp: payload.exp };
}
