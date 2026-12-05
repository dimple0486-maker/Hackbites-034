"""Health checks: is every worker on shift still in contact, and is the site's equipment still reporting?

- Phones on shift send a heartbeat every 5 minutes (battery, charging, network). No heartbeat for
  contact_lost_after_s raises WORKER_CONTACT_LOST; a low, uncharged battery raises WORKER_LOW_BATTERY.
- Registered site equipment (repeaters, gateways, power supplies...) reports with its own token. No report
  for twice its expected interval raises DEVICE_OFFLINE; a failed self-test raises DEVICE_FAULT; running on
  backup battery (mains power lost) raises DEVICE_ON_BATTERY. Fault and power alarms are raised the moment
  the report arrives; the "stopped reporting" alarms are raised by the monitor, which runs every minute.

Alarms clear themselves when the condition ends. They reach responders as in-app notifications and in the
app's safety console (no push yet). Silence from a phone has many harmless causes (dead zone, flat battery,
phone left in a locker): an alarm means "check on this person now", not "this person is in danger".
"""

import asyncio
import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.deps import AuthContext
from app.core.config import Settings
from app.core.errors import AppError, not_found
from app.core.security import utcnow
from app.models import (
    AlarmKind,
    HealthAlarm,
    MonitoredDevice,
    NotificationCategory,
    PowerSource,
    Role,
    Shift,
    ShiftStatus,
    Site,
    User,
    UserStatus,
    WorkerHeartbeat,
)
from app.schemas.safety import AlarmOut, ContactRow, DeviceOut, HeartbeatIn, TelemetryIn
from app.schemas.worker import PersonRef
from app.services.notifications import notify

log = logging.getLogger("navisync.health")
MONITOR_LOCK_KEY = 0x4E415649  # any constant; only one API process runs the checks at a time
CLEAR_LOW_BATTERY_ABOVE = 0.05  # hysteresis, so an alarm does not flap around the threshold


# --- alarms ------------------------------------------------------------------------------------------

async def _recipients(db: AsyncSession, org_id: uuid.UUID, extra: uuid.UUID | None = None) -> set[uuid.UUID]:
    ids = set(await db.scalars(select(User.id).where(
        User.organisation_id == org_id, User.status == UserStatus.ACTIVE,
        User.role.in_([Role.SAFETY_OFFICER, Role.ORG_ADMIN]))))
    if extra:
        ids.add(extra)
    return ids


async def raise_alarm(db: AsyncSession, *, org_id: uuid.UUID, site_id: uuid.UUID | None, kind: AlarmKind,
                      subject_type: str, subject_id: uuid.UUID, subject_name: str, message: str,
                      title: str, also_notify: uuid.UUID | None = None) -> bool:
    """Open an alarm unless one of this kind is already open for the subject. Returns True if new."""
    new_id = await db.scalar(
        pg_insert(HealthAlarm)
        .values(id=uuid.uuid4(), organisation_id=org_id, site_id=site_id, kind=kind, subject_type=subject_type,
                subject_id=subject_id, subject_name=subject_name[:200], message=message, raised_at=utcnow())
        .on_conflict_do_nothing(index_elements=["subject_id", "kind"], index_where=text("cleared_at IS NULL"))
        .returning(HealthAlarm.id))
    if new_id is None:
        return False
    for uid in await _recipients(db, org_id, also_notify):
        if uid == subject_id:
            continue
        notify(db, organisation_id=org_id, user_id=uid, category=NotificationCategory.HEALTH_ALARM, title=title,
               body=message, entity_type="health_alarm", entity_id=new_id)
    return True


async def clear_alarm(db: AsyncSession, subject_id: uuid.UUID, kinds: list[AlarmKind], reason: str) -> int:
    res = await db.execute(update(HealthAlarm).where(
        HealthAlarm.subject_id == subject_id, HealthAlarm.kind.in_(kinds), HealthAlarm.cleared_at.is_(None),
    ).values(cleared_at=utcnow(), clear_reason=reason))
    return res.rowcount or 0


def _mins(seconds: float) -> str:
    return f"{round(seconds / 60)} min"


# --- phones --------------------------------------------------------------------------------------------

async def _open_shift(db: AsyncSession, user_id: uuid.UUID) -> Shift | None:
    return await db.scalar(select(Shift).where(Shift.user_id == user_id, Shift.status != ShiftStatus.ENDED))


