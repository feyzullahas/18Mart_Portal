import asyncio
import json
import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple, Union
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup

from app.database import Base, SessionLocal, engine
from app.models.meal_state import MealCache

logger = logging.getLogger(__name__)

OSEM_URL = "https://yemek.comu.edu.tr/"
KYK_BASE_URL = "https://kykyemek.com"
KYK_CITY = "Çanakkale"

CACHE_TTL_OSEM_SECONDS = 6 * 60 * 60      # 6 saat (ÖSEM)
CACHE_TTL_KYK_PARTIAL_SECONDS = 24 * 60 * 60  # 24 saat (eksik günlü KYK)
CACHE_TTL_KYK_EMPTY_SECONDS = 6 * 60 * 60     # 6 saat (ay başı KYK henüz yoksa)
CACHE_TTL_EMPTY_SECONDS = 60 * 60             # 1 saat (ÖSEM boşsa)
CACHE_TTL_ERROR_SECONDS = 15 * 60             # 15 dakika (geçici erişim hatası)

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

TR_MONTH_NAME_TO_NUM = {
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

TR_DAYS = {
    0: "Pazartesi",
    1: "Salı",
    2: "Çarşamba",
    3: "Perşembe",
    4: "Cuma",
    5: "Cumartesi",
    6: "Pazar",
}

CalorieTotal = Optional[Union[int, str]]


def get_tr_now() -> datetime:
    return datetime.now(timezone(timedelta(hours=3)))


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip()).lower()
    return (
        cleaned.replace("ı", "i")
        .replace("İ", "i")
        .replace("ş", "s")
        .replace("ğ", "g")
        .replace("ü", "u")
        .replace("ö", "o")
        .replace("ç", "c")
    )


def _format_tr_date(dt: datetime) -> str:
    return f"{dt.day} {TR_MONTHS[dt.month]} {dt.year} {TR_DAYS[dt.weekday()]}"


def _parse_tr_date(date_text: str) -> Optional[Tuple[int, int, int, str]]:
    """'8 Aralık 2026 Salı' formatındaki tarihi (year, month, day, '2026-12-08') olarak döner."""
    parts = re.sub(r"\s+", " ", (date_text or "").strip()).split(" ")
    if len(parts) < 3:
        return None
    try:
        day = int(parts[0])
        year = int(parts[2])
    except ValueError:
        return None
    month = TR_MONTH_NAME_TO_NUM.get(parts[1].lower()) or TR_MONTH_NAME_TO_NUM.get(_normalize_text(parts[1]))
    if not month:
        return None
    try:
        datetime(year, month, day)
    except ValueError:
        return None
    return year, month, day, f"{year:04d}-{month:02d}-{day:02d}"


def parse_osem_food_line(line: str) -> List[Dict]:
    """
    yemek.comu.edu.tr üzerindeki tek satırdan yemek ve gerçek kalori bilgilerini çıkarır.
    Örnekler:
      - 'Anadolu Çorba (96)' -> [{'name': 'Anadolu Çorba', 'calories': 96}]
      - 'Tavuk Kanat (386) Közl.Domates Biber (12)' -> 2 ayrı öğe
      - 'Sütlaç' -> [{'name': 'Sütlaç', 'calories': None}]
    """
    raw = re.sub(r"\s+", " ", (line or "").strip())
    if not raw:
        return []

    pattern = re.compile(r"(.+?)\s*\(\s*(\d{1,4})\s*(?:kcal)?\s*\)", re.IGNORECASE)
    items: List[Dict] = []
    last_end = 0

    for match in pattern.finditer(raw):
        name = match.group(1).strip(" \t\r\n-,/")
        cal = int(match.group(2))
        if name:
            items.append({"name": name, "calories": cal if cal > 0 else None})
        last_end = match.end()

    trailing = raw[last_end:].strip(" \t\r\n-,/")
    if trailing:
        items.append({"name": trailing, "calories": None})

    if not items:
        items.append({"name": raw, "calories": None})

    return items


