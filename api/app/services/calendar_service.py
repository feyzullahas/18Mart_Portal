import asyncio
import json
import logging
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urljoin

import httpx
from bs4 import BeautifulSoup

from app.database import Base, SessionLocal, engine
from app.models.calendar_state import CalendarCache
from app.data.calendar_backup import CALENDAR_BACKUP

logger = logging.getLogger(__name__)

COMU_CALENDAR_INDEX_URL = "https://ogrenciisleri.comu.edu.tr/akademik-takvim-r10.html"
CALENDAR_CACHE_TTL_SECONDS = 24 * 60 * 60  # 24 saat (akademik takvim nadiren değişir)

BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)

TR_MONTHS = {
    1: "Ocak",
    2: "Şubat",
    3: "Mart",
    4: "Nisan",
    5: "Mayıs",
    6: "Haziran",
    7: "Temmuz",
    8: "Ağustos",
    9: "Eylül",
    10: "Ekim",
    11: "Kasım",
    12: "Aralık",
}

TR_MONTH_MAP = {
    "ocak": 1,
    "subat": 2,
    "şubat": 2,
    "mart": 3,
    "nisan": 4,
    "mayis": 5,
    "mayıs": 5,
    "haziran": 6,
    "temmuz": 7,
    "agustos": 8,
    "ağustos": 8,
    "eylul": 9,
    "eylül": 9,
    "ekim": 10,
    "kasim": 11,
    "kasım": 11,
    "aralik": 12,
    "aralık": 12,
}

MONTH_REGEX_PART = (
    r"ocak|şubat|subat|mart|nisan|mayıs|mayis|haziran|temmuz|"
    r"ağustos|agustos|eylül|eylul|ekim|kasım|kasim|aralık|aralik"
)


CATEGORY_LABELS = {
    "exam": "Sınav",
    "registration": "Kayıt / Ders",
    "term": "Ders Dönemi",
    "holiday": "Resmi Tatil",
    "other": "Diğer",
}

# Diyanet takvimine göre 2026-2027 dini bayram tarihleri
RELIGIOUS_HOLIDAYS = [
    ("2026-03-20", "2026-03-22", "Ramazan Bayramı"),
    ("2026-05-27", "2026-05-30", "Kurban Bayramı"),
    ("2027-03-09", "2027-03-11", "Ramazan Bayramı"),
    ("2027-05-16", "2027-05-19", "Kurban Bayramı"),
    ("2028-02-26", "2028-02-28", "Ramazan Bayramı"),
    ("2028-05-05", "2028-05-08", "Kurban Bayramı"),
]


def _get_turkish_holidays_for_academic_year(academic_year: str) -> List[Dict[str, Any]]:
    """Verilen eğitim-öğretim yılı (örn. '2026-2027') aralığındaki Türkiye resmi tatillerini döner."""
    m = re.match(r"^(20\d{2})-(20\d{2})$", (academic_year or "").strip())
    if m:
        y1, y2 = int(m.group(1)), int(m.group(2))
    else:
        today = _get_tr_today()
        y1 = today.year if today.month >= 8 else today.year - 1
        y2 = y1 + 1

    span_start = date(y1, 8, 15)
    span_end = date(y2, 8, 31)

    fixed_holidays = [
        (f"{y1}-08-30", f"{y1}-08-30", "Zafer Bayramı"),
        (f"{y1}-10-29", f"{y1}-10-29", "Cumhuriyet Bayramı"),
        (f"{y2}-01-01", f"{y2}-01-01", "Yılbaşı Tatili"),
        (f"{y2}-04-23", f"{y2}-04-23", "Ulusal Egemenlik ve Çocuk Bayramı"),
        (f"{y2}-05-01", f"{y2}-05-01", "Emek ve Dayanışma Günü"),
        (f"{y2}-05-19", f"{y2}-05-19", "Atatürk'ü Anma, Gençlik ve Spor Bayramı"),
        (f"{y2}-07-15", f"{y2}-07-15", "Demokrasi ve Millî Birlik Günü"),
        (f"{y2}-08-30", f"{y2}-08-30", "Zafer Bayramı"),
    ]

    result: List[Dict[str, Any]] = []
    for s_str, e_str, title in fixed_holidays + RELIGIOUS_HOLIDAYS:
        sd = datetime.strptime(s_str, "%Y-%m-%d").date()
        ed = datetime.strptime(e_str, "%Y-%m-%d").date()
        if sd >= span_start and ed <= span_end:
            result.append(
                {
                    "start": s_str,
                    "end": e_str,
                    "title": title,
                    "type": "holiday",
                    "section": "Resmi Tatiller",
                }
            )
    return result