async def _check_battery(db: AsyncSession, settings: Settings, user: User, shift: Shift, hb: WorkerHeartbeat,
                         site: Site | None) -> None:
    level, low = hb.battery_level, settings.low_battery_level
    if level is not None and level <= low and hb.charging is not True:
        await raise_alarm(
            db, org_id=user.organisation_id, site_id=shift.site_id, kind=AlarmKind.WORKER_LOW_BATTERY,
            subject_type="worker", subject_id=user.id, subject_name=user.full_name,
            title=f"Low phone battery: {user.full_name}",
            message=f"{user.full_name} ({user.employee_id}) is on shift{' at ' + site.name if site else ''} and their "
                    f"phone battery is at {round(level * 100)}% and not charging. Their phone may go silent soon.",
            also_notify=user.supervisor_id)
    elif level is None or level > low + CLEAR_LOW_BATTERY_ABOVE or hb.charging:
        await clear_alarm(db, user.id, [AlarmKind.WORKER_LOW_BATTERY], "Charging or battery recovered")


async def heartbeat(db: AsyncSession, settings: Settings, ctx: AuthContext, body: HeartbeatIn) -> datetime:
    now = utcnow()
    user = ctx.user
    values = dict(organisation_id=ctx.org_id, shift_id=body.shift_id, last_seen_at=now,
                  device_recorded_at=body.device_recorded_at, battery_level=body.battery_level,
                  charging=body.charging, network=body.network, pending_uploads=body.pending_uploads,
                  app_version=body.app_version)
    await db.execute(pg_insert(WorkerHeartbeat).values(user_id=user.id, **values)
                     .on_conflict_do_update(index_elements=["user_id"], set_=values))
    await clear_alarm(db, user.id, [AlarmKind.WORKER_CONTACT_LOST], "The phone reported again")
    shift = await _open_shift(db, user.id)
    if shift is not None:
        hb = await db.get(WorkerHeartbeat, user.id, populate_existing=True)
        site = await db.get(Site, shift.site_id)
        await _check_battery(db, settings, user, shift, hb, site)  # type: ignore[arg-type]
    else:
        await clear_alarm(db, user.id, [AlarmKind.WORKER_LOW_BATTERY], "Shift ended")
    await db.commit()
    return now


async def contact_rows(db: AsyncSession, settings: Settings, org_id: uuid.UUID,
                       site_id: uuid.UUID | None = None) -> list[ContactRow]:
    """Everyone on shift now, with their phone's last report. Most out-of-contact first."""
    now = utcnow()
    q = (select(Shift, User, Site, WorkerHeartbeat).join(User, User.id == Shift.user_id)
         .join(Site, Site.id == Shift.site_id).outerjoin(WorkerHeartbeat, WorkerHeartbeat.user_id == Shift.user_id)
         .where(Shift.organisation_id == org_id, Shift.status != ShiftStatus.ENDED))
    if site_id is not None:
        q = q.where(Shift.site_id == site_id)
    rows = []
    for shift, user, site, hb in (await db.execute(q)).all():
        ref = max(hb.last_seen_at, shift.created_at) if hb else shift.created_at
        rows.append(ContactRow(
            worker=PersonRef.model_validate(user), site_id=site.id, site_name=site.name,
            shift_status=shift.status.value, checked_in_at=shift.check_in_at,
            last_heartbeat_at=hb.last_seen_at if hb else None, battery_level=hb.battery_level if hb else None,
            charging=hb.charging if hb else None, network=hb.network if hb else None,
            pending_uploads=hb.pending_uploads if hb else None,
            contact_lost=(now - ref).total_seconds() > settings.contact_lost_after_s))
    rows.sort(key=lambda r: (not r.contact_lost, r.last_heartbeat_at or r.checked_in_at))
    return rows


# --- site equipment --------------------------------------------------------------------------------

def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_device_token(device_id: uuid.UUID) -> tuple[str, str]:
    token = f"{device_id}.{secrets.token_urlsafe(32)}"
    return token, _hash(token)


async def device_out(db: AsyncSession, d: MonitoredDevice) -> DeviceOut:
    site = await db.get(Site, d.site_id)
    return DeviceOut(id=d.id, site_id=d.site_id, site_name=site.name if site else "", name=d.name, kind=d.kind,
                     location_note=d.location_note, expected_interval_s=d.expected_interval_s, active=d.active,
                     last_seen_at=d.last_seen_at, last_ok=d.last_ok, last_power_source=d.last_power_source,
                     last_battery_pct=d.last_battery_pct, last_detail=d.last_detail)


