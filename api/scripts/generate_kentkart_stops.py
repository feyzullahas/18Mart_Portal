"""Generate compact Çanakkale Kentkart stops catalog JSON for the frontend.

Output: frontend/src/data/canakkaleStops.json
Zero runtime backend cost: the frontend uses this static catalog for instant
Turkish-normalized stop search and Haversine GPS nearest-stop lookup.
"""

from __future__ import annotations

import concurrent.futures
import json
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

REGION = "007"
AUTH_TYPE = "4"
BASE_URL = "https://service.kentkart.com/rl1"
REPO_ROOT = Path(__file__).resolve().parents[2]
OUTPUT_PATH = REPO_ROOT / "frontend" / "src" / "data" / "canakkaleStops.json"

PREFERRED_QUICK_STOP_IDS = [
    "474",  # KAMPÜS KAPI
    "449",  # ELBİ KYK
    "450",  # ARDES YURDU
    "332",  # NUSRAT YURDU
    "84",   # ANAFARTALAR KAMPÜSÜ
    "18",   # İSKELE (dir 1)
    "88",   # İSKELE (dir 2)
    "7",    # 17 BURDA AVM
    "239",  # ÇOMÜDARDANOS
    "436",  # DEVLET HASTANESİ
    "367",  # OTOGAR
]


def fetch_json(url: str, retries: int = 3) -> dict[str, Any]:
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "18MartPortalStopsGenerator/1.0"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            if attempt < retries - 1:
                time.sleep(0.4 * (attempt + 1))
    raise RuntimeError(f"Failed fetching {url}: {last_exc}")


def normalize_route_color(raw_color: str | None) -> str:
    clean = (raw_color or "").strip().lstrip("#")
    if len(clean) != 6:
        return "#2563eb"
    try:
        r = int(clean[0:2], 16)
        g = int(clean[2:4], 16)
        b = int(clean[4:6], 16)
    except ValueError:
        return "#2563eb"
    luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0
    if luminance > 0.85:
        return "#475569"
    return f"#{clean.upper()}"


def fetch_route_stops(route: dict[str, Any]) -> list[tuple[str, str, str, list[dict[str, Any]]]]:
    code = str(route.get("displayRouteCode") or "").strip()
    if not code:
        return []
    encoded_code = urllib.parse.quote(code)
    results: list[tuple[str, str, str, list[dict[str, Any]]]] = []
    for direction in ("0", "1"):
        url = (
            f"{BASE_URL}/api/v2.0/route/info"
            f"?displayRouteCode={encoded_code}&direction={direction}"
            f"&resultType=001000&shapeId=&busStopId="
            f"&region={REGION}&authType={AUTH_TYPE}&lang=tr"
        )
        try:
            data = fetch_json(url)
            if data.get("result", {}).get("code") != 0:
                continue
            for pl in data.get("pathList") or []:
                stops = pl.get("busStopList") or []
                if stops:
                    results.append(
                        (code, direction, str(pl.get("headSign") or "").strip(), stops)
                    )
        except Exception as exc:  # noqa: BLE001
            print(f"Warning: {code} dir={direction} failed: {exc}", file=sys.stderr)
    return results


def strip_route_prefix(head_sign: str) -> str:
    """Clean 'Ç-3 ÜNİVERSİTE-ESENLER' -> 'ÜNİVERSİTE-ESENLER'."""
    parts = head_sign.strip().split(None, 1)
    if len(parts) == 2 and any(ch.isdigit() for ch in parts[0]):
        return parts[1].strip()
    return head_sign.strip()


