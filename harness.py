#!/usr/bin/env python3
"""One fresh model instance with a bash tool, confined to one folder. Loop: mini-swe-agent. Models: LiteLLM."""
import json, os, re, shutil, subprocess, sys, threading, time, uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ.setdefault("MSWEA_MODEL_RETRY_STOP_AFTER_ATTEMPT", "2")  # one retry, never a tight loop
os.environ.setdefault("MSWEA_SILENT_STARTUP", "1")
from minisweagent.agents.default import DefaultAgent
from minisweagent.exceptions import LimitsExceeded, Submitted
from minisweagent.models.litellm_model import LitellmModel, litellm

litellm.suppress_debug_info = True
DONE = "COMPLETE_TASK_AND_SUBMIT_FINAL_OUTPUT"
SYSTEM = ("You are one fresh instance with no memory and one tool: bash. Your working folder is all you may use. "
          "Read what you were given, do the task, check your work by running it. Then run "
          f"`echo {DONE} && echo <one line summary>` as its own command.")
SPAWN = (" To commission workers, create folder NAME containing BRIEF.md plus only the files that worker may see, "
         "then run `spawn NAME NAME2 ...` as its own command. Workers run concurrently, each in a private copy, "
         "and results come back in NAME.out/. They see nothing else of yours.")
_log_lock = threading.Lock()


def env_int(name, default):
    return int(os.environ.get(name, default))


def sandbox_mode():
    mode = os.environ.get("HARNESS_SANDBOX") or next((m for m in ("bwrap", "docker") if shutil.which(m)), None)
    if mode not in ("bwrap", "docker", "none"):
        raise SystemExit("No sandbox found. Install bubblewrap or Docker, or set HARNESS_SANDBOX=none (UNCONFINED).")
    return mode


class Sandbox:
    """Runs bash where only `folder` is writable, host secrets are absent and the network is off."""
    def __init__(self, folder, spawn=None):
        self.folder, self.spawn, self.mode = Path(folder).resolve(), spawn, sandbox_mode()
        self.net = os.environ.get("HARNESS_NET") == "1"

    def argv(self, command, name):
        if self.mode == "bwrap":
            return ["bwrap", "--die-with-parent", "--unshare-all", *(["--share-net"] if self.net else []),
                    "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/sbin", "/sbin",
                    "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
                    "--ro-bind-try", "/etc/alternatives", "/etc/alternatives", "--ro-bind-try", "/etc/ssl", "/etc/ssl",
                    "--ro-bind-try", "/opt", "/opt", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
                    "--bind", str(self.folder), "/work", "--chdir", "/work", "--clearenv",
                    "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin", "--setenv", "HOME", "/work",
                    "bash", "-c", command]
        if self.mode == "docker":
            return ["docker", "run", "--rm", "--name", name, "--network", "bridge" if self.net else "none",
                    "-v", f"{self.folder}:/work", "-w", "/work", "-e", "HOME=/work",
                    os.environ.get("HARNESS_IMAGE", "nikolaik/python-nodejs:python3.12-nodejs22"), "bash", "-c", command]
        return ["bash", "-c", command]  # "none": only the working directory is set

    def run(self, command, timeout=None):
        name = "harness-" + uuid.uuid4().hex[:12]
        keep = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TEMP", "TMP") if k in os.environ}
        timeout = timeout or env_int("HARNESS_CMD_TIMEOUT", 120)
        try:
            p = subprocess.run(self.argv(command, name), cwd=self.folder, stdin=subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=timeout,
                               env=keep if self.mode == "none" else None)
            out, code = p.stdout.decode("utf-8", "replace"), p.returncode
        except subprocess.TimeoutExpired:
            if self.mode == "docker":
                subprocess.run(["docker", "kill", name], capture_output=True)
            out, code = f"timed out after {timeout}s", -1
        if len(out) > 12000:
            out = out[:6000] + "\n...[cut]...\n" + out[-6000:]
        return out, code

    def execute(self, action, cwd=""):  # the interface mini-swe-agent calls
        command = action.get("command", "").strip()
        if self.spawn and re.fullmatch(r"spawn( +[\w.-]+)+", command):
            out, code = self.spawn(command.split()[1:]), 0
        else:
            out, code = self.run(command)
        lines = out.lstrip().splitlines()
        if code == 0 and lines and lines[0].strip() == DONE:
            summary = "\n".join(lines[1:])
            raise Submitted({"role": "exit", "content": summary,
                             "extra": {"exit_status": "Submitted", "submission": summary}})
        return {"output": out, "returncode": code, "exception_info": ""}

    def get_template_vars(self):
        return {}

    def serialize(self):
        return {"info": {"sandbox": self.mode, "network": self.net}}


