import asyncio
import io
import json
import logging
import re
import statistics
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Tuple, Union
from urllib.parse import quote, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from pypdf import PdfReader

from app.data.kyk_manual_menus import get_manual_kyk_menu
from app.data.kyk_takeaway_menus import get_kyk_takeaway_for_date, get_kyk_takeaway_month_map
from app.data.osem_manual_menus import get_osem_snapshot_entries
from app.database import Base, SessionLocal, engine
from app.models.meal_state import MealCache

logger = logging.getLogger(__name__)

OSEM_URL = "https://yemek.comu.edu.tr/"
SKS_MEAL_LIST_URL = "https://sks.comu.edu.tr/tr/sayfa/yemek-listesi-65.html"
KYK_BASE_URL = "https://kykyemek.com"
KYK_CITY = "Çanakkale"

OSEM_CACHE_KEY = "osem_live_v3"
OSEM_LEGACY_CACHE_KEY = "osem_live_v2"
OSEM_COOLDOWN_KEY = "osem_fetch_cooldown_v3"

CACHE_TTL_OSEM_SECONDS = 12 * 60 * 60          # 12 saat (ÖSEM güncel/gelecek gün içeriyorsa)
CACHE_TTL_OSEM_PARTIAL_SECONDS = 6 * 60 * 60   # 6 saat (ÖSEM sadece geçmiş günleri içeriyorsa)
CACHE_TTL_OSEM_COOLDOWN_SECONDS = 30 * 60      # 30 dakika (geçici hata bekleme süresi, önbellek ezilmez)
CACHE_TTL_KYK_PARTIAL_SECONDS = 24 * 60 * 60   # 24 saat (eksik günlü KYK)
CACHE_TTL_KYK_EMPTY_SECONDS = 6 * 60 * 60      # 6 saat (ay başı KYK henüz yoksa)
CACHE_TTL_ERROR_SECONDS = 15 * 60              # 15 dakika (geçici erişim hatası)
CACHE_TTL_IMPORTED_OSEM_SECONDS = 7 * 24 * 60 * 60  # 7 gün (manuel/admin içe aktarma)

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

    pattern = re.compile(r"(.+?)\s*\(\s*(\d{1,4})\s*(?:kcal)?\s*(?:\)|$)", re.IGNORECASE)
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


def _is_bot_challenge_html(html: str) -> bool:
    """WAF/anti-bot doğrulama sayfası döndüyse True döner; asla atlatmaya çalışmaz."""
    if not html:
        return False
    lowered = html[:8000].lower()
    markers = (
        "crowdsec challenge",
        "just a moment",
        "attention required",
        "cf-challenge",
    )
    return any(marker in lowered for marker in markers)


def _extract_year_month_from_text(norm_text: str) -> Tuple[Optional[int], Optional[int]]:
    year_match = re.search(r"\b(20\d{2})\b", norm_text)
    year = int(year_match.group(1)) if year_match else None
    tokens = re.findall(r"[a-z]+", norm_text)
    month: Optional[int] = None
    for tok in tokens:
        if tok in TR_MONTH_NAME_TO_NUM:
            month = TR_MONTH_NAME_TO_NUM[tok]
            break
    if month is None:
        for m_name, m_num in TR_MONTH_NAME_TO_NUM.items():
            norm_m = _normalize_text(m_name)
            if len(norm_m) >= 4 and norm_m in norm_text:
                month = m_num
                break
    return year, month


