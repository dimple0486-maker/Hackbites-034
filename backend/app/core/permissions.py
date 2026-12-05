"""Role → permission mapping. Permissions are fixed by the organisation, never editable by workers."""

from app.models.user import Role

_WORKER = [
    "profile:read_self",
    "shift:manage_self",
    "work_order:read_assigned",
    "work_order:update_assigned",
    "inspection:perform_assigned",
    "defect:report",
    "map:read_authorised",
    "checkpoint:scan",
    "safety:read",
    "sos:trigger",
]

ROLE_PERMISSIONS: dict[Role, list[str]] = {
    Role.WORKER: _WORKER,
    Role.SUPERVISOR: _WORKER + ["work_order:review_team", "defect:review", "shift:read_team"],
    Role.SAFETY_OFFICER: _WORKER + ["incident:manage", "evacuation:manage", "safety_alert:publish"],
    Role.ORG_ADMIN: _WORKER
    + [
        "org:administer",
        "worker:administer",
        "site:administer",
        "work_order:review_team",
        "defect:review",
        "shift:read_team",
        "incident:manage",
        "evacuation:manage",
        "safety_alert:publish",
        "audit:read",
    ],
}


def permissions_for(role: Role) -> list[str]:
    return list(ROLE_PERMISSIONS[role])