class Model(LitellmModel):
    """LiteLLM adapter plus a token budget."""
    tokens = 0
    abort_exceptions = [*LitellmModel.abort_exceptions, LimitsExceeded]  # a spent budget is not retried

    def _query(self, messages, **kwargs):
        if self.tokens >= env_int("HARNESS_TOKENS", 1500000):
            raise LimitsExceeded({"role": "exit", "content": "TokenBudget",
                                  "extra": {"exit_status": "TokenBudget", "submission": ""}})
        response = super()._query(messages, **kwargs)
        self.tokens += getattr(response.usage, "total_tokens", 0) or 0
        return response


def run_instance(folder, task, logs, label="instance", dispatch=False):
    """Run one instance in `folder`. The transcript and ledger line go to `logs`, outside the folder."""
    model_name = os.environ.get("HARNESS_MODEL") or sys.exit("Set HARNESS_MODEL, e.g. anthropic/claude-haiku-5-5")
    folder, logs = Path(folder).resolve(), Path(logs).resolve()
    folder.mkdir(parents=True, exist_ok=True)
    logs.mkdir(parents=True, exist_ok=True)
    ident = f"{label}-{uuid.uuid4().hex[:8]}"
    kwargs = {"timeout": 600, "num_retries": 0, "max_tokens": env_int("HARNESS_MAX_OUTPUT", 16000)}
    if os.environ.get("HARNESS_API_BASE"):
        kwargs["api_base"] = os.environ["HARNESS_API_BASE"]
    cache = "default_end" if "claude" in model_name else None  # Anthropic caches only where marked
    model = Model(model_name=model_name, model_kwargs=kwargs, cost_tracking="ignore_errors", set_cache_control=cache)
    sandbox = Sandbox(folder, spawn=(lambda names: spawn(folder, names, logs)) if dispatch else None)
    agent = DefaultAgent(model, sandbox, system_template="{{system}}", instance_template="{{task}}",
                         step_limit=env_int("HARNESS_STEPS", 40), cost_limit=0, context={"context_class": "full"},
                         output_path=logs / f"{ident}.json")
    record = {"instance": ident, "model": model_name, "sandbox": sandbox.mode, "folder": str(folder),
              "start": time.strftime("%H:%M:%S", time.gmtime()), "t0": time.time()}
    try:
        record["status"] = agent.run(task, system=SYSTEM + (SPAWN if dispatch else "")).get("exit_status", "")
    except Exception as e:
        record.update(status="Error", error=f"{type(e).__name__}: {e}"[:500])
    record.update(end=time.strftime("%H:%M:%S", time.gmtime()), t1=time.time(),
                  steps=agent.n_calls, tokens=model.tokens)
    with _log_lock, (logs / "instances.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps(record) + "\n")
    print(f"{ident}: {record['status']} start={record['start']} end={record['end']} "
          f"steps={record['steps']} tokens={record['tokens']}", file=sys.stderr)
    return record


def spawn(parent, names, logs):
    """Dispatch from inside a controller instance: each worker gets a fresh copy of one subfolder."""
    def one(name):
        src, out = parent / name, parent / f"{name}.out"
        brief = src / "BRIEF.md"
        if name.startswith(".") or src.is_symlink() or brief.is_symlink() or not brief.is_file() or os.path.lexists(out):
            return f"{name}: refused (need {name}/BRIEF.md and no existing {name}.out)"
        work = logs / "work" / f"{name}-{uuid.uuid4().hex[:8]}"
        shutil.copytree(src, work, symlinks=True)  # copies, never live links
        record = run_instance(work, brief.read_text(encoding="utf-8"), logs, label=name)
        shutil.copytree(work, out, symlinks=True)
        return f"{name}: {record['status']} start={record['start']} end={record['end']} {record.get('error', '')}"
    with ThreadPoolExecutor(env_int("HARNESS_WORKERS", 4)) as pool:
        return "\n".join(pool.map(one, names))


if __name__ == "__main__":
    import argparse
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", help="working folder of the instance")
    p.add_argument("brief", help="task text file")
    p.add_argument("--add", action="append", default=[], help="file or directory copied into the folder first")
    p.add_argument("--logs", default="logs")
    p.add_argument("--dispatch", action="store_true", help="let this instance spawn workers (for Horus)")
    a = p.parse_args()
    for item in map(Path, a.add):
        target = Path(a.folder) / item.resolve().name
        target.parent.mkdir(parents=True, exist_ok=True)
        (shutil.copytree if item.is_dir() else shutil.copy)(item, target)
    record = run_instance(a.folder, Path(a.brief).read_text(encoding="utf-8"), a.logs, dispatch=a.dispatch)
    sys.exit(0 if record["status"] == "Submitted" else 1)