def _merge_holidays(events: List[Dict[str, Any]], academic_year: str) -> List[Dict[str, Any]]:
    holidays = _get_turkish_holidays_for_academic_year(academic_year)
    existing_keys = {
        (ev["start"], _normalize_tr(ev["title"])[:14])
        for ev in events
    }
    merged = list(events)
    for h in holidays:
        key = (h["start"], _normalize_tr(h["title"])[:14])
        if key not in existing_keys:
            merged.append(h)
    merged.sort(key=lambda e: (e["start"], e["end"], e["title"]))
    return merged


def _get_tr_today() -> date:
    return datetime.now(timezone(timedelta(hours=3))).date()


def _normalize_tr(text: str) -> str:
    return (
        (text or "")
        .lower()
        .replace("İ", "i")
        .replace("ı", "i")
        .replace("ş", "s")
        .replace("ğ", "g")
        .replace("ü", "u")
        .replace("ö", "o")
        .replace("ç", "c")
    )


def _format_tr_date(d: date) -> str:
    return f"{d.day} {TR_MONTHS[d.month]}"


def _safe_date(year: int, month: int, day: int) -> Optional[date]:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def parse_turkish_date_range(raw: str) -> Optional[Tuple[date, date]]:
    """
    ÇOMÜ akademik takvimindeki Türkçe tarih ve tarih aralıklarını (start, end) olarak parse eder.
    Desteklenen örnekler:
      - '07 Eylül 2026'
      - '07-11 Eylül 2026' / '17 – 26 Ağustos 2026'
      - '14-15-16 Eylül 2026'
      - '28 Eylül - 02 Ekim 2026' / '11 Ocak – 22 Ocak 2027'
      - '31 Ağustos 2026 - 29 Ocak 2027'
      - '07.09.2026' / '07.09.2026 - 11.09.2026'
    """
    text = re.sub(r"\s+", " ", (raw or "").strip())
    if not text:
        return None

    # 1) Tam iki tarihli aralık: "31 Ağustos 2026 - 29 Ocak 2027"
    m = re.search(
        rf"(\d{{1,2}})\s+({MONTH_REGEX_PART})\s+(\d{{4}})\s*[-–—/]\s*(\d{{1,2}})\s+({MONTH_REGEX_PART})\s+(\d{{4}})",
        text,
        re.IGNORECASE,
    )
    if m:
        d1, mon1, y1, d2, mon2, y2 = (
            int(m.group(1)),
            TR_MONTH_MAP[_normalize_tr(m.group(2))],
            int(m.group(3)),
            int(m.group(4)),
            TR_MONTH_MAP[_normalize_tr(m.group(5))],
            int(m.group(6)),
        )
        s = _safe_date(y1, mon1, d1)
        e = _safe_date(y2, mon2, d2)
        if s and e:
            return (s, e) if s <= e else (e, s)

    # 2) İki ay, tek yıl: "28 Eylül - 02 Ekim 2026" veya "11 Ocak – 22 Ocak 2027"
    m = re.search(
        rf"(\d{{1,2}})\s+({MONTH_REGEX_PART})\s*[-–—/]\s*(\d{{1,2}})\s+({MONTH_REGEX_PART})\s+(\d{{4}})",
        text,
        re.IGNORECASE,
    )
    if m:
        d1, mon1, d2, mon2, y2 = (
            int(m.group(1)),
            TR_MONTH_MAP[_normalize_tr(m.group(2))],
            int(m.group(3)),
            TR_MONTH_MAP[_normalize_tr(m.group(4))],
            int(m.group(5)),
        )
        y1 = y2 - 1 if mon1 > mon2 else y2
        s = _safe_date(y1, mon1, d1)
        e = _safe_date(y2, mon2, d2)
        if s and e:
            return (s, e) if s <= e else (e, s)

    # 3) Aynı ay içinde gün aralığı veya çoklu gün: "07-11 Eylül 2026", "14-15-16 Eylül 2026"
    m = re.search(
        rf"(\d{{1,2}}(?:\s*[-–—,]\s*\d{{1,2}})+)\s+({MONTH_REGEX_PART})\s+(\d{{4}})",
        text,
        re.IGNORECASE,
    )
    if m:
        days = [int(x) for x in re.findall(r"\d{1,2}", m.group(1))]
        mon = TR_MONTH_MAP[_normalize_tr(m.group(2))]
        yr = int(m.group(3))
        if days:
            s = _safe_date(yr, mon, min(days))
            e = _safe_date(yr, mon, max(days))
            if s and e:
                return s, e

    # 4) Tek tarih: "07 Eylül 2026"
    m = re.search(rf"(\d{{1,2}})\s+({MONTH_REGEX_PART})\s+(\d{{4}})", text, re.IGNORECASE)
    if m:
        d1 = int(m.group(1))
        mon = TR_MONTH_MAP[_normalize_tr(m.group(2))]
        yr = int(m.group(3))
        dt = _safe_date(yr, mon, d1)
        if dt:
            return dt, dt

    # 5) Noktalı sayısal aralık: "07.09.2026 - 11.09.2026"
    m = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})\s*[-–—]\s*(\d{1,2})\.(\d{1,2})\.(\d{4})", text)
    if m:
        s = _safe_date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        e = _safe_date(int(m.group(6)), int(m.group(5)), int(m.group(4)))
        if s and e:
            return (s, e) if s <= e else (e, s)

    # 6) Noktalı tek tarih: "07.09.2026"
    m = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", text)
    if m:
        dt = _safe_date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        if dt:
            return dt, dt

    return None


