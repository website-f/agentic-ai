"""Activities for the delivery ledger."""

from datetime import timedelta

from temporalio import activity
from temporalio.exceptions import ApplicationError

from ..channels import deliver
from ..core.db import SessionLocal


@activity.defn
async def deliver_one(delivery_id: str) -> str:
    async with SessionLocal() as db:
        try:
            return await deliver.deliver(db, delivery_id)
        except deliver.Retry as e:
            # P180a: the wait the service asked for (Retry-After), else the workflow's backoff.
            raise ApplicationError(
                str(e),
                type="Retry",
                next_retry_delay=timedelta(seconds=e.after) if e.after > 0 else None,
            ) from e
