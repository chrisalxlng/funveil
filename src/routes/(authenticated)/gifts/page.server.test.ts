import { randomUUID } from "node:crypto";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gifts } from "$lib/server/db/schema";
import { db } from "../../../../tests/db";
import { publicEnv } from "../../../../tests/env";
import {
  ALICE,
  BOB,
  clearGifts,
  createEvent,
  createGift,
  DEMO,
  findGift,
  yesterday
} from "../../../../tests/helpers";
import { actions, load } from "./+page.server";

const GIFT_LIMIT = Number(publicEnv.PUBLIC_GIFT_LIMIT);
const DEMO_GIFT_LIMIT = Number(publicEnv.PUBLIC_DEMO_GIFT_LIMIT);

const createForm = (values: Record<string, string> = {}) => ({
  giftId: randomUUID(),
  recipient: "Grandma",
  title: "Birthday",
  fileId: "file-id",
  releasedAt: "2030-01-01T00:00:00.000Z",
  ...values
});

const createGifts = async (amount: number, ownerUserId: string) => {
  for (let i = 0; i < amount; i++) await createGift({ ownerUserId });
};

const countGifts = async (ownerUserId: string) =>
  (await db.select({ value: count() }).from(gifts).where(eq(gifts.ownerUserId, ownerUserId)))[0]
    .value;

beforeEach(async () => {
  await clearGifts();
  // The actions log the database errors that some tests cause on purpose.
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("load", () => {
  const PATH = "/gifts?status=pending&page=1";

  it("only lists and counts the user's own gifts", async () => {
    const own = await createGift({ ownerUserId: ALICE.id });
    await createGift({ ownerUserId: BOB.id });

    const data = await load(createEvent({ user: ALICE, path: PATH }));

    expect(data.gifts.map((gift) => gift.giftId)).toEqual([own.giftId]);
    expect(data.pagination.totalCount).toBe(1);
  });

  it("separates pending from opened gifts", async () => {
    const pending = await createGift();
    const opened = await createGift({ openedAt: yesterday() });

    const pendingData = await load(createEvent({ user: ALICE, path: PATH }));
    const openedData = await load(
      createEvent({ user: ALICE, path: "/gifts?status=opened&page=1" })
    );

    expect(pendingData.gifts.map((gift) => gift.giftId)).toEqual([pending.giftId]);
    expect(openedData.gifts.map((gift) => gift.giftId)).toEqual([opened.giftId]);
  });

  it("redirects to the login without a user", async () => {
    await expect(load(createEvent({ path: PATH }))).rejects.toMatchObject({
      status: 302,
      location: "/auth/login"
    });
  });
});

describe("upsert", () => {
  it("creates a gift that belongs to the user", async () => {
    const form = createForm({ ownerUserId: BOB.id });

    expect(await actions.upsert(createEvent({ user: ALICE, form }))).toEqual({ success: true });
    expect(await findGift(form.giftId)).toMatchObject({
      ownerUserId: ALICE.id,
      title: form.title,
      expiresAt: null
    });
  });

  it("updates the user's own gift", async () => {
    const { giftId } = await createGift();

    await actions.upsert(createEvent({ user: ALICE, form: createForm({ giftId, title: "New" }) }));

    expect((await findGift(giftId))?.title).toBe("New");
  });

  it("does not change another user's gift", async () => {
    const gift = await createGift();

    const result = await actions.upsert(
      createEvent({ user: BOB, form: createForm({ giftId: gift.giftId }) })
    );

    expect(result).not.toHaveProperty("success");
    expect(await findGift(gift.giftId)).toEqual(gift);
  });

  it.each(["recipient", "title", "fileId", "releasedAt"])("rejects an empty %s", async (field) => {
    const form = createForm({ [field]: "" });

    expect(await actions.upsert(createEvent({ user: ALICE, form }))).toMatchObject({ status: 400 });
    expect(await findGift(form.giftId)).toBeUndefined();
  });

  it("rejects an ID that is not a UUID", async () => {
    const form = createForm({ giftId: "not-a-uuid" });

    expect(await actions.upsert(createEvent({ user: ALICE, form }))).toMatchObject({ status: 400 });
  });

  it("requires a user", async () => {
    const form = createForm();

    expect(await actions.upsert(createEvent({ form }))).toMatchObject({ status: 401 });
    expect(await findGift(form.giftId)).toBeUndefined();
  });

  it("lets demo gifts expire at the next midnight", async () => {
    const form = createForm();

    await actions.upsert(createEvent({ user: DEMO, form }));

    const midnight = new Date();
    midnight.setDate(midnight.getDate() + 1);
    midnight.setHours(0, 0, 0, 0);
    expect((await findGift(form.giftId))?.expiresAt).toEqual(midnight);
  });
});

describe("gift limit", () => {
  it.each([
    ["regular", ALICE, GIFT_LIMIT],
    ["demo", DEMO, DEMO_GIFT_LIMIT]
  ])("lets %s users reach but not exceed their limit", async (_, user, limit) => {
    await createGifts(limit - 1, user.id);

    expect(await actions.upsert(createEvent({ user, form: createForm() }))).toEqual({
      success: true
    });
    expect(await actions.upsert(createEvent({ user, form: createForm() }))).toMatchObject({
      status: 422
    });
    expect(await countGifts(user.id)).toBe(limit);
  });

  it("still lets users edit a gift at the limit", async () => {
    await createGifts(GIFT_LIMIT - 1, ALICE.id);
    const { giftId } = await createGift();

    expect(
      await actions.upsert(createEvent({ user: ALICE, form: createForm({ giftId }) }))
    ).toEqual({ success: true });
  });

  it("does not count other users' gifts", async () => {
    await createGifts(GIFT_LIMIT, BOB.id);

    expect(await actions.upsert(createEvent({ user: ALICE, form: createForm() }))).toEqual({
      success: true
    });
  });

  it("holds for parallel requests", async () => {
    await createGifts(GIFT_LIMIT - 1, ALICE.id);

    await Promise.all(
      [1, 2, 3].map(() => actions.upsert(createEvent({ user: ALICE, form: createForm() })))
    );

    expect(await countGifts(ALICE.id)).toBe(GIFT_LIMIT);
  });
});

describe("delete", () => {
  it("deletes the user's own gift", async () => {
    const { giftId } = await createGift();

    await actions.delete(createEvent({ user: ALICE, form: { giftId } }));

    expect(await findGift(giftId)).toBeUndefined();
  });

  it.each([
    ["another user", BOB],
    ["nobody", null]
  ])("keeps the gift when %s is signed in", async (_, user) => {
    const gift = await createGift();

    await actions.delete(createEvent({ user, form: { giftId: gift.giftId } }));

    expect(await findGift(gift.giftId)).toEqual(gift);
  });
});

describe("markUnopened", () => {
  it("resets the user's own gift", async () => {
    const { giftId } = await createGift({ openedAt: yesterday() });

    await actions.markUnopened(createEvent({ user: ALICE, form: { giftId } }));

    expect((await findGift(giftId))?.openedAt).toBeNull();
  });

  it.each([
    ["another user", BOB],
    ["nobody", null]
  ])("leaves the gift unchanged when %s is signed in", async (_, user) => {
    const gift = await createGift({ openedAt: yesterday() });

    await actions.markUnopened(createEvent({ user, form: { giftId: gift.giftId } }));

    expect(await findGift(gift.giftId)).toEqual(gift);
  });
});