def classify_event_type(title: str) -> str:
    norm = _normalize_tr(title)
    if any(k in norm for k in ("tatil", "bayram", "yilbasi", "cumhuriyet", "zafer", "demokrasi")):
        return "holiday"
    if any(
        k in norm
        for k in (
            "sinav",
            "vize",
            "final",
            "butunleme",
            "muafiyet",
            "seviye tespit",
            "tek ders",
            "mazeret",
            "yeterlik",
            "tez savunma",
        )
    ):
        return "exam"
    if any(
        k in norm
        for k in (
            "kayit",
            "ders secimi",
            "ekleme",
            "birakma",
            "basvuru",
            "danisman",
            "yatay gecis",
            "harc",
            "katki payi",
            "oryantasyon",
            "not giris",
        )
    ):
        return "registration"
    if any(
        k in norm
        for k in (
            "derslerin basla",
            "ders basla",
            "derslerin bit",
            "ders bit",
            "egitim",
            "klinik",
            "staj",
            "yariyil",
            "kur ders",
        )
    ):
        return "term"
    return "other"


def _map_unit_id_and_label(unit_text: str, href: str) -> Tuple[str, str, str, int]:
    """Birim adından kararlı (id, label, category, sort_order) döner."""
    hay = _normalize_tr(f"{unit_text} {href}")
    if "genel" in hay or "diger tum" in hay:
        return "general", "Genel (Önlisans / Lisans)", "general", 0
    if "tip" in hay:
        return "tip", "Tıp Fakültesi", "faculty", 1
    if "dis" in hay:
        return "dis", "Diş Hekimliği Fakültesi", "faculty", 2
    if "yabanci" in hay or "yadyo" in hay or "hazirlik" in hay:
        return "hazirlik", "Yabancı Diller (Hazırlık)", "school", 3
    if "turizm" in hay:
        return "turizm", "Turizm Fakültesi", "faculty", 4
    if "gokceada" in hay or "guby" in hay:
        return "gokceada", "Gökçeada Uygulamalı Bilimler", "school", 5
    if "enstitu" in hay or "lisansustu" in hay:
        return "lisansustu", "Lisansüstü Eğitim Enstitüsü", "institute", 6
    slug = re.sub(r"[^a-z0-9]+", "_", _normalize_tr(unit_text)).strip("_")[:32] or "other"
    return slug, unit_text.strip(), "other", 9


