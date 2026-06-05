import { mkdtemp, mkdir, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  discoverMp3s,
  outputPathFor,
  parseCliOptions,
  resolveCompressionName,
  shouldSkip,
} from "./convert.lib.ts";

const tempDirs: string[] = [];

async function makeTempProject(structure: Record<string, string | null>): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "convert-test-"));
  tempDirs.push(root);

  for (const [rel, content] of Object.entries(structure)) {
    const full = path.join(root, rel);
    await mkdir(path.dirname(full), { recursive: true });
    if (content !== null) {
      await writeFile(full, content);
    }
  }

  return root;
}

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("outputPathFor", () => {
  test("flat mp3 maps to output/", () => {
    const project = "C:\\game\\project\\SoundEffect";
    const src = path.join(project, "track.mp3");
    expect(outputPathFor(src, project)).toBe(
      path.join(project, "output", "track.ogg"),
    );
  });

  test("nested mp3 preserves subfolders", () => {
    const project = "/repo/project/foo";
    const src = path.join(project, "sub", "deep", "a.mp3");
    expect(outputPathFor(src, project)).toBe(
      path.join(project, "output", "sub", "deep", "a.ogg"),
    );
  });
});

describe("discoverMp3s", () => {
  test("finds mp3s and ignores output/", async () => {
    const project = await makeTempProject({
      "a.mp3": "mp3",
      "sub/b.mp3": "mp3",
      "output/c.ogg": "ogg",
      "output/d.mp3": "mp3",
      "readme.txt": "txt",
    });

    const files = await discoverMp3s(project);
    expect(files).toHaveLength(2);
    expect(files.some((f) => f.endsWith(`${path.sep}a.mp3`))).toBe(true);
    expect(files.some((f) => f.endsWith(`${path.sep}b.mp3`))).toBe(true);
    expect(files.some((f) => f.includes("output"))).toBe(false);
  });
});

describe("shouldSkip", () => {
  test("returns false when destination missing", async () => {
    const dir = await makeTempProject({ "only.mp3": "x" });
    const src = path.join(dir, "only.mp3");
    const dst = path.join(dir, "output", "only.ogg");
    expect(await shouldSkip(src, dst, false)).toBe(false);
  });

  test("returns true when destination is newer", async () => {
    const dir = await makeTempProject({
      "track.mp3": "x",
      "output/track.ogg": "y",
    });
    const src = path.join(dir, "track.mp3");
    const dst = path.join(dir, "output", "track.ogg");
    const old = new Date("2020-01-01");
    const newer = new Date("2025-01-01");
    await utimes(src, old, old);
    await utimes(dst, newer, newer);
    expect(await shouldSkip(src, dst, false)).toBe(true);
  });

  test("returns false when force is true", async () => {
    const dir = await makeTempProject({
      "track.mp3": "x",
      "output/track.ogg": "y",
    });
    const src = path.join(dir, "track.mp3");
    const dst = path.join(dir, "output", "track.ogg");
    const t = new Date("2025-01-01");
    await utimes(src, t, t);
    await utimes(dst, t, t);
    expect(await shouldSkip(src, dst, true)).toBe(false);
  });
});

describe("resolveCompressionName", () => {
  test("resolves known presets", () => {
    expect(resolveCompressionName("small")).toBe(3);
    expect(resolveCompressionName("Balanced")).toBe(5);
    expect(resolveCompressionName("HIGH")).toBe(7);
    expect(resolveCompressionName("best")).toBe(9);
  });

  test("returns null for unknown preset", () => {
    expect(resolveCompressionName("ultra")).toBeNull();
  });
});

describe("parseCliOptions", () => {
  const base = ["bun", "convert.ts"];

  test("parses compression preset", () => {
    const result = parseCliOptions([...base, "-c", "small", "-p", "foo"]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.options.quality).toBe(3);
      expect(result.options.interactive).toBe(false);
      expect(result.options.project).toBe("foo");
      expect(result.options.jobs).toBe(4);
    }
  });

  test("parses quality flag", () => {
    const result = parseCliOptions([...base, "-q", "5"]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.options.quality).toBe(5);
      expect(result.options.interactive).toBe(false);
    }
  });

  test("rejects quality and compression together", () => {
    const result = parseCliOptions([...base, "-q", "5", "-c", "small"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("not both");
    }
  });

  test("rejects invalid quality", () => {
    const result = parseCliOptions([...base, "-q", "11"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("0 to 10");
    }
  });

  test("defaults to interactive when no quality flags", () => {
    const result = parseCliOptions([...base]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.options.interactive).toBe(true);
      expect(result.options.quality).toBeUndefined();
    }
  });
});
