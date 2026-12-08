# P181f deploy: many people at once (9 Dec 2026)

Branch `p181f`. The changes are capacity, robustness and query speed only. Nothing changes what people see.

## What changes

| Part | Change | Restart needed |
|---|---|---|
| api-prima (the pool) | 6 uvicorn processes (was 4), 7 GB limit, `--limit-concurrency 2000 --backlog 4096`, 15 s graceful stop. It now also serves `/api/events` | recreate (new command, new code) |
| api (main) | Stays one process, because it holds the PC sockets and runs migrations, seed and start-up jobs. It gets a 15 s graceful stop and `--timeout-keep-alive 75`. Migration **0105** (tasks `(workspace_id, created_by)`, built CONCURRENTLY) | recreate (new code, runs 0105) |
| worker | New code only (same image) | recreate |
| office code | Sign-in argon2 runs off the event loop. The desk makes one query fewer. The heartbeat reads only the time zone. Office-to-Prima idle connections close after 4 s | in the py image |
| web (nginx) | Own `nginx.conf` (8192 connections per worker). Upstream keepalive 32/128. Proxy buffers in memory with no temp files. 5 s connect timeout. Client timeouts. Per-address limits (sign-in steps 1/s burst 60; api 200/s burst 1000; private addresses never counted). `gzip_static` with files gzipped at build time. 2 CPUs and 256 MB | rebuild image + recreate |
| prima-db | shared_buffers 1GB, effective_cache_size 3GB, work_mem 16MB, maintenance_work_mem 256MB, pg_stat_statements preloaded, track_io_timing, shm 256 MB, 3 GB limit | **restart** (Prima is down for about 5-10 s) |
| prima-api | `DB_POOL_MAX=25` (was 10), `UV_THREADPOOL_SIZE=8`, `RATE_LIMIT_PER_MIN=6000` and `RATE_LIMIT_PER_IP_PER_MIN=30000` (per person's address; was 600/20000), 1.5 GB, 2 CPUs. Still one process | recreate (env only) |

Tuning knobs in `.env` (no code change): `AGENTIC_POOL_WORKERS` (6), `AGENTIC_POOL_MEM` (7g), `AGENTIC_POOL_LIMIT_CONCURRENCY` (2000), `AGENTIC_POOL_DB_POOL`/`_OVERFLOW` (12/8), `PRIMA_DB_POOL_MAX` (25), `PRIMA_RATE_LIMIT_PER_MIN` (6000), `PRIMA_RATE_LIMIT_PER_IP_PER_MIN` (30000), `PRIMA_UV_THREADPOOL_SIZE` (8).

Postgres connections at the most: pool 6 x 20 = 120, api 30, workers 2 x 64 = 128, Temporal about 40, backup and others about 5. That is about 325 of `max_connections` 400. Prima: 25 + accounts 2 + setup, of 100.

Prima's start-up settings check will log a **warning** (not stop) for `DB_POOL_MAX`, `RATE_LIMIT_PER_MIN` and `RATE_LIMIT_PER_IP_PER_MIN`. The sheet says `<unset>` for the office, and these are `setting` kind, so `enforce` only warns.

## Before

1. Check the migration chain. Run `ls apps/api/alembic/versions | sort | tail`. If 0102-0104 exist on the branch you deploy, set 0105's `down_revision` to the newest of them. Then check `alembic heads` shows one head.
2. Check memory: `free -g` needs about 4 GB free beyond today's usage. The pool grows by about 1.6 GB, prima-db by up to 1.2 GB once warm, and web by a little.
3. Pick a quiet minute for the prima-db restart.

## Steps (in this order)

```sh
cd /opt/agentic-ai
DC="docker compose -f docker-compose.yml -f docker-compose.vps.yml --profile demo --profile prima"
git fetch && git checkout <the merged commit>          # note the previous commit for rollback
$DC config -q                                            # .env still satisfies the compose files

# 1. py image (code-only overlay as usual), then web (nginx.conf, web.conf, precompressed files)
docker build -f /root/Dockerfile.overlay -t agentic-py:dev .
$DC build web

# 2. main api first: runs alembic (0105, CONCURRENTLY, the tasks table stays writable) + seed
$DC up -d --no-deps api
$DC exec api alembic current                             # 0105 (head)
#    wait for healthy: $DC ps api

# 3. the pool (6 processes) and the workers
$DC up -d --no-deps api-prima
$DC up -d --no-deps worker
docker stats --no-stream | grep -E 'api-prima|worker'   # about 4.7 GB for the pool once warm

# 4. web (the new nginx). Test the config inside the new image first:
docker run --rm --entrypoint nginx --add-host api:127.0.0.1 --add-host api-prima:127.0.0.1 agentic-web:dev -t
$DC up -d --no-deps web
curl -sI -H 'Accept-Encoding: gzip' http://127.0.0.1:8700/ | grep -i 'content-encoding'   # gzip

# 5. Prima: database restart (5-10 s), statistics extension, then the API with its new env
$DC up -d --no-deps prima-db
docker exec agentic-prima-db-1 psql -U prima_super -d postgres -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
docker exec agentic-prima-db-1 psql -U prima_super -d postgres -c 'SHOW shared_buffers'   # 1GB
$DC up -d --no-deps prima-api
#    Create the extension in the postgres database only, NEVER in prima: Prima's own schema
#    check must not see a new object. The view there shows every database's statements.

# 6. Office Postgres statistics (already preloaded since P103). Create the view if it is missing:
docker exec agentic-postgres-1 psql -U agentic -d agentic -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
```

Check after each step: `$DC ps` shows every service healthy, and `docker logs --since 2m agentic-web-1 | awk '{print $5}' | sort | uniq -c` shows no 5xx burst.

### Is the per-address limit seeing real addresses?

```sh
docker logs --since 10m agentic-web-1 2>/dev/null | awk '{print $1}' | sort | uniq -c | sort -rn | head
```

- Public addresses here are correct, and the limits apply per person or office.
- If every line shows a 172.x/10.x address, the host proxy is not sending X-Forwarded-For. The limits then stay off, by design, so this is safe. Fix the host proxy to turn them on.
- If a CDN is ever put in front, the CDN's edge addresses would show here. Add them to `set_real_ip_from` in web.conf first.

### Host proxy and HTTP/2 (not in the repo)

Find what listens on 443: `ss -ltnp | grep ':443 '`.

- **Caddy** already speaks HTTP/2 and HTTP/3. Nothing to do.
- **nginx on the host** (`nginx -T | grep -n 'listen .*443'`):
  - Add `http2 on;` in the 443 server (nginx 1.25.1 or newer), or use `listen 443 ssl http2;` on older nginx.
  - Keep `client_max_body_size 1100m;` (or 0).
  - Keep `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `X-Forwarded-Proto $scheme`.
  - Add `proxy_http_version 1.1; proxy_set_header Connection "";` with an `upstream { server 127.0.0.1:8700; keepalive 64; }`.
  - Use `proxy_read_timeout 1h; proxy_buffering off;` for `/api/events`, or the same 120 s as elsewhere.
  - Then `nginx -t && systemctl reload nginx`.

## Load test (on the server, against the web container)

```sh
cd /opt/agentic-ai
export LOADTEST_PASSWORD='<the demo account password>'
docker run --rm --network host -v "$PWD/scripts/loadtest:/lt:ro" -e LOADTEST_PASSWORD \
  agentic-py:dev python /lt/office_load.py --base http://127.0.0.1:8700 \
  --email demo.staff@example.com --vus 100 --ramp 60 --duration 180 --json /tmp/lt.json
```

- `--users-file` (`email,password` per line) spreads the VUs over several accounts. Use it for 280+ VUs, so the per-person work is realistic.
- With one account, every VU is the same person.
- It only GETs, caps itself at 600 s and 1000 VUs, and stops when more than 5% of the last 200 calls fail.
- Each run signs in once per account, and those sign-ins show on Sign-in and usage.
- Watch while it runs: `docker stats`, `docker logs -f agentic-web-1 | grep -v ' 200 '`, and Prima's slow statements with `docker logs -f agentic-prima-db-1`.

A suggested ladder: 50 VUs, then 150, then 300 (`--think-min 1 --think-max 4` is closer to real people).

## Rollback

- **Everything:**
  1. `git checkout <previous commit>`.
  2. Rebuild the overlay py image and `$DC build web`.
  3. Run `$DC up -d --no-deps api api-prima worker web prima-db prima-api`.
- **Index 0105** can stay. It is additive and harmless with the old code. Only if you must remove it, run `alembic downgrade 0101` inside api; it drops the index CONCURRENTLY.
- **Only the pool size:** set `AGENTIC_POOL_WORKERS=4` and `AGENTIC_POOL_MEM=5g` in `.env`, then `$DC up -d --no-deps api-prima`.
- **Only nginx:** rebuild web from the previous commit and `$DC up -d --no-deps web`. This also sends `/api/events` back to the main api.
- **Only prima-db settings:**
  1. `DROP EXTENSION pg_stat_statements` in the postgres database (optional).
  2. Restore the old `command`, or check out the old docker-compose.vps.yml.
  3. Run `$DC up -d --no-deps prima-db prima-api`.
- **Only Prima's limits or pool:** set `PRIMA_DB_POOL_MAX=10`, `PRIMA_RATE_LIMIT_PER_MIN=600` and `PRIMA_RATE_LIMIT_PER_IP_PER_MIN=20000` in `.env`, then `$DC up -d --no-deps prima-api`.
