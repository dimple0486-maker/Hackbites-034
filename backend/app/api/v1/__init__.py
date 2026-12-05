from fastapi import APIRouter

from app.api.v1 import admin, auth, health, manage, shifts, work_orders, worker

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(worker.router)
api_router.include_router(shifts.router)
api_router.include_router(work_orders.router)
api_router.include_router(manage.router)
api_router.include_router(admin.router)
