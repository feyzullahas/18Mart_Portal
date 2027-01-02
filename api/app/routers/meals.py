import hmac
import os
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Header, HTTPException, Query, Response
from pydantic import BaseModel

from app.services.meal_service import meal_service

router = APIRouter(prefix="/meals", tags=["meals"])

# 30 dakika tarayıcı + 6 saat Vercel Edge CDN önbelleği + 24 saat stale-while-revalidate
MEALS_EDGE_CACHE_CONTROL = "public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400"


class OsemImportRequest(BaseModel):
    pdf_url: Optional[str] = None
    html: Optional[str] = None
    days: Optional[List[Dict[str, Any]]] = None


@router.get("/osem")
async def get_osem(
    response: Response,
    refresh: bool = Query(False, description="Önbelleği atlayıp resmi ÇOMÜ kaynaklarından yeniden çeker."),
):
    """ÖSEM yemek listesini yemek.comu.edu.tr (birincil) ve ÇOMÜ SKS resmi PDF (yedek) üzerinden getirir."""
    data = await meal_service.get_osem_meals(force_refresh=refresh)
    if not refresh and data:
        response.headers["Cache-Control"] = MEALS_EDGE_CACHE_CONTROL
    else:
        response.headers["Cache-Control"] = "no-store"
    return data


@router.post("/osem/import")
async def import_osem(
    payload: OsemImportRequest,
    x_admin_key: Optional[str] = Header(default=None, alias="X-Admin-Key"),
):
    """Acil durumlarda ÖSEM menüsünü SKS PDF URL'si, HTML veya hazır gün listesiyle önbelleğe aktarır."""
    expected_key = os.getenv("OSEM_ADMIN_KEY") or os.getenv("SECRET_KEY") or ""
    if not expected_key:
        raise HTTPException(status_code=503, detail="İçe aktarma anahtarı yapılandırılmamış.")
    if not x_admin_key or not hmac.compare_digest(x_admin_key, expected_key):
        raise HTTPException(status_code=401, detail="Geçersiz veya eksik yönetici anahtarı.")

    try:
        imported_days = await meal_service.import_osem_meals(
            days=payload.days,
            html=payload.html,
            pdf_url=payload.pdf_url,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "imported": len(imported_days),
        "latestDate": imported_days[-1]["dateRaw"] if imported_days else None,
    }


@router.get("/kyk")
async def get_kyk(
    response: Response,
    year: Optional[int] = Query(None, description="Yıl (örn: 2026). Boş bırakılırsa mevcut yıl kullanılır."),
    month: Optional[int] = Query(None, ge=1, le=12, description="Ay (1-12). Boş bırakılırsa mevcut ay kullanılır."),
    refresh: bool = Query(False, description="Önbelleği atlayıp kykyemek.com'dan yeniden çeker."),
):
    """Çanakkale KYK yemek listesini kykyemek.com üzerinden canlı getirir."""
    data = await meal_service.get_kyk_meals(year=year, month=month, force_refresh=refresh)
    if not refresh and data:
        response.headers["Cache-Control"] = MEALS_EDGE_CACHE_CONTROL
    else:
        response.headers["Cache-Control"] = "no-store"
    return data
