"""
KYK Al Götür Menü Verileri
Resmi aylık Al Götür PDF listelerinden çıkarılmıştır.
"""
from typing import Dict, List, Tuple

TAKEAWAY_MENU_TEMPLATES: Dict[int, Dict[str, object]] = {
    1: {
        "code": "Menü 1",
        "title": "Soğuk Sandviç",
        "items": [
            "1 adet Kaşarlı veya Kaşarlı Salamlı Soğuk Sandviç",
            "1 paket Süt (200 ml) / Meyve Suyu (200 ml) / Ayran (270-330 ml)",
            "1 adet Meyve (150-200 g)",
            "1 paket Kek (en az 35 g)",
            "1 adet Çay",
            "500 ml Su",
        ],
    },
    2: {
        "code": "Menü 2",
        "title": "Gözleme",
        "items": [
            "1 adet Gözleme Çeşidi",
            "1 paket Süt (200 ml) / Meyve Suyu (200 ml) / Ayran (270-330 ml)",
            "1 adet Meyve (150-200 g)",
            "1 paket Kek (en az 35 g)",
            "1 adet Çay",
            "500 ml Su",
        ],
    },
    3: {
        "code": "Menü 3",
        "title": "Simit / Poğaça / Açma",
        "items": [
            "2 adet Simit / Poğaça / Açma",
            "1 paket Süt (200 ml) / Meyve Suyu (200 ml) / Ayran (270-330 ml)",
            "2 adet Paket Krem / Labne Peynir (2×20 g)",
            "1 adet Meyve (150-200 g)",
            "1 paket Kek (en az 35 g)",
            "1 adet Çay",
            "500 ml Su",
        ],
    },
    4: {
        "code": "Menü 4",
        "title": "Sıcak Tost",
        "items": [
            "1 adet Kaşarlı veya Karışık Tost",
            "1 paket Süt (200 ml) / Meyve Suyu (200 ml) / Ayran (270-330 ml)",
            "1 adet Meyve (150-200 g)",
            "1 paket Kek (en az 35 g)",
            "1 adet Çay",
            "500 ml Su",
        ],
    },
}

# Aralık 2026 gün bazlı Al Götür menü eşleşmeleri (PDF: ARALIK AYI AL GÖTÜR MENÜSÜ)
# Not: PDF'de 25 Aralık başlığı yazım hatası ile 25.12.2025 basılmıştır; 2026-12-25 olarak düzeltilmiştir.
KYK_TAKEAWAY_SCHEDULE: Dict[str, Tuple[int, ...]] = {
    "2026-12-01": (2, 4),
    "2026-12-02": (1, 2),
    "2026-12-03": (1, 3),
    "2026-12-04": (2, 3),
    "2026-12-05": (1, 2),
    "2026-12-06": (2, 4),
    "2026-12-07": (1, 2),
    "2026-12-08": (2, 4),
    "2026-12-09": (1, 3),
    "2026-12-10": (1, 2),
    "2026-12-11": (2, 4),
    "2026-12-12": (1, 3),
    "2026-12-13": (2, 3),
    "2026-12-14": (1, 2),
    "2026-12-15": (1, 3),
    "2026-12-16": (2, 4),
    "2026-12-17": (1, 3),
    "2026-12-18": (1, 2),
    "2026-12-19": (2, 3),
    "2026-12-20": (1, 4),
    "2026-12-21": (1, 2),
    "2026-12-22": (1, 3),
    "2026-12-23": (2, 4),
    "2026-12-24": (2, 3),
    "2026-12-25": (1, 2),
    "2026-12-26": (3, 4),
    "2026-12-27": (2, 3),
    "2026-12-28": (1, 4),
    "2026-12-29": (2, 3),
    "2026-12-30": (1, 3),
    "2026-12-31": (2, 4),
    # Ocak 2027 gün bazlı Al Götür menü eşleşmeleri (Pano: OCAK AYI AL GÖTÜR MENÜSÜ)
    "2027-01-01": (1, 2),
    "2027-01-02": (2, 4),
    "2027-01-03": (1, 3),
    "2027-01-04": (1, 2),
    "2027-01-05": (2, 4),
    "2027-01-06": (1, 3),
    "2027-01-07": (2, 3),
    "2027-01-08": (1, 2),
    "2027-01-09": (1, 4),
    "2027-01-10": (2, 3),
    "2027-01-11": (1, 4),
    "2027-01-12": (2, 3),
    "2027-01-13": (1, 3),
    "2027-01-14": (1, 2),
    "2027-01-15": (2, 3),
    "2027-01-16": (1, 3),
    "2027-01-17": (2, 4),
    "2027-01-18": (1, 2),
    "2027-01-19": (1, 3),
    "2027-01-20": (2, 3),
    "2027-01-21": (1, 4),
    "2027-01-22": (1, 2),
    "2027-01-23": (2, 3),
    "2027-01-24": (1, 4),
    "2027-01-25": (1, 2),
    "2027-01-26": (2, 4),
    "2027-01-27": (1, 3),
    "2027-01-28": (2, 3),
    "2027-01-29": (1, 4),
    "2027-01-30": (1, 2),
    "2027-01-31": (2, 3),
}


def _clone_option(menu_id: int) -> Dict[str, object]:
    template = TAKEAWAY_MENU_TEMPLATES[menu_id]
    return {
        "code": template["code"],
        "title": template["title"],
        "items": list(template["items"]),
    }


def get_kyk_takeaway_for_date(date_raw: str) -> List[Dict[str, object]]:
    """İlgili YYYY-MM-DD tarihi için Al Götür menü seçeneklerini döndürür."""
    menu_ids = KYK_TAKEAWAY_SCHEDULE.get(date_raw)
    if not menu_ids:
        return []
    return [_clone_option(menu_id) for menu_id in menu_ids if menu_id in TAKEAWAY_MENU_TEMPLATES]


def get_kyk_takeaway_month_map(year: int, month: int) -> Dict[str, List[Dict[str, object]]]:
    """Belirtilen yıl ve ay için {dateRaw: [menü seçenekleri]} sözlüğünü döndürür."""
    prefix = f"{year:04d}-{month:02d}-"
    result: Dict[str, List[Dict[str, object]]] = {}
    for date_raw in sorted(KYK_TAKEAWAY_SCHEDULE.keys()):
        if date_raw.startswith(prefix):
            result[date_raw] = get_kyk_takeaway_for_date(date_raw)
    return result