def parse_osem_html(html: str) -> List[Dict]:
    """https://yemek.comu.edu.tr/ HTML'inden window.foods dizisini parse eder."""
    match = re.search(r"window\.foods\s*=\s*(\[.*?\])\s*;", html, re.DOTALL)
    if not match:
        return []

    try:
        foods_raw = json.loads(match.group(1))
    except json.JSONDecodeError as exc:
        logger.error("ÖSEM window.foods JSON parse hatası: %s", exc)
        return []

    days_by_date: Dict[str, Dict] = {}
    for entry in foods_raw:
        if not isinstance(entry, dict):
            continue
        start_date = str(entry.get("startDate") or "").strip()
        if len(start_date) < 10:
            continue
        date_raw = start_date[:10]
        try:
            dt = datetime.strptime(date_raw, "%Y-%m-%d")
        except ValueError:
            continue

        raw_lines = entry.get("foodName") or []
        if not isinstance(raw_lines, list):
            continue

        menu: List[Dict] = []
        for line in raw_lines:
            if isinstance(line, str):
                menu.extend(parse_osem_food_line(line))

        if not menu:
            continue

        # Yalnızca tüm öğelerde gerçek kalori bilgisi varsa toplamı hesapla
        if all(item.get("calories") is not None for item in menu):
            total_calories: Optional[int] = sum(int(item["calories"]) for item in menu)
        else:
            total_calories = None

        days_by_date[date_raw] = {
            "date": _format_tr_date(dt),
            "dateRaw": date_raw,
            "menu": menu,
            "total_calories": total_calories,
        }

    return [days_by_date[k] for k in sorted(days_by_date.keys())]


def _clean_kyk_food_text(text: str) -> str:
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    cleaned = re.sub(r"\s*/\s*", " / ", cleaned)
    cleaned = re.sub(r"\s*\+\s*", " + ", cleaned)
    return cleaned.strip()


def _extract_kcal_value(text: str) -> CalorieTotal:
    """'~960 kcal' veya '1100-1500 kcal' metninden sadece menüde bulunan kalori değerini çıkarır."""
    if not text:
        return None
    m = re.search(r"(~?\d+(?:\s*-\s*\d+)?)\s*kcal", text, re.IGNORECASE)
    if not m:
        return None
    val = re.sub(r"\s+", "", m.group(1))
    if val.isdigit():
        num = int(val)
        return num if num > 0 else None
    return val


def parse_kyk_cards_html(
    html: str,
    target_year: int,
    target_month: int,
) -> Tuple[Dict[str, Dict], bool]:
    """
    kykyemek.com HTML parçacığından hedef ay/yıl için günlük kartları çıkarır.
    Dönüş: ({dateRaw: {'date': ..., 'items': [...], 'total_calories': ...}}, saw_other_month)
    """
    soup = BeautifulSoup(html or "", "html.parser")
    cards = soup.select(".card")
    parsed_days: Dict[str, Dict] = {}
    saw_other_month = False

    kcal_only_re = re.compile(r"^\s*~?\d+(?:\s*-\s*\d+)?\s*kcal\s*$", re.IGNORECASE)

    for card in cards:
        date_el = card.select_one(".cardDate")
        if not date_el:
            continue
        date_text = date_el.get_text(" ", strip=True)
        parsed_date = _parse_tr_date(date_text)
        if not parsed_date:
            continue

        year, month, day, date_raw = parsed_date
        if year != target_year or month != target_month:
            saw_other_month = True
            continue

        body = card.select_one(".card-body")
        if not body:
            continue

        direct_divs = body.find_all("div", recursive=False)
        food_div = direct_divs[0] if len(direct_divs) >= 1 else body
        cal_div = direct_divs[1] if len(direct_divs) >= 2 else None

        # 1) Menüde varsa kalori verilerini oku (sadece sitede gerçekten varsa)
        per_item_calories: Dict[str, int] = {}
        total_calories: CalorieTotal = None

        cal_btn = (cal_div.select_one(".calorieBtn") if cal_div else None) or card.select_one(".calorieBtn")
        if cal_btn is not None:
            total_calories = _extract_kcal_value(cal_btn.get_text(" ", strip=True))
            raw_foods_attr = cal_btn.get("data-foods")
            if raw_foods_attr:
                try:
                    foods_json = json.loads(raw_foods_attr)
                    if isinstance(foods_json, list):
                        for f in foods_json:
                            if not isinstance(f, dict):
                                continue
                            fname = str(f.get("name") or "").strip()
                            fcal = f.get("calori")
                            if fname and isinstance(fcal, (int, float)) and fcal > 0:
                                per_item_calories[_normalize_text(fname)] = int(round(fcal))
                except (json.JSONDecodeError, TypeError, ValueError):
                    pass
        elif cal_div is not None:
            total_calories = _extract_kcal_value(cal_div.get_text(" ", strip=True))

        # 2) Yemek isimlerini çek (nested span tekrarlarını önlemek için recursive=False)
        items: List[Dict] = []
        p_elements = food_div.find_all("p", class_="food-main-text", recursive=False)
        for p in p_elements:
            raw_text = _clean_kyk_food_text(p.get_text("", strip=False))
            if not raw_text:
                continue
            if kcal_only_re.match(raw_text):
                if total_calories is None:
                    total_calories = _extract_kcal_value(raw_text)
                continue

            item_cal = per_item_calories.get(_normalize_text(raw_text))
            items.append({"name": raw_text, "calories": item_cal})

        if not items:
            continue

        dt = datetime(year, month, day)
        parsed_days[date_raw] = {
            "date": _format_tr_date(dt),
            "dateRaw": date_raw,
            "items": items,
            "total_calories": total_calories,
        }

    return parsed_days, saw_other_month