def select_sks_pdf_urls(html: str, now: Optional[datetime] = None) -> List[str]:
    """
    sks.comu.edu.tr yemek listesi sayfasından vegan/vejetaryen ve ilgisiz PDF'leri
    eleyerek güncel ay (ve gerekirse ±1 komşu ay) ÖSEM PDF URL'lerini seçer.
    """
    if not html:
        return []
    now_dt = now or get_tr_now()
    soup = BeautifulSoup(html, "html.parser")

    excluded_terms = ("vegan", "vejetaryen", "vejeteryan", "anket", "ucret", "burs")
    candidates: List[Dict] = []

    for idx, a in enumerate(soup.find_all("a", href=True)):
        href = str(a.get("href") or "").strip()
        if ".pdf" not in href.lower():
            continue
        resolved = urljoin(SKS_MEAL_LIST_URL, href)

        parts: List[str] = [href, a.get_text(" ", strip=True)]
        parent = a.parent
        if parent:
            parts.append(parent.get_text(" ", strip=True))
            for btn in parent.select(".btn-show"):
                onclick = btn.get("onclick")
                if onclick:
                    parts.append(str(onclick))
        grandparent = parent.parent if parent else None
        if grandparent and len(grandparent.get_text(" ", strip=True)) < 400:
            parts.append(grandparent.get_text(" ", strip=True))

        norm_ctx = _normalize_text(" ".join(parts))
        if any(term in norm_ctx for term in excluded_terms):
            continue

        year, month = _extract_year_month_from_text(norm_ctx)
        is_meal_doc = ("yemek" in norm_ctx) or ("menu" in norm_ctx)
        candidates.append(
            {
                "url": resolved,
                "idx": idx,
                "is_meal_doc": is_meal_doc,
                "year": year,
                "month": month,
            }
        )

    if not candidates:
        return []

    meal_candidates = [c for c in candidates if c["is_meal_doc"]]
    pool = meal_candidates if meal_candidates else candidates

    cur_y, cur_m = now_dt.year, now_dt.month
    next_y, next_m = (cur_y + 1, 1) if cur_m == 12 else (cur_y, cur_m + 1)
    prev_y, prev_m = (cur_y - 1, 12) if cur_m == 1 else (cur_y, cur_m - 1)

    def _priority(cand: Dict) -> Tuple[int, int, int, int]:
        y, m = cand["year"], cand["month"]
        if y == cur_y and m == cur_m:
            tier = 0
        elif y == next_y and m == next_m:
            tier = 1
        elif y == prev_y and m == prev_m:
            tier = 2
        elif y is not None and m is not None:
            tier = 3
        else:
            tier = 4
        return (tier, -(y or 0), -(m or 0), cand["idx"])

    pool.sort(key=_priority)

    selected: List[str] = []
    seen = set()
    for cand in pool:
        url = cand["url"]
        if url in seen:
            continue
        if not selected:
            seen.add(url)
            selected.append(url)
        else:
            y, m = cand["year"], cand["month"]
            is_adjacent = (
                (y == cur_y and m == cur_m)
                or (y == next_y and m == next_m)
                or (y == prev_y and m == prev_m)
            )
            if is_adjacent:
                seen.add(url)
                selected.append(url)
        if len(selected) >= 2:
            break

    return selected


def _is_non_meal_pdf_line(text: str) -> bool:
    norm = _normalize_text(text)
    if not norm:
        return True
    exact_weekdays = {
        "pazartesi",
        "sali",
        "carsamba",
        "persembe",
        "cuma",
        "cumartesi",
        "pazar",
    }
    if norm in exact_weekdays:
        return True
    skip_phrases = (
        "kutlu olsun",
        "yeni yil",
        "resmi tatil",
        "yemek menusu",
        "afiyet olsun",
        "beslenme sube",
        "saglik kultur",
        "alerjen",
    )
    if any(phrase in norm for phrase in skip_phrases):
        return True
    skip_words = {"tatil", "bayram", "beslenme", "enerji", "kalori"}
    tokens = set(re.findall(r"[a-z]+", norm))
    if tokens and tokens & skip_words and not re.search(r"\(\s*\d{1,4}\s*\)", norm):
        return True
    return False


