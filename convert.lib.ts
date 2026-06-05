import { spawn } from "node:child_process";
import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Command } from "commander";

export const COMPRESSION_PRESETS = [
  { value: 3, label: "Small", hint: "~80–96 kbps, smallest files" },
  { value: 5, label: "Balanced", hint: "~112 kbps, recommended" },
  { value: 7, label: "High", hint: "~128–160 kbps" },
  { value: 9, label: "Best", hint: "~192+ kbps, largest files" },
] as const;

export const COMPRESSION_BY_NAME: Record<string, number> = {
  small: 3,
  balanced: 5,
  high: 7,
  best: 9,
};

export const DEFAULT_JOBS = 4;

export type CliOptions = {
  project?: string;
  quality?: number;
  force: boolean;
  dryRun: boolean;
  list: boolean;
  interactive: boolean;
  jobs: number;
};

export type ParseResult =
  | { ok: true; options: CliOptions }
  | { ok: false; error: string };

export type ConversionWork = {
  src: string;
  dst: string;
};

export type ConversionOutcome =
  | { status: "converted"; src: string; dst: string; srcBytes: number; dstBytes: number }
  | { status: "skipped"; src: string; dst: string }
  | { status: "failed"; src: string; dst: string; error: string }
  | { status: "planned"; src: string; dst: string; srcBytes?: number };

export function resolveCompressionName(name: string): number | null {
  const quality = COMPRESSION_BY_NAME[name.toLowerCase()];
  return quality ?? null;
}

export function outputPathFor(inputFile: string, projectDir: string): string {
  const relative = path.relative(projectDir, inputFile);
  const parsed = path.parse(relative);
  const oggRelative = path.join(parsed.dir, `${parsed.name}.ogg`);
  return path.join(projectDir, "output", oggRelative);
}

export async function discoverMp3s(projectDir: string): Promise<string[]> {
  const outputDir = path.join(projectDir, "output");
  const files: string[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (fullPath !== outputDir && !fullPath.startsWith(outputDir + path.sep)) {
          await walk(fullPath);
        }
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".mp3")) {
        if (!fullPath.startsWith(outputDir + path.sep) && fullPath !== outputDir) {
          files.push(fullPath);
        }
      }
    }
  }

  await walk(projectDir);
  return files.sort();
}

export async function shouldSkip(
  src: string,
  dst: string,
  force: boolean,
): Promise<boolean> {
  if (force) return false;
  try {
    const [srcStat, dstStat] = await Promise.all([stat(src), stat(dst)]);
    return dstStat.mtimeMs >= srcStat.mtimeMs;
  } catch {
    return false;
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function compressionRatio(srcBytes: number, dstBytes: number): string {
  if (srcBytes <= 0) return "n/a";
  const pct = Math.round((1 - dstBytes / srcBytes) * 100);
  if (pct > 0) return `${pct}% smaller`;
  if (pct < 0) return `${Math.abs(pct)}% larger`;
  return "same size";
}

export function formatSizeLine(
  name: string,
  srcBytes: number,
  dstBytes: number,
): string {
  return `  ${name}: ${formatBytes(srcBytes)} -> ${formatBytes(dstBytes)} (${compressionRatio(srcBytes, dstBytes)})`;
}

export function parseCliOptions(argv: string[] = process.argv): ParseResult {
  const program = new Command()
    .name("convert")
    .description("Convert MP3 files to compressed OGG (Vorbis)")
    .option("-p, --project <path>", "Project folder under project/ (skips picker)")
    .option("-q, --quality <n>", "Vorbis quality 0-10 (skips compression picker)")
    .option(
      "-c, --compression <level>",
      "Preset: small, balanced, high, best (skips compression picker)",
    )
    .option("-j, --jobs <n>", "Parallel FFmpeg jobs", String(DEFAULT_JOBS))
    .option("--force", "Re-encode even if output already exists", false)
    .option("--dry-run", "Show planned conversions without encoding", false)
    .option("--list", "List available projects under project/", false)
    .exitOverride();

  let parsed: {
    project?: string;
    quality?: string;
    compression?: string;
    jobs: string;
    force: boolean;
    dryRun: boolean;
    list: boolean;
  };

  try {
    const args = argv[0]?.endsWith(".ts") || argv[0]?.includes("bun") ? argv.slice(2) : argv;
    program.parse(args, { from: "user" });
    parsed = program.opts();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }

  if (parsed.quality !== undefined && parsed.compression !== undefined) {
    return { ok: false, error: "use either --quality or --compression, not both" };
  }

  let quality: number | undefined;
  if (parsed.quality !== undefined) {
    quality = Number(parsed.quality);
    if (!Number.isInteger(quality) || quality < 0 || quality > 10) {
      return { ok: false, error: "quality must be an integer from 0 to 10" };
    }
  } else if (parsed.compression !== undefined) {
    const preset = resolveCompressionName(parsed.compression);
    if (preset === null) {
      return {
        ok: false,
        error: "compression must be one of: small, balanced, high, best",
      };
    }
    quality = preset;
  }

  const jobs = Number(parsed.jobs);
  if (!Number.isInteger(jobs) || jobs < 1) {
    return { ok: false, error: "jobs must be an integer >= 1" };
  }

  return {
    ok: true,
    options: {
      project: parsed.project,
      quality,
      force: parsed.force,
      dryRun: parsed.dryRun,
      list: parsed.list,
      interactive: quality === undefined,
      jobs,
    },
  };
}

function runFfmpeg(src: string, dst: string, quality: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        src,
        "-c:a",
        "libvorbis",
        "-q:a",
        String(quality),
        "-y",
        dst,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );

    let stderr = "";
    proc.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `ffmpeg exited with code ${code}`));
    });
    proc.on("error", reject);
  });
}