class MealService:
    def __init__(self) -> None:
        self._mem_cache: Dict[str, Tuple[datetime, List[Dict]]] = {}
        self._table_ready = False

    def _ensure_cache_table(self) -> None:
        if self._table_ready:
            return
        try:
            Base.metadata.create_all(
                bind=engine,
                tables=[MealCache.__table__],
                checkfirst=True,
            )
            self._table_ready = True
        except Exception as exc:
            logger.warning("meal_cache tablosu oluşturulamadı: %s", exc)

    def _read_cache(self, cache_key: str, allow_stale: bool = False) -> Optional[List[Dict]]:
        now_utc = datetime.now(timezone.utc)

        if not allow_stale and cache_key in self._mem_cache:
            expires_at, payload = self._mem_cache[cache_key]
            if now_utc < expires_at:
                return payload

        self._ensure_cache_table()
        db = SessionLocal()
        try:
            row = db.query(MealCache).filter(MealCache.cache_key == cache_key).first()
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
            logger.warning("Cache okuma hatası (%s): %s", cache_key, exc)
            return None
        finally:
            db.close()

    def _write_cache(self, cache_key: str, payload: List[Dict], ttl_seconds: int) -> None:
        now_utc = datetime.now(timezone.utc)
        expires_at = now_utc + timedelta(seconds=ttl_seconds)
        self._mem_cache[cache_key] = (expires_at, payload)

        self._ensure_cache_table()
        db = SessionLocal()
        try:
            serialized = json.dumps(payload, ensure_ascii=False)
            row = db.query(MealCache).filter(MealCache.cache_key == cache_key).first()
            if row:
                row.payload_json = serialized
                row.fetched_at = now_utc
                row.expires_at = expires_at
            else:
                db.add(
                    MealCache(
                        cache_key=cache_key,
                        payload_json=serialized,
                        fetched_at=now_utc,
                        expires_at=expires_at,
                    )
                )
            db.commit()
        except Exception as exc:
            db.rollback()
            logger.warning("Cache yazma hatası (%s): %s", cache_key, exc)
        finally:
            db.close()

    def _mark_today(self, days: List[Dict]) -> List[Dict]:
        today = get_tr_now().strftime("%Y-%m-%d")
        return [{**day, "isToday": day.get("dateRaw") == today} for day in days]

    async def _fetch_osem_live(self) -> List[Dict]:
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        }
        async with httpx.AsyncClient(timeout=15, follow_redirects=True, headers=headers) as client:
            resp = await client.get(OSEM_URL)
            resp.raise_for_status()
            return parse_osem_html(resp.text)

    async def get_osem_meals(self, force_refresh: bool = False) -> List[Dict]:
        cache_key = "osem_live_v1"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return self._mark_today(cached)

        try:
            days = await self._fetch_osem_live()
            if days:
                self._write_cache(cache_key, days, CACHE_TTL_OSEM_SECONDS)
                return self._mark_today(days)
            logger.warning("yemek.comu.edu.tr üzerinden ÖSEM menüsü parse edilemedi (boş sonuç).")
            self._write_cache(cache_key, [], CACHE_TTL_EMPTY_SECONDS)
            return []
        except Exception as exc:
            logger.error("ÖSEM menüsü çekilirken hata oluştu: %s", exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale:
                return self._mark_today(stale)
            return []

    async def _fetch_kyk_meal_html(
        self,
        client: httpx.AsyncClient,
        meal_type_dinner: bool,
        month_shift: int,
    ) -> Tuple[Optional[str], Optional[str]]:
        city_encoded = quote(KYK_CITY)
        url = f"{KYK_BASE_URL}/Menu/GetDailyMenu/{city_encoded}"
        params = {
            "city": KYK_CITY,
            "mealType": "true" if meal_type_dinner else "false",
            "monthShift": month_shift,
        }
        headers = {
            "X-Requested-With": "XMLHttpRequest",
            "Referer": f"{KYK_BASE_URL}/",
            "Accept": "application/json, text/javascript, */*; q=0.01",
        }
        resp = await client.get(url, params=params, headers=headers)
        if resp.status_code != 200:
            return None, f"kykyemek.com HTTP {resp.status_code} yanıtı döndürdü"
        try:
            data = resp.json()
        except ValueError:
            return None, "kykyemek.com geçersiz JSON yanıtı döndürdü"
        html = data.get("html") if isinstance(data, dict) else None
        if not isinstance(html, str):
            return None, "kykyemek.com yanıtında HTML içeriği bulunamadı"
        return html, None

    async def _fetch_kyk_live(
        self,
        year: int,
        month: int,
        month_shift: int,
    ) -> Tuple[List[Dict], Optional[str]]:
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        }
        async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers=headers) as client:
            b_html, b_err = await self._fetch_kyk_meal_html(client, False, month_shift)
            await asyncio.sleep(0.35)
            d_html, d_err = await self._fetch_kyk_meal_html(client, True, month_shift)

        if b_err and d_err:
            return [], b_err

        breakfast_map: Dict[str, Dict] = {}
        dinner_map: Dict[str, Dict] = {}
        saw_other_month_b = False
        saw_other_month_d = False

        if b_html:
            breakfast_map, saw_other_month_b = parse_kyk_cards_html(b_html, year, month)
        if d_html:
            dinner_map, saw_other_month_d = parse_kyk_cards_html(d_html, year, month)

        all_dates = sorted(set(breakfast_map.keys()) | set(dinner_map.keys()))
        if not all_dates:
            if saw_other_month_b or saw_other_month_d:
                return [], f"kykyemek.com henüz {TR_MONTHS.get(month, month)} {year} menüsünü yayınlamamış (eski ay gösteriliyor)"
            return [], f"kykyemek.com üzerinde Çanakkale için {TR_MONTHS.get(month, month)} {year} menüsü bulunamadı"

        days: List[Dict] = []
        for date_raw in all_dates:
            b_day = breakfast_map.get(date_raw)
            d_day = dinner_map.get(date_raw)
            date_tr = (b_day or d_day)["date"]
            days.append(
                {
                    "date": date_tr,
                    "dateRaw": date_raw,
                    "breakfast": b_day["items"] if b_day else [],
                    "dinner": d_day["items"] if d_day else [],
                    "total_calories_breakfast": b_day["total_calories"] if b_day else None,
                    "total_calories_dinner": d_day["total_calories"] if d_day else None,
                }
            )
        return days, None

    async def get_kyk_meals(
        self,
        year: Optional[int] = None,
        month: Optional[int] = None,
        force_refresh: bool = False,
    ) -> List[Dict]:
        now = get_tr_now()
        if year is None:
            year = now.year
        if month is None:
            month = now.month

        # kykyemek.com yalnızca [-2, 0] ay kaydırmasına izin verir; aralık dışı istek göndermiyoruz.
        month_shift = (year - now.year) * 12 + (month - now.month)
        if month_shift < -2 or month_shift > 0:
            return []

        cache_key = f"kyk_canakkale_v1_{year:04d}-{month:02d}"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return self._mark_today(cached)

        try:
            days, missing_reason = await self._fetch_kyk_live(year, month, month_shift)
            if days:
                if len(days) >= 25:
                    # Ayın tam menüsü geldiyse ay sonuna kadar önbellekte tut (her gün yeniden çekme)
                    next_year = year + 1 if month == 12 else year
                    next_month = 1 if month == 12 else month + 1
                    next_month_start_tr = datetime(
                        next_year, next_month, 1, 0, 5, tzinfo=timezone(timedelta(hours=3))
                    )
                    ttl = max(
                        CACHE_TTL_KYK_PARTIAL_SECONDS,
                        int((next_month_start_tr - now).total_seconds()),
                    )
                else:
                    ttl = CACHE_TTL_KYK_PARTIAL_SECONDS
                self._write_cache(cache_key, days, ttl)
                return self._mark_today(days)

            is_http_error = bool(missing_reason and "HTTP" in missing_reason)
            # Bu ay için önceki başarılı bir cache varsa geçici erişim hatasında onu koru
            if is_http_error:
                stale = self._read_cache(cache_key, allow_stale=True)
                if stale:
                    logger.warning("kykyemek.com geçici hata (%s), son önbellek kullanılıyor.", missing_reason)
                    return self._mark_today(stale)
                self._write_cache(cache_key, [], CACHE_TTL_ERROR_SECONDS)
                return []

            self._write_cache(cache_key, [], CACHE_TTL_KYK_EMPTY_SECONDS)
            return []
        except Exception as exc:
            logger.error("KYK menüsü çekilirken hata oluştu: %s", exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale:
                return self._mark_today(stale)
            self._write_cache(cache_key, [], CACHE_TTL_ERROR_SECONDS)
            return []


meal_service = MealService()
