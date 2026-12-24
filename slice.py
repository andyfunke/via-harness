#!/usr/bin/env python3
"""Run named epochs of a spec concurrently: Testgen, freeze, Featuregen, then run the frozen tests."""
import argparse, hashlib, re, shutil, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from harness import Sandbox, run_instance


def brief_for(spec, epoch):
    """Only the lines that bind this epoch: rules for it or for all epochs, its table rows, the shared types."""
    name, out, shared, lines = re.compile(rf"(?<![\w-]){re.escape(epoch)}(?![\w-])"), [], False, spec.splitlines()
    for i, line in enumerate(lines):
        if line.startswith("#"):
            shared = "Shared types" in line
        header = line.startswith("|") and (set(lines[min(i + 1, len(lines) - 1)]) <= set("|-: ") or set(line) <= set("|-: "))
        if line.startswith("#") or shared or header or name.search(line) or "all epochs" in line.split(". ")[0]:
            out.append(line)
    return "\n".join(out)


TESTGEN = ("You write the tests for epoch `{e}` BEFORE any implementation exists. Below is your whole authority. "
           "Write tests under tests/ and an executable script run_tests.sh that runs them from the folder root; "
           "the implementation will live under src/. No network and no package installs: use only tools already "
           "present. Your token budget is limited, so create run_tests.sh first and add tests to it in small files. Do not write the implementation.\n\n")
FEATUREGEN = ("You implement epoch `{e}` under src/ so that the frozen tests pass (bash run_tests.sh). Do not edit "
              "anything already there; judging uses the frozen originals plus your src/ only. No network.\n\n")


SKIPPED = re.compile(r"\bRan 0 tests\b|skipped=[1-9]|\b[1-9]\d* (?:skipped|deselected)\b|^(?:#|\u2139) (?:tests 0|skipped [1-9])", re.M)


def digest(root):
    files = sorted(p for p in root.rglob("*") if p.is_file() and not p.is_symlink())
    return hashlib.sha256(b"".join(p.relative_to(root).as_posix().encode() + p.read_bytes() for p in files)).hexdigest()


def copy(src, dst):
    if src.is_dir() and not src.is_symlink():
        shutil.copytree(src, dst, symlinks=True)
    elif src.is_file() and not src.is_symlink():
        shutil.copy(src, dst)


def stage(folder, task, logs, label):
    record = run_instance(folder, task, logs, label)
    if record["status"] == "Error":  # one retry, fresh folder, the failure stays in the ledger
        time.sleep(30)
        shutil.rmtree(folder, ignore_errors=True)
        record = run_instance(folder, task, logs, label + "-retry")
    return record


def judge(frozen, built, out):
    """PASS only if the frozen tests pass with the built src/, skip nothing, and fail without src/."""
    results = []
    for folder, with_src in ((out / "judge", True), (out / "control", False)):
        shutil.copytree(frozen, folder, symlinks=True)
        if with_src:
            copy(built / "src", folder / "src")
        results.append(Sandbox(folder).run("bash run_tests.sh", timeout=300))
    (output, code), (_, control) = results
    (out / "test-output.txt").write_text(output, encoding="utf-8")
    verdict = "FAIL" if code else "VACUOUS" if control == 0 or SKIPPED.search(output) else "PASS"
    return f"{verdict} exit={code} exit-without-src={control}"


def epoch(spec, e, out):
    logs, tests, build, frozen = out / "logs", out / e / "testgen", out / e / "featuregen", out / e / "frozen"
    brief = brief_for(spec, e)
    for folder in (tests, build):
        folder.mkdir(parents=True)
    (out / e / "BRIEF.md").write_text(brief, encoding="utf-8")
    t = stage(tests, TESTGEN.format(e=e) + brief, logs, e + "-testgen")
    if not (tests / "run_tests.sh").is_file() or (tests / "run_tests.sh").is_symlink():
        return f"{e}: HOLD testgen {t['status']}, no run_tests.sh (featuregen not released)"
    shutil.copytree(tests, frozen, symlinks=True, ignore=lambda d, names: {"src", "__pycache__"} & set(names))
    shutil.copytree(frozen, build, symlinks=True, dirs_exist_ok=True)  # tests plus whatever they import
    f = stage(build, FEATUREGEN.format(e=e) + brief, logs, e + "-featuregen")
    verdict = judge(frozen, build, out / e)
    return (f"{e}: {verdict} testgen={t['status']} {t['start']}-{t['end']} "
            f"featuregen={f['status']} {f['start']}-{f['end']} tests={digest(frozen)[:12]}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("spec", type=Path)
    p.add_argument("epochs", nargs="+")
    p.add_argument("--out", type=Path, required=True, help="new run directory")
    a = p.parse_args()
    a.out.mkdir(parents=True)
    spec = a.spec.read_text(encoding="utf-8")
    with ThreadPoolExecutor(len(a.epochs)) as pool:
        report = "\n".join(pool.map(lambda e: epoch(spec, e, a.out.resolve()), a.epochs))
    (a.out / "REPORT.txt").write_text(report + "\n", encoding="utf-8")
    print(report)
