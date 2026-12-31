"""Compare local EXE startup in clean MACLOURIER profiles (no real user data).
Usage: python -B tests/bench-startup.py <before.exe> <after.exe> --runs 3

Elapsed time includes the same fixed wait in --startup-check. Aggregate
working sets sum processes and can double-count shared pages. CPU seconds
are sampled totals, not a profiler or steady-state playback benchmark.
"""
import argparse
import json
from pathlib import Path
import statistics
import subprocess
import time

import psutil


def observe(exe):
    begun = time.perf_counter()
    child = subprocess.Popen([str(exe), "--app", "--startup-check"],
                             creationflags=subprocess.CREATE_NO_WINDOW)
    proc = psutil.Process(child.pid)
    cpu = {}
    peak_rss = peak_processes = 0
    while child.poll() is None:
        if time.perf_counter() - begun > 32:
            raise TimeoutError("Isolated --startup-check did not exit")
        try:
            group = [proc, *proc.children(recursive=True)]
        except psutil.Error:
            group = [proc]
        rss = count = 0
        for p in group:
            try:
                with p.oneshot():
                    ident = (p.pid, p.create_time())
                    times = p.cpu_times()
                    cpu[ident] = max(cpu.get(ident, 0), times.user + times.system)
                    rss += p.memory_info().rss
                    count += 1
            except psutil.Error:
                continue
        peak_rss = max(peak_rss, rss)
        peak_processes = max(peak_processes, count)
        time.sleep(.10)
    if child.returncode != 0:
        raise RuntimeError(f"startup check failed ({child.returncode}): {exe.name}")
    return {"wall_seconds":round(time.perf_counter()-begun,3),
            "cpu_seconds":round(sum(cpu.values()),3),
            "peak_workingset_mib":round(peak_rss/(1024**2),1),
            "peak_processes":peak_processes}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--runs", type=int, default=3, choices=range(1,6))
    args = parser.parse_args()
    root = Path.cwd().resolve()
    targets = {"before":args.before.resolve(strict=True), "after":args.after.resolve(strict=True)}
    for exe in targets.values():
        if not exe.is_relative_to(root) or exe.suffix.lower()!=".exe":
            raise ValueError("Choose only executable packages within this project")
    results = {key:[] for key in targets}
    for i in range(args.runs):
        order = ["before","after"] if i%2==0 else ["after","before"]
        for key in order:
            result = observe(targets[key])
            results[key].append(result)
            print(json.dumps({"version":key,"run":i+1,**result}),flush=True)
    medians = {v:{key:statistics.median(r[key] for r in results[v]) for key in results[v][0]} for v in results}
    print(json.dumps({"median":medians}, indent=2),flush=True)


if __name__ == "__main__":
    main()
