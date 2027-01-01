import { createPublicKey, type JsonWebKey, type KeyObject } from "node:crypto";
import { env as publicEnv } from "$env/dynamic/public";
import jwt from "jsonwebtoken";

type KeycloakKey = JsonWebKey & { kid: string; use?: string };

const KEYS_REFETCH_INTERVAL_MS = 30 * 1000;
const KEYS_TIMEOUT_MS = 5 * 1000;
const CLOCK_TOLERANCE_SECONDS = 10;
// Only asymmetric algorithms: otherwise a public key could be misused as an HMAC secret.
const ALGORITHMS: jwt.Algorithm[] = ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384"];

let keys = new Map<string, KeycloakKey>();
let keysFetchedAt = 0;

const fetchKeys = async () => {
  const response = await fetch(
    `${publicEnv.PUBLIC_KEYCLOAK_INTERNAL_URL}/realms/${publicEnv.PUBLIC_KEYCLOAK_REALM}/protocol/openid-connect/certs`,
    { signal: AbortSignal.timeout(KEYS_TIMEOUT_MS) }
  );
  if (!response.ok) throw new Error(`Keycloak keys request failed (${response.status})`);

  const { keys: fetchedKeys } = (await response.json()) as { keys: KeycloakKey[] };
  keys = new Map(fetchedKeys.filter(({ use }) => use !== "enc").map((key) => [key.kid, key]));
  keysFetchedAt = Date.now();
};

const getKey = async (kid: string): Promise<KeyObject> => {
  // An unknown key can mean that Keycloak rotated its keys. The interval keeps
  // forged tokens from triggering a request to Keycloak each time.
  if (!keys.has(kid) && Date.now() - keysFetchedAt > KEYS_REFETCH_INTERVAL_MS) await fetchKeys();

  const key = keys.get(kid);
  if (!key) throw new jwt.JsonWebTokenError("unknown signing key");
  return createPublicKey({ key, format: "jwk" });
};

/** Returns the user of an access token, or null unless Keycloak issued it for this app. */
export const getSessionUser = async (accessToken: string): Promise<App.Locals["user"]> => {
  try {
    const kid = jwt.decode(accessToken, { complete: true })?.header.kid;
    if (!kid) return null;

    const payload = jwt.verify(accessToken, await getKey(kid), {
      algorithms: ALGORITHMS,
      clockTolerance: CLOCK_TOLERANCE_SECONDS
    });
    if (typeof payload === "string" || !payload.sub) return null;
    if (payload.azp !== publicEnv.PUBLIC_KEYCLOAK_CLIENT_ID) return null;

    return {
      id: payload.sub,
      name: payload.name || payload.preferred_username,
      given_name: payload.given_name,
      family_name: payload.family_name,
      email: payload.email,
      is_demo: payload.is_demo,
      roles: payload.realm_access?.roles || []
    };
  } catch (error) {
    // Invalid tokens are expected, an unreachable Keycloak is not.
    if (!(error instanceof jwt.JsonWebTokenError)) {
      console.error("Error while verifying the session:", error);
    }
    return null;
  }
};

/** Reads the expiry without verifying the token, only to decide whether to refresh it. */
export const isExpiring = (accessToken: string, bufferSeconds: number): boolean => {
  try {
    const payload = jwt.decode(accessToken, { json: true });
    return !payload?.exp || payload.exp * 1000 < Date.now() + bufferSeconds * 1000;
  } catch {
    return true;
  }
};
