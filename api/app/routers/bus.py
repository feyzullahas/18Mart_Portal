from fastapi import APIRouter, HTTPException, Query, Response
from app.services.bus_service import bus_service

router = APIRouter(prefix="/bus", tags=["bus"])

# 12 saat Vercel Edge CDN cache + 24 saat stale-while-revalidate (kota dostu)
BUS_EDGE_CACHE_CONTROL = "public, max-age=3600, s-maxage=43200, stale-while-revalidate=86400"


@router.get("/lines")
async def get_bus_lines(
    response: Response,
    refresh: bool = Query(False, description="Önbelleği atlayıp belediye sitesinden yeniden çeker."),
):
    """Çanakkale Belediyesi otobüs hat listesini ve durak indeksini getirir."""
    if not refresh:
        response.headers["Cache-Control"] = BUS_EDGE_CACHE_CONTROL
    try:
        return await bus_service.get_lines(force_refresh=refresh)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/lines/{slug}")
async def get_bus_line_detail(
    slug: str,
    response: Response,
    refresh: bool = Query(False, description="Önbelleği atlayıp hat detayını yeniden çeker."),
):
    """Belirli bir otobüs hattının sefer saatleri, durakları ve duyurularını getirir."""
    if not refresh:
        response.headers["Cache-Control"] = BUS_EDGE_CACHE_CONTROL
    try:
        return await bus_service.get_line_detail(slug=slug, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
