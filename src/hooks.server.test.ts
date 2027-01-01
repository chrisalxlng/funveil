import { generateKeyPairSync, type KeyObject } from "node:crypto";
import type { Handle } from "@sveltejs/kit";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { privateEnv, publicEnv } from "../tests/env";

vi.mock("node-cron", () => ({ default: { schedule: vi.fn() } }));
// The original only works inside a running SvelteKit server. The first hook sets the session.
vi.mock("@sveltejs/kit/hooks", () => ({ sequence: (authHandle: Handle) => authHandle }));

const realmKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const rotatedKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });
const attackerKeys = generateKeyPairSync("rsa", { modulusLength: 2048 });

const toJwk = (key: KeyObject, kid: string) => ({
  ...key.export({ format: "jwk" }),
  kid,
  use: "sig",
  alg: "RS256"
});

type TokenOptions = {
  claims?: Record<string, unknown>;
  key?: KeyObject;
  kid?: string;
  expiresIn?: number;
};

const createToken = ({
  claims,
  key = realmKeys.privateKey,
  kid = "realm-key",
  expiresIn = 300
}: TokenOptions = {}) =>
  jwt.sign(
    { sub: "alice-id", name: "Alice A", azp: publicEnv.PUBLIC_KEYCLOAK_CLIENT_ID, ...claims },
    key,
    { algorithm: "RS256", keyid: kid, expiresIn }
  );

const base64Url = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

let jwks: object[];
let tokenResponse: () => Response;
const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/protocol/openid-connect/certs")) return Response.json({ keys: jwks });
  if (url.endsWith("/protocol/openid-connect/token")) return tokenResponse();
  throw new Error(`Unexpected request to ${url}`);
});

const requestsTo = (endpoint: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(endpoint));

/** Sends a request with the given cookies through the hook and returns the resulting session. */
const openSession = async (initialCookies: Record<string, string>) => {
  const { handle } = await import("./hooks.server");
  const cookies = new Map(Object.entries(initialCookies));
  const event = {
    url: new URL("http://localhost/gifts"),
    request: new Request("http://localhost/gifts"),
    locals: {} as App.Locals,
    cookies: {
      get: (name: string) => cookies.get(name),
      set: (name: string, value: string) => cookies.set(name, value),
      delete: (name: string) => cookies.delete(name)
    }
  };
  await handle({ event, resolve: async () => new Response() } as never);
  return { user: event.locals.user, cookies };
};

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  jwks = [toJwk(realmKeys.publicKey, "realm-key")];
  tokenResponse = () => Response.json({ error: "invalid_grant" }, { status: 400 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("access token", () => {
  it("signs the user in with a token from Keycloak", async () => {
    const token = createToken({
      claims: { given_name: "Alice", is_demo: true, realm_access: { roles: ["user"] } }
    });

    expect((await openSession({ session_token: token })).user).toEqual({
      id: "alice-id",
      name: "Alice A",
      given_name: "Alice",
      family_name: undefined,
      email: undefined,
      is_demo: true,
      roles: ["user"]
    });
  });

  it("keeps special characters in names", async () => {
    const token = createToken({ claims: { name: "Jürgen Groß ÿ~?" } });

    expect((await openSession({ session_token: token })).user?.name).toBe("Jürgen Groß ÿ~?");
  });

  it("has no user without cookies", async () => {
    expect((await openSession({})).user).toBeNull();
  });

  const exp = Math.floor(Date.now() / 1000) + 3600;
  const claims = { sub: "alice-id", azp: publicEnv.PUBLIC_KEYCLOAK_CLIENT_ID, exp };

  it.each([
    ["signed with another key", createToken({ key: attackerKeys.privateKey })],
    [
      "signed with an unknown key",
      createToken({ key: attackerKeys.privateKey, kid: "attacker-key" })
    ],
    ["without a valid signature", `${base64Url({ alg: "RS256" })}.${base64Url(claims)}.fake`],
    ["with the algorithm none", `${base64Url({ alg: "none" })}.${base64Url(claims)}.`],
    ["issued for another client", createToken({ claims: { azp: "other-client" } })],
    ["that has expired", createToken({ expiresIn: -3600 })],
    ["that is malformed", "garbage"]
  ])("rejects a token %s", async (_, token) => {
    expect((await openSession({ session_token: token })).user).toBeNull();
  });

  it("rejects a token signed with the public key as an HMAC secret", async () => {
    const pem = realmKeys.publicKey.export({ type: "spki", format: "pem" });
    const content = `${base64Url({ alg: "HS256", kid: "realm-key" })}.${base64Url(claims)}`;
    const { createHmac } = await import("node:crypto");
    const signature = createHmac("sha256", pem).update(content).digest("base64url");

    expect((await openSession({ session_token: `${content}.${signature}` })).user).toBeNull();
  });
});

describe("signing keys", () => {
  it("fetches the keys once for several requests", async () => {
    await openSession({ session_token: createToken() });
    await openSession({ session_token: createToken() });

    expect(requestsTo("/certs")).toHaveLength(1);
  });

  it("accepts a new key after Keycloak rotated its keys", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await openSession({ session_token: createToken() });
    jwks = [toJwk(rotatedKeys.publicKey, "rotated-key")];
    vi.setSystemTime(Date.now() + 60_000);

    const token = createToken({ key: rotatedKeys.privateKey, kid: "rotated-key" });

    expect((await openSession({ session_token: token })).user?.id).toBe("alice-id");
  });

  it("does not ask Keycloak again for every unknown key", async () => {
    await openSession({ session_token: createToken() });
    for (const kid of ["a", "b", "c"]) await openSession({ session_token: createToken({ kid }) });

    expect(requestsTo("/certs")).toHaveLength(1);
  });

  it("has no user but keeps the cookies when the keys are unavailable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const token = createToken();

    const { user, cookies } = await openSession({ session_token: token });

    expect(user).toBeNull();
    expect(cookies.get("session_token")).toBe(token);
    expect((await openSession({ session_token: token })).user?.id).toBe("alice-id");
  });
});

