import uuid
from datetime import datetime, timedelta

from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import field_error
from app.core.security import utcnow
from app.models import OrgCounter

# Device clocks drift and devices work offline for long periods, so device times are stored exactly
# as sent (next to the server's receive time). Only clearly impossible values are refused.
MAX_DEVICE_CLOCK_AHEAD = timedelta(hours=24)


def check_device_time(value: datetime, field: str = "device_recorded_at") -> None:
    if value > utcnow() + MAX_DEVICE_CLOCK_AHEAD:
        raise field_error(
            field,
            "The device clock is more than 24 hours ahead of the server. Correct the phone's date and time.",
        )


async def next_number(db: AsyncSession, org_id: uuid.UUID, counter: str, prefix: str) -> str:
    """Next human-readable number for an organisation, e.g. WO-000042. Safe under concurrency."""
    stmt = (
        pg_insert(OrgCounter)
        .values(organisation_id=org_id, name=counter, value=1)
        .on_conflict_do_update(index_elements=["organisation_id", "name"], set_={"value": OrgCounter.value + 1})
        .returning(OrgCounter.value)
    )
    n = await db.scalar(stmt)
    return f"{prefix}-{n:06d}"