def build_catalog() -> dict[str, Any]:
    list_url = (
        f"{BASE_URL}/api/v2.0/route/list"
        f"?region={REGION}&lang=tr&authType={AUTH_TYPE}"
    )
    list_resp = fetch_json(list_url)
    routes = list_resp.get("routeList") or []
    if not routes:
        raise RuntimeError("No routes returned by Kentkart route/list")

    route_colors: dict[str, str] = {}
    for route in routes:
        code = str(route.get("displayRouteCode") or "").strip()
        if code:
            route_colors[code] = normalize_route_color(route.get("routeColor"))

    stops_acc: dict[str, dict[str, Any]] = {}
    route_paths_map: dict[tuple[str, str], dict[str, Any]] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
        for route_results in executor.map(fetch_route_stops, routes):
            for code, direction, head_sign, stop_list in route_results:
                cleaned_head = strip_route_prefix(head_sign)
                path_stop_ids: list[str] = []
                path_offsets: list[int] = []
                for idx, s in enumerate(stop_list):
                    sid = str(s.get("stopId") or "").strip()
                    name = str(s.get("stopName") or "").strip()
                    if not sid or not name:
                        continue
                    try:
                        lat = float(s.get("lat") or 0)
                        lng = float(s.get("lng") or 0)
                    except (TypeError, ValueError):
                        continue
                    if not lat or not lng:
                        continue

                    raw_offset = s.get("arrival_offset")
                    try:
                        offset_sec = int(float(str(raw_offset).strip())) if raw_offset is not None and str(raw_offset).strip() != "" else -1
                    except (TypeError, ValueError):
                        offset_sec = -1
                    path_stop_ids.append(sid)
                    path_offsets.append(offset_sec)

                    next_name = (
                        str(stop_list[idx + 1].get("stopName") or "").strip()
                        if idx + 1 < len(stop_list)
                        else ""
                    )

                    rec = stops_acc.setdefault(
                        sid,
                        {
                            "id": sid,
                            "name": name,
                            "lat": round(lat, 6),
                            "lng": round(lng, 6),
                            "routes": set(),
                            "nextCounts": {},
                            "headCounts": {},
                        },
                    )
                    rec["routes"].add(code)
                    for rc in str(s.get("routes") or "").split(","):
                        rc_clean = rc.strip()
                        if rc_clean:
                            rec["routes"].add(rc_clean)
                    if next_name and next_name.lower() != name.lower():
                        rec["nextCounts"][next_name] = (
                            rec["nextCounts"].get(next_name, 0) + 1
                        )
                    if cleaned_head:
                        rec["headCounts"][cleaned_head] = (
                            rec["headCounts"].get(cleaned_head, 0) + 1
                        )

                if len(path_stop_ids) >= 2:
                    key = (code, direction)
                    existing = route_paths_map.get(key)
                    if existing is None or len(path_stop_ids) > len(existing["stops"]):
                        route_paths_map[key] = {
                            "code": code,
                            "dir": direction,
                            "head": cleaned_head,
                            "stops": path_stop_ids,
                            "offsets": path_offsets,
                        }

    stops_out: list[dict[str, Any]] = []
    for rec in stops_acc.values():
        routes_sorted = sorted(rec["routes"])
        next_stop = (
            max(rec["nextCounts"].items(), key=lambda kv: kv[1])[0]
            if rec["nextCounts"]
            else ""
        )
        direction_hint = (
            max(rec["headCounts"].items(), key=lambda kv: kv[1])[0]
            if rec["headCounts"]
            else ""
        )
        entry: dict[str, Any] = {
            "id": rec["id"],
            "name": rec["name"],
            "lat": rec["lat"],
            "lng": rec["lng"],
            "routes": routes_sorted,
            "nextStop": next_stop,
            "directionHint": direction_hint,
        }
        stops_out.append(entry)

    stops_out.sort(key=lambda item: (-len(item["routes"]), item["name"]))
    valid_ids = {s["id"] for s in stops_out}
    quick_stop_ids = [sid for sid in PREFERRED_QUICK_STOP_IDS if sid in valid_ids]
    route_paths_out = [
        route_paths_map[k] for k in sorted(route_paths_map.keys())
    ]

    return {
        "region": REGION,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "routeColors": dict(sorted(route_colors.items())),
        "quickStopIds": quick_stop_ids,
        "stops": stops_out,
        "routePaths": route_paths_out,
    }


def main() -> None:
    catalog = build_catalog()
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(
        json.dumps(catalog, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    size_kb = OUTPUT_PATH.stat().st_size / 1024
    print(
        f"Generated {OUTPUT_PATH} with {len(catalog['stops'])} stops, "
        f"{len(catalog['routeColors'])} routes, "
        f"{len(catalog['routePaths'])} route paths, "
        f"{len(catalog['quickStopIds'])} quick stops ({size_kb:.1f} KB)"
    )


if __name__ == "__main__":
    main()