async def device_by_token(db: AsyncSession, token: str | None) -> MonitoredDevice:
    bad = AppError(401, "DEVICE_TOKEN_INVALID", "The device token is missing or not valid.")
    if not token or "." not in token:
        raise bad
    try:
        device_id = uuid.UUID(token.split(".", 1)[0])
    except ValueError as exc:
        raise bad from exc
    d = await db.scalar(select(MonitoredDevice).where(MonitoredDevice.id == device_id).with_for_update())
    if d is None or not hmac.compare_digest(d.token_sha256, _hash(token)):
        raise bad
    if not d.active:
        raise AppError(403, "DEVICE_INACTIVE", "This device has been switched off in NAVI-SYNC.")
    return d


async def _device_state_alarms(db: AsyncSession, d: MonitoredDevice, site: Site | None) -> None:
    where = f"{d.name}{' at ' + site.name if site else ''}{' (' + d.location_note + ')' if d.location_note else ''}"
    if d.last_ok is False:
        await raise_alarm(db, org_id=d.organisation_id, site_id=d.site_id, kind=AlarmKind.DEVICE_FAULT,
                          subject_type="device", subject_id=d.id, subject_name=d.name,
                          title=f"Equipment fault: {d.name}",
                          message=f"{where} reported a fault. {d.last_detail or 'No detail given.'} Check it now.")
    else:
        await clear_alarm(db, d.id, [AlarmKind.DEVICE_FAULT], "The device reported OK")
    if d.last_power_source == PowerSource.BATTERY:
        pct = f" Backup battery at {round(d.last_battery_pct)}%." if d.last_battery_pct is not None else ""
        await raise_alarm(db, org_id=d.organisation_id, site_id=d.site_id, kind=AlarmKind.DEVICE_ON_BATTERY,
                          subject_type="device", subject_id=d.id, subject_name=d.name,
                          title=f"Power failure: {d.name} on backup battery",
                          message=f"{where} has lost mains power and is running on its backup battery.{pct} "
                                  f"Check the power supply now.")
    elif d.last_power_source == PowerSource.MAINS:
        await clear_alarm(db, d.id, [AlarmKind.DEVICE_ON_BATTERY], "Mains power restored")


async def telemetry(db: AsyncSession, d: MonitoredDevice, body: TelemetryIn) -> datetime:
    now = utcnow()
    d.last_seen_at, d.last_ok, d.last_power_source = now, body.ok, body.power_source
    d.last_battery_pct, d.last_detail = body.battery_pct, body.detail
    await clear_alarm(db, d.id, [AlarmKind.DEVICE_OFFLINE], "The device reported again")
    await _device_state_alarms(db, d, await db.get(Site, d.site_id))
    await db.commit()
    return now


# --- the monitor -------------------------------------------------------------------------------------

