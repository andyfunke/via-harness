"""Horus local-reference `--worker` / `--examiner` contract: one JSON object in on stdin, one out on stdout."""
import json, os, shutil, sys, tempfile
from pathlib import Path
from harness import run_instance

WORKER = ("You are the authorized worker for one stage of a Horus Genesis run. payload.json holds the request and "
          "its inputs. Do only request.stage as told by request.stage_directive. Write answer.json holding ONLY the "
          "object that belongs in `value` (file contents go in value.files as {relative path: text}).")
EXAMINER = ("You are the independent examiner of one stage of a Horus Genesis run. payload.json holds the request, "
            "the inputs and the worker's result; candidate/ holds the candidate files. Run what you can; a worker's "
            'claim is not evidence. Write answer.json: {"qualified": bool, "witness": "what you observed", '
            '"consumption": {input key: {"digest": request.dependencies[key], "witness": "..."}}, '
            '"request_consumption": {field: {"digest": request.request_consumption_digests[field], '
            '"witness": "..."}}} for source, contract and pins. Hold qualification where you observed nothing.')


def main(role):
    payload = json.load(sys.stdin)
    base = Path(os.environ.get("HARNESS_LOGS", "logs")).resolve()
    base.mkdir(parents=True, exist_ok=True)
    folder = Path(tempfile.mkdtemp(prefix=role + "-", dir=base))  # fresh folder per call
    (folder / "payload.json").write_text(json.dumps(payload, indent=1), encoding="utf-8")
    candidate = payload["request"].get("candidate_directory")
    if role == "examiner" and candidate and Path(candidate).is_dir():
        shutil.copytree(candidate, folder / "candidate", symlinks=True)
    record = run_instance(folder, WORKER if role == "worker" else EXAMINER, base, label=role)
    answer = folder / "answer.json"
    if answer.is_symlink() or not answer.is_file():
        sys.exit(f"{role} produced no answer.json ({record['status']} {record.get('error', '')})")
    value = json.loads(answer.read_text(encoding="utf-8"))
    if role == "worker":  # the envelope is bookkeeping, so the adapter writes it, not the model
        value = {**{k: payload["request"][k] for k in ("id", "stage", "role", "attempt")}, "value": value}
    sys.stdout.write(json.dumps(value))
