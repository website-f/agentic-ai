#!/bin/bash
# Prima's API tests that need a database, on the server, each part with its own throwaway Postgres
# (in memory). Never the live database. Needs the live image agentic-prima-api:dev.
#
#   from the PC (built first: npm run build in apps/prima; the .sql files with LF line endings):
#     tar -czf - package.json package-lock.json db ops docs apps/api/{src,dist,test} apps/web \
#       packages/core/{src,dist} | ssh -J agentic-old agentic 'mkdir -p /root/prima-tests/src && tar -xzf - -C /root/prima-tests/src'
#     (leave out node_modules and apps/web/dist, but keep apps/web/public/face-models: a test reads them)
#   bash prima.sh [parts] [part of a file name]      4 or 5 parts; more only fight for the processor
# Results: /root/prima-tests/out<n>.txt. apps/api/test/m365-usage.test.ts has two tests that depend on the date.
set -u
D=/root/prima-tests; S=$D/src; N=${1:-4}; F=${2:-.}; NET=prima-tests
docker network inspect $NET >/dev/null 2>&1 || docker network create $NET >/dev/null
for i in $(seq 1 $N); do
  docker rm -f prima-tests-pg$i >/dev/null 2>&1
  docker run -d --name prima-tests-pg$i --network $NET --cpus 1.2 --memory 3g --tmpfs /var/lib/postgresql/data:size=2500m \
    -e POSTGRES_PASSWORD=localdev -e POSTGRES_DB=prima_test postgres:16.8-alpine \
    -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=200 >/dev/null
done
for i in $(seq 1 $N); do for _ in $(seq 1 60); do docker exec prima-tests-pg$i pg_isready -h 127.0.0.1 -U postgres -d prima_test >/dev/null 2>&1 && break; sleep 0.5; done; done
cd $S || exit 1
for i in $(seq 1 $N); do
  # In the database's own network: the tests refuse any database that is not on localhost.
  ( docker run --rm --network container:prima-tests-pg$i --cpus 1.5 --memory 2g --user root \
      -v $S/apps/api/dist:/app/apps/api/dist:ro -v $S/apps/api/src:/app/apps/api/src:ro -v $S/apps/api/test:/app/apps/api/test:ro \
      -v $S/packages/core/dist:/app/packages/core/dist:ro -v $S/packages/core/src:/app/packages/core/src:ro \
      -v $S/db:/app/db:ro -v $S/ops:/app/ops:ro -v $S/docs:/app/docs:ro -v $S/apps/web:/app/apps/web:ro \
      -w /app -e NODE_ENV=test -e DATABASE_URL=postgres://postgres:localdev@localhost:5432/prima_test \
      --entrypoint node agentic-prima-api:dev --test --test-concurrency=1 \
      $(ls apps/api/dist/test/*.test.js | grep -E "$F" | awk -v n=$N -v k=$i '(NR-1)%n==k-1') > $D/out$i.txt 2>&1 ) &
done
wait
for i in $(seq 1 $N); do grep -E "^(ℹ|#) (tests|pass|fail|skipped)" $D/out$i.txt | tr '\n' ' '; echo; grep -E "^not ok" $D/out$i.txt | cut -c1-160; done
for i in $(seq 1 $N); do docker rm -f prima-tests-pg$i >/dev/null 2>&1; done; docker network rm $NET >/dev/null 2>&1