def parse_osem_pdf_bytes(pdf_bytes: bytes) -> List[Dict]:
    """ÇOMÜ SKS aylık yemek menüsü PDF baytlarını günlük ÖSEM menü listesine dönüştürür."""
    if not pdf_bytes:
        return []

    reader = PdfReader(io.BytesIO(pdf_bytes))
    days_by_date: Dict[str, Dict] = {}
    date_re = re.compile(r"^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$")

    for page in reader.pages:
        raw_frags: List[Tuple[float, float, str, float]] = []

        def _visitor(text: str, cm: List[float], tm: List[float], _font_dict: object, font_size: float) -> None:
            cleaned = (text or "").strip()
            if not cleaned:
                return
            x = float(cm[0]) * float(tm[4]) + float(cm[2]) * float(tm[5]) + float(cm[4])
            y = float(cm[1]) * float(tm[4]) + float(cm[3]) * float(tm[5]) + float(cm[5])
            eff_size = abs(float(cm[0]) * float(font_size or 12.0))
            if eff_size <= 0:
                eff_size = 12.0
            raw_frags.append((x, y, cleaned, eff_size))

        page.extract_text(visitor_text=_visitor)
        if not raw_frags:
            continue

        # 1) Aynı yatay satırdaki parçaları y koordinatına göre grupla (±3.5 pt)
        raw_frags.sort(key=lambda item: (-item[1], item[0]))
        y_clusters: List[List[Tuple[float, float, str, float]]] = []
        for frag in raw_frags:
            if not y_clusters or abs(frag[1] - y_clusters[-1][0][1]) > 3.5:
                y_clusters.append([frag])
            else:
                y_clusters[-1].append(frag)

        # 2) Yalnızca çok sıkı kerning/kelime bölünmelerini birleştir (sütunlar arası boşluk çok daha büyüktür)
        lines: List[Tuple[float, float, str, float]] = []
        for cluster in y_clusters:
            cluster.sort(key=lambda item: item[0])
            cur_x, cur_y, cur_text, cur_size = cluster[0]
            cur_end = cur_x + len(cur_text) * cur_size * 0.42
            for nx, ny, ntext, nsize in cluster[1:]:
                gap = nx - cur_end
                if gap <= 6.0:
                    needs_space = gap > (cur_size * 0.18) and not cur_text.endswith(" ") and not ntext.startswith(" ")
                    cur_text = f"{cur_text} {ntext}" if needs_space else f"{cur_text}{ntext}"
                    cur_end = max(cur_end, nx + len(ntext) * nsize * 0.42)
                    cur_size = max(cur_size, nsize)
                else:
                    lines.append((cur_x, cur_y, cur_text.strip(), cur_size))
                    cur_x, cur_y, cur_text, cur_size = nx, ny, ntext, nsize
                    cur_end = nx + len(ntext) * nsize * 0.42
            lines.append((cur_x, cur_y, cur_text.strip(), cur_size))

        # 3) Tarih başlıklarını tespit et
        date_cells: List[Dict] = []
        other_lines: List[Tuple[float, float, str, float]] = []
        for lx, ly, ltext, lsize in lines:
            dm = date_re.fullmatch(ltext)
            if dm:
                d_day, d_month, d_year = int(dm.group(1)), int(dm.group(2)), int(dm.group(3))
                try:
                    dt = datetime(d_year, d_month, d_day)
                except ValueError:
                    other_lines.append((lx, ly, ltext, lsize))
                    continue
                date_cells.append(
                    {
                        "dateRaw": f"{d_year:04d}-{d_month:02d}-{d_day:02d}",
                        "dt": dt,
                        "x": lx,
                        "y": ly,
                        "x_center": lx + len(ltext) * lsize * 0.22,
                        "lines": [],
                    }
                )
            else:
                other_lines.append((lx, ly, ltext, lsize))

        if not date_cells:
            continue

        # 4) Tarih başlıklarını satırlara ayır
        date_cells.sort(key=lambda c: (-c["y"], c["x"]))
        rows: List[Dict] = []
        for cell in date_cells:
            if not rows or abs(cell["y"] - rows[-1]["row_y"]) > 18.0:
                rows.append({"row_y": cell["y"], "cells": [cell]})
            else:
                rows[-1]["cells"].append(cell)
                rows[-1]["row_y"] = sum(c["y"] for c in rows[-1]["cells"]) / len(rows[-1]["cells"])
        rows.sort(key=lambda r: -r["row_y"])

        if len(rows) >= 2:
            row_diffs = [rows[i]["row_y"] - rows[i + 1]["row_y"] for i in range(len(rows) - 1)]
            row_height = statistics.median(row_diffs) if row_diffs else 200.0
        else:
            row_height = 200.0

        col_diffs: List[float] = []
        for row in rows:
            sorted_cells = sorted(row["cells"], key=lambda c: c["x_center"])
            for i in range(len(sorted_cells) - 1):
                col_diffs.append(sorted_cells[i + 1]["x_center"] - sorted_cells[i]["x_center"])
        col_spacing = statistics.median(col_diffs) if col_diffs else 190.0

        # 5) Yemek satırlarını hemen üstündeki tarih başlığının en yakın sütununa ata
        for lx, ly, ltext, lsize in other_lines:
            candidate_rows = [
                row
                for row in rows
                if row["row_y"] > ly + 6.0 and ly >= row["row_y"] - row_height * 0.96
            ]
            if not candidate_rows:
                continue
            target_row = min(candidate_rows, key=lambda r: r["row_y"])
            item_x_center = lx + len(ltext) * lsize * 0.22
            best_cell = min(target_row["cells"], key=lambda c: abs(item_x_center - c["x_center"]))
            if abs(item_x_center - best_cell["x_center"]) <= col_spacing * 0.65:
                best_cell["lines"].append((lx, ly, ltext, lsize))

        # 6) Hücre içindeki aynı y satırı parçalarını birleştir ve gün sözlüklerine dönüştür
        for cell in date_cells:
            cell_frags = sorted(cell["lines"], key=lambda item: (-item[1], item[0]))
            cell_y_groups: List[List[Tuple[float, float, str, float]]] = []
            for frag in cell_frags:
                if not cell_y_groups or abs(frag[1] - cell_y_groups[-1][0][1]) > 3.5:
                    cell_y_groups.append([frag])
                else:
                    cell_y_groups[-1].append(frag)

            joined_lines: List[str] = []
            for grp in cell_y_groups:
                grp.sort(key=lambda item: item[0])
                line_text = grp[0][2]
                prev_end = grp[0][0] + len(grp[0][2]) * grp[0][3] * 0.42
                for gx, _gy, gtext, gsize in grp[1:]:
                    gap = gx - prev_end
                    if gap > (gsize * 0.18) and not line_text.endswith(" ") and not gtext.startswith(" "):
                        line_text = f"{line_text} {gtext}"
                    else:
                        line_text = f"{line_text}{gtext}"
                    prev_end = max(prev_end, gx + len(gtext) * gsize * 0.42)
                joined_lines.append(line_text.strip())

            menu: List[Dict] = []
            for text_line in joined_lines:
                if _is_non_meal_pdf_line(text_line):
                    continue
                menu.extend(parse_osem_food_line(text_line))

            if not menu:
                continue
            has_calories = any(item.get("calories") is not None for item in menu)
            if not has_calories and len(menu) < 2:
                continue

            if all(item.get("calories") is not None for item in menu):
                total_calories: Optional[int] = sum(int(item["calories"]) for item in menu)
            else:
                total_calories = None

            date_raw = cell["dateRaw"]
            days_by_date[date_raw] = {
                "date": _format_tr_date(cell["dt"]),
                "dateRaw": date_raw,
                "menu": menu,
                "total_calories": total_calories,
            }

    return [days_by_date[k] for k in sorted(days_by_date.keys())]


