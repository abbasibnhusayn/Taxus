import { SignJWT, jwtVerify } from "jose";
import { getSessionSecret } from "./secret";

// jose is pure-JS and works in both the Node.js function runtime and the
// Edge runtime, unlike libraries that depend on Node's `crypto` module
// directly. The signing key itself comes from lib/auth/secret.ts, which is
// Node-only (it may read from Netlify Blobs), so this module is used from
// server components, server actions and route handlers — middleware.ts does
// an optimistic cookie check instead and never needs the key.
const SESSION_COOKIE_NAME = "taxus_session";
const SESSION_DURATION_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionPayload {
  userId: string;
  email: string;
  fullName: string;
}

export async function createSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DURATION_SECONDS}s`)
    .sign(await getSessionSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, await getSessionSecret());
    if (typeof payload.userId !== "string" || typeof payload.email !== "string") return null;
    return { userId: payload.userId, email: payload.email, fullName: (payload.fullName as string) ?? "" };
  } catch {
    return null;
  }
}

export { SESSION_COOKIE_NAME, SESSION_DURATION_SECONDS };
