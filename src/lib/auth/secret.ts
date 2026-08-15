import { getStore } from "@netlify/blobs";

// Resolves the HMAC key used to sign session cookies.
//
// Originally this was a hard requirement on a manually-created SESSION_SECRET
// environment variable: if it was missing, every call to createSession()
// threw, which made "Create workspace" fail outright and left "Log in" hanging
// forever (the route crashed before it could return JSON). Signing keys are
// exactly the kind of thing a deploy should provision for itself, so the app
// now falls back to a key it generates once and keeps in Netlify Blobs —
// durable across deploys, shared by every function instance, and never sent to
// the browser.
//
// SESSION_SECRET still wins when it is set, so rotating the key is simply a
// matter of setting the environment variable.

const STORE_NAME = "taxus-auth";
const SECRET_KEY = "session-secret";
const MIN_LENGTH = 32;

// Cached for the lifetime of the function instance so we hit Blobs once per
// cold start rather than once per request.
let cached: Uint8Array | null = null;
let inFlight: Promise<Uint8Array> | null = null;

function encode(secret: string) {
  return new TextEncoder().encode(secret);
}

function generateSecret() {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

async function loadFromBlobs(): Promise<Uint8Array> {
  // "strong" consistency so an instance that starts moments after the key was
  // written reads the key rather than a stale miss.
  const store = getStore({ name: STORE_NAME, consistency: "strong" });

  const existing = await store.get(SECRET_KEY, { type: "text" });
  if (existing && existing.length >= MIN_LENGTH) return encode(existing);

  const created = generateSecret();
  await store.set(SECRET_KEY, created);

  // Read back rather than trusting our own write: if two cold starts race,
  // both converge on whichever value actually landed in the store.
  const confirmed = await store.get(SECRET_KEY, { type: "text" });
  return encode(confirmed && confirmed.length >= MIN_LENGTH ? confirmed : created);
}

export async function getSessionSecret(): Promise<Uint8Array> {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.length >= MIN_LENGTH) return encode(fromEnv);

  if (cached) return cached;
  if (!inFlight) {
    inFlight = loadFromBlobs()
      .then((secret) => {
        cached = secret;
        return secret;
      })
      .catch((error) => {
        // Let the next request retry instead of caching the failure.
        inFlight = null;
        throw new Error(
          `Could not resolve a session signing key from Netlify Blobs (${
            error instanceof Error ? error.message : String(error)
          }). Set a SESSION_SECRET environment variable of at least ${MIN_LENGTH} characters to bypass this.`
        );
      });
  }
  return inFlight;
}
