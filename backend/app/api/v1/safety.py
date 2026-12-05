"""Safety: SOS, safety alerts and evacuations, phone heartbeats, site equipment health and alarms.

NAVI-SYNC is not a certified safety system. Responders see SOS and alarms in the app's safety console, in
their notifications and here; there is no push delivery yet, so a responder's app must be open (or these
endpoints watched) to see them promptly. Keep the site's own alarm, radio and muster procedures in place.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from sqlalchemy import select

from app.api.deps import AuthContext, AuthDep, DbDep, OrgAdminDep, SettingsDep, require_roles
from app.core.errors import not_found
from app.core.security import utcnow
from app.models import Emergency, MonitoredDevice, Role, Site
from app.schemas.safety import (
    AlarmAckIn,
    AlarmOut,
    AlertBoard,
    AlertCreate,
    AlertOut,
    AlertResponseIn,
    AlertResponseOut,
    CloseIn,
    ContactRow,
    DeviceCreate,
    DeviceOut,
    DeviceTokenOut,
    DeviceUpdate,
    EmergencyOut,
    HeartbeatIn,
    HeartbeatOut,
    RespondIn,
    SafetyConsole,
    SosCancelIn,
    SosIn,
    SosUpdateIn,
    TelemetryIn,
    TelemetryOut,
)
from app.services import audit
from app.services import emergencies as sos
from app.services import health
from app.services import safety_alerts as alerts

router = APIRouter(tags=["safety"])
ResponderDep = Annotated[AuthContext, Depends(require_roles(Role.SUPERVISOR, Role.SAFETY_OFFICER, Role.ORG_ADMIN))]
Limit = Annotated[int, Query(ge=1, le=200)]


# --- worker --------------------------------------------------------------------------------------------

@router.post("/emergencies/sos", response_model=EmergencyOut, status_code=201)
async def raise_sos(body: SosIn, ctx: AuthDep, request: Request, response: Response, db: DbDep) -> EmergencyOut:
    """Raise an SOS (TRAPPED, INJURY, ...). Sending the same id again returns the first one with replayed=true.
    Every safety officer and organisation administrator, and the worker's supervisor, is notified at once."""
    out = await sos.raise_sos(db, ctx, body, request)
    if out.replayed:
        response.status_code = 200
    return out


@router.post("/emergencies/{emergency_id}/updates", response_model=EmergencyOut)
async def update_sos(emergency_id: uuid.UUID, body: SosUpdateIn, ctx: AuthDep, db: DbDep) -> EmergencyOut:
    return await sos.worker_update(db, ctx, emergency_id, body)


@router.post("/emergencies/{emergency_id}/cancel", response_model=EmergencyOut)
async def cancel_sos(emergency_id: uuid.UUID, body: SosCancelIn, ctx: AuthDep, request: Request,
                     db: DbDep) -> EmergencyOut:
    """Withdraw your own SOS (for example, you got out). Responders are told."""
    return await sos.worker_cancel(db, ctx, emergency_id, body, request)


@router.get("/emergencies/mine", response_model=list[EmergencyOut])
async def my_emergencies(ctx: AuthDep, db: DbDep, limit: Limit = 20) -> list[EmergencyOut]:
    """Your SOS with each responder's reply."""
    return await sos.list_mine(db, ctx, limit)


@router.get("/safety/alerts", response_model=list[AlertOut])
async def my_alerts(ctx: AuthDep, db: DbDep) -> list[AlertOut]:
    """Active alerts for your sites and the whole organisation, and those that ended in the last day."""
    return await alerts.list_for_worker(db, ctx)


@router.post("/safety/alerts/{alert_id}/responses", response_model=AlertResponseOut)
async def answer_alert(alert_id: uuid.UUID, body: AlertResponseIn, ctx: AuthDep, db: DbDep) -> AlertResponseOut:
    return await alerts.respond(db, ctx, alert_id, body)


@router.post("/safety/heartbeat", response_model=HeartbeatOut)
async def heartbeat(body: HeartbeatIn, ctx: AuthDep, settings: SettingsDep, db: DbDep) -> HeartbeatOut:
    """Sent by the app every few minutes while its user is on shift. A missing heartbeat raises an alarm."""
    now = await health.heartbeat(db, settings, ctx, body)
    return HeartbeatOut(server_time=now, interval_s=settings.heartbeat_interval_s,
                        contact_lost_after_s=settings.contact_lost_after_s)


# --- responders ----------------------------------------------------------------------------------------