def _merge_osem_days(
    base_days: List[Dict],
    incoming_days: List[Dict],
    keep_days_back: int = 45,
) -> List[Dict]:
    """Mevcut ÖSEM günlerini son `keep_days_back` günle sınırlar ve yeni verileri üzerine işler."""
    cutoff = (get_tr_now() - timedelta(days=keep_days_back)).strftime("%Y-%m-%d")
    merged: Dict[str, Dict] = {}

    for day in base_days or []:
        if not isinstance(day, dict):
            continue
        date_raw = str(day.get("dateRaw") or "").strip()
        menu = day.get("menu") or []
        if date_raw and date_raw >= cutoff and isinstance(menu, list) and len(menu) > 0:
            merged[date_raw] = {
                "date": day.get("date"),
                "dateRaw": date_raw,
                "menu": menu,
                "total_calories": day.get("total_calories"),
            }

    for day in incoming_days or []:
        if not isinstance(day, dict):
            continue
        date_raw = str(day.get("dateRaw") or "").strip()
        menu = day.get("menu") or []
        if date_raw and isinstance(menu, list) and len(menu) > 0:
            merged[date_raw] = {
                "date": day.get("date"),
                "dateRaw": date_raw,
                "menu": menu,
                "total_calories": day.get("total_calories"),
            }

    return [merged[k] for k in sorted(merged.keys())]


