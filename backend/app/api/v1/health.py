from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.api.deps import DbDep
from app.core.security import utcnow

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(db: DbDep) -> JSONResponse:
    """Used by the app to tell 'no network' apart from 'server unreachable' and 'database down'."""
    try:
        await db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    return JSONResponse(
        status_code=200 if db_ok else 503,
        content={
            "status": "ok" if db_ok else "degraded",
            "database": "ok" if db_ok else "unavailable",
            "server_time": utcnow().isoformat(),
        },
    )
