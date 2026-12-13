# claude-desktop-statusline

A lightweight Claude Code Desktop UI plugin (`usage-band`) that renders a live, responsive statusline directly above the prompt input — showing context usage, 5-hour / 7-day rate-limit quotas, session cost, output speed (`t/s`), and time-to-first-token (`ttft`), plus a per-step usage log pane.

![Claude Desktop Statusline Preview](assets/preview.png)

## Features

- **Context window (`ctx`)** — Vertical fill gauge, percentage, and human-readable token count (e.g. `68% 271.8k`).
- **Rate-limit quotas (`5h`, `7d`)** — Live usage percentage, vertical fill gauge, and countdown timer until reset.
- **Session cost** — Running USD cost for the current session.
- **Throughput (`t/s`) & latency (`ttft`)** — Rolling 10-minute average output tokens/sec and time-to-first-token.
- **Color-coded thresholds** — Green (`< 50%`), yellow (`50–69%`), orange (`70–84%`), and red (`≥ 85%`).
- **Responsive layout** — Gracefully drops secondary details on narrower windows so the bar stays on a single line.
- **Usage Log pane (`/usage-log`)** — Opens a live table of the last 200 turns/steps with timestamp, model/subagent, output tokens, `t/s`, `ttft`, total `$`, and per-step `Δ$`.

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
         "description": "Prompt-above band with ctx, 5h/7d quota, cost, t/s and ttft"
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
- Run `/usage-log` at any time to open or reopen the per-step **Usage log** pane.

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
