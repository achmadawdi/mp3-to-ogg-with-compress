#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { mkdir, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as clack from "@clack/prompts";
import { Command } from "commander";

const PROJECT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROJECTS_ROOT = path.join(PROJECT_ROOT, "project");

type Options = {
  project?: string;
  quality: number;
  force: boolean;
  dryRun: boolean;
  list: boolean;
};

function checkFfmpeg(): void {
  if (!Bun.which("ffmpeg")) {
    console.error(
      "Error: ffmpeg not found on PATH.\n" +
        "Install FFmpeg and ensure it is available in your terminal:\n" +
        "  Windows: winget install Gyan.FFmpeg\n" +
        "  https://ffmpeg.org/download.html",
    );
    process.exit(1);
  }
}

async function discoverMp3s(projectDir: string): Promise<string[]> {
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

function outputPathFor(inputFile: string, projectDir: string): string {
  const relative = path.relative(projectDir, inputFile);
  const parsed = path.parse(relative);
  const oggRelative = path.join(parsed.dir, `${parsed.name}.ogg`);
  return path.join(projectDir, "output", oggRelative);
}

async function shouldSkip(src: string, dst: string, force: boolean): Promise<boolean> {
  if (force) return false;
  try {
    const [srcStat, dstStat] = await Promise.all([stat(src), stat(dst)]);
    return dstStat.mtimeMs >= srcStat.mtimeMs;
  } catch {
    return false;
  }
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

async function convertFile(src: string, dst: string, quality: number): Promise<void> {
  await mkdir(path.dirname(dst), { recursive: true });
  await runFfmpeg(src, dst, quality);
}

async function listProjects(): Promise<string[]> {
  try {
    const entries = await readdir(PROJECTS_ROOT, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory())
      .map((e) => path.join(PROJECTS_ROOT, e.name))
      .sort();
  } catch {
    return [];
  }
}

function formatProjectChoice(projectDir: string, mp3Count: number): string {
  const label = mp3Count === 1 ? "file" : "files";
  return `${path.basename(projectDir)} (${mp3Count} MP3 ${label})`;
}

async function resolveProjectPath(raw: string): Promise<string> {
  let resolved = path.isAbsolute(raw) ? raw : path.join(PROJECT_ROOT, raw);
  resolved = path.resolve(resolved);

  try {
    const s = await stat(resolved);
    if (s.isDirectory()) return resolved;
  } catch {
    // continue
  }

  const candidate = path.resolve(PROJECTS_ROOT, raw);
  try {
    const s = await stat(candidate);
    if (s.isDirectory()) return candidate;
  } catch {
    // continue
  }

  return resolved;
}

async function selectProjectFolder(): Promise<string> {
  const projects = await listProjects();
  if (projects.length === 0) {
    console.error(`Error: no projects found under ${PROJECTS_ROOT}`);
    process.exit(1);
  }

  const options: { value: string; label: string }[] = [];
  for (const projectDir of projects) {
    const count = (await discoverMp3s(projectDir)).length;
    options.push({
      value: projectDir,
      label: formatProjectChoice(projectDir, count),
    });
  }

  clack.intro("MP3 to OGG converter");
  const selected = await clack.select({
    message: "Select project to convert",
    options,
  });

  if (clack.isCancel(selected)) {
    clack.cancel("Cancelled.");
    process.exit(0);
  }

  return selected as string;
}

async function printProjects(): Promise<void> {
  const projects = await listProjects();
  if (projects.length === 0) {
    console.log(`No projects found under ${PROJECTS_ROOT}`);
    return;
  }
  console.log("Available projects:");
  for (const projectDir of projects) {
    const rel = path.relative(PROJECT_ROOT, projectDir);
    const count = (await discoverMp3s(projectDir)).length;
    console.log(`  ${rel} (${count} MP3 files)`);
  }
}

function parseCli(): Options {
  const program = new Command()
    .name("convert")
    .description("Convert MP3 files to compressed OGG (Vorbis)")
    .option("-p, --project <path>", "Project folder under project/ (skips picker)")
    .option("-q, --quality <n>", "Vorbis quality 0-10", "5")
    .option("--force", "Re-encode even if output already exists", false)
    .option("--dry-run", "Show planned conversions without encoding", false)
    .option("--list", "List available projects under project/", false);

  program.parse();
  const opts = program.opts<{
    project?: string;
    quality: string;
    force: boolean;
    dryRun: boolean;
    list: boolean;
  }>();

  const quality = Number(opts.quality);
  if (!Number.isInteger(quality) || quality < 0 || quality > 10) {
    console.error("Error: quality must be an integer from 0 to 10");
    process.exit(1);
  }

  return {
    project: opts.project,
    quality,
    force: opts.force,
    dryRun: opts.dryRun,
    list: opts.list,
  };
}

async function main(): Promise<number> {
  const opts = parseCli();

  if (opts.list) {
    await printProjects();
    return 0;
  }

  const projectDir = opts.project
    ? await resolveProjectPath(opts.project)
    : await selectProjectFolder();

  let projectStat;
  try {
    projectStat = await stat(projectDir);
  } catch {
    projectStat = null;
  }

  if (!projectStat?.isDirectory()) {
    console.error(`Error: project folder not found: ${projectDir}`);
    await printProjects();
    console.error("\nUse --list to see available projects.");
    return 1;
  }

  const outputDir = path.join(projectDir, "output");
  const mp3Files = await discoverMp3s(projectDir);

  if (mp3Files.length === 0) {
    console.log(`No MP3 files found in ${projectDir}`);
    return 0;
  }

  if (!opts.dryRun) {
    checkFfmpeg();
  }

  let converted = 0;
  let skipped = 0;
  let failed = 0;

  const spinner = opts.dryRun ? null : clack.spinner();
  spinner?.start("Converting...");

  for (const src of mp3Files) {
    const dst = outputPathFor(src, projectDir);

    if (await shouldSkip(src, dst, opts.force)) {
      skipped++;
      continue;
    }

    if (opts.dryRun) {
      console.log(`Would convert: ${path.relative(PROJECT_ROOT, src)}`);
      console.log(`          ->  ${path.relative(PROJECT_ROOT, dst)}`);
      converted++;
      continue;
    }

    spinner?.message(`Converting ${path.basename(src)}...`);

    try {
      await convertFile(src, dst, opts.quality);
      converted++;
    } catch (err) {
      failed++;
      console.error(`\nFailed: ${src}`);
      if (err instanceof Error && err.message) {
        console.error(err.message);
      }
    }
  }

  if (spinner) {
    if (failed > 0) spinner.stop("Conversion finished with errors");
    else spinner.stop("Conversion complete");
  }

  const action = opts.dryRun ? "Planned" : "Done";
  const summary = `${action}: ${converted} converted, ${skipped} skipped, ${failed} failed -> ${path.relative(PROJECT_ROOT, outputDir)}`;

  if (!opts.dryRun && !opts.project) {
    clack.outro(summary);
  } else {
    console.log(summary);
  }

  return failed > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
