from fastapi import APIRouter

from app.api.v1 import (
    admin,
    admin_maps,
    admin_quality,
    auth,
    defects,
    files,
    health,
    inspections,
    manage,
    manage_maps,
    manage_quality,
    maps,
    safety,
    shifts,
    sync,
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
api_router.include_router(maps.router)
api_router.include_router(sync.router)
api_router.include_router(safety.router)
api_router.include_router(manage.router)
api_router.include_router(manage_quality.router)
api_router.include_router(manage_maps.router)
api_router.include_router(admin.router)
api_router.include_router(admin_quality.router)
api_router.include_router(admin_maps.router)