async def run_checks(db: AsyncSession, settings: Settings, now: datetime | None = None) -> dict[str, int]:
    """One pass of the checks. Safe to run from several API processes: only one does the work at a time."""
    now = now or utcnow()
    if not await db.scalar(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": MONITOR_LOCK_KEY}):
        await db.rollback()
        return {"skipped": 1}
    raised = cleared = 0
    lost_after = timedelta(seconds=settings.contact_lost_after_s)

    # Workers on shift.
    on_shift: set[uuid.UUID] = set()
    q = (select(Shift, User, Site, WorkerHeartbeat).join(User, User.id == Shift.user_id)
         .join(Site, Site.id == Shift.site_id).outerjoin(WorkerHeartbeat, WorkerHeartbeat.user_id == Shift.user_id)
         .where(Shift.status != ShiftStatus.ENDED))
    for shift, user, site, hb in (await db.execute(q)).all():
        on_shift.add(user.id)
        ref = max(hb.last_seen_at, shift.created_at) if hb else shift.created_at
        silent = (now - ref).total_seconds()
        if now - ref > lost_after:
            last = (f"Last heard from {_mins(silent)} ago." if hb and hb.last_seen_at >= shift.created_at
                    else f"No report from the phone since the check-in reached the server {_mins(silent)} ago.")
            batt = (f" Battery was {round(hb.battery_level * 100)}%." if hb and hb.battery_level is not None
                    and hb.last_seen_at >= shift.created_at else "")
            raised += await raise_alarm(
                db, org_id=user.organisation_id, site_id=site.id, kind=AlarmKind.WORKER_CONTACT_LOST,
                subject_type="worker", subject_id=user.id, subject_name=user.full_name,
                title=f"No contact: {user.full_name} at {site.name}",
                message=f"{user.full_name} ({user.employee_id}) is checked in at {site.name} but their phone has not "
                        f"reported. {last}{batt} Check on them now (radio, team mate, last checkpoint).",
                also_notify=user.supervisor_id)
        if hb is not None and hb.last_seen_at >= shift.created_at:
            await _check_battery(db, settings, user, shift, hb, site)

    # Alarms for workers who are no longer on shift.
    stale = await db.scalars(select(HealthAlarm.subject_id).where(
        HealthAlarm.subject_type == "worker", HealthAlarm.cleared_at.is_(None)))
    for subject_id in set(stale) - on_shift:
        cleared += await clear_alarm(db, subject_id, [AlarmKind.WORKER_CONTACT_LOST, AlarmKind.WORKER_LOW_BATTERY],
                                     "Shift ended")

    # Site equipment.
    for d, site in (await db.execute(select(MonitoredDevice, Site).join(Site, Site.id == MonitoredDevice.site_id))).all():
        if not d.active:
            cleared += await clear_alarm(db, d.id, list(AlarmKind), "Device switched off in NAVI-SYNC")
            continue
        ref = d.last_seen_at or d.created_at
        silent = (now - ref).total_seconds()
        if silent > 2 * d.expected_interval_s:
            heard = f"Last report {_mins(silent)} ago." if d.last_seen_at else "It has never reported."
            raised += await raise_alarm(
                db, org_id=d.organisation_id, site_id=d.site_id, kind=AlarmKind.DEVICE_OFFLINE,
                subject_type="device", subject_id=d.id, subject_name=d.name,
                title=f"Equipment not reporting: {d.name} at {site.name}",
                message=f"{d.name} at {site.name}{' (' + d.location_note + ')' if d.location_note else ''} should report "
                        f"every {_mins(d.expected_interval_s)}. {heard} It may have lost power or its connection. "
                        f"Check it now.")
    await db.commit()
    return {"raised": raised, "cleared": cleared}


async def monitor_loop(sessionmaker: async_sessionmaker, settings: Settings) -> None:
    log.info("Health monitor running every %s s", settings.monitor_interval_s)
    while True:
        try:
            async with sessionmaker() as db:
                result = await run_checks(db, settings)
                if result.get("raised") or result.get("cleared"):
                    log.info("Health monitor: %s", result)
        except asyncio.CancelledError:
            raise
        except Exception:  # keep checking even if one pass fails
            log.exception("Health monitor pass failed")
        await asyncio.sleep(settings.monitor_interval_s)


# --- reading alarms -----------------------------------------------------------------------------------

async def alarm_out(db: AsyncSession, rows: list[HealthAlarm]) -> list[AlarmOut]:
    site_ids = {a.site_id for a in rows if a.site_id}
    sites = {s.id: s.name for s in await db.scalars(select(Site).where(Site.id.in_(site_ids)))} if site_ids else {}
    ack_ids = {a.acknowledged_by_id for a in rows if a.acknowledged_by_id}
    names = {u.id: u.full_name for u in await db.scalars(select(User).where(User.id.in_(ack_ids)))} if ack_ids else {}
    return [AlarmOut(id=a.id, kind=a.kind, site_id=a.site_id, site_name=sites.get(a.site_id) if a.site_id else None,
                     subject_type=a.subject_type, subject_id=a.subject_id, subject_name=a.subject_name,
                     message=a.message, raised_at=a.raised_at, cleared_at=a.cleared_at, clear_reason=a.clear_reason,
                     acknowledged_by=names.get(a.acknowledged_by_id) if a.acknowledged_by_id else None,
                     acknowledged_at=a.acknowledged_at, acknowledge_note=a.acknowledge_note) for a in rows]


async def list_alarms(db: AsyncSession, org_id: uuid.UUID, open_only: bool, limit: int) -> list[AlarmOut]:
    q = select(HealthAlarm).where(HealthAlarm.organisation_id == org_id)
    if open_only:
        q = q.where(HealthAlarm.cleared_at.is_(None))
    rows = list(await db.scalars(q.order_by(HealthAlarm.acknowledged_at.is_(None).desc(),
                                            HealthAlarm.raised_at.desc()).limit(limit)))
    return await alarm_out(db, rows)


async def acknowledge(db: AsyncSession, ctx: AuthContext, alarm_id: uuid.UUID, note: str) -> AlarmOut:
    a = await db.scalar(select(HealthAlarm).where(HealthAlarm.id == alarm_id, HealthAlarm.organisation_id == ctx.org_id)
                        .with_for_update())
    if a is None:
        raise not_found("Alarm")
    if a.subject_id == ctx.user.id:
        raise AppError(403, "SELF_REVIEW", "Someone else must check an alarm about you.")
    a.acknowledged_by_id, a.acknowledged_at, a.acknowledge_note = ctx.user.id, utcnow(), note
    await db.commit()
    await db.refresh(a)
    return (await alarm_out(db, [a]))[0]

