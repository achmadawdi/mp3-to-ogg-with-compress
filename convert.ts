#!/usr/bin/env bun
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as clack from "@clack/prompts";
import {
  COMPRESSION_PRESETS,
  buildWorkList,
  checkFfmpegAvailable,
  discoverMp3s,
  formatBytes,
  compressionRatio,
  listProjects,
  parseCliOptions,
  resolveProjectPath,
  runConversions,
  summarizeSizes,
  type ConversionOutcome,
} from "./convert.lib.ts";

const PROJECT_ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROJECTS_ROOT = path.join(PROJECT_ROOT, "project");

function exitWithError(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function checkFfmpeg(): void {
  if (!checkFfmpegAvailable()) {
    console.error(
      "Error: ffmpeg not found on PATH.\n" +
        "Install FFmpeg and ensure it is available in your terminal:\n" +
        "  Windows: winget install Gyan.FFmpeg\n" +
        "  https://ffmpeg.org/download.html",
    );
    process.exit(1);
  }
}

function formatProjectChoice(projectDir: string, mp3Count: number): string {
  const label = mp3Count === 1 ? "file" : "files";
  return `${path.basename(projectDir)} (${mp3Count} MP3 ${label})`;
}

async function selectProjectFolder(): Promise<string> {
  const projects = await listProjects(PROJECTS_ROOT);
  if (projects.length === 0) {
    exitWithError(`no projects found under ${PROJECTS_ROOT}`);
  }

  const options: { value: string; label: string }[] = [];
  for (const projectDir of projects) {
    const count = (await discoverMp3s(projectDir)).length;
    options.push({
      value: projectDir,
      label: formatProjectChoice(projectDir, count),
    });
  }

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

async function selectCompressionLevel(): Promise<number> {
  const selected = await clack.select({
    message: "Select compression level",
    options: COMPRESSION_PRESETS.map((preset) => ({
      value: preset.value,
      label: preset.label,
      hint: preset.hint,
    })),
    initialValue: 5,
  });

  if (clack.isCancel(selected)) {
    clack.cancel("Cancelled.");
    process.exit(0);
  }

  return selected as number;
}

async function printProjects(): Promise<void> {
  const projects = await listProjects(PROJECTS_ROOT);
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

function printOutcomes(
  outcomes: ConversionOutcome[],
  skipped: string[],
  interactive: boolean,
  dryRun: boolean,
): void {
  for (const src of skipped) {
    console.log(`  skipped (up-to-date): ${path.basename(src)}`);
  }

  const { totalSrc, totalDst, lines } = summarizeSizes(outcomes);

  if (interactive) {
    if (dryRun) {
      for (const outcome of outcomes) {
        if (outcome.status !== "planned") continue;
        const size =
          outcome.srcBytes !== undefined
            ? ` (${formatBytes(outcome.srcBytes)} source)`
            : "";
        console.log(`Would convert: ${path.relative(PROJECT_ROOT, outcome.src)}${size}`);
        console.log(`          ->  ${path.relative(PROJECT_ROOT, outcome.dst)}`);
      }
    }
    if (lines.length > 0) {
      console.log("\nCompression:");
      for (const line of lines) console.log(line);
    }
    if (totalSrc > 0) {
      console.log(
        `Total: ${formatBytes(totalSrc)} -> ${formatBytes(totalDst)} (${compressionRatio(totalSrc, totalDst)})`,
      );
    }
    return;
  }

  for (const outcome of outcomes) {
    if (outcome.status === "planned") {
      const size =
        outcome.srcBytes !== undefined ? ` (${formatBytes(outcome.srcBytes)} source)` : "";
      console.log(`Would convert: ${path.relative(PROJECT_ROOT, outcome.src)}${size}`);
      console.log(`          ->  ${path.relative(PROJECT_ROOT, outcome.dst)}`);
    }
    if (outcome.status === "failed") {
      console.error(`\nFailed: ${outcome.src}`);
      console.error(outcome.error);
    }
  }

  if (lines.length > 0) {
    console.log("\nCompression:");
    for (const line of lines) console.log(line);
    console.log(
      `Total: ${formatBytes(totalSrc)} -> ${formatBytes(totalDst)} (${compressionRatio(totalSrc, totalDst)})`,
    );
  }
}

async function main(): Promise<number> {
  const parsed = parseCliOptions();
  if (!parsed.ok) {
    exitWithError(parsed.error);
  }
  const opts = parsed.options;

  if (opts.list) {
    await printProjects();
    return 0;
  }

  if (opts.interactive) {
    clack.intro("MP3 to OGG converter");
  }

  const projectDir = opts.project
    ? await resolveProjectPath(opts.project, PROJECT_ROOT, PROJECTS_ROOT)
    : await selectProjectFolder();

  const quality = opts.quality ?? (await selectCompressionLevel());
  const presetLabel =
    COMPRESSION_PRESETS.find((p) => p.value === quality)?.label ??
    `custom (q=${quality})`;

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

  const { work, skipped } = await buildWorkList(mp3Files, projectDir, opts.force);
  const jobs = opts.interactive ? 1 : opts.jobs;

  const spinner = opts.dryRun ? null : clack.spinner();
  const useProgressLine =
    !opts.interactive && !opts.dryRun && process.stdout.isTTY;

  if (spinner) {
    spinner.start("Converting...");
  } else if (useProgressLine && work.length > 0) {
    process.stdout.write(`Converting 0/${work.length}...`);
  }

  const outcomes = await runConversions(
    work,
    quality,
    jobs,
    opts.dryRun,
    (done, total, current) => {
      if (spinner) {
        spinner.message(
          current
            ? `Converting ${done}/${total}: ${current}...`
            : `Converting ${done}/${total}...`,
        );
      } else if (useProgressLine) {
        process.stdout.write(`\rConverting ${done}/${total}...`);
      }
    },
  );

  if (useProgressLine && work.length > 0) {
    process.stdout.write("\n");
  }

  const converted = outcomes.filter(
    (o) => o.status === "converted" || o.status === "planned",
  ).length;
  const failed = outcomes.filter((o) => o.status === "failed").length;

  if (spinner) {
    spinner.stop(failed > 0 ? "Conversion finished with errors" : "Conversion complete");
  }

  printOutcomes(outcomes, skipped, opts.interactive, opts.dryRun);

  const action = opts.dryRun ? "Planned" : "Done";
  const summary =
    `${action}: ${converted} converted, ${skipped.length} skipped, ${failed} failed ` +
    `(${presetLabel}, q=${quality}, jobs=${jobs}) -> ${path.relative(PROJECT_ROOT, outputDir)}`;

  if (opts.interactive && !opts.dryRun) {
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
