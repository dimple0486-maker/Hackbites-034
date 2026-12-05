import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Notification, NotificationCategory


def notify(
    db: AsyncSession,
    *,
    organisation_id: uuid.UUID,
    user_id: uuid.UUID,
    category: NotificationCategory,
    title: str,
    body: str,
    entity_type: str | None = None,
    entity_id: uuid.UUID | None = None,
) -> None:
    """Queue an in-app notification in the current transaction (the caller commits).
    Push delivery is not configured yet; the app reads these from /worker/notifications."""
    db.add(
        Notification(
            organisation_id=organisation_id,
            user_id=user_id,
            category=category.value,
            title=title[:200],
            body=body,
            entity_type=entity_type,
            entity_id=entity_id,
        )
    )
