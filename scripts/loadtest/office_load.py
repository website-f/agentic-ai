"""P181f: read-only load test of the office and Prima (through the office), for the coordinator.

Virtual users (VUs) ramp up over --ramp seconds and each keeps opening the screens everyone opens
at once (who am I, My workspace, the bell, the AI allowance, tasks, Prima's own "me", duty, names,
claims) with a short think time between calls, until --duration ends. Then it prints, per endpoint
and in total: count, p50/p95/p99 latency, errors, 429s and requests per second.

Safe by default:
  - GET only. The one POST is each account's sign-in at the start (skipped with --token/--cookie).
  - --duration is capped at 600 s and --vus at 1000.
  - It stops early when more than --max-error-rate (5%) of the last 200 calls failed (5xx,
    timeouts, connection errors, 401/403). 429s are counted and shown, not treated as failures.

Accounts (pick one):
  --users-file users.csv   one "email,password" per line; VU i uses account i % N
                           (each account signs in once)
  --email a@b --password P one account for every VU (one sign-in; the api's per-person limits
                           then apply to all VUs together, so expect some 429s at high --vus)
  --token TOKEN            an app session token (the phone app's bearer; no sign-in made)
  --cookie VALUE           a browser session: the agentic_session cookie's value
  Passwords may also come from the LOADTEST_PASSWORD environment variable (keeps them out of
  the shell history). Sign-ins use the phone app's bearer mode (x-agentic-client: app), so no
  cookies are needed on plain http. Each sign-in appears on Sign-in and usage like any other.

On the server, against the web container directly (no TLS; nginx sees a private Docker address,
so its per-address limits do not apply to the test):
    cd /opt/agentic-ai
    docker run --rm --network host -v "$PWD/scripts/loadtest:/lt:ro" -e LOADTEST_PASSWORD \\
        agentic-py:dev python /lt/office_load.py --base http://127.0.0.1:8700 \\
        --email demo.staff@example.com --vus 100 --ramp 60 --duration 180
  or with the api's own venv/python (httpx is all it needs):
    python scripts/loadtest/office_load.py --base http://127.0.0.1:8700 \\
        --users-file /root/lt-users.csv

With many VUs one Python process becomes the bottleneck (its own CPU, not the server's): add
--procs 4 to spread the VUs over 4 processes (sign-in happens once, results are merged).

Only stdlib + httpx. Results also go to --json FILE if given.
"""

from __future__ import annotations

import argparse
import asyncio
import collections
import concurrent.futures
import json
import os
import random
import sys
import time
from dataclasses import dataclass, field

import httpx

MAX_DURATION = 600
MAX_VUS = 1000
WINDOW = 200  # calls in the rolling error window

# (name, path, weight): roughly how often a person's open screens ask for each.
DEFAULT_ENDPOINTS: list[tuple[str, str, int]] = [
    ("auth/me", "/api/auth/me", 2),
    ("desk", "/api/desk", 4),  # My workspace polls every 20 s
    ("me/needs", "/api/me/needs", 3),  # the bell, every 60 s
    ("me/allowance", "/api/me/allowance", 1),
    ("tasks", "/api/tasks?limit=50", 1),
    ("tasks/mine", "/api/tasks?who=mine&limit=50", 1),  # P181f index 0105
    ("prima/status", "/api/prima/status", 1),
    ("prima/me", "/api/prima/api/me", 4),  # Prima opens with it
    ("prima/me/duty", "/api/prima/api/me/duty", 2),  # clock-in screen
    ("prima/config", "/api/prima/api/config", 1),
    ("prima/companies/names", "/api/prima/api/companies/names", 1),
    ("prima/claims", "/api/prima/api/claims", 1),
]


@dataclass
class Stats:
    lat: dict[str, list[float]] = field(default_factory=lambda: collections.defaultdict(list))
    codes: dict[str, collections.Counter] = field(
        default_factory=lambda: collections.defaultdict(collections.Counter)
    )
    window: collections.deque = field(default_factory=lambda: collections.deque(maxlen=WINDOW))
    total: int = 0
    failed: int = 0
    throttled: int = 0

    def add(self, name: str, ms: float, code: str) -> None:
        self.lat[name].append(ms)
        self.codes[name][code] += 1
        self.total += 1
        bad = is_failure(code)
        self.failed += bad
        self.throttled += code == "429"
        self.window.append(bad)

    def window_rate(self) -> float:
        return sum(self.window) / len(self.window) if self.window else 0.0


