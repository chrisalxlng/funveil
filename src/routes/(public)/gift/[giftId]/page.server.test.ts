import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { privateEnv, publicEnv } from "../../../../../tests/env";
import {
  ALICE,
  clearGifts,
  createEvent,
  createGift,
  findGift,
  tomorrow,
  yesterday
} from "../../../../../tests/helpers";
import { actions, load } from "./+page.server";

beforeEach(clearGifts);
afterEach(() => vi.useRealTimers());

describe("load", () => {
  it("only exposes the release date and the owner's name of a locked gift", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    const data = await load(createEvent({ giftId: gift.giftId }));

    expect(data).toEqual({
      revealed: false,
      msUntilRelease: expect.any(Number),
      gift: { releasedAt: gift.releasedAt.toISOString(), ownerUserName: ALICE.name }
    });
    expect(data.msUntilRelease).toBeGreaterThan(0);
  });

  it("does not reveal a locked gift to its signed-in owner either", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    const data = await load(createEvent({ giftId: gift.giftId, user: ALICE }));

    expect(data.revealed).toBe(false);
    expect(JSON.stringify(data)).not.toMatch(/secret/i);
  });

  it("reveals the gift exactly at its release date", async () => {
    const releasedAt = new Date("2027-06-01T12:00:00.000Z");
    const gift = await createGift({ releasedAt });
    const event = createEvent({ giftId: gift.giftId });
    vi.useFakeTimers({ toFake: ["Date"] });

    vi.setSystemTime(releasedAt.getTime() - 1);
    expect((await load(event)).revealed).toBe(false);

    vi.setSystemTime(releasedAt);
    expect(await load(event)).toMatchObject({
      revealed: true,
      msUntilRelease: 0,
      gift: { title: gift.title, fileId: gift.fileId }
    });
  });

  it("responds with 404 for an unknown gift", async () => {
    await expect(load(createEvent({ giftId: randomUUID() }))).rejects.toMatchObject({
      status: 404
    });
  });

  // Known bug: the database rejects the ID, which results in a 500.
  it.fails("responds with 404 for an ID that is not a UUID", async () => {
    await expect(load(createEvent({ giftId: "not-a-uuid" }))).rejects.toMatchObject({
      status: 404
    });
  });
});

describe("getFreshToken", () => {
  it("refuses a file token for a locked gift", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    const result = await actions.getFreshToken(createEvent({ giftId: gift.giftId }));

    expect(result).toMatchObject({ status: 403 });
    expect(result).not.toHaveProperty("fileAccessToken");
  });

  it("issues a signed file token that is valid for 60 seconds once the gift is released", async () => {
    const gift = await createGift({ releasedAt: yesterday() });

    const result = await actions.getFreshToken(createEvent({ giftId: gift.giftId }));

    const { fileAccessToken } = result as { fileAccessToken: string };
    const payload = jwt.verify(
      fileAccessToken,
      privateEnv.STASH_FILE_ACCESS_SECRET
    ) as jwt.JwtPayload;
    expect(payload).toMatchObject({
      ownerUserId: ALICE.id,
      clientId: publicEnv.PUBLIC_KEYCLOAK_CLIENT_ID,
      fileId: gift.fileId
    });
    expect(payload.exp! - payload.iat!).toBe(60);
  });

  it("responds with 404 for an unknown gift", async () => {
    expect(await actions.getFreshToken(createEvent({ giftId: randomUUID() }))).toMatchObject({
      status: 404
    });
  });
});

describe("markAsOpened", () => {
  it("marks a released gift as opened", async () => {
    const gift = await createGift({ releasedAt: yesterday() });

    await actions.markAsOpened(createEvent({ giftId: gift.giftId }));

    expect((await findGift(gift.giftId))?.openedAt).toBeInstanceOf(Date);
  });

  // Known bug: markAsOpened does not check the release date.
  it.fails("does not mark a locked gift as opened", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    await actions.markAsOpened(createEvent({ giftId: gift.giftId }));

    expect((await findGift(gift.giftId))?.openedAt).toBeNull();
  });
});
