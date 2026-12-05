from datetime import datetime
from enum import StrEnum

from sqlalchemy import Enum, Float
from sqlalchemy.orm import Mapped, mapped_column


class PositionSource(StrEnum):
    NONE = "NONE"  # no position was available or permitted
    GPS = "GPS"
    PDR = "PDR"
    CHECKPOINT = "CHECKPOINT"
    LAST_KNOWN = "LAST_KNOWN"


class PositionFields:
    """Where a location-bearing record was made. Always says where the position came from and how
    accurate it was; NONE means no position was recorded (never a guessed one)."""

    position_source: Mapped[PositionSource] = mapped_column(
        Enum(PositionSource, native_enum=False, length=16, create_constraint=True, name="position_source"),
        default=PositionSource.NONE,
    )
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    accuracy_m: Mapped[float | None] = mapped_column(Float)
    position_recorded_at: Mapped[datetime | None]