def parse_osem_foods_data(foods_raw: List[Dict]) -> List[Dict]:
    """yemek.comu.edu.tr foods-data JSON dizisini günlük ÖSEM menü listesine dönüştürür."""
    if not isinstance(foods_raw, list):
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


def parse_osem_html(html: str) -> List[Dict]:
    """https://yemek.comu.edu.tr/ HTML'inden #foods-data JSON veya eski window.foods dizisini parse eder."""
    if _is_bot_challenge_html(html):
        return []

    raw_json: Optional[str] = None
    soup = BeautifulSoup(html or "", "html.parser")
    foods_script = soup.find("script", id="foods-data")
    if foods_script is not None:
        raw_json = foods_script.get_text()
    else:
        match = re.search(r"window\.foods\s*=\s*(\[.*?\])\s*;", html or "", re.DOTALL)
        if match:
            raw_json = match.group(1)

    if not raw_json:
        return []

    try:
        foods_raw = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        logger.error("ÖSEM yemek JSON parse hatası: %s", exc)
        return []

    return parse_osem_foods_data(foods_raw)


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

    def _enrich_kyk_days(self, days: List[Dict], year: int, month: int) -> List[Dict]:
        days_by_date: Dict[str, Dict] = {}
        for day in days or []:
            if not isinstance(day, dict):
                continue
            date_raw = str(day.get("dateRaw") or "").strip()
            if not date_raw:
                continue
            days_by_date[date_raw] = {
                **day,
                "takeaway": get_kyk_takeaway_for_date(date_raw),
            }

        month_takeaway = get_kyk_takeaway_month_map(year, month)
        for date_raw, options in month_takeaway.items():
            if date_raw in days_by_date:
                continue
            try:
                dt = datetime.strptime(date_raw, "%Y-%m-%d")
            except ValueError:
                continue
            days_by_date[date_raw] = {
                "date": _format_tr_date(dt),
                "dateRaw": date_raw,
                "breakfast": [],
                "dinner": [],
                "total_calories_breakfast": None,
                "total_calories_dinner": None,
                "takeaway": options,
            }

        ordered = [days_by_date[k] for k in sorted(days_by_date.keys())]
        return self._mark_today(ordered)

    def _read_best_osem_stale(self) -> Optional[List[Dict]]:
        for key in (OSEM_CACHE_KEY, OSEM_LEGACY_CACHE_KEY):
            data = self._read_cache(key, allow_stale=True)
            if data:
                return data
        return None

    async def _http_get_with_retries(
        self,
        client: httpx.AsyncClient,
        url: str,
        attempts: int = 3,
    ) -> httpx.Response:
        last_exc: Optional[Exception] = None
        backoffs = (0.5, 1.5, 2.5)
        for attempt in range(attempts):
            try:
                resp = await client.get(url)
                resp.raise_for_status()
                return resp
            except Exception as exc:
                last_exc = exc
                if attempt < attempts - 1:
                    await asyncio.sleep(backoffs[min(attempt, len(backoffs) - 1)])
        assert last_exc is not None
        raise last_exc

    async def _fetch_osem_sks_pdf(self) -> List[Dict]:
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        }
        async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers=headers) as client:
            index_resp = await self._http_get_with_retries(client, SKS_MEAL_LIST_URL)
            if _is_bot_challenge_html(index_resp.text):
                logger.warning("sks.comu.edu.tr anti-bot doğrulaması döndürdü; atlanıyor.")
                return []

            pdf_urls = select_sks_pdf_urls(index_resp.text, get_tr_now())
            if not pdf_urls:
                logger.warning("sks.comu.edu.tr sayfasında uygun ÖSEM yemek PDF bağlantısı bulunamadı.")
                return []

            all_days: List[Dict] = []
            for pdf_url in pdf_urls:
                try:
                    pdf_resp = await self._http_get_with_retries(client, pdf_url)
                    parsed = parse_osem_pdf_bytes(pdf_resp.content)
                    if parsed:
                        all_days = _merge_osem_days(all_days, parsed)
                except Exception as exc:
                    logger.warning("SKS ÖSEM PDF okunamadı (%s): %s", pdf_url, exc)
            return all_days

    async def _fetch_osem_yemek_site(self) -> List[Dict]:
        headers = {
            "User-Agent": BROWSER_USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "tr-TR,tr;q=0.9,en;q=0.8",
        }
        async with httpx.AsyncClient(timeout=15, follow_redirects=True, headers=headers) as client:
            resp = await self._http_get_with_retries(client, OSEM_URL, attempts=2)
            if _is_bot_challenge_html(resp.text):
                logger.warning("yemek.comu.edu.tr anti-bot doğrulaması döndürdü; atlanıyor.")
                return []
            return parse_osem_html(resp.text)

    async def get_osem_meals(self, force_refresh: bool = False) -> List[Dict]:
        snapshot_days = parse_osem_foods_data(get_osem_snapshot_entries())
        stale = _merge_osem_days(self._read_best_osem_stale() or [], snapshot_days)
        if not force_refresh:
            cached = self._read_cache(OSEM_CACHE_KEY)
            if cached:
                return self._mark_today(_merge_osem_days(snapshot_days, cached))
            cooldown = self._read_cache(OSEM_COOLDOWN_KEY)
            if cooldown is not None:
                return self._mark_today(stale) if stale else []

        days: List[Dict] = []
        try:
            days = await self._fetch_osem_yemek_site()
        except Exception as exc:
            logger.warning("yemek.comu.edu.tr üzerinden ÖSEM menüsü çekilirken hata oluştu: %s", exc)

        today_str = get_tr_now().strftime("%Y-%m-%d")
        has_current_or_future = any(d.get("dateRaw", "") >= today_str for d in days)

        if not days or not has_current_or_future:
            try:
                fallback_days = await self._fetch_osem_sks_pdf()
                if fallback_days:
                    days = _merge_osem_days(days, fallback_days)
            except Exception as exc:
                logger.warning("SKS PDF ikincil kaynağı okunamadı: %s", exc)

        if days:
            merged = _merge_osem_days(stale or [], days)
            covers_today_or_future = any(d.get("dateRaw", "") >= today_str for d in merged)
            ttl = CACHE_TTL_OSEM_SECONDS if covers_today_or_future else CACHE_TTL_OSEM_PARTIAL_SECONDS
            self._write_cache(OSEM_CACHE_KEY, merged, ttl)
            return self._mark_today(merged)

        logger.warning("Canlı kaynaklardan güncel ÖSEM menüsü alınamadı; önbellek korunuyor.")
        self._write_cache(OSEM_COOLDOWN_KEY, [], CACHE_TTL_OSEM_COOLDOWN_SECONDS)
        if stale:
            return self._mark_today(stale)
        return []

    async def import_osem_meals(
        self,
        days: Optional[List[Dict]] = None,
        html: Optional[str] = None,
        pdf_url: Optional[str] = None,
    ) -> List[Dict]:
        """Yönetici içe aktarması: SKS PDF URL'si, yemek.comu HTML veya hazır gün listesini önbelleğe alır."""
        parsed_days: List[Dict] = []

        if pdf_url:
            parsed_url = urlparse(pdf_url.strip())
            host = (parsed_url.hostname or "").lower()
            if parsed_url.scheme != "https" or (host != "comu.edu.tr" and not host.endswith(".comu.edu.tr")):
                raise ValueError("Yalnızca https://*.comu.edu.tr adreslerindeki PDF bağlantıları kabul edilir.")
            headers = {"User-Agent": BROWSER_USER_AGENT}
            async with httpx.AsyncClient(timeout=20, follow_redirects=True, headers=headers) as client:
                resp = await self._http_get_with_retries(client, pdf_url.strip())
            parsed_days = _merge_osem_days(parsed_days, parse_osem_pdf_bytes(resp.content))

        if html:
            parsed_days = _merge_osem_days(parsed_days, parse_osem_html(html))

        if days:
            normalized_input: List[Dict] = []
            for entry in days:
                if not isinstance(entry, dict):
                    continue
                date_raw = str(entry.get("dateRaw") or "").strip()[:10]
                if not date_raw:
                    continue
                try:
                    dt = datetime.strptime(date_raw, "%Y-%m-%d")
                except ValueError:
                    continue
                raw_menu = entry.get("menu") or []
                clean_menu: List[Dict] = []
                for item in raw_menu:
                    if isinstance(item, dict) and str(item.get("name") or "").strip():
                        cal = item.get("calories")
                        clean_cal = int(cal) if isinstance(cal, (int, float)) and cal > 0 else None
                        clean_menu.append({"name": str(item["name"]).strip(), "calories": clean_cal})
                if not clean_menu:
                    continue
                total_cal = entry.get("total_calories")
                if total_cal is None and all(i.get("calories") is not None for i in clean_menu):
                    total_cal = sum(int(i["calories"]) for i in clean_menu)
                normalized_input.append(
                    {
                        "date": str(entry.get("date") or _format_tr_date(dt)),
                        "dateRaw": date_raw,
                        "menu": clean_menu,
                        "total_calories": total_cal,
                    }
                )
            parsed_days = _merge_osem_days(parsed_days, normalized_input)

        if not parsed_days:
            raise ValueError("İçe aktarılacak geçerli ÖSEM yemek menüsü bulunamadı.")

        stale = self._read_best_osem_stale() or []
        merged = _merge_osem_days(stale, parsed_days)
        self._write_cache(OSEM_CACHE_KEY, merged, CACHE_TTL_IMPORTED_OSEM_SECONDS)
        return self._mark_today(merged)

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

        if (year, month) == (2027, 1):
            return self._enrich_kyk_days(get_manual_kyk_menu(year, month), year, month)

        # kykyemek.com yalnızca [-2, 0] ay kaydırmasına izin verir; aralık dışı istek göndermiyoruz.
        month_shift = (year - now.year) * 12 + (month - now.month)
        if month_shift < -2 or month_shift > 0:
            return self._enrich_kyk_days([], year, month)

        cache_key = f"kyk_canakkale_v1_{year:04d}-{month:02d}"
        if not force_refresh:
            cached = self._read_cache(cache_key)
            if cached is not None:
                return self._enrich_kyk_days(cached, year, month)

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
                return self._enrich_kyk_days(days, year, month)

            is_http_error = bool(missing_reason and "HTTP" in missing_reason)
            # Bu ay için önceki başarılı bir cache varsa geçici erişim hatasında onu koru
            if is_http_error:
                stale = self._read_cache(cache_key, allow_stale=True)
                if stale:
                    logger.warning("kykyemek.com geçici hata (%s), son önbellek kullanılıyor.", missing_reason)
                    return self._enrich_kyk_days(stale, year, month)
                self._write_cache(cache_key, [], CACHE_TTL_ERROR_SECONDS)
                return self._enrich_kyk_days([], year, month)

            self._write_cache(cache_key, [], CACHE_TTL_KYK_EMPTY_SECONDS)
            return self._enrich_kyk_days([], year, month)
        except Exception as exc:
            logger.error("KYK menüsü çekilirken hata oluştu: %s", exc)
            stale = self._read_cache(cache_key, allow_stale=True)
            if stale:
                return self._enrich_kyk_days(stale, year, month)
            self._write_cache(cache_key, [], CACHE_TTL_ERROR_SECONDS)
            return self._enrich_kyk_days([], year, month)


meal_service = MealService()