def parse_calendar_index_html(html: str) -> Dict[str, Any]:
    """
    https://ogrenciisleri.comu.edu.tr/akademik-takvim-r10.html sayfasından
    en güncel eğitim-öğretim yılına ait birim takvimlerini dinamik olarak çıkarır.
    """
    soup = BeautifulSoup(html, "html.parser")

    # En güncel eğitim yılını başlıkta bul (ör. "2026-2027")
    academic_year = ""
    year_match = re.search(r"(20\d{2}\s*[-–]\s*20\d{2})\s+EĞİTİM", html, re.IGNORECASE)
    if year_match:
        academic_year = re.sub(r"\s+", "", year_match.group(1)).replace("–", "-")

    # İlk güncel takvim tablosu/bölümü: "Takvimi görüntüle" linklerini topla
    # (Sayfada 1. bölüm güncel yıl, alttakiler arşiv yıllardır)
    entries: List[Dict[str, Any]] = []
    seen_ids = set()

    for tr in soup.find_all("tr"):
        links = tr.find_all("a", href=True)
        view_link = None
        pdf_link = None
        for a in links:
            txt = _normalize_tr(a.get_text(" ", strip=True))
            href = a["href"].strip()
            if "takvimi goruntule" in txt:
                view_link = urljoin(COMU_CALENDAR_INDEX_URL, href)
            elif "pdf" in txt or href.lower().endswith(".pdf"):
                pdf_link = urljoin(COMU_CALENDAR_INDEX_URL, href)

        if not view_link:
            continue

        # Arşiv yıllarına (ör. 20252026, 2024-2025) geçildiyse dur:
        # Güncel yılın satırlarında hem view_link hem pdf_link bulunur veya academic_year geçer
        if entries and not pdf_link:
            break

        tds = [td.get_text(" ", strip=True) for td in tr.find_all(["td", "th"])]
        unit_name = ""
        for cell in tds:
            norm = _normalize_tr(cell)
            if not cell or cell.isdigit() or "takvimi goruntule" in norm or "pdf indir" in norm:
                continue
            unit_name = cell
            break

        if not unit_name:
            continue

        cid, label, category, order = _map_unit_id_and_label(unit_name, view_link)
        if cid in seen_ids:
            continue
        seen_ids.add(cid)

        entries.append(
            {
                "id": cid,
                "name": label,
                "category": category,
                "has_sub": cid == "tip",
                "url": view_link,
                "pdf_url": pdf_link,
                "order": order,
            }
        )

    entries.sort(key=lambda x: x["order"])

    return {
        "academic_year": academic_year,
        "calendars": [
            {
                "id": e["id"],
                "name": e["name"],
                "category": e["category"],
                "has_sub": e["has_sub"],
                "pdf_url": e["pdf_url"],
            }
            for e in entries
        ],
        "sources": {e["id"]: {"name": e["name"], "url": e["url"], "pdf_url": e["pdf_url"]} for e in entries},
        "sub_calendars": {
            "tip": [
                {"id": f"tip_{i}", "name": f"Dönem {i}"}
                for i in range(1, 7)
            ]
        },
    }


