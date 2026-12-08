import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
from bs4 import BeautifulSoup

from app.database import Base, SessionLocal, engine
from app.models.bus_state import BusCache

logger = logging.getLogger(__name__)

ULASIM_BASE_URL = "https://ulasim.canakkale.bel.tr"
ULASIM_LINES_URL = f"{ULASIM_BASE_URL}/hatlar"

BUS_CACHE_TTL_SECONDS = 24 * 60 * 60  # 24 saat (günlük yenileme, düşük kota tüketimi)
SLUG_PATTERN = re.compile(r"^[a-z0-9-]{1,32}$")

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


def _extract_next_f_payload(html: str) -> str:
    """Next.js App Router self.__next_f.push([1,"..."]) string parçalarını birleştirir."""
    chunks: List[str] = []
    for match in re.finditer(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', html):
        try:
            chunks.append(json.loads(f'"{match.group(1)}"'))
        except json.JSONDecodeError:
            continue
    return "".join(chunks)


def _extract_json_object_by_prefix(text: str, prefix: str) -> Optional[Dict[str, Any]]:
    pos = text.find(prefix)
    if pos < 0:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(text, pos)
        return obj if isinstance(obj, dict) else None
    except json.JSONDecodeError as exc:
        logger.warning("RSC JSON decode hatası (%s): %s", prefix, exc)
        return None


def _line_sort_key(line: Dict[str, Any]) -> Tuple[int, int, str]:
    """Hatları doğal sırayla dizer: Ç1, Ç3, Ç3 Ekspres, ..., Ç11K, ÇT1, OGR1."""
    code = str(line.get("code") or "")
    m = re.match(r"^Ç(\d+)(.*)$", code)
    if m:
        return (0, int(m.group(1)), m.group(2))
    m_ct = re.match(r"^ÇT(\d+)(.*)$", code)
    if m_ct:
        return (1, int(m_ct.group(1)), m_ct.group(2))
    m_ogr = re.match(r"^OGR(\d+)(.*)$", code)
    if m_ogr:
        return (2, int(m_ogr.group(1)), m_ogr.group(2))
    return (3, 0, code)


def parse_lines_html(html: str) -> Dict[str, Any]:
    """https://ulasim.canakkale.bel.tr/hatlar sayfasından hat listesini ve durak indeksini çıkarır."""
    rsc = _extract_next_f_payload(html)
    data_obj = _extract_json_object_by_prefix(rsc, '{"index":[')
    if not data_obj:
        raise ValueError("Hat listesi verisi sayfada bulunamadı")

    raw_index = data_obj.get("index") or []
    raw_lines = data_obj.get("hatlar") or []

    # Durak -> hat eşlemesinden her hattın geçtiği ana durakları çıkar
    stops_by_slug: Dict[str, List[str]] = {}
    campus_slugs = set()
    stops_index: List[Dict[str, Any]] = []

    for entry in raw_index:
        if not isinstance(entry, dict):
            continue
        stop_name = str(entry.get("durak") or "").strip()
        if not stop_name:
            continue
        slugs_here: List[str] = []
        for h in entry.get("hatlar") or []:
            if not isinstance(h, dict):
                continue
            slug = str(h.get("slug") or "").strip()
            if not slug:
                continue
            slugs_here.append(slug)
            stops_by_slug.setdefault(slug, []).append(stop_name)
            if "terzioğlu" in stop_name.lower() or "kampüs" in stop_name.lower():
                campus_slugs.add(slug)
        if slugs_here:
            stops_index.append({"stop": stop_name, "slugs": slugs_here})

    # HTML kartlarından gün tipi rozetlerini (Hafta İçi, Hafta Sonu, CUMA vb.) çıkar
    badges_by_slug: Dict[str, List[str]] = {}
    soup = BeautifulSoup(html, "html.parser")
    for a in soup.select('a[href^="/hatlar/"]'):
        href = a.get("href") or ""
        slug = href.removeprefix("/hatlar/").split("/")[0].split("?")[0].strip()
        if not slug or not SLUG_PATTERN.match(slug):
            continue
        badges: List[str] = []
        for span in a.find_all("span"):
            txt = span.get_text(" ", strip=True)
            if txt and any(
                key in txt.lower()
                for key in ("hafta içi", "hafta sonu", "cuma", "pzt", "cumartesi", "pazar")
            ):
                if txt not in badges:
                    badges.append(txt)
        if badges:
            badges_by_slug[slug] = badges

    lines: List[Dict[str, Any]] = []
    for item in raw_lines:
        if not isinstance(item, dict):
            continue
        slug = str(item.get("slug") or "").strip()
        code = str(item.get("kod") or "").strip()
        name = str(item.get("ad") or "").strip()
        color = str(item.get("renk") or "#2563eb").strip()
        if not slug or not code:
            continue

        is_campus = (
            slug in campus_slugs
            or "kampüs" in name.lower()
            or "terzioğlu" in name.lower()
        )
        lines.append(
            {
                "slug": slug,
                "code": code,
                "name": name,
                "color": color,
                "is_campus": is_campus,
                "stops": stops_by_slug.get(slug, []),
                "day_badges": badges_by_slug.get(slug, []),
                "official_url": f"{ULASIM_BASE_URL}/hatlar/{slug}",
            }
        )

    lines.sort(key=_line_sort_key)

    return {
        "lines": lines,
        "stops_index": stops_index,
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "source": ULASIM_LINES_URL,
    }


def parse_line_detail_html(html: str, slug: str) -> Dict[str, Any]:
    """https://ulasim.canakkale.bel.tr/hatlar/{slug} sayfasından sefer saatleri, duraklar ve duyuruları çıkarır."""
    rsc = _extract_next_f_payload(html)
    tablo_obj = _extract_json_object_by_prefix(rsc, '{"tablolar":[')

    soup = BeautifulSoup(html, "html.parser")
    h1 = soup.find("h1")
    title = h1.get_text(" ", strip=True) if h1 else slug.upper()

    # Hat kodu başlık rozetinden
    code = slug.upper()
    if h1 and h1.parent:
        # H1 yanındaki veya üstündeki kısa kod rozeti
        header_container = h1.find_parent("div") or h1.parent
        for span in header_container.find_all("span"):
            txt = span.get_text(" ", strip=True)
            if 1 <= len(txt) <= 16 and re.match(r"^(Ç|OGR)[A-Z0-9\s]*$", txt):
                code = txt
                break

    color = str((tablo_obj or {}).get("renk") or "#2563eb").strip()
    raw_tables = (tablo_obj or {}).get("tablolar") or []
    raw_types = (tablo_obj or {}).get("tipler") or []

    schedules: List[Dict[str, Any]] = []
    present_day_codes = set()
    for t in raw_tables:
        if not isinstance(t, dict):
            continue
        gun = str(t.get("gun") or "").strip()
        yon = str(t.get("yon") or "").strip()
        duraklar = [str(d).strip() for d in (t.get("duraklar") or []) if str(d).strip()]
        raw_trips = t.get("seferler") or []
        trips: List[Dict[str, Any]] = []
        for trip in raw_trips:
            if not isinstance(trip, dict):
                continue
            saatler = [str(s).strip() if s is not None else "" for s in (trip.get("saatler") or [])]
            if not any(saatler):
                continue
            trips.append(
                {
                    "times": saatler,
                    "no": str(trip.get("no") or "").strip(),
                    "note": str(trip.get("not") or "").strip(),
                }
            )
        if gun and yon and trips:
            present_day_codes.add(gun)
            schedules.append(
                {
                    "day_type": gun,
                    "direction": yon,
                    "stops": duraklar,
                    "trips": trips,
                }
            )

    day_types: List[Dict[str, Any]] = []
    seen_types = set()
    for tp in sorted(
        [x for x in raw_types if isinstance(x, dict)],
        key=lambda x: int(x.get("sira") or 99),
    ):
        kod = str(tp.get("kod") or "").strip()
        if not kod or kod not in present_day_codes or kod in seen_types:
            continue
        seen_types.add(kod)
        day_types.append(
            {
                "code": kod,
                "label": str(tp.get("ad") or kod).strip(),
                "weekdays": [int(d) for d in (tp.get("gunler") or []) if isinstance(d, int)],
            }
        )

    # Eğer tipler listesinde olmayan bir gun kodu varsa yedek etiket ekle
    fallback_labels = {
        "hafta_ici": ("Hafta İçi", [1, 2, 3, 4, 5]),
        "hafta_sonu": ("Hafta Sonu", [6, 7]),
        "cuma": ("Cuma", [5]),
        "cumartesi": ("Cumartesi", [6]),
        "pazar": ("Pazar", [7]),
    }
    for gun in sorted(present_day_codes):
        if gun not in seen_types:
            lbl, wdays = fallback_labels.get(gun, (gun.replace("_", " ").title(), []))
            day_types.append({"code": gun, "label": lbl, "weekdays": wdays})

    # Hat bilgisi (not)
    info_text: Optional[str] = None
    for h2 in soup.find_all("h2"):
        if "hat bilgisi" in h2.get_text(" ", strip=True).lower():
            sec = h2.find_parent("section") or h2.parent
            p = sec.find("p") if sec else None
            if p:
                txt = p.get_text(" ", strip=True)
                if txt:
                    info_text = txt
            break

    # Gidiş / Dönüş durak listeleri
    route_stops: Dict[str, List[str]] = {"gidis": [], "donus": []}
    for h3 in soup.find_all("h3"):
        heading = h3.get_text(" ", strip=True)
        if heading == "Gidiş" and not route_stops["gidis"]:
            box = h3.parent
            if box:
                route_stops["gidis"] = [
                    li.get_text(" ", strip=True)
                    for li in box.find_all("li")
                    if li.get_text(" ", strip=True)
                ]
        elif heading == "Dönüş" and not route_stops["donus"]:
            box = h3.parent
            if box:
                route_stops["donus"] = [
                    li.get_text(" ", strip=True)
                    for li in box.find_all("li")
                    if li.get_text(" ", strip=True)
                ]

    # Hat ile ilgili duyurular (en fazla 5 adet)
    announcements: List[Dict[str, str]] = []
    seen_urls = set()
    for h2 in soup.find_all("h2"):
        if "duyurular" in h2.get_text(" ", strip=True).lower():
            sec = h2.find_parent("section") or h2.parent
            if not sec:
                break
            for a in sec.select('a[href^="/duyurular/"]'):
                href = str(a.get("href") or "").strip()
                if not href or href in seen_urls:
                    continue
                seen_urls.add(href)
                h3_el = a.find("h3")
                title_el = h3_el.get_text(" ", strip=True) if h3_el else a.get_text(" ", strip=True)
                date_el = a.find("time")
                date_str = date_el.get_text(" ", strip=True) if date_el else ""
                p_el = a.find("p")
                summary = p_el.get_text(" ", strip=True) if p_el else ""
                announcements.append(
                    {
                        "title": title_el,
                        "date": date_str,
                        "summary": summary[:220],
                        "url": f"{ULASIM_BASE_URL}{href}",
                    }
                )
                if len(announcements) >= 5:
                    break
            break

    return {
        "slug": slug,
        "code": code,
        "name": title,
        "color": color,
        "day_types": day_types,
        "schedules": schedules,
        "route_stops": route_stops,
        "info": info_text,
        "announcements": announcements,
        "official_url": f"{ULASIM_BASE_URL}/hatlar/{slug}",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


class BusService:
    def __init__(self) -> None:
        self._mem_cache: Dict[str, Tuple[datetime, Dict[str, Any]]] = {}
        self._table_ready = False

    def _ensure_cache_table(self) -> None:
        if self._table_ready:
            return
        try:
            Base.metadata.create_all(
                bind=engine,
                tables=[BusCache.__table__],
                checkfirst=True,
            )
            self._table_ready = True
        except Exception as exc:
            logger.warning("bus_cache tablosu oluşturulamadı: %s", exc)

    def _read_cache(self, cache_key: str, allow_stale: bool = False) -> Optional[Dict[str, Any]]:
        now_utc = datetime.now(timezone.utc)

        if not allow_stale and cache_key in self._mem_cache:
            expires_at, payload = self._mem_cache[cache_key]
            if now_utc < expires_at:
                return payload

        self._ensure_cache_table()
        db = SessionLocal()
        try:
            row = db.query(BusCache).filter(BusCache.cache_key == cache_key).first()
            if not row:
                return None
            expires_at = row.expires_at
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if allow_stale or now_utc < expires_at:
                payload = json.loads(row.payload_json)
                if not allow_stale:
                    self._mem_cache[cache_key] = (expires_at, payload)
                return payload
            return None
        except Exception as exc:
            logger.warning("Bus cache okuma hatası (%s): %s", cache_key, exc)
            return None
        finally:
            db.close()

    def _write_cache(self, cache_key: str, payload: Dict[str, Any], ttl_seconds: int) -> None:
        now_utc = datetime.now(timezone.utc)
        expires_at = now_utc + timedelta(seconds=ttl_seconds)
        self._mem_cache[cache_key] = (expires_at, payload)

        self._ensure_cache_table()
        db = SessionLocal()
        try:
            serialized = json.dumps(payload, ensure_ascii=False)
            row = db.query(BusCache).filter(BusCache.cache_key == cache_key).first()
            if row:
                row.payload_json = serialized
                row.fetched_at = now_utc
                row.expires_at = expires_at
            else:
                db.add(
                    BusCache(
                        cache_key=cache_key,
                        payload_json=serialized,
                        fetched_at=now_utc,
                        expires_at=expires_at,
                    )
                )
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.warning("Bus cache yazma hatası (%s): %s", cache_key, exc)
        finally:
            db.close()

    async def _fetch_html_with_retry(self, url: str) -> str:
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        }
        last_exc: Optional[Exception] = None
        for attempt in range(3):
            try:
                async with httpx.AsyncClient(timeout=15, follow_redirects=True, headers=headers) as client:
                    resp = await client.get(url)
                    if resp.status_code == 404:
                        raise LookupError(f"Hat bulunamadı: {url}")
                    resp.raise_for_status()
                    return resp.text
            except LookupError:
                raise
            except Exception as exc:
                last_exc = exc
                if attempt < 2:
                    await asyncio.sleep(0.4 * (attempt + 1))
        raise RuntimeError(f"Belediye ulaşım verisi alınamadı: {last_exc}")

    async def get_lines(self, force_refresh: bool = False) -> Dict[str, Any]:
        cache_key = "bus_lines_v1"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return cached

        try:
            html = await self._fetch_html_with_retry(ULASIM_LINES_URL)
            data = parse_lines_html(html)
            self._write_cache(cache_key, data, BUS_CACHE_TTL_SECONDS)
            return data
        except Exception as exc:
            logger.error("Otobüs hat listesi alınamadı: %s", exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale is not None:
                return stale
            raise RuntimeError("Çanakkale Belediyesi ulaşım hat listesi şu an alınamıyor") from exc

    async def get_line_detail(self, slug: str, force_refresh: bool = False) -> Dict[str, Any]:
        clean_slug = (slug or "").strip().lower()
        if not SLUG_PATTERN.match(clean_slug):
            raise ValueError("Geçersiz hat kodu")

        cache_key = f"bus_line_v1_{clean_slug}"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return cached

        url = f"{ULASIM_BASE_URL}/hatlar/{clean_slug}"
        try:
            html = await self._fetch_html_with_retry(url)
            data = parse_line_detail_html(html, clean_slug)
            self._write_cache(cache_key, data, BUS_CACHE_TTL_SECONDS)
            return data
        except LookupError:
            raise
        except Exception as exc:
            logger.error("Otobüs hat detayı alınamadı (%s): %s", clean_slug, exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale is not None:
                return stale
            raise RuntimeError(f"{clean_slug} hattının sefer saatleri şu an alınamıyor") from exc


bus_service = BusService()
