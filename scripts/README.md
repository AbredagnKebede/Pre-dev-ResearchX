# Dev TMUX && LocalStack S3 Quick Guide

This folder contains scripts and commands to run the full ResearchX dev stack with `tmux`.

## Start / Stop / Reattach

- Start all services in tmux:
  - `npm run dev:tmux`
- Stop all services (kills tmux session):
  - `npm run dev:tmux:stop`
- Reattach to running session:
  - `npm run dev:tmux:attach`

Session name used by scripts:
- `researchx-dev`

Research worker output is streamed to a log file while tmux runs (truncated on each `dev:tmux` start):
- `logs/dev/research.log`

## LocalStack S3 (development)

Use LocalStack to emulate AWS S3 with the same AWS SDK flow used in production.

- Start LocalStack:
  - `docker-compose up -d localstack`
- Check LocalStack health:
  - `./scripts/localstack/healthcheck.sh`
- Follow LocalStack logs:
  - `docker-compose logs -f localstack`

Bucket bootstrap is automatic on startup via:
- `scripts/localstack/init/ready.d/10-create-s3-bucket.sh`

Expected local env values:
- `AWS_ENDPOINT_URL=http://localhost:4566`
- `S3_FORCE_PATH_STYLE=true`
- `S3_BUCKET_NAME=researchx-dev-documents`
- `AWS_ACCESS_KEY_ID=test`
- `AWS_SECRET_ACCESS_KEY=test`
- `LOCALSTACK_AUTH_TOKEN=ls-...` (required by current LocalStack image versions)

## Navigation inside tmux

- Prefix key: `Ctrl+b`
- Next window: `Ctrl+b`, then `n`
- Previous window: `Ctrl+b`, then `p`
- Jump to window number: `Ctrl+b`, then `0..9`
- Detach from session (keep processes running): `Ctrl+b`, then `d`

## Scroll backend logs (or any window)

1. Go to the backend window (`Ctrl+b`, then its window number)
2. Enter copy/scroll mode: `Ctrl+b`, then `[`
3. Scroll with arrow keys / PgUp / PgDn
4. Exit scroll mode: `q`

## Copy text in tmux

In copy mode:

1. `Space` to start selection
2. Move cursor to select text
3. `Enter` to copy into tmux buffer

Use copied text from tmux buffer:

- Print buffer to terminal:
  - `tmux show-buffer`
- Save buffer to file:
  - `tmux save-buffer /tmp/tmux-copy.txt`
- Paste buffer in tmux:
  - `Ctrl+b`, then `]`

## Reliable full log capture (recommended)

Copy full backend pane history to a file:

- `tmux capture-pane -pt researchx-dev:backend -S -200000 > /tmp/backend.log`

View with pager:

- `less /tmp/backend.log`

## Copy full backend log to system clipboard

Wayland:

- `tmux capture-pane -pt researchx-dev:backend -S -200000 | wl-copy`

X11:

- `tmux capture-pane -pt researchx-dev:backend -S -200000 | xclip -selection clipboard`

## Optional quality-of-life tmux settings (current session)

- Enable mouse scroll/select:
  - `tmux set -g mouse on`
- Increase scrollback history:
  - `tmux set -g history-limit 200000`

These two commands affect your current tmux server session. Add them to your tmux config if you want them always enabled.
