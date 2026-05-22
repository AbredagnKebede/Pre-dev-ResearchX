#!/usr/bin/env bash
set -euo pipefail

SESSION="researchx-dev"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RESEARCH_LOG_DIR="$ROOT/logs/dev"
RESEARCH_LOG="$RESEARCH_LOG_DIR/research.log"

mkdir -p "$RESEARCH_LOG_DIR"
: >"$RESEARCH_LOG"

tmux has-session -t "$SESSION" 2>/dev/null && tmux kill-session -t "$SESSION"

tmux new-session -d -s "$SESSION" -n frontend "cd $ROOT && npm run dev -w frontend"
tmux new-window  -t "$SESSION" -n backend      "cd $ROOT && npm run dev -w backend"
tmux new-window  -t "$SESSION" -n email        "cd $ROOT && npm run dev -w @researchx/email-worker"
tmux new-window  -t "$SESSION" -n pdf          "cd $ROOT && npm run dev -w @researchx/pdf-worker"
tmux new-window  -t "$SESSION" -n export       "cd $ROOT && npm run dev -w @researchx/export-worker"
tmux new-window  -t "$SESSION" -n retention    "cd $ROOT && npm run dev -w @researchx/retention-worker"
tmux new-window  -t "$SESSION" -n monitoring   "cd $ROOT && npm run dev -w @researchx/monitoring-worker"
tmux new-window  -t "$SESSION" -n digest       "cd $ROOT && npm run dev -w @researchx/digest-worker"
tmux new-window  -t "$SESSION" -n embeddings   "cd $ROOT && npm run dev -w @researchx/embeddings-worker"
tmux new-window  -t "$SESSION" -n research     "cd $ROOT && npm run dev -w @researchx/research-worker 2>&1 | tee -a $RESEARCH_LOG"

tmux attach -t "$SESSION"