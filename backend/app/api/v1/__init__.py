from fastapi import APIRouter

from app.api.v1 import (
    admin,
    admin_quality,
    auth,
    defects,
    files,
    health,
    inspections,
    manage,
    manage_quality,
    shifts,
    work_orders,
    worker,
)

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(worker.router)
api_router.include_router(shifts.router)
api_router.include_router(work_orders.router)
api_router.include_router(inspections.router)
api_router.include_router(defects.router)
api_router.include_router(files.router)
api_router.include_router(manage.router)
api_router.include_router(manage_quality.router)
api_router.include_router(admin.router)
api_router.include_router(admin_quality.router)
