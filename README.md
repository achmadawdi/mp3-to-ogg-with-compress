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

## Usage

Run the converter and pick a project with the arrow keys:

```powershell
bun run convert
```

Or:

```powershell
bun convert.ts
```

Skip the menu and pass a project path (useful for scripts):

```powershell
bun convert.ts -p SoundEffect
bun convert.ts -p project/SoundEffect
```

List available projects without converting:

```powershell
bun convert.ts --list
```

Preview conversions without encoding:

```powershell
bun convert.ts --dry-run
```

When you run `bun run convert` interactively, you pick a **compression level** after choosing the project (arrow keys):

| Level | Vorbis `-q` | Approx. bitrate |
|-------|-------------|-----------------|
| Small | 3 | ~80–96 kbps |
| Balanced | 5 | ~112 kbps (default) |
| High | 7 | ~128–160 kbps |
| Best | 9 | ~192+ kbps |

Use flags to skip the compression picker:

```powershell
bun convert.ts --compression small
bun convert.ts --compression balanced
bun convert.ts -c high -p SoundEffect
bun convert.ts --quality 4
```

Re-encode files that already have output:

```powershell
bun convert.ts --force
```

## Quality guide

| Quality | Approx. bitrate | Use case |
|---------|-----------------|----------|
| 3–4 | ~80–96 kbps | Smaller files |
| **5** (default) | ~112 kbps | Balanced |
| 6–7 | ~128–160 kbps | Higher quality |
| 8–10 | ~192+ kbps | Near-transparent |

## CLI reference

| Flag | Default | Description |
|------|---------|-------------|
| `-p`, `--project` | arrow-key picker | Project folder (skips menu when set) |
| (interactive) | compression picker | Small / Balanced / High / Best |
| `-c`, `--compression` | picker | Preset: `small`, `balanced`, `high`, `best` |
| `-q`, `--quality` | picker | Raw Vorbis quality 0–10 |
| `--force` | off | Re-encode existing outputs |
| `--dry-run` | off | Show planned conversions only |
| `--list` | off | List projects under `project/` |
