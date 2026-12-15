#!/usr/bin/env bash
# Retired in P200 (16 Dec 2026). Prima's database on this server now holds the group's real records (staff, posts,
# attendance, pay), so it is never reinstalled from a release any more: the old way (back up, drop the primadata volume,
# install the sample clean slate or a PRIMA_REAL_DATA file) would lose them. A base change is applied in place by
# Prima's own db-setup, run by prima-setup before every start (deploy/prima/prima-setup.cjs), exactly as Prima's staging
# job does. To go back to an earlier database, restore a backup: /root/backups/prima-*.dump (pg_restore) or
# data/backups/prima-*.sql.gz, as docs/P66-PRIMA-ONE-SYSTEM.md "Reinstalling Prima" describes.
echo "prima-reinstall.sh is retired (P200): Prima's database holds real records. Restore a backup instead." >&2
exit 64