@router.get("/manage/safety-console", response_model=SafetyConsole, tags=["supervision"])
async def console(ctx: ResponderDep, db: DbDep) -> SafetyConsole:
    """Open emergencies, open alarms and active alerts in one request (what the app's console polls)."""
    return SafetyConsole(server_time=utcnow(),
                         emergencies=await sos.list_for_org(db, ctx.org_id, True, 50),
                         alarms=await health.list_alarms(db, ctx.org_id, True, 100),
                         alerts=await alerts.list_for_org(db, ctx.org_id, True, 20))


@router.get("/manage/emergencies", response_model=list[EmergencyOut], tags=["supervision"])
async def list_emergencies(ctx: ResponderDep, db: DbDep, active: bool = True, limit: Limit = 100) -> list[EmergencyOut]:
    return await sos.list_for_org(db, ctx.org_id, active, limit)


@router.get("/manage/emergencies/{emergency_id}", response_model=EmergencyOut, tags=["supervision"])
async def get_emergency(emergency_id: uuid.UUID, ctx: ResponderDep, db: DbDep) -> EmergencyOut:
    e = await db.scalar(select(Emergency).where(Emergency.id == emergency_id, Emergency.organisation_id == ctx.org_id))
    if e is None:
        raise not_found("Emergency")
    return await sos.build_out(db, e, with_events=True)


@router.post("/manage/emergencies/{emergency_id}/respond", response_model=EmergencyOut, tags=["supervision"])
async def respond_emergency(emergency_id: uuid.UUID, body: RespondIn, ctx: ResponderDep, request: Request,
                            db: DbDep) -> EmergencyOut:
    """Tell the worker their SOS was received and what is happening. The first reply marks it ACKNOWLEDGED;
    send more replies as things change. The worker sees the latest when their phone reaches the server."""
    return await sos.respond(db, ctx, emergency_id, body.message, request)


@router.post("/manage/emergencies/{emergency_id}/resolve", response_model=EmergencyOut, tags=["supervision"])
async def resolve_emergency(emergency_id: uuid.UUID, body: CloseIn, ctx: ResponderDep, request: Request,
                            db: DbDep) -> EmergencyOut:
    return await sos.resolve(db, ctx, emergency_id, body.note, request)


@router.post("/manage/safety-alerts", response_model=AlertOut, status_code=201, tags=["supervision"])
async def send_alert(body: AlertCreate, ctx: ResponderDep, request: Request, db: DbDep) -> AlertOut:
    """Send an alert to everyone assigned to a site (or to every site). Set is_evacuation and assembly_point to
    ask each worker to report SAFE or NEED_HELP; follow it on the alert's board."""
    return await alerts.create(db, ctx, body, request)


@router.get("/manage/safety-alerts", response_model=list[AlertOut], tags=["supervision"])
async def list_alerts(ctx: ResponderDep, db: DbDep, active: bool = True, limit: Limit = 50) -> list[AlertOut]:
    return await alerts.list_for_org(db, ctx.org_id, active, limit)


@router.get("/manage/safety-alerts/{alert_id}/board", response_model=AlertBoard, tags=["supervision"])
async def alert_board(alert_id: uuid.UUID, ctx: ResponderDep, db: DbDep) -> AlertBoard:
    """Everyone who had a shift at the site while the alert was active, with their latest answer.
    NEED_HELP first, then no answer. 'unaccounted' counts those on site who have not answered SAFE."""
    return await alerts.board(db, ctx, alert_id)


@router.post("/manage/safety-alerts/{alert_id}/end", response_model=AlertOut, tags=["supervision"])
async def end_alert(alert_id: uuid.UUID, body: CloseIn, ctx: ResponderDep, request: Request, db: DbDep) -> AlertOut:
    return await alerts.end(db, ctx, alert_id, body.note, request)


@router.get("/manage/health-alarms", response_model=list[AlarmOut], tags=["supervision"])
async def list_alarms(ctx: ResponderDep, db: DbDep, open: bool = True, limit: Limit = 100) -> list[AlarmOut]:  # noqa: A002
    return await health.list_alarms(db, ctx.org_id, open, limit)


@router.post("/manage/health-alarms/{alarm_id}/acknowledge", response_model=AlarmOut, tags=["supervision"])
async def acknowledge_alarm(alarm_id: uuid.UUID, body: AlarmAckIn, ctx: ResponderDep, db: DbDep) -> AlarmOut:
    """Record that you are checking. The alarm stays open until the phone or device reports normally again."""
    return await health.acknowledge(db, ctx, alarm_id, body.note)