export async function convertFile(
  src: string,
  dst: string,
  quality: number,
): Promise<void> {
  await mkdir(path.dirname(dst), { recursive: true });
  await runFfmpeg(src, dst, quality);
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}

export async function buildWorkList(
  mp3Files: string[],
  projectDir: string,
  force: boolean,
): Promise<{ work: ConversionWork[]; skipped: string[] }> {
  const work: ConversionWork[] = [];
  const skipped: string[] = [];

  for (const src of mp3Files) {
    const dst = outputPathFor(src, projectDir);
    if (await shouldSkip(src, dst, force)) {
      skipped.push(src);
    } else {
      work.push({ src, dst });
    }
  }

  return { work, skipped };
}

export async function runConversions(
  work: ConversionWork[],
  quality: number,
  jobs: number,
  dryRun: boolean,
  onProgress?: (done: number, total: number, current?: string) => void,
): Promise<ConversionOutcome[]> {
  if (work.length === 0) return [];

  let done = 0;
  const total = work.length;

  const runOne = async (item: ConversionWork): Promise<ConversionOutcome> => {
    if (dryRun) {
      let srcBytes: number | undefined;
      try {
        srcBytes = (await stat(item.src)).size;
      } catch {
        srcBytes = undefined;
      }
      done++;
      onProgress?.(done, total, path.basename(item.src));
      return { status: "planned", src: item.src, dst: item.dst, srcBytes };
    }

    try {
      const srcBytes = (await stat(item.src)).size;
      await convertFile(item.src, item.dst, quality);
      const dstBytes = (await stat(item.dst)).size;
      done++;
      onProgress?.(done, total, path.basename(item.src));
      return {
        status: "converted",
        src: item.src,
        dst: item.dst,
        srcBytes,
        dstBytes,
      };
    } catch (err) {
      done++;
      onProgress?.(done, total, path.basename(item.src));
      const error = err instanceof Error ? err.message : String(err);
      return { status: "failed", src: item.src, dst: item.dst, error };
    }
  };

  return mapWithConcurrency(work, jobs, runOne);
}

export function summarizeSizes(outcomes: ConversionOutcome[]): {
  totalSrc: number;
  totalDst: number;
  lines: string[];
} {
  let totalSrc = 0;
  let totalDst = 0;
  const lines: string[] = [];

  for (const outcome of outcomes) {
    if (outcome.status === "converted") {
      totalSrc += outcome.srcBytes;
      totalDst += outcome.dstBytes;
      lines.push(
        formatSizeLine(path.basename(outcome.src), outcome.srcBytes, outcome.dstBytes),
      );
    }
  }

  return { totalSrc, totalDst, lines };
}

export function checkFfmpegAvailable(): boolean {
  return Boolean(Bun.which("ffmpeg"));
}

export async function listProjects(projectsRoot: string): Promise<string[]> {
  try {
    const entries = await readdir(projectsRoot, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => path.join(projectsRoot, e.name))
      .sort();
  } catch {
    return [];
  }
}

export async function resolveProjectPath(
  raw: string,
  projectRoot: string,
  projectsRoot: string,
): Promise<string> {
  let resolved = path.isAbsolute(raw) ? raw : path.join(projectRoot, raw);
  resolved = path.resolve(resolved);

  try {
    const s = await stat(resolved);
    if (s.isDirectory()) return resolved;
  } catch {
    // continue
  }

  const candidate = path.resolve(projectsRoot, raw);
  try {
    const s = await stat(candidate);
    if (s.isDirectory()) return candidate;
  } catch {
    // continue
  }

  return resolved;
}
