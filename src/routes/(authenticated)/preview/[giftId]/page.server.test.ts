import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { beforeEach, describe, expect, it } from "vitest";
import { privateEnv } from "../../../../../tests/env";
import {
  ALICE,
  BOB,
  clearGifts,
  createEvent,
  createGift,
  tomorrow,
  yesterday
} from "../../../../../tests/helpers";
import { actions, load } from "./+page.server";

beforeEach(clearGifts);

describe("load", () => {
  it("shows owners their own gift before its release date", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    expect(await load(createEvent({ user: ALICE, giftId: gift.giftId }))).toMatchObject({
      revealed: true,
      gift: { giftId: gift.giftId, title: gift.title }
    });
  });

  it("responds with 404 for another user's gift", async () => {
    const gift = await createGift();

    await expect(load(createEvent({ user: BOB, giftId: gift.giftId }))).rejects.toMatchObject({
      status: 404
    });
  });

  it("responds with 404 for an ID that is not a UUID", async () => {
    await expect(load(createEvent({ user: ALICE, giftId: "not-a-uuid" }))).rejects.toMatchObject({
      status: 404
    });
  });

  it("redirects to the login without a user", async () => {
    const gift = await createGift();

    await expect(load(createEvent({ giftId: gift.giftId }))).rejects.toMatchObject({
      status: 302,
      location: "/auth/login"
    });
  });
});

describe("getFreshToken", () => {
  it("issues owners a file token before the release date", async () => {
    const gift = await createGift({ releasedAt: tomorrow() });

    const result = await actions.getFreshToken(createEvent({ user: ALICE, giftId: gift.giftId }));

    const { fileAccessToken } = result as { fileAccessToken: string };
    expect(jwt.verify(fileAccessToken, privateEnv.STASH_FILE_ACCESS_SECRET)).toMatchObject({
      ownerUserId: ALICE.id,
      fileId: gift.fileId
    });
  });

  it.each([
    ["locked", tomorrow()],
    ["released", yesterday()]
  ])("refuses a file token for another user's %s gift", async (_, releasedAt) => {
    const gift = await createGift({ releasedAt });

    const result = await actions.getFreshToken(createEvent({ user: BOB, giftId: gift.giftId }));

    expect(result).not.toHaveProperty("fileAccessToken");
    expect(result).toMatchObject({ status: 404 });
  });

  it("responds with 404 for an unknown gift", async () => {
    expect(
      await actions.getFreshToken(createEvent({ user: ALICE, giftId: randomUUID() }))
    ).toMatchObject({ status: 404 });
  });

  it("redirects to the login without a user", async () => {
    const gift = await createGift();

    await expect(actions.getFreshToken(createEvent({ giftId: gift.giftId }))).rejects.toMatchObject(
      { status: 302, location: "/auth/login" }
    );
  });
});