@router.get("/manage/worker-contact", response_model=list[ContactRow], tags=["supervision"])
async def worker_contact(ctx: ResponderDep, settings: SettingsDep, db: DbDep,
                         site_id: uuid.UUID | None = None) -> list[ContactRow]:
    """Everyone on shift now and when their phone last reported. Out-of-contact first."""
    return await health.contact_rows(db, settings, ctx.org_id, site_id)


# --- administrators: site equipment ----------------------------------------------------------------------

async def _device(db, ctx: AuthContext, device_id: uuid.UUID) -> MonitoredDevice:
    d = await db.get(MonitoredDevice, device_id)
    if d is None or d.organisation_id != ctx.org_id:
        raise not_found("Device")
    return d


@router.post("/admin/monitored-devices", response_model=DeviceTokenOut, status_code=201, tags=["admin"])
async def register_device(body: DeviceCreate, ctx: OrgAdminDep, request: Request, db: DbDep) -> DeviceTokenOut:
    """Register a piece of site equipment whose health should be watched. The token is shown once: configure the
    equipment (or a small script next to it) to POST /devices/telemetry with it every expected_interval_s."""
    site = await db.get(Site, body.site_id)
    if site is None or site.organisation_id != ctx.org_id:
        raise not_found("Site")
    device_id = uuid.uuid4()
    token, digest = health.new_device_token(device_id)
    d = MonitoredDevice(id=device_id, organisation_id=ctx.org_id, site_id=site.id, name=body.name, kind=body.kind,
                        location_note=body.location_note, expected_interval_s=body.expected_interval_s,
                        token_sha256=digest)
    db.add(d)
    audit.record(db, action="DEVICE_REGISTERED", entity_type="monitored_device", entity_id=d.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id,
                 details={"name": body.name, "kind": body.kind.value}, request=request)
    await db.commit()
    await db.refresh(d)
    return DeviceTokenOut(device=await health.device_out(db, d), token=token)


@router.get("/admin/monitored-devices", response_model=list[DeviceOut], tags=["admin"])
async def list_devices(ctx: OrgAdminDep, db: DbDep, site_id: uuid.UUID | None = None) -> list[DeviceOut]:
    q = select(MonitoredDevice).where(MonitoredDevice.organisation_id == ctx.org_id)
    if site_id is not None:
        q = q.where(MonitoredDevice.site_id == site_id)
    return [await health.device_out(db, d) for d in await db.scalars(q.order_by(MonitoredDevice.name))]


@router.patch("/admin/monitored-devices/{device_id}", response_model=DeviceOut, tags=["admin"])
async def update_device(device_id: uuid.UUID, body: DeviceUpdate, ctx: OrgAdminDep, request: Request,
                        db: DbDep) -> DeviceOut:
    """Set active=false to stop watching it (its open alarms clear on the next check)."""
    d = await _device(db, ctx, device_id)
    changes = body.model_dump(exclude_unset=True, exclude_none=True)
    for k, v in changes.items():
        setattr(d, k, v)
    audit.record(db, action="DEVICE_UPDATED", entity_type="monitored_device", entity_id=d.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id,
                 details={k: str(v) for k, v in changes.items()}, request=request)
    await db.commit()
    await db.refresh(d)
    return await health.device_out(db, d)


@router.post("/admin/monitored-devices/{device_id}/token", response_model=DeviceTokenOut, tags=["admin"])
async def reissue_device_token(device_id: uuid.UUID, ctx: OrgAdminDep, request: Request, db: DbDep) -> DeviceTokenOut:
    """Replace the device's token (the old one stops working at once)."""
    d = await _device(db, ctx, device_id)
    token, d.token_sha256 = health.new_device_token(d.id)
    audit.record(db, action="DEVICE_TOKEN_REISSUED", entity_type="monitored_device", entity_id=d.id,
                 organisation_id=ctx.org_id, actor_user_id=ctx.user.id, details={}, request=request)
    await db.commit()
    await db.refresh(d)
    return DeviceTokenOut(device=await health.device_out(db, d), token=token)


# --- site equipment reporting ----------------------------------------------------------------------------

@router.post("/devices/telemetry", response_model=TelemetryOut, tags=["devices"])
async def device_telemetry(body: TelemetryIn, db: DbDep,
                           x_device_token: Annotated[str | None, Header()] = None) -> TelemetryOut:
    """Called by site equipment, not by people. Authenticate with the X-Device-Token header.
    ok=false raises DEVICE_FAULT and power_source=BATTERY raises DEVICE_ON_BATTERY immediately."""
    d = await health.device_by_token(db, x_device_token)
    interval = d.expected_interval_s
    received = await health.telemetry(db, d, body)
    return TelemetryOut(received_at=received, next_report_within_s=interval)
