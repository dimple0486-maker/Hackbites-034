from datetime import datetime, timedelta

from app.core.errors import field_error
from app.core.security import utcnow

# Device clocks drift and devices work offline for long periods, so device times are stored exactly
# as sent (next to the server's receive time). Only clearly impossible values are refused.
MAX_DEVICE_CLOCK_AHEAD = timedelta(hours=24)


def check_device_time(value: datetime, field: str = "device_recorded_at") -> None:
    if value > utcnow() + MAX_DEVICE_CLOCK_AHEAD:
        raise field_error(
            field,
            "The device clock is more than 24 hours ahead of the server. Correct the phone's date and time.",
        )
