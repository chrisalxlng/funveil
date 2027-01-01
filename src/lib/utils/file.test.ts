// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadFile, FilePickerError, openFilePickerAsync, saveFile, shareFiles } from "./file";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)";
const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64)";

const stubNavigator = (values: Record<string, unknown>) =>
  vi.stubGlobal("navigator", { userAgent: DESKTOP, maxTouchPoints: 0, ...values });

const createFile = (size = 1, type = "image/png") => {
  const file = new File(["x"], "file", { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
};

let downloads: { href: string; name: string }[];

beforeEach(() => {
  downloads = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    downloads.push({ href: this.href, name: this.download });
  });
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("openFilePickerAsync", () => {
  const getInput = () => document.querySelector("input") as HTMLInputElement;

  const pick = (files: File[]) => {
    const input = getInput();
    Object.defineProperty(input, "files", { value: files });
    input.dispatchEvent(new Event("change"));
  };

  it("passes the options to the file input", () => {
    openFilePickerAsync({ accept: [".jpg", ".png"], multiple: true });

    expect(getInput()).toMatchObject({ type: "file", accept: ".jpg,.png", multiple: true });
  });

  it("accepts files of exactly the maximum size", async () => {
    const result = openFilePickerAsync({ maxSize: 100 });
    pick([createFile(100)]);

    expect(await result).toHaveLength(1);
    expect(getInput()).toBeNull();
  });

  it("rejects the selection if any file is too large", async () => {
    const result = openFilePickerAsync({ maxSize: 100, multiple: true });
    pick([createFile(1), createFile(101)]);

    const error = await result.catch((error) => error);
    expect(error).toBeInstanceOf(FilePickerError);
    expect(error.code).toBe("FILE_TOO_LARGE");
    expect(getInput()).toBeNull();
  });

  it("returns null for an empty selection", async () => {
    const result = openFilePickerAsync();
    pick([]);

    expect(await result).toBeNull();
  });

  it("returns null when the user cancels", async () => {
    const result = openFilePickerAsync();
    getInput().dispatchEvent(new Event("cancel"));

    expect(await result).toBeNull();
    expect(getInput()).toBeNull();
  });
});

describe("downloadFile", () => {
  it.each([
    ["My Photo.PNG", "my-photo.png"],
    ["../a/b.png", "..-a-b.png"],
    ["Fu\u0308r Oma.png", "f\u00fcr-oma.png"],
    ["誕生日.png", "誕生日.png"],
    [undefined, "file"]
  ])("turns the name %j into %j", (name, expected) => {
    downloadFile("blob:test", name);

    expect(downloads).toEqual([{ href: "blob:test", name: expected }]);
  });

  it("keeps letters with diacritics recognizable", () => {
    downloadFile("blob:test", "für-oma.png");

    expect(downloads[0].name).toMatch(/^(für|fur|fuer)-oma\.png$/);
  });
});

describe("shareFiles", () => {
  it("shares when the browser supports it", async () => {
    const share = vi.fn(async () => {});
    stubNavigator({ canShare: () => true, share });

    await shareFiles({ title: "Gift" });

    expect(share).toHaveBeenCalledWith({ title: "Gift" });
  });

  it.each([{}, { canShare: () => false }])("throws when sharing is not supported", async (nav) => {
    stubNavigator(nav);

    await expect(shareFiles({ title: "Gift" })).rejects.toThrow("not supported");
  });
});

describe("saveFile", () => {
  it.each([
    ["image/jpeg", "gift.jpeg"],
    ["", "gift.png"]
  ])("downloads a file of type %j as %s on desktop", async (type, name) => {
    vi.useFakeTimers();
    stubNavigator({});

    await saveFile(createFile(1, type), "gift");

    expect(downloads).toEqual([{ href: "blob:test", name }]);
    vi.runAllTimers();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });

  it("opens the share dialog on mobile", async () => {
    const share = vi.fn(async () => {});
    stubNavigator({ userAgent: IPHONE, canShare: () => true, share });

    await saveFile(createFile(), "gift");

    expect(share).toHaveBeenCalledOnce();
    expect(downloads).toEqual([]);
  });

  it("does not download when the user cancels sharing", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("", "AbortError"));
    stubNavigator({ userAgent: IPHONE, canShare: () => true, share });

    await saveFile(createFile(), "gift");

    expect(downloads).toEqual([]);
  });

  it("downloads the file when sharing fails", async () => {
    vi.useFakeTimers();
    const share = vi.fn().mockRejectedValue(new DOMException("", "NotAllowedError"));
    stubNavigator({ userAgent: IPHONE, canShare: () => true, share });

    await saveFile(createFile(), "gift");

    expect(downloads).toHaveLength(1);
  });
});
