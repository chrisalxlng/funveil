import { vi } from "vitest";

vi.mock("$env/dynamic/private", async () => ({ env: (await import("./env")).privateEnv }));
vi.mock("$env/dynamic/public", async () => ({ env: (await import("./env")).publicEnv }));
vi.mock("$lib/server/db", () => import("./db"));
