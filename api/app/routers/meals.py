from fastapi import APIRouter, Query
from typing import Optional
from app.services.meal_service import meal_service

router = APIRouter(prefix="/meals", tags=["meals"])


@router.get("/osem")
async def get_osem(
    refresh: bool = Query(False, description="Önbelleği atlayıp yemek.comu.edu.tr'den yeniden çeker."),
):
    """ÖSEM yemek listesini yemek.comu.edu.tr üzerinden canlı getirir"""
    return await meal_service.get_osem_meals(force_refresh=refresh)


@router.get("/kyk")
async def get_kyk(
    year: Optional[int] = Query(None, description="Yıl (örn: 2026). Boş bırakılırsa mevcut yıl kullanılır."),
    month: Optional[int] = Query(None, ge=1, le=12, description="Ay (1-12). Boş bırakılırsa mevcut ay kullanılır."),
    refresh: bool = Query(False, description="Önbelleği atlayıp kykyemek.com'dan yeniden çeker."),
):
    """Çanakkale KYK yemek listesini kykyemek.com üzerinden canlı getirir."""
    return await meal_service.get_kyk_meals(year=year, month=month, force_refresh=refresh)
