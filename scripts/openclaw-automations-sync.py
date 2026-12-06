#!/usr/bin/env python3
"""Reconcile Nix-declared OpenClaw automations with the gateway's job store.

    openclaw-automations-sync.py <declared.json> [--dry-run]

OpenClaw keeps automations in its SQLite store, not in openclaw.json, so the
workflow files under modules/linux/openclaw/workflows/ are rendered to a JSON
list and this script makes the store match it:

  * every declared job is named "nix:<name>" and carries a spec hash in its
    description; a job whose hash matches is left alone (run history kept);
  * a missing or changed job is (re)created with --declaration-key nix:<name>;
  * a "nix:" job that is no longer declared is removed.

Jobs created from chat (any name not starting with "nix:") are never touched.
"""
import hashlib
import json
import os
import subprocess
import sys
import time

OC = os.environ.get("OPENCLAW_BIN", os.path.expanduser("~/.nix-profile/bin/openclaw"))
PREFIX = "nix:"


def oc(*args, check=True):
    # Right after a start the gateway answers health checks before the agent
    # admits writes (errorCode=UNAVAILABLE); retry for up to ~5 minutes.
    for _ in range(30):
        proc = subprocess.run([OC, *args], capture_output=True, text=True)
        if proc.returncode == 0 or "UNAVAILABLE" not in (proc.stderr + proc.stdout):
            break
        time.sleep(10)
    if check and proc.returncode != 0:
        sys.stderr.write(f"openclaw {' '.join(args[:3])} failed ({proc.returncode}):\n{proc.stderr}\n")
        raise SystemExit(1)
    return proc


def parse_json(text):
    # The CLI may print warnings before the JSON payload.
    for start, ch in enumerate(text):
        if ch in "[{":
            try:
                return json.loads(text[start:])
            except json.JSONDecodeError:
                continue
    return None


def list_jobs():
    data = parse_json(oc("cron", "list", "--all", "--json").stdout)
    if isinstance(data, dict):
        for key in ("jobs", "automations", "items", "result"):
            if isinstance(data.get(key), list):
                return data[key]
        return []
    return data or []


def spec_hash(job):
    blob = json.dumps(job, sort_keys=True).encode()
    return hashlib.sha256(blob).hexdigest()[:12]


def wait_for_gateway():
    for _ in range(90):
        if oc("health", "--json", check=False).returncode == 0:
            return
        time.sleep(2)
    sys.stderr.write("gateway not healthy; giving up\n")
    raise SystemExit(1)


def add_args(job, digest):
    name = PREFIX + job["name"]
    args = [
        "cron", "add",
        "--name", name,
        "--declaration-key", name,
        "--description", f"Managed by Nix (workflow {job['workflow']}) [spec {digest}]",
        "--cron", job["cron"],
        "--session", job.get("session", "isolated"),
        "--message", job["message"],
    ]
    if job.get("tz"):
        args += ["--tz", job["tz"]]
    if job.get("timeoutSeconds") is not None:
        args += ["--timeout-seconds", str(job["timeoutSeconds"])]
    if job.get("model"):
        args += ["--model", job["model"]]
    if job.get("to"):
        args += ["--announce", "--channel", job.get("channel", "telegram"), "--to", str(job["to"])]
        if job.get("threadId"):
            args += ["--thread-id", str(job["threadId"])]
    else:
        args += ["--no-deliver"]
    return args


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 64
    dry = "--dry-run" in sys.argv
    declared = json.load(open(sys.argv[1]))

    wait_for_gateway()
    existing = {}
    for j in list_jobs():
        name = j.get("name") or j.get("displayName") or ""
        if name.startswith(PREFIX):
            existing.setdefault(name, []).append(j)

    wanted = set()
    for job in declared:
        name = PREFIX + job["name"]
        wanted.add(name)
        digest = spec_hash(job)
        current = existing.get(name, [])
        if len(current) == 1 and f"[spec {digest}]" in (current[0].get("description") or ""):
            print(f"ok       {name}")
            continue
        for old in current:
            print(f"remove   {name} ({old.get('id')}) - spec changed")
            if not dry:
                oc("cron", "rm", str(old["id"]))
        print(f"create   {name}")
        if not dry:
            oc(*add_args(job, digest))

    for name, jobs in existing.items():
        if name not in wanted:
            for old in jobs:
                print(f"remove   {name} ({old.get('id')}) - no longer declared")
                if not dry:
                    oc("cron", "rm", str(old["id"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
