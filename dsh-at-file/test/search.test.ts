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

  it("matches mixed-case queries case-insensitively", async () => {
    const root = await fixture();
    await writeFile(join(root, "README.md"), "x");
    const files = await searchFiles(root, "ReadMe", { exclude: DEFAULT_EXCLUDE });
    expect(files.map((f) => f.rel)).toEqual(["README.md"]);
  });

  it("ranks rel-prefix above basename-substring above rel-substring", async () => {
    const root = await fixture();
    await mkdir(join(root, "lib"), { recursive: true });
    await mkdir(join(root, "src", "lib-docs"), { recursive: true });
    await writeFile(join(root, "lib", "utils.ts"), "x");
    await writeFile(join(root, "src", "my-lib.ts"), "x");
    await writeFile(join(root, "src", "lib-docs", "guide.md"), "x");
    const files = await searchFiles(root, "lib", { exclude: DEFAULT_EXCLUDE });
    expect(files.map((f) => f.rel)).toEqual(["lib/utils.ts", "src/my-lib.ts", "src/lib-docs/guide.md"]);
  });

  it("skips symlinked directories without following them", async (ctx) => {
    const root = await fixture();
    await mkdir(join(root, "real"), { recursive: true });
    await writeFile(join(root, "real", "a.ts"), "x");
    try {
      await symlink("real", join(root, "loop"), "dir");
    } catch (err) {
      // Windows 未开启开发者模式/无管理员权限时禁止创建符号链接（EPERM/EACCES），
      // 该用例依赖环境能力，跳过而不是失败。
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EPERM" || code === "EACCES") {
        ctx.skip();
        return;
      }
      throw err;
    }
    for (let i = 0; i < 10; i += 1) await writeFile(join(root, "f" + i + ".ts"), "x");
    const files = await searchFiles(root, "", { exclude: [], maxResults: 50 });
    expect(files).toHaveLength(11);
    expect(files.map((f) => f.rel)).toContain("real/a.ts");
    expect(files.every((f) => f.rel !== "loop/a.ts")).toBe(true);
  });

  it("stops walking early once the result cap is reached for an empty query", async () => {
    const root = await fixture();
    for (let i = 0; i < 10; i += 1) await writeFile(join(root, "f" + i + ".ts"), "x");
    const files = await searchFiles(root, "", { exclude: [], maxResults: 3 });
    expect(files.map((f) => f.rel)).toEqual(["f0.ts", "f1.ts", "f2.ts"]);
  });

  it("respects the maxEntries budget", async () => {
    const root = await fixture();
    for (let i = 0; i < 10; i += 1) await writeFile(join(root, "f" + i + ".ts"), "x");
    const files = await searchFiles(root, "", { exclude: [], maxEntries: 5 });
    expect(files.map((f) => f.rel)).toEqual(["f0.ts", "f1.ts", "f2.ts", "f3.ts", "f4.ts"]);
  });

  it("tolerates directories that cannot be opened (defensive opendir skip)", async () => {
    // A deterministic unopenable subdirectory cannot be constructed portably:
    // broken directory symlinks are already skipped by the anti-cycle guard,
    // and ACL/race failures are not reproducible in a unit test. The opendir
    // try/catch in walk() is defensive; pin the tolerance at the root (a
    // missing root yields [] without throwing) and assert a normal walk
    // still completes and returns results.
    const root = await fixture();
    await mkdir(join(root, "ok"), { recursive: true });
    await writeFile(join(root, "ok", "a.ts"), "x");
    const files = await searchFiles(root, "", { exclude: [] });
    expect(files.map((f) => f.rel)).toContain("ok/a.ts");
    const missing = await searchFiles(join(root, "does-not-exist"), "", { exclude: [] });
    expect(missing).toEqual([]);
  });
});
