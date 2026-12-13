# claude-desktop-statusline

A lightweight Claude Code Desktop UI plugin (`usage-band`) that renders a live, responsive statusline directly above the prompt input — showing context usage, 5-hour / 7-day rate-limit quotas, estimated session cost, output speed (`t/s`), and time-to-first-token (`ttft`), plus an on-demand `/usage-log` pane.

![Claude Desktop Statusline Preview](assets/preview.png)

## Features

- **Context window (`ctx`)** — Vertical fill gauge, percentage, and human-readable token count (e.g. `68% 271.8k`).
- **Rate-limit quotas (`5h`, `7d`)** — Live usage percentage, vertical fill gauge, and countdown timer until reset.
- **Session cost (estimate)** — Running USD cost for the current session. Per Claude Code's plugin API guidance, session cost is a client-side estimate priced locally rather than authoritative billing data (and on subscription plans, included usage is not billed in dollars).
- **Throughput (`t/s`) & latency (`ttft`)** — Rolling 10-minute average output tokens/sec and time-to-first-token.
- **Color-coded thresholds** — Green (`< 50%`), yellow (`50–69%`), orange (`70–84%`), and red (`≥ 85%`).
- **Responsive layout** — Gracefully drops secondary details on narrower windows so the bar stays on a single line.
- **Usage Log pane (`/usage-log`)** — Opened on demand via `/usage-log` (not auto-opened on session start). Displays a scrollable, newest-first monospaced history of up to the last 200 model steps (timestamp, model/subagent, output tokens, `t/s`, `ttft`, estimated `$ total`, and per-step `Δ$`), with horizontal overflow scrolling for narrow panes and a compact two-line summary (`steps · Δ$` and latest `t/s · ttft`) when rendered in widget placement.

## Installation

1. Clone this repository into `~/.claude/mods/usage-band`:

   ```bash
   mkdir -p ~/.claude/mods
   git clone https://github.com/iosmand/claude-desktop-statusline.git ~/.claude/mods/usage-band
   ```

2. Create (or update) `~/.claude/mods/.claude-plugin/marketplace.json` to register the local plugin:

   ```json
   {
     "name": "local-mods",
     "owner": { "name": "local" },
     "plugins": [
       {
         "name": "usage-band",
         "source": "./usage-band",
         "description": "Prompt-above band with ctx, 5h/7d quota, estimated session cost, t/s, ttft, and /usage-log pane"
       }
     ]
   }
   ```

3. Enable the local marketplace and plugin in `~/.claude/settings.json` (replace `/path/to/your/home` with your actual home directory path):

   ```json
   {
     "extraKnownMarketplaces": {
       "local-mods": {
         "source": {
           "source": "directory",
           "path": "/path/to/your/home/.claude/mods"
         }
       }
     },
     "enabledPlugins": {
       "usage-band@local-mods": true
     }
   }
   ```

4. Restart Claude Code Desktop.

## Usage

- The statusline appears automatically above the prompt box on the Desktop surface once a session starts.
- Run `/usage-log` at any time to open the per-step **Usage log** pane on demand. The command reports whether the pane was placed (without starting a model turn); the full pane shows a scrollable, newest-first history of up to 200 steps in the current session, while widget placement shows a compact two-line summary of total logged steps, `Δ$` sum, and the latest step's `t/s` and `ttft`.
- Cost figures (`$` and `Δ$`) are client-side estimates and should not be treated as authoritative billing data.

## Development

`tsconfig.json` extends `./.claude-plugin/types/tsconfig.json`, which Claude Code generates automatically on first plugin load (and is gitignored). Once generated, type-check and validate the plugin with:

```bash
tsc --noEmit
claude plugin validate .
```

## Project Structure

```text
.
├── .claude-plugin/
│   └── plugin.json        # Plugin manifest
├── hooks/
│   ├── hooks.json         # Hook entrypoints
│   └── register.tsx       # Statusline & usage-log implementation
├── types/
│   └── index.d.ts         # Plugin state type definitions
├── assets/
│   └── preview.png        # Screenshot
├── tsconfig.json
├── LICENSE
└── README.md
```

## License

[MIT](LICENSE) — free to use, modify, redistribute, or sell, provided as-is.