describe("token refresh", () => {
  it.each([
    ["has expired", createToken({ expiresIn: -60 })],
    ["expires within 30 seconds", createToken({ expiresIn: 10 })],
    ["is missing", undefined],
    [
      "is malformed",
      `${base64Url({ alg: "RS256" })}.${Buffer.from("{broken").toString("base64url")}.x`
    ]
  ])("renews the session when the access token %s", async (_, oldToken) => {
    const newToken = createToken({ claims: { name: "Renewed" } });
    tokenResponse = () => Response.json({ access_token: newToken, refresh_token: "new-refresh" });

    const { user, cookies } = await openSession({
      refresh_token: "old-refresh",
      ...(oldToken && { session_token: oldToken })
    });

    expect(user?.name).toBe("Renewed");
    expect(cookies.get("session_token")).toBe(newToken);
    expect(cookies.get("refresh_token")).toBe("new-refresh");
    const body = requestsTo("/token")[0][1]?.body as URLSearchParams;
    expect(Object.fromEntries(body)).toEqual({
      grant_type: "refresh_token",
      refresh_token: "old-refresh",
      client_id: publicEnv.PUBLIC_KEYCLOAK_CLIENT_ID,
      client_secret: privateEnv.KEYCLOAK_CLIENT_SECRET
    });
  });

  it("does not renew a token that is still valid", async () => {
    const { user } = await openSession({
      session_token: createToken(),
      refresh_token: "refresh"
    });

    expect(user?.id).toBe("alice-id");
    expect(requestsTo("/token")).toHaveLength(0);
  });

  it("ends the session when Keycloak rejects the refresh token", async () => {
    const { user, cookies } = await openSession({
      session_token: createToken({ expiresIn: -60 }),
      refresh_token: "revoked"
    });

    expect(user).toBeNull();
    expect(cookies.size).toBe(0);
  });

  it("has no user when Keycloak is unreachable", async () => {
    tokenResponse = () => {
      throw new Error("ECONNREFUSED");
    };

    const { user } = await openSession({
      session_token: createToken({ expiresIn: -60 }),
      refresh_token: "refresh"
    });

    expect(user).toBeNull();
  });
});
