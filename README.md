# via-harness

Via is a bare desktop chat app for Windows and Mac. It lives in [`chat/`](chat/README.md).

The files at the top level are the earlier command-line agent, described below.

> *Non est ad astra mollis e terris via.*  
> There is no easy way from the earth to the stars.  
> — Seneca, *Hercules Furens*

A fresh model instance, a bash tool, one folder. Nothing else.  
Loop: [mini-swe-agent](https://github.com/SWE-agent/mini-swe-agent) 3.1.0. Models: [LiteLLM](https://github.com/BerriAI/litellm) 1.114.2.

## Features

- **One instance, one folder.** Fresh model with no memory. Working directory is the entire world it may touch.
- **Bash only.** The model receives a single tool: run bash commands. It must submit by echoing a sentinel.
- **Sandbox.** `bwrap` (bubblewrap), Docker, or `none` (unconfined). Network off by default. Host secrets never enter the sandbox. Provider keys stay on the host.
- **Budgets.** Step limit, token budget (counts resent history), command timeout, max output tokens.
- **Dispatch.** A controller instance can `spawn` workers. Each worker receives a private copy of one subfolder containing `BRIEF.md` (and only the files placed there). Results return in `NAME.out/`.
- **Epoch slicing.** `slice.py` runs named epochs of a spec concurrently: Testgen writes tests before any implementation exists, tests are frozen, Featuregen implements under `src/` only, then a judge runs the frozen tests. PASS requires the tests to pass with `src/`, fail without it, and skip nothing.
- **Horus contracts.** `role.py` implements the local-reference worker and examiner interfaces used by Horus. JSON in on stdin, JSON out on stdout. Examiner sees the candidate and must observe, not trust claims.
- **Logging outside.** Transcripts and `instances.jsonl` (start, end, steps, tokens, status, sandbox) are written to a logs directory that is never inside an instance folder.
- **One retry.** On a model-call error only. Fresh folder. The failure remains in the ledger.
- **`--add`.** Copy files or directories into the instance folder before the run starts.

## Install

```bash
pip install -r requirements.txt
export HARNESS_MODEL=anthropic/claude-haiku-5-5   # or gemini/..., openai/..., lm_studio/..., ollama_chat/...
```

## Usage

```bash
# single instance
python harness.py DIR BRIEF.md [--add PATH ...]

# controller that can spawn workers
python harness.py DIR BRIEF.md --add SKILLS_DIR --dispatch

# concurrent epochs of a spec
python slice.py SPEC.md epoch1 epoch2 epoch3 --out RUN

# Horus local-reference adapters
./worker   # or worker.cmd on Windows
./examiner # or examiner.cmd
```

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `HARNESS_MODEL` | (required) | LiteLLM model name |
| `HARNESS_API_BASE` | | override API base |
| `HARNESS_STEPS` | 40 | step limit |
| `HARNESS_TOKENS` | 1500000 | token budget (counts resent history) |
| `HARNESS_MAX_OUTPUT` | 16000 | max tokens per model response |
| `HARNESS_CMD_TIMEOUT` | 120 | seconds per bash command |
| `HARNESS_WORKERS` | 4 | concurrent spawned workers |
| `HARNESS_NET` | (off) | set to `1` to allow network |
| `HARNESS_IMAGE` | nikolaik/python-nodejs:... | Docker image when sandbox is docker |
| `HARNESS_SANDBOX` | auto | `bwrap` \| `docker` \| `none` |
| `HARNESS_LOGS` | logs | directory for transcripts and ledger |

Provider keys are the usual LiteLLM environment variables. They never enter the sandbox.

## What it does not do

It does not apply any Patron by itself, schedule a spec's dependency graph or wire epochs together, heal or defer failures, keep Supergit or Canary ledgers, price calls, compact long context, resume a run, or confine disk, memory or CPU use.

Transcripts and the instance ledger live outside every instance folder. One retry, on a model-call error only.