def parse_calendar_detail_html(
    html: str,
    sub_section: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Birim akademik takvim HTML sayfasındaki tabloyu etkinlik listesine çevirir.
    sub_section verilirse (ör. 'DÖNEM 1') yalnızca o bölümün satırlarını alır.
    """
    soup = BeautifulSoup(html, "html.parser")
    tables = soup.find_all("table")
    if not tables:
        return []

    target_sub_norm = _normalize_tr(sub_section) if sub_section else None
    current_section = ""
    events: List[Dict[str, Any]] = []

    for table in tables:
        for tr in table.find_all("tr"):
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
            non_empty = [c for c in cells if c]
            if not non_empty:
                continue

            # Bölüm başlığı (ör. GÜZ YARIYILI, BAHAR YARIYILI, DÖNEM 1)
            if len(cells) == 1 or (len(non_empty) == 1 and not parse_turkish_date_range(non_empty[0])):
                header_text = non_empty[0]
                header_norm = _normalize_tr(header_text)
                if (
                    "donem" in header_norm
                    or "yariyil" in header_norm
                    or "yaz okulu" in header_norm
                    or "yaz ogretimi" in header_norm
                ):
                    current_section = header_text
                continue

            if len(cells) < 2:
                continue

            if target_sub_norm:
                if target_sub_norm not in _normalize_tr(current_section):
                    continue

            date_cell = cells[0]
            title_cell = re.sub(r"\s+", " ", " ".join(c for c in cells[1:] if c)).strip()
            if not title_cell:
                continue

            parsed_range = parse_turkish_date_range(date_cell)
            if not parsed_range:
                continue

            start_d, end_d = parsed_range
            events.append(
                {
                    "start": start_d.isoformat(),
                    "end": end_d.isoformat(),
                    "title": title_cell,
                    "type": classify_event_type(title_cell),
                    "section": current_section,
                }
            )

    events.sort(key=lambda e: (e["start"], e["end"], e["title"]))
    return events


class CalendarService:
    def __init__(self) -> None:
        self._mem_cache: Dict[str, Tuple[datetime, Dict[str, Any]]] = {}
        self._table_ready = False

    def _ensure_cache_table(self) -> None:
        if self._table_ready:
            return
        try:
            Base.metadata.create_all(
                bind=engine,
                tables=[CalendarCache.__table__],
                checkfirst=True,
            )
            self._table_ready = True
        except Exception as exc:
            logger.warning("calendar_cache tablosu oluşturulamadı: %s", exc)

    def _read_cache(self, cache_key: str, allow_stale: bool = False) -> Optional[Dict[str, Any]]:
        now_utc = datetime.now(timezone.utc)
        if not allow_stale and cache_key in self._mem_cache:
            expires_at, payload = self._mem_cache[cache_key]
            if now_utc < expires_at:
                return payload

        self._ensure_cache_table()
        db = SessionLocal()
        try:
            row = db.query(CalendarCache).filter(CalendarCache.cache_key == cache_key).first()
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
            logger.warning("Calendar cache okuma hatası (%s): %s", cache_key, exc)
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
            row = db.query(CalendarCache).filter(CalendarCache.cache_key == cache_key).first()
            if row:
                row.payload_json = serialized
                row.fetched_at = now_utc
                row.expires_at = expires_at
            else:
                db.add(
                    CalendarCache(
                        cache_key=cache_key,
                        payload_json=serialized,
                        fetched_at=now_utc,
                        expires_at=expires_at,
                    )
                )
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.warning("Calendar cache yazma hatası (%s): %s", cache_key, exc)
        finally:
            db.close()

    async def _fetch_html(self, url: str) -> str:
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
                    resp.raise_for_status()
                    return resp.text
            except Exception as exc:
                last_exc = exc
                if attempt < 2:
                    await asyncio.sleep(0.4 * (attempt + 1))
        raise RuntimeError(f"Akademik takvim sayfası alınamadı: {last_exc}")

    async def _get_index_data(self, force_refresh: bool = False) -> Dict[str, Any]:
        cache_key = "comu_calendar_index_v1"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return cached

        try:
            html = await self._fetch_html(COMU_CALENDAR_INDEX_URL)
            data = parse_calendar_index_html(html)
            if not data["calendars"]:
                raise ValueError("Takvim listesi boş")
            self._write_cache(cache_key, data, CALENDAR_CACHE_TTL_SECONDS)
            return data
        except Exception as exc:
            logger.error("Akademik takvim indeksi çekilemedi: %s", exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale and stale.get("calendars"):
                return stale
            if date(2026, 8, 1) <= _get_tr_today() < date(2027, 9, 1):
                return CALENDAR_BACKUP[cache_key]
            raise

    async def get_calendars(self, force_refresh: bool = False) -> Dict[str, Any]:
        index_data = await self._get_index_data(force_refresh=force_refresh)
        return {
            "academic_year": index_data.get("academic_year", ""),
            "calendars": index_data.get("calendars", []),
            "sub_calendars": index_data.get("sub_calendars", {}),
            "source": COMU_CALENDAR_INDEX_URL,
        }

    def _enrich_events(self, raw_events: List[Dict[str, Any]], academic_year: str = "") -> List[Dict[str, Any]]:
        today = _get_tr_today()
        all_events = _merge_holidays(raw_events, academic_year)
        enriched: List[Dict[str, Any]] = []
        for ev in all_events:
            start_d = datetime.strptime(ev["start"], "%Y-%m-%d").date()
            end_d = datetime.strptime(ev["end"], "%Y-%m-%d").date()
            days_left = (start_d - today).days
            ev_type = ev.get("type") or "other"
            enriched.append(
                {
                    **ev,
                    "type": ev_type,
                    "category_label": CATEGORY_LABELS.get(ev_type, "Diğer"),
                    "start_formatted": _format_tr_date(start_d),
                    "end_formatted": _format_tr_date(end_d),
                    "days_left": days_left,
                    "is_past": end_d < today,
                    "is_active": start_d <= today <= end_d,
                }
            )
        return enriched

    async def get_events(self, calendar_id: str = "general", force_refresh: bool = False) -> Dict[str, Any]:
        clean_id = (calendar_id or "general").strip().lower()
        index_data = await self._get_index_data(force_refresh=force_refresh)
        sources = index_data.get("sources") or {}

        sub_section: Optional[str] = None
        base_id = clean_id
        display_name = ""

        # Tıp alt dönemleri (tip_1 .. tip_6)
        tip_match = re.match(r"^tip_([1-6])$", clean_id)
        if tip_match:
            base_id = "tip"
            term_num = tip_match.group(1)
            sub_section = f"DÖNEM {term_num}"
            display_name = f"Tıp Fakültesi - Dönem {term_num}"

        source_info = sources.get(base_id) or sources.get("general")
        if not source_info:
            return {
                "id": clean_id,
                "name": "Akademik Takvim",
                "academic_year": index_data.get("academic_year", ""),
                "events": [],
                "source_url": COMU_CALENDAR_INDEX_URL,
                "pdf_url": None,
            }

        if not display_name:
            display_name = source_info["name"]

        cache_key = f"comu_calendar_events_v1_{clean_id}"
        academic_year = index_data.get("academic_year", "")
        cached_raw = None if force_refresh else self._read_cache(cache_key)
        if cached_raw and cached_raw.get("events"):
            return {
                "id": clean_id,
                "name": display_name,
                "academic_year": academic_year,
                "events": self._enrich_events(cached_raw.get("events", []), academic_year),
                "source_url": source_info["url"],
                "pdf_url": source_info.get("pdf_url"),
            }

        try:
            html = await self._fetch_html(source_info["url"])
            parsed_events = parse_calendar_detail_html(html, sub_section=sub_section)
            if not parsed_events:
                raise ValueError("Takvim etkinlikleri boş")
            self._write_cache(cache_key, {"events": parsed_events}, CALENDAR_CACHE_TTL_SECONDS)
            return {
                "id": clean_id,
                "name": display_name,
                "academic_year": academic_year,
                "events": self._enrich_events(parsed_events, academic_year),
                "source_url": source_info["url"],
                "pdf_url": source_info.get("pdf_url"),
            }
        except Exception as exc:
            logger.error("Takvim detayları çekilemedi (%s): %s", clean_id, exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if not (stale and stale.get("events")) and academic_year == "2026-2027":
                stale = CALENDAR_BACKUP.get(cache_key)
            if stale and stale.get("events"):
                return {
                    "id": clean_id,
                    "name": display_name,
                    "academic_year": academic_year,
                    "events": self._enrich_events(stale.get("events", []), academic_year),
                    "source_url": source_info["url"],
                    "pdf_url": source_info.get("pdf_url"),
                }
            raise


calendar_service = CalendarService()
