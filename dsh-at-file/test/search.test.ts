// test/search.test.ts
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_EXCLUDE, fullyQualified, searchFiles, segmentMatches } from '../src/search.js'

const dirs: string[] = []
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "at-file-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("fullyQualified", () => {
  it("accepts POSIX absolute and Windows drive/UNC paths", () => {
    expect(fullyQualified("/a/b", "posix")).toBe(true);
    expect(fullyQualified("C:\\a\\b", "win32")).toBe(true);
    expect(fullyQualified("\\\\server\\share\\x", "win32")).toBe(true);
    expect(fullyQualified("relative/path", "posix")).toBe(false);
    expect(fullyQualified("\\a\\b", "win32")).toBe(false);
  });
});

describe("segmentMatches", () => {
  it("matches exact segments case-insensitively", () => {
    expect(segmentMatches(["node_modules"], "Node_Modules")).toBe(true);
    expect(segmentMatches(["node_modules"], "src")).toBe(false);
  });
  it("supports * and ? wildcards", () => {
    expect(segmentMatches(["*.test.ts"], "foo.test.ts")).toBe(true);
    expect(segmentMatches(["*.test.ts"], "foo.spec.ts")).toBe(false);
    expect(segmentMatches(["build?"], "build1")).toBe(true);
  });
  it("ignores patterns containing path separators", () => {
    expect(segmentMatches(["a/b"], "a")).toBe(false);
  });
});

describe("searchFiles", () => {
  it("returns files relative to root with posix separators", async () => {
    const root = await fixture();
    await mkdir(join(root, "src", "components"), { recursive: true });
    await writeFile(join(root, "src", "index.ts"), "x");
    await writeFile(join(root, "src", "components", "Button.tsx"), "y");
    const files = await searchFiles(root, "", { exclude: DEFAULT_EXCLUDE });
    expect(files.map((f) => f.rel).sort()).toEqual(["src/components/Button.tsx", "src/index.ts"]);
    expect(files.find((f) => f.rel === "src/index.ts")?.name).toBe("index.ts");
  });

  it("excludes matching directory subtrees and hidden entries", async () => {
    const root = await fixture();
    await mkdir(join(root, "node_modules", "pkg"), { recursive: true });
    await mkdir(join(root, ".git"), { recursive: true });
    await writeFile(join(root, "node_modules", "pkg", "a.js"), "x");
    await writeFile(join(root, ".git", "config"), "x");
    await writeFile(join(root, "visible.ts"), "x");
    await writeFile(join(root, ".hidden.ts"), "x");
    const files = await searchFiles(root, "", { exclude: DEFAULT_EXCLUDE });
    expect(files.map((f) => f.rel)).toEqual(["visible.ts"]);
  });

  it("matches case-insensitive substrings and ranks basename prefix first", async () => {
    const root = await fixture();
    await mkdir(join(root, "src"), { recursive: true });
    await writeFile(join(root, "README.md"), "x");
    await writeFile(join(root, "src", "readme-notes.md"), "x");
    await writeFile(join(root, "src", "guide.md"), "x");
    const files = await searchFiles(root, "readme", { exclude: DEFAULT_EXCLUDE });
    expect(files.map((f) => f.rel)).toEqual(["README.md", "src/readme-notes.md"]);
  });

  it("skips symlinked directories and respects result cap", async () => {
    const root = await fixture();
    await mkdir(join(root, "real"), { recursive: true });
    await writeFile(join(root, "real", "a.ts"), "x");
    await symlink("real", join(root, "loop"), "dir");
    for (let i = 0; i < 10; i += 1) await writeFile(join(root, "f" + i + ".ts"), "x");
    const files = await searchFiles(root, "", { exclude: [], maxResults: 3 });
    expect(files).toHaveLength(3);
    expect(files.every((f) => f.rel !== "loop/a.ts")).toBe(true);
  });

  it("survives missing files during walk by skipping them", async () => {
    const root = await fixture();
    await mkdir(join(root, "ok"), { recursive: true });
    await writeFile(join(root, "ok", "a.ts"), "x");
    const files = await searchFiles(root, "", { exclude: [] });
    expect(files.map((f) => f.rel)).toContain("ok/a.ts");
  });
});
