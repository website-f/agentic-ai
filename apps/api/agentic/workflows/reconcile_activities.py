"""Activity behind the P21 liveness reconciler (teams/reconcile.py)."""

from temporalio import activity


@activity.defn
async def liveness_reconcile() -> dict[str, int]:
    from ..knowledge import indexer
    from ..teams import reconcile  # late: it imports the agent runtime

    out = await reconcile.tick()
    # P36: library files whose indexing never finished are retried here too.
    try:
        caught = await indexer.catch_up()
        out.update({f"library_{k}": v for k, v in caught.items()})
    except Exception:  # noqa: BLE001 - the liveness round already did its work
        activity.logger.warning("library catch-up failed", exc_info=True)
    try:  # P217: uploads not read because the file server or the database was away
        from ..core.db import SessionLocal
        from ..documents import service

        async with SessionLocal() as db:
            out["files_read_again"] = await service.read_again(db)
    except Exception:  # noqa: BLE001
        activity.logger.warning("reading files again failed", exc_info=True)
    # P65: the Prima Secure knowledge pack for workspaces made since the API started (and
    # sections left unindexed). Quick when nothing changed.
    try:
        from ..knowledge import prima_pack

        synced = await prima_pack.sync_all()
        out.update({f"prima_{k}": v for k, v in synced.items() if k != "workspaces"})
    except Exception:  # noqa: BLE001
        activity.logger.warning("prima pack sync failed", exc_info=True)
    # P40: storage sources (B2, the server's disk, a file server) imported into the Library.
    try:
        from ..core.db import SessionLocal
        from ..documents import sources

        async with SessionLocal() as db:
            out["sources_synced"] = await sources.sync_due(db)
    except Exception:  # noqa: BLE001
        activity.logger.warning("storage source sync failed", exc_info=True)
    try:  # P47: a short summary when an agent's working day ends (if asked for)
        from ..core.db import SessionLocal
        from ..teams import timetable

        async with SessionLocal() as db:
            out["day_reports"] = await timetable.day_reports(db)
    except Exception:  # noqa: BLE001
        activity.logger.warning("day reports failed", exc_info=True)
    try:  # P115: WhatsApp (WAHA) sessions that dropped are restarted, or a person is told
        from ..channels import wa_watch
        from ..core.db import SessionLocal

        async with SessionLocal() as db:
            out.update(await wa_watch.watch(db))
    except Exception:  # noqa: BLE001
        activity.logger.warning("WhatsApp watchdog failed", exc_info=True)
    try:  # P176: what waits for a person in Prima reaches them (app, Telegram, WhatsApp, email)
        from ..core.db import SessionLocal
        from ..prima import waiting

        async with SessionLocal() as db:
            out.update(await waiting.run(db))
    except Exception:  # noqa: BLE001
        activity.logger.warning("Prima waiting notices failed", exc_info=True)
    try:  # P217: what the AI learned, kept as files on the file server; our own mail sorter
        from ..brain import keep

        out.update(await keep.tick())
    except Exception:  # noqa: BLE001
        activity.logger.warning("keeping what was learned failed", exc_info=True)
    try:  # P53: company backup of the folders staff computers share
        from ..core.db import SessionLocal
        from ..devices import backup

        async with SessionLocal() as db:
            out["computers_backed_up"] = await backup.backup_due(db)
    except Exception:  # noqa: BLE001
        activity.logger.warning("computer backup failed", exc_info=True)
    return out
