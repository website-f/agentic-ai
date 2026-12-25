#!/bin/bash
# The office's Python tests on the server, away from the live system: own network, own throwaway
# Postgres (in memory) and Valkey, never the live ones. Needs the live image agentic-py:dev.
#
#   from the PC:   tar -czf - apps/api deploy docs scripts apps/web/src apps/prima/docs \
#                    | ssh -J agentic-old agentic 'mkdir -p /root/office-tests/src && tar -xzf - -C /root/office-tests/src'
#   bash office.sh setup                          test image, Postgres, Valkey
#   bash office.sh all [parts]                    every test file, 6 parts side by side (about 15 minutes)
#   bash office.sh run tests/test_a.py "tests/test_b.py tests/test_c.py"     one part per argument
#   bash office.sh clean                          takes away everything it made (keeps src and the results)
# Results: /root/office-tests/out<n>.txt. Do not copy new files in while a run is going.
set -u
D=/root/office-tests; SRC=$D/src; NET=office-tests; IMG=office-tests

part() { # number, test files
  docker rm -f office-tests-$1 >/dev/null 2>&1
  docker run --rm --name office-tests-$1 --network $NET --cpus 1.2 --cpu-shares 512 --memory 2500m \
    -e TEST_PG=agentic:agentic_dev@office-tests-pg:5432 -e TEST_DB=part$1 \
    -e TEST_VALKEY=redis://office-tests-valkey:6379/$1 -e PYTHONPATH=/src/apps/api:/opt/testdeps \
    -v $SRC:/src -w /src/apps/api --entrypoint sh $IMG \
    -c "/app/.venv/bin/python -m pytest -q --maxfail=60 --durations=5 -p no:cacheprovider $2 2>&1 | tail -150" \
    > $D/out$1.txt 2>&1
}

case "${1:-}" in
setup)
  docker network inspect $NET >/dev/null 2>&1 || docker network create $NET >/dev/null
  printf 'FROM agentic-py:dev\nUSER root\nRUN pip install -q --target /opt/testdeps pytest pytest-asyncio && mkdir -p /src\nENV PATH=/opt/testdeps/bin:/usr/local/bin:/usr/bin:/bin\n' \
    | docker build -q -t $IMG - || exit 1
  docker rm -f office-tests-pg office-tests-valkey >/dev/null 2>&1
  docker run -d --name office-tests-pg --network $NET --cpus 3 --memory 4g --tmpfs /var/lib/postgresql/data:size=3g \
    -e POSTGRES_USER=agentic -e POSTGRES_PASSWORD=agentic_dev -e POSTGRES_DB=agentic pgvector/pgvector:0.8.6-pg17-trixie \
    -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c max_connections=300 >/dev/null
  docker run -d --name office-tests-valkey --network $NET --memory 512m valkey/valkey:8.1.10-alpine \
    valkey-server --databases 32 --save '' >/dev/null
  ;;
all)
  P=${2:-6}; cd $SRC/apps/api || exit 1
  for i in $(seq 0 $((P-1))); do # the biggest files spread over the parts
    part $i "$(ls -S tests/test_*.py | awk -v p=$P -v i=$i '(NR-1)%p==i' | tr '\n' ' ')" &
  done; wait
  for i in $(seq 0 $((P-1))); do echo "== part $i"; grep -E "^(FAILED|ERROR)|passed|failed|error" $D/out$i.txt | tail -20; done
  ;;
run)
  shift; n=0; for files in "$@"; do part $n "$files" & n=$((n+1)); done; wait
  for i in $(seq 0 $((n-1))); do echo "== part $i"; tail -25 $D/out$i.txt; done
  ;;
clean)
  docker ps -aq --filter name=office-tests- | xargs -r docker rm -f >/dev/null
  docker network rm $NET >/dev/null 2>&1; docker rmi $IMG >/dev/null 2>&1; echo cleaned
  ;;
*) sed -n 2,13p "$0" ;;
esac
