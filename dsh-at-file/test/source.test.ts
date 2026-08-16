import { describe, expect, it, vi } from 'vitest'
import { createFileSource } from '../src/client/source.js'

const SESSION_ID = "s1" as never;
function sessionsWith(cwd: string | undefined) {
  return { list: { getSnapshot: () => ({ byId: { [SESSION_ID]: { cwd } } }) } };
}

describe("createFileSource", () => {
  it("has the @ trigger, file name, and order -1", () => {
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never });
    expect(source.trigger).toBe("@");
    expect(source.name).toBe("file");
    expect(source.order).toBe(-1);
  });

  it("fetches the search endpoint with encoded cwd and query", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
      new Response(JSON.stringify({ items: [{ rel: "src/a.ts", name: "a.ts", kind: "file" }] }), { status: 200 }));
    const source = createFileSource({ sessions: sessionsWith("C:\\my proj") as never, fetchImpl: fetchImpl as never });
    const result = await source.candidates({ sessionId: SESSION_ID }, { query: "a.ts", position: "inline", signal: new AbortController().signal });
    expect(result).toEqual([{ name: "src/a.ts" }]);
    const url = String(fetchImpl.mock.calls[0][0]);
    expect(url).toContain("/dsh-at-file/search?cwd=C%3A%5Cmy%20proj");
    expect(url).toContain("q=a.ts");
  });

  it("returns empty when the session has no cwd or the fetch fails", async () => {
    const noCwd = createFileSource({ sessions: sessionsWith(undefined) as never });
    expect(await noCwd.candidates({ sessionId: SESSION_ID }, { query: "x", position: "inline", signal: new AbortController().signal })).toEqual([]);
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }));
    const failing = createFileSource({ sessions: sessionsWith("C:\\proj") as never, fetchImpl: fetchImpl as never });
    expect(await failing.candidates({ sessionId: SESSION_ID }, { query: "x", position: "inline", signal: new AbortController().signal })).toEqual([]);
  });

  it("returns the atomic insert outcome from onPick", () => {
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never });
    const outcome = source.onPick({
      candidate: { name: "src/a.ts" },
      session: { sessionId: SESSION_ID },
      position: "inline",
      via: "enter",
      span: { start: 0, end: 6, draftRev: 1 },
    });
    expect(outcome).toEqual({
      insert: {
        source: "file",
        ref: "src/a.ts",
        label: "a.ts",
        clipboardText: "@src/a.ts",
      },
    });
  });

  it("labels the chip with the basename but keeps the full ref", () => {
    const source = createFileSource({ sessions: sessionsWith("C:\proj") as never });
    const outcome = source.onPick({
      candidate: { name: "docs/plans/2026-08-14-dsh-at-file.md" },
      session: { sessionId: SESSION_ID },
      position: "inline",
      via: "enter",
      span: { start: 0, end: 3, draftRev: 1 },
    });
    expect(outcome).toEqual({
      insert: {
        source: "file",
        ref: "docs/plans/2026-08-14-dsh-at-file.md",
        label: "2026-08-14-dsh-at-file.md",
        clipboardText: "@docs/plans/2026-08-14-dsh-at-file.md",
      },
    });
  });

  it("codec projects clipboard text and serializes to the plain path", async () => {
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never });
    expect(source.codec?.clipboardText("src/a.ts")).toBe("@src/a.ts");
    await expect(source.codec?.serialize("src/a.ts", new AbortController().signal)).resolves.toBe("src/a.ts");
  });

  it("projects directory candidates with trailing slash and folder icon", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ items: [
        { rel: "src", name: "src", kind: "dir" },
        { rel: "README.md", name: "README.md", kind: "file" },
      ] }), { status: 200 }));
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never, fetchImpl: fetchImpl as never });
    const result = await source.candidates({ sessionId: SESSION_ID }, { query: "", position: "inline", signal: new AbortController().signal });
    expect(result).toEqual([
      { name: "src/", icon: "📁" },
      { name: "README.md" },
    ]);
  });

  it("returns dir insert with trailing-slash ref, label and clipboard", () => {
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never });
    const outcome = source.onPick({
      candidate: { name: "docs/plans/" },
      session: { sessionId: SESSION_ID },
      position: "inline",
      via: "enter",
      span: { start: 0, end: 3, draftRev: 1 },
    });
    expect(outcome).toEqual({
      insert: {
        source: "file",
        ref: "docs/plans/",
        label: "plans/",
        clipboardText: "@docs/plans/",
      },
    });
  });

  it("labels a single-segment dir chip with the slash only", () => {
    const source = createFileSource({ sessions: sessionsWith("C:\\proj") as never });
    const outcome = source.onPick({
      candidate: { name: "src/" },
      session: { sessionId: SESSION_ID },
      position: "inline",
      via: "enter",
      span: { start: 0, end: 3, draftRev: 1 },
    });
    expect(outcome).toEqual({
      insert: {
        source: "file",
        ref: "src/",
        label: "src/",
        clipboardText: "@src/",
      },
    });
  });
});
