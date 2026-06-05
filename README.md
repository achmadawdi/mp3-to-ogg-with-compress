# MP3 to OGG with Compression

Batch-convert MP3 files to compressed OGG (Vorbis) using FFmpeg. Runs on [Bun](https://bun.sh).

## Prerequisites

- **[Bun](https://bun.sh)** 1.0+
- **FFmpeg** on your `PATH`

### Install Bun

**Windows:**

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

**macOS / Linux:**

```bash
curl -fsSL https://bun.sh/install | bash
```

### Install FFmpeg

**Windows:**

```powershell
winget install Gyan.FFmpeg
```

Or download from [ffmpeg.org](https://ffmpeg.org/download.html) and add the `bin` folder to `PATH`.

**macOS / Linux:**

```bash
brew install ffmpeg          # macOS
sudo apt install ffmpeg      # Debian/Ubuntu
```

## Setup

```powershell
bun install
bun test
```

## Folder layout

Each project is one folder under `project/`. Drop MP3 files in the project folder; converted OGG files go in `project/<name>/output/`.

```
project/
  SoundEffect/
    Level-Start-Intro-SFX.mp3
    subfolder/
      another.mp3
    output/
      Level-Start-Intro-SFX.ogg
      subfolder/
        another.ogg
```

### Project folder typo

If you created a folder with the old typo name, rename it locally:

| Old (typo) | Correct |
|------------|---------|
| `SoundNarative-Gautlet` | `SoundNarative-Gauntlet` |

```powershell
Rename-Item project\SoundNarative-Gautlet project\SoundNarative-Gauntlet
```

## Usage

Run the converter and pick a project with the arrow keys:

```powershell
bun run convert
```

Skip the menus (scripts / CI):

```powershell
bun convert.ts -p SoundEffect -c balanced
bun convert.ts -p project/SoundEffect --jobs 4 --force
```

List available projects:

```powershell
bun convert.ts --list
```

Preview without encoding:

```powershell
bun convert.ts --dry-run
```

### Compression levels

Interactive mode shows a picker after you choose the project:

| Level | Vorbis `-q` | Approx. bitrate |
|-------|-------------|-----------------|
| Small | 3 | ~80–96 kbps |
| Balanced | 5 | ~112 kbps (default) |
| High | 7 | ~128–160 kbps |
| Best | 9 | ~192+ kbps |

```powershell
bun convert.ts --compression small
bun convert.ts -c high -p SoundEffect
bun convert.ts --quality 4
```

### Parallel conversion

Non-interactive runs encode up to **4 files at once** by default (`--jobs`). Interactive mode stays sequential for a stable terminal UI.

```powershell
bun convert.ts -p SoundEffect --jobs 8
```

Progress in non-interactive mode: `Converting 3/15...`

### File size summary

After conversion, the CLI prints per-file and total size changes:

```text
  track.mp3: 4.2 MB -> 1.8 MB (57% smaller)
Total: 48.1 MB -> 21.3 MB (56% smaller)
```

## CLI reference

| Flag | Default | Description |
|------|---------|-------------|
| `-p`, `--project` | arrow-key picker | Project folder (skips menu when set) |
| (interactive) | compression picker | Small / Balanced / High / Best |
| `-c`, `--compression` | picker | Preset: `small`, `balanced`, `high`, `best` |
| `-q`, `--quality` | picker | Raw Vorbis quality 0–10 |
| `-j`, `--jobs` | `4` | Parallel FFmpeg jobs (non-interactive only) |
| `--force` | off | Re-encode existing outputs |
| `--dry-run` | off | Show planned conversions only |
| `--list` | off | List projects under `project/` |

## Development

```powershell
bun test
```

CI runs tests and verifies FFmpeg is available on the runner.
