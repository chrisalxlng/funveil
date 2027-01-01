import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { gifts } from "$lib/server/db/schema";
import { db } from "./db";

type User = NonNullable<App.Locals["user"]>;
type Gift = typeof gifts.$inferSelect;

export const ALICE: User = { id: "alice-id", name: "Alice A", given_name: "Alice", roles: [] };
export const BOB: User = { id: "bob-id", name: "Bob B", given_name: "Bob", roles: [] };
export const DEMO: User = {
  id: "demo-id",
  name: "Demo",
  given_name: "Demo",
  is_demo: true,
  roles: []
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const tomorrow = () => new Date(Date.now() + DAY_MS);
export const yesterday = () => new Date(Date.now() - DAY_MS);

export const createGift = async (values: Partial<typeof gifts.$inferInsert> = {}) => {
  const [gift] = await db
    .insert(gifts)
    .values({
      giftId: randomUUID(),
      ownerUserId: ALICE.id,
      ownerUserName: ALICE.name,
      recipient: "Secret recipient",
      title: "Secret title",
      fileId: "secret-file-id",
      releasedAt: tomorrow(),
      ...values
    })
    .returning();
  return gift;
};

export const findGift = async (giftId: string): Promise<Gift | undefined> =>
  (await db.select().from(gifts).where(eq(gifts.giftId, giftId))).at(0);

export const clearGifts = () => db.delete(gifts);

type EventOptions = {
  user?: User | null;
  giftId?: string;
  form?: Record<string, string>;
  path?: string;
};

/** Builds the parts of a SvelteKit request event that the load functions and actions use. */
export const createEvent = ({ user = null, giftId, form, path = "/" }: EventOptions = {}) => {
  const url = new URL(path, "http://localhost");
  const body = new FormData();
  Object.entries(form ?? {}).forEach(([key, value]) => body.set(key, value));

  return {
    url,
    params: { giftId },
    locals: { user },
    depends: () => {},
    request: new Request(url, { method: "POST", body })
    // The generated event types differ per route, so the tests share one loosely typed event.
  } as any;
};