def is_failure(code: str) -> bool:
    if not code.isdigit():
        return True  # timeout / connection error
    c = int(code)
    return c >= 500 or c in (401, 403)


def pct(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    k = min(len(s) - 1, max(0, round(p / 100 * (len(s) - 1))))
    return s[k]


@dataclass
class Account:
    headers: dict[str, str]
    label: str


async def sign_in(c: httpx.AsyncClient, email: str, password: str) -> Account:
    r = await c.post(
        "/api/auth/login",
        json={"email": email, "password": password},
        headers={"x-agentic-client": "app"},
    )
    if r.status_code != 200:
        raise SystemExit(f"sign-in failed for {email}: HTTP {r.status_code} {r.text[:200]}")
    body = r.json()
    if isinstance(body, dict) and body.get("challenge"):
        raise SystemExit(f"{email} has two-factor sign-in: use --token or another account")
    token = r.headers.get("x-agentic-session")
    if token:
        return Account({"x-agentic-client": "app", "authorization": f"Bearer {token}"}, email)
    # Older api without the app mode: send the session cookie by hand (Secure cookies are not
    # sent back over plain http by a cookie jar).
    sess = r.cookies.get("agentic_session")
    if not sess:
        raise SystemExit(f"sign-in for {email} returned no session")
    return Account({"cookie": f"agentic_session={sess}"}, email)


def read_users(path: str, password: str) -> list[tuple[str, str]]:
    """email,password per line (# comments); an empty password falls back to LOADTEST_PASSWORD."""
    pairs = []
    with open(path, encoding="utf-8") as f:
        for raw in f:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            email, _, pw = line.partition(",")
            pairs.append((email.strip(), pw.strip() or password))
    return pairs


async def accounts_from_args(a: argparse.Namespace, c: httpx.AsyncClient) -> list[Account]:
    password = a.password or os.environ.get("LOADTEST_PASSWORD", "")
    if a.token:
        return [
            Account(
                {"x-agentic-client": "app", "authorization": f"Bearer {a.token}"},
                "token",
            )
        ]
    if a.cookie:
        return [Account({"cookie": f"agentic_session={a.cookie}"}, "cookie")]
    pairs: list[tuple[str, str]] = []
    if a.users_file:
        pairs = read_users(a.users_file, password)
    elif a.email:
        if not password:
            raise SystemExit("--password or LOADTEST_PASSWORD is needed with --email")
        pairs.append((a.email, password))
    else:
        raise SystemExit("give --users-file, --email, --token or --cookie")
    sem = asyncio.Semaphore(4)  # gentle on the sign-in path (argon2 per check)

    async def one(email: str, pw: str) -> Account:
        async with sem:
            return await sign_in(c, email, pw)

    return list(await asyncio.gather(*(one(e, p) for e, p in pairs)))


async def check(c: httpx.AsyncClient, acc: Account, endpoints) -> list:
    """One pass over the endpoints with the first account: drop those this account cannot open
    (404, or 403 for a role without them) so they do not count as failures."""
    keep = []
    for name, path, w in endpoints:
        try:
            r = await c.get(path, headers=acc.headers)
        except httpx.HTTPError as e:
            print(f"  {name}: {type(e).__name__}, kept", file=sys.stderr)
            keep.append((name, path, w))
            continue
        if r.status_code == 401:
            raise SystemExit(f"{name}: 401, the session is not accepted")
        if r.status_code in (403, 404):
            print(f"  {name}: HTTP {r.status_code} for this account, left out")
            continue
        keep.append((name, path, w))
    return keep


def _client(a: argparse.Namespace, conns: int) -> httpx.AsyncClient:
    headers = {"user-agent": "agentic-loadtest/1", "accept": "application/json"}
    if a.forwarded_proto:
        headers["x-forwarded-proto"] = a.forwarded_proto
    return httpx.AsyncClient(
        base_url=a.base,
        limits=httpx.Limits(max_connections=conns, max_keepalive_connections=conns),
        timeout=httpx.Timeout(a.timeout, connect=10),
        headers=headers,
        verify=not a.insecure,
    )


async def prepare(a: argparse.Namespace) -> tuple[list[dict[str, str]], list]:
    """Sign in once and drop the endpoints this account cannot open (in the parent only)."""
    async with _client(a, 16) as c:
        accounts = await accounts_from_args(a, c)
        print(f"{len(accounts)} account(s) ready", flush=True)
        endpoints = DEFAULT_ENDPOINTS
        if a.only:
            wanted = set(a.only.split(","))
            endpoints = [e for e in endpoints if e[0] in wanted]
        endpoints = await check(c, accounts[0], endpoints)
    if not endpoints:
        raise SystemExit("no endpoint left to call")
    return [acc.headers for acc in accounts], endpoints


async def drive(
    a: argparse.Namespace,
    accounts: list[dict[str, str]],
    endpoints: list,
    ids: list[int],
    vus: int,
    duration: float,
    ramp: float,
    tag: str = "",
) -> dict:
    """Run the VUs numbered `ids` (of `vus` in all) and return plain, picklable results."""
    names = [e[0] for e in endpoints]
    weights = [e[2] for e in endpoints]
    stats = Stats()
    stop = asyncio.Event()
    t0 = time.perf_counter()
    end = t0 + duration
    reason = "duration reached"
    async with _client(a, len(ids) + 8) as c:

        async def vu(i: int) -> None:
            await asyncio.sleep(ramp * i / max(1, vus))  # linear ramp over every VU
            headers = accounts[i % len(accounts)]
            rnd = random.Random(i)  # noqa: S311 - which page to open next, not a secret
            while not stop.is_set() and time.perf_counter() < end:
                name, path, _ = endpoints[rnd.choices(range(len(names)), weights)[0]]
                s = time.perf_counter()
                try:
                    r = await c.get(path, headers=headers)
                    code = str(r.status_code)
                except httpx.TimeoutException:
                    code = "timeout"
                except httpx.HTTPError as e:
                    code = type(e).__name__
                stats.add(name, (time.perf_counter() - s) * 1000, code)
                await asyncio.sleep(rnd.uniform(a.think_min, a.think_max))

        async def watch() -> None:
            nonlocal reason
            last = 0
            while not stop.is_set() and time.perf_counter() < end:
                await asyncio.sleep(5)
                el = time.perf_counter() - t0
                done = stats.total
                print(
                    f"  {tag}t={el:5.0f}s calls={done:6d} rps={(done - last) / 5:6.1f} "
                    f"fail(last {WINDOW})={stats.window_rate():5.1%} 429={stats.throttled}",
                    flush=True,
                )
                last = done
                if len(stats.window) >= WINDOW and stats.window_rate() > a.max_error_rate:
                    reason = f"stopped: {stats.window_rate():.1%} of the last {WINDOW} calls failed"
                    stop.set()

        tasks = [asyncio.create_task(vu(i)) for i in ids]
        w = asyncio.create_task(watch())
        await asyncio.gather(*tasks)
        stop.set()
        w.cancel()
    return {
        "lat": dict(stats.lat),
        "codes": {k: dict(v) for k, v in stats.codes.items()},
        "total": stats.total,
        "failed": stats.failed,
        "throttled": stats.throttled,
        "reason": reason,
        "seconds": time.perf_counter() - t0,
    }


def drive_in_process(*args) -> dict:
    """--procs worker: its own event loop, client and connections (one CPU per process)."""
    return asyncio.run(drive(*args))


def run(a: argparse.Namespace) -> int:
    duration = min(a.duration, MAX_DURATION)
    vus = min(a.vus, MAX_VUS)
    ramp = min(a.ramp, duration)
    procs = max(1, min(a.procs, vus))
    accounts, endpoints = asyncio.run(prepare(a))
    names = [e[0] for e in endpoints]
    if procs == 1:
        parts = [asyncio.run(drive(a, accounts, endpoints, list(range(vus)), vus, duration, ramp))]
    else:
        # VU i runs in process i % procs, so every process ramps up evenly.
        slices = [list(range(k, vus, procs)) for k in range(procs)]
        with concurrent.futures.ProcessPoolExecutor(max_workers=procs) as pool:
            futs = [
                pool.submit(
                    drive_in_process,
                    a,
                    accounts,
                    endpoints,
                    ids,
                    vus,
                    duration,
                    ramp,
                    f"p{k} ",
                )
                for k, ids in enumerate(slices)
            ]
            parts = [f.result() for f in futs]
    stopped = [p["reason"] for p in parts if p["reason"].startswith("stopped")]
    reason = stopped[0] if stopped else "duration reached"
    elapsed = max(p["seconds"] for p in parts)
    lat: dict[str, list[float]] = collections.defaultdict(list)
    codes: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    for p in parts:
        for k, v in p["lat"].items():
            lat[k].extend(v)
        for k, v in p["codes"].items():
            codes[k].update(v)
    total = sum(p["total"] for p in parts)
    failed = sum(p["failed"] for p in parts)
    throttled = sum(p["throttled"] for p in parts)

    print(
        f"\n{reason}; {vus} VUs in {procs} process(es), ramp {ramp}s, {elapsed:.0f}s, base {a.base}"
    )
    head = (
        f"{'endpoint':26} {'count':>7} {'p50 ms':>8} {'p95 ms':>8} {'p99 ms':>8} "
        f"{'fail':>6} {'429':>5}  codes"
    )
    print(head)
    print("-" * len(head))
    report = {
        "vus": vus,
        "procs": procs,
        "ramp": ramp,
        "seconds": round(elapsed, 1),
        "reason": reason,
        "endpoints": {},
    }
    every: list[float] = []
    for name in names:
        ls = lat.get(name, [])
        every.extend(ls)
        cs = codes.get(name, collections.Counter())
        fail = sum(n for code, n in cs.items() if is_failure(code))
        row = {
            "count": len(ls),
            "p50": round(pct(ls, 50), 1),
            "p95": round(pct(ls, 95), 1),
            "p99": round(pct(ls, 99), 1),
            "failed": fail,
            "throttled": cs.get("429", 0),
            "codes": dict(cs),
        }
        report["endpoints"][name] = row
        print(
            f"{name:26} {row['count']:7d} {row['p50']:8.0f} {row['p95']:8.0f} {row['p99']:8.0f} "
            f"{fail:6d} {row['throttled']:5d}  {dict(cs)}"
        )
    rps = total / elapsed if elapsed else 0.0
    err = failed / total if total else 0.0
    report["total"] = {
        "count": total,
        "rps": round(rps, 1),
        "failed": failed,
        "error_rate": round(err, 4),
        "throttled": throttled,
        "p50": round(pct(every, 50), 1),
        "p95": round(pct(every, 95), 1),
        "p99": round(pct(every, 99), 1),
    }
    t = report["total"]
    print("-" * len(head))
    print(
        f"{'ALL':26} {t['count']:7d} {t['p50']:8.0f} {t['p95']:8.0f} {t['p99']:8.0f} "
        f"{t['failed']:6d} {t['throttled']:5d}  rps={t['rps']} error_rate={err:.2%}"
    )
    if a.json:
        write_json(a.json, report)
    return 1 if reason.startswith("stopped") or err > a.max_error_rate else 0


def write_json(path: str, report: dict) -> None:
    with open(path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)


def main() -> None:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("--base", default="http://127.0.0.1:8700", help="web container (nginx) address")
    p.add_argument("--users-file")
    p.add_argument("--email")
    p.add_argument("--password", help="or LOADTEST_PASSWORD in the environment")
    p.add_argument("--token", help="an app session token (bearer)")
    p.add_argument("--cookie", help="an agentic_session cookie value")
    p.add_argument("--vus", type=int, default=50, help=f"virtual users (max {MAX_VUS})")
    p.add_argument("--ramp", type=float, default=30, help="seconds to start every VU")
    p.add_argument(
        "--duration",
        type=float,
        default=120,
        help=f"seconds in all (max {MAX_DURATION})",
    )
    p.add_argument("--think-min", type=float, default=0.5, help="seconds between a VU's calls")
    p.add_argument("--think-max", type=float, default=2.0)
    p.add_argument("--timeout", type=float, default=30, help="seconds per call")
    p.add_argument("--max-error-rate", type=float, default=0.05)
    p.add_argument("--only", help="comma-separated endpoint names (see DEFAULT_ENDPOINTS)")
    p.add_argument(
        "--forwarded-proto",
        default="https",
        help="X-Forwarded-Proto sent to nginx (the live api expects https behind the host proxy)",
    )
    p.add_argument("--insecure", action="store_true", help="do not verify TLS (https --base)")
    p.add_argument(
        "--procs",
        type=int,
        default=1,
        help="spread the VUs over this many processes (one client loop is CPU-bound near 300 VUs)",
    )
    p.add_argument("--json", help="also write the results to this file")
    a = p.parse_args()
    if a.think_max < a.think_min:
        p.error("--think-max must be >= --think-min")
    sys.exit(run(a))


if __name__ == "__main__":
    main()
