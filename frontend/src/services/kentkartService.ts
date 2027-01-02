import rawCatalog from '../data/canakkaleStops.json';

// In production, the browser calls Kentkart directly (0 Vercel cost).
// In local dev, Vite proxies /kk-api -> /rl1 because Kentkart's WAF blocks Origin: http://localhost:*.
export const KENTKART_BASE = import.meta.env.DEV
    ? '/kk-api'
    : 'https://service.kentkart.com/rl1';
export const CANAKKALE_REGION = '007';
export const AUTH_TYPE = '4';
const FAVORITE_STOPS_KEY = 'bus_favorite_stops_v1';
const ROUTE_GEOM_CACHE_PREFIX = 'kk_route_geom_v1_';
const ROUTE_GEOM_TTL_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10000;

export type KentkartDirection = '0' | '1';

export interface KentkartStop {
    id: string;
    name: string;
    lat: number;
    lng: number;
    routes: string[];
    nextStop: string;
    directionHint: string;
}

export interface NearbyKentkartStop extends KentkartStop {
    distanceMeters: number;
    walkMinutes: number;
}

export interface ApproachingBus {
    busId: string;
    plate: string;
    routeCode: string;
    displayRouteCode: string;
    displayName: string;
    headSign: string;
    routeColor: string;
    direction: KentkartDirection;
    timeDiffMinutes: number | null;
    stopDiff: number | null;
    lat: number;
    lng: number;
    bearing: number | null;
    disabledPerson: boolean;
}

export interface ScheduledStopRoute {
    routeCode: string;
    displayRouteCode: string;
    name: string;
    headSign: string;
    routeColor: string;
    direction: KentkartDirection;
    stopArrivalTime: string;
    nextTripArrivalTime: string;
}

export interface StopArrivalsResult {
    stopId: string;
    stopName: string;
    lat: number;
    lng: number;
    approachingBuses: ApproachingBus[];
    scheduledRoutes: ScheduledStopRoute[];
    fetchedAt: number;
}

export interface RouteOrderedStop {
    id: string;
    name: string;
    lat: number;
    lng: number;
    seq: number;
    routes: string[];
    arrivalOffset: number | null;
}

export interface RouteGeometry {
    displayRouteCode: string;
    direction: KentkartDirection;
    headSign: string;
    points: [number, number][];
    stops: RouteOrderedStop[];
}

export interface RouteDirectionInfo {
    origin: string;
    destination: string;
    fullRoute: string; // e.g. "Üniversite → Nusrat"
    towardLabel: string; // e.g. "Nusrat yönü"
}

export interface LiveBusVehicle {
    busId: string;
    plateNumber: string;
    lat: number;
    lng: number;
    bearing: number | null;
    stopId: string;
    busLabel: string;
    disabledPerson: boolean;
    busCapacity: string;
    busCapacityColor: string;
    direction: KentkartDirection;
}

export interface RoutePathEntry {
    code: string;
    dir: KentkartDirection;
    head: string;
    stops: string[];
    offsets: number[];
}

export interface DirectRouteMatch {
    code: string;
    dir: KentkartDirection;
    headSign: string;
    color: string;
    boardingStopId: string;
    boardingStopName: string;
    boardingNextStop: string;
    alightingStopId: string;
    alightingStopName: string;
    stopCount: number;
    estimatedMinutes: number;
}

export interface StudentRoutePreset {
    label: string;
    fromId: string;
    toId: string;
}

interface CatalogShape {
    region: string;
    updatedAt: string;
    routeColors: Record<string, string>;
    quickStopIds: string[];
    stops: KentkartStop[];
    routePaths?: RoutePathEntry[];
}

const catalog = rawCatalog as CatalogShape;
const stopByIdMap = new Map<string, KentkartStop>(catalog.stops.map((s) => [s.id, s]));

const MUNICIPALITY_TO_KENTKART: Record<string, string> = {
    'c3-ekspres': 'Ç3EKS',
    'ç3 ekspres': 'Ç3EKS',
    'c4-ekspres': 'Ç4',
    'ç4 ekspres': 'Ç4',
    c11g: '11G',
    'ç11g': '11G',
    c11k: '11K',
    'ç11k': '11K',
    'c11k-ekspres': '11K-E',
    'ç11k ekspres': '11K-E',
    c11c: '11Ç',
    'ç11ç': '11Ç',
    c960: '960',
    'ç960': '960',
    'ct3-ekspres': 'ÇT3E',
    'çt3 ekspres': 'ÇT3E',
};

export function normalizeTurkish(text: string): string {
    return text
        .replace(/İ/g, 'i')
        .replace(/I/g, 'ı')
        .toLocaleLowerCase('tr-TR')
        .replace(/ç/g, 'c')
        .replace(/ğ/g, 'g')
        .replace(/ı/g, 'i')
        .replace(/ö/g, 'o')
        .replace(/ş/g, 's')
        .replace(/ü/g, 'u')
        .replace(/\s+/g, ' ')
        .trim();
}

export function normalizeBadgeColor(rawColor: string | null | undefined, fallback = '#2563eb'): string {
    const clean = (rawColor || '').trim().replace(/^#/, '');
    if (clean.length !== 6) return fallback;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return fallback;
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    if (luminance > 0.85) return '#475569';
    return `#${clean.toUpperCase()}`;
}

export function getBadgeTextColor(hex: string): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return '#ffffff';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#ffffff';
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.68 ? '#111827' : '#ffffff';
}

export function resolveKentkartRouteCode(code: string, slug?: string): string {
    const slugKey = (slug || '').trim().toLowerCase();
    if (slugKey && MUNICIPALITY_TO_KENTKART[slugKey]) {
        return MUNICIPALITY_TO_KENTKART[slugKey];
    }
    const codeKey = code.trim().toLocaleLowerCase('tr-TR');
    if (MUNICIPALITY_TO_KENTKART[codeKey]) {
        return MUNICIPALITY_TO_KENTKART[codeKey];
    }
    return code.trim();
}

export function resolveMunicipalitySlug(
    kentkartCode: string,
    availableLines: Array<{ slug: string; code: string }>
): string | null {
    const target = kentkartCode.trim().toLocaleUpperCase('tr-TR');
    for (const line of availableLines) {
        const mapped = resolveKentkartRouteCode(line.code, line.slug).toLocaleUpperCase('tr-TR');
        if (mapped === target) {
            return line.slug;
        }
    }
    return null;
}

export function getAllStops(): KentkartStop[] {
    return catalog.stops;
}

export function getStopById(id: string): KentkartStop | undefined {
    return stopByIdMap.get(id);
}

export function getQuickCampusStops(): KentkartStop[] {
    return catalog.quickStopIds
        .map((id) => stopByIdMap.get(id))
        .filter((s): s is KentkartStop => Boolean(s));
}

export function getRouteColor(code: string): string {
    const trimmed = code.trim();
    const direct = catalog.routeColors[trimmed];
    if (direct) return direct;
    const upper = trimmed.toLocaleUpperCase('tr-TR');
    return catalog.routeColors[upper] || '#2563eb';
}

const TURKISH_ACRONYMS = new Set([
    'KYK',
    'SSK',
    'TOKİ',
    'ÇOMÜ',
    'MYO',
    'AVM',
    'GSB',
    'ÖSEM',
    'İİBF',
]);

export function formatTurkishPlaceName(raw: string): string {
    const cleaned = raw
        .trim()
        .replace(/HALKBAHÇESİ/gi, 'HALK BAHÇESİ')
        .replace(/ÇOMÜDARDANOS/gi, 'ÇOMÜ DARDANOS')
        .replace(/GAZİMECLİSİ/gi, 'GAZİ MECLİSİ')
        .replace(/PARK17/gi, 'PARK 17')
        .replace(/ÇÖMÜ/gi, 'ÇOMÜ')
        .replace(/D\.HASTANESİ/gi, 'DEVLET HASTANESİ')
        .replace(/(\p{L})\d$/u, '$1')
        .replace(/\s+/g, ' ')
        .trim();

    if (!cleaned) return '';

    return cleaned
        .split(' ')
        .map((word) => {
            const upper = word.toLocaleUpperCase('tr-TR');
            const strippedPunct = upper.replace(/[.,;:!?]+$/g, '');
            if (TURKISH_ACRONYMS.has(strippedPunct)) {
                return upper;
            }
            const lower = word.toLocaleLowerCase('tr-TR');
            return lower.charAt(0).toLocaleUpperCase('tr-TR') + lower.slice(1);
        })
        .join(' ');
}

function stripRouteCodeForCompare(text: string): string {
    return normalizeTurkish(text).replace(/[\s\-–—_]+/g, '');
}

export function getRouteDirectionInfo(
    displayRouteCode: string,
    direction: KentkartDirection,
    geom?: RouteGeometry | null
): RouteDirectionInfo {
    const normCode = normalizeTurkish(displayRouteCode);
    const pathEntry = (catalog.routePaths || []).find(
        (p) => normalizeTurkish(p.code) === normCode && p.dir === direction
    );

    const rawHead = (geom?.headSign || pathEntry?.head || '').trim();
    const normCodeCompact = stripRouteCodeForCompare(displayRouteCode);

    let cleanedHead = rawHead;
    if (cleanedHead) {
        // Strip leading route-code prefix like "11K-E KEPEZ-İSKELE" -> "KEPEZ-İSKELE"
        const escapedCode = displayRouteCode.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const prefixRegex = new RegExp(`^${escapedCode}\\s*[:\\-–—]?\\s+`, 'i');
        cleanedHead = cleanedHead.replace(prefixRegex, '').trim();

        // Also handle cases where code in headSign has optional hyphen like "Ç-12"
        if (stripRouteCodeForCompare(cleanedHead) === normCodeCompact) {
            cleanedHead = '';
        }
    }

    const parts = cleanedHead
        ? cleanedHead
              .split(/\s*[-–—]\s*/)
              .map((p) => p.trim())
              .filter(Boolean)
        : [];

    let origin = '';
    let destination = '';
    let fullRoute = '';

    if (parts.length >= 2) {
        const formattedParts = parts.map(formatTurkishPlaceName).filter(Boolean);
        if (formattedParts.length >= 2) {
            origin = formattedParts[0];
            destination = formattedParts[formattedParts.length - 1];
            fullRoute = formattedParts.join(' → ');
        }
    }

    if (!destination) {
        let firstStopName = '';
        let lastStopName = '';
        if (geom?.stops && geom.stops.length > 0) {
            firstStopName = geom.stops[0].name;
            lastStopName = geom.stops[geom.stops.length - 1].name;
        } else if (pathEntry?.stops && pathEntry.stops.length > 0) {
            firstStopName = stopByIdMap.get(pathEntry.stops[0])?.name || '';
            lastStopName = stopByIdMap.get(pathEntry.stops[pathEntry.stops.length - 1])?.name || '';
        }

        origin = formatTurkishPlaceName(firstStopName);
        destination = formatTurkishPlaceName(lastStopName);
        fullRoute =
            origin && destination && origin !== destination
                ? `${origin} → ${destination}`
                : destination || origin;
    }

    if (!destination && !origin) {
        const fallback = direction === '1' ? '2. Yön' : '1. Yön';
        return {
            origin: '',
            destination: fallback,
            fullRoute: fallback,
            towardLabel: fallback,
        };
    }

    const labelDest = destination || origin;
    const towardLabel = /(yönü|yön)$/i.test(labelDest) ? labelDest : `${labelDest} yönü`;

    return {
        origin,
        destination: labelDest,
        fullRoute: fullRoute || labelDest,
        towardLabel,
    };
}

export function formatDistance(meters: number): string {
    if (meters < 1000) return `${Math.round(meters)} m`;
    return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestStops(lat: number, lng: number, limit = 15): NearbyKentkartStop[] {
    return catalog.stops
        .map((stop) => {
            const distanceMeters = haversineMeters(lat, lng, stop.lat, stop.lng);
            return {
                ...stop,
                distanceMeters,
                walkMinutes: Math.max(1, Math.round(distanceMeters / 75)),
            };
        })
        .sort((a, b) => a.distanceMeters - b.distanceMeters)
        .slice(0, limit);
}

export function searchStops(query: string, limit = 25): KentkartStop[] {
    const norm = normalizeTurkish(query);
    if (!norm) return getQuickCampusStops();

    const scored: Array<{ stop: KentkartStop; score: number }> = [];
    for (const stop of catalog.stops) {
        const nameNorm = normalizeTurkish(stop.name);
        const nextNorm = normalizeTurkish(stop.nextStop);
        const dirNorm = normalizeTurkish(stop.directionHint);
        const routesNorm = stop.routes.map((r) => normalizeTurkish(r));
        const routeMatch = routesNorm.some((r) => r === norm || r.startsWith(norm));

        let score = 0;
        if (stop.id === norm) score = 120;
        else if (nameNorm === norm) score = 110;
        else if (nameNorm.startsWith(norm)) score = 95;
        else if (nameNorm.includes(norm)) score = 75;
        else if (routesNorm.includes(norm)) score = 68;
        else if (routeMatch) score = 55;
        else if (nextNorm.includes(norm)) score = 45;
        else if (dirNorm.includes(norm)) score = 35;

        if (score > 0) {
            // Favor busy hubs slightly inside the same match tier
            scored.push({ stop, score: score + Math.min(stop.routes.length, 20) * 0.25 });
        }
    }

    return scored
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((item) => item.stop);
}

export const STUDENT_ROUTE_PRESETS: StudentRoutePreset[] = [
    { label: 'Elbi KYK – İskele', fromId: '449', toId: '18' },
    { label: 'Nusrat – Kampüs Kapı', fromId: '332', toId: '474' },
    { label: 'Kampüs Kapı – 17 Burda', fromId: '474', toId: '7' },
    { label: 'İskele – Dardanos', fromId: '18', toId: '239' },
];

/**
 * Expand a stop ID to include same-named sibling stops within 350 m
 * (solves opposite sides of the road automatically for A -> B routing).
 */
function expandSiblingStopIds(stopId: string): Set<string> {
    const ids = new Set<string>([stopId]);
    const origin = stopByIdMap.get(stopId);
    if (!origin) return ids;
    const normName = normalizeTurkish(origin.name);
    for (const candidate of catalog.stops) {
        if (candidate.id === stopId) continue;
        if (normalizeTurkish(candidate.name) !== normName) continue;
        if (haversineMeters(origin.lat, origin.lng, candidate.lat, candidate.lng) <= 350) {
            ids.add(candidate.id);
        }
    }
    return ids;
}

export function findDirectRoutes(fromStopId: string, toStopId: string): DirectRouteMatch[] {
    if (!fromStopId || !toStopId || fromStopId === toStopId) return [];
    const routePaths = catalog.routePaths || [];
    if (routePaths.length === 0) return [];

    const fromCandidates = expandSiblingStopIds(fromStopId);
    const toCandidates = expandSiblingStopIds(toStopId);

    const bestByCodeDir = new Map<string, DirectRouteMatch>();

    for (const path of routePaths) {
        const stopList = path.stops;
        let fromIdx = -1;
        for (let i = 0; i < stopList.length; i++) {
            if (fromCandidates.has(stopList[i])) {
                fromIdx = i;
                break;
            }
        }
        if (fromIdx < 0) continue;

        let toIdx = -1;
        for (let j = fromIdx + 1; j < stopList.length; j++) {
            if (toCandidates.has(stopList[j])) {
                toIdx = j;
                break;
            }
        }
        if (toIdx < 0) continue;

        const boardingId = stopList[fromIdx];
        const alightingId = stopList[toIdx];
        if (boardingId === alightingId) continue;

        const stopCount = toIdx - fromIdx;
        const startOffset = path.offsets[fromIdx] ?? -1;
        const endOffset = path.offsets[toIdx] ?? -1;
        const estimatedMinutes =
            startOffset >= 0 && endOffset > startOffset
                ? Math.max(1, Math.round((endOffset - startOffset) / 60))
                : Math.max(2, Math.round(stopCount * 1.5));

        const boardingMeta = stopByIdMap.get(boardingId);
        const alightingMeta = stopByIdMap.get(alightingId);
        const nextIdxStop = stopList[fromIdx + 1] ? stopByIdMap.get(stopList[fromIdx + 1]) : undefined;
        const key = `${path.code}|${path.dir}`;

        const match: DirectRouteMatch = {
            code: path.code,
            dir: path.dir,
            headSign: path.head,
            color: getRouteColor(path.code),
            boardingStopId: boardingId,
            boardingStopName: boardingMeta?.name || `Durak ${boardingId}`,
            boardingNextStop: nextIdxStop?.name || boardingMeta?.nextStop || '',
            alightingStopId: alightingId,
            alightingStopName: alightingMeta?.name || `Durak ${alightingId}`,
            stopCount,
            estimatedMinutes,
        };

        const existing = bestByCodeDir.get(key);
        if (!existing || match.stopCount < existing.stopCount) {
            bestByCodeDir.set(key, match);
        }
    }

    return Array.from(bestByCodeDir.values()).sort((a, b) => {
        if (a.estimatedMinutes !== b.estimatedMinutes) {
            return a.estimatedMinutes - b.estimatedMinutes;
        }
        return a.stopCount - b.stopCount;
    });
}

export function getFavoriteStopIds(): string[] {
    try {
        const raw = localStorage.getItem(FAVORITE_STOPS_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((x): x is string => typeof x === 'string' && stopByIdMap.has(x));
    } catch {
        return [];
    }
}

export function saveFavoriteStopIds(ids: string[]): void {
    try {
        localStorage.setItem(FAVORITE_STOPS_KEY, JSON.stringify(ids));
    } catch {
        // localStorage dolu/kapalıysa sessizce geç
    }
}

function parseFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return null;
        const n = Number(trimmed);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

function parseDirection(value: unknown): KentkartDirection {
    return String(value ?? '0').trim() === '1' ? '1' : '0';
}

interface KentkartApiResponse {
    result?: {
        code?: number;
        message?: string;
    };
    [key: string]: unknown;
}

/**
 * Direct browser fetch to Kentkart.
 * IMPORTANT: Kentkart returns `Access-Control-Allow-Origin: *` alongside
 * `Access-Control-Allow-Credentials: true`, so `credentials: 'omit'` and
 * zero custom headers are mandatory to avoid CORS failures.
 */
export async function fetchKentkartJson<T extends KentkartApiResponse>(
    url: string,
    externalSignal?: AbortSignal
): Promise<T> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
        if (externalSignal.aborted) {
            window.clearTimeout(timer);
            throw new DOMException('Aborted', 'AbortError');
        }
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
        const res = await fetch(url, {
            method: 'GET',
            mode: 'cors',
            credentials: 'omit',
            signal: controller.signal,
        });
        if (!res.ok) {
            throw new Error(`Kentkart HTTP ${res.status}`);
        }
        const data = (await res.json()) as T;
        if (data?.result?.code !== 0) {
            throw new Error(data?.result?.message || 'Kentkart verisi alınamadı');
        }
        return data;
    } finally {
        window.clearTimeout(timer);
        if (externalSignal) {
            externalSignal.removeEventListener('abort', onExternalAbort);
        }
    }
}

export async function getStopArrivals(
    stopId: string,
    signal?: AbortSignal
): Promise<StopArrivalsResult> {
    const url =
        `${KENTKART_BASE}/api/bus/closest` +
        `?busStopId=${encodeURIComponent(stopId)}` +
        `&region=${CANAKKALE_REGION}&authType=${AUTH_TYPE}&lang=tr`;

    const data = await fetchKentkartJson<{
        result?: { code?: number; message?: string };
        stopInfo?: Record<string, unknown>;
        busList?: Array<Record<string, unknown>>;
        routeList?: Array<Record<string, unknown>>;
    }>(url, signal);

    const stopMeta = getStopById(stopId);
    const stopInfo = data.stopInfo || {};

    const approachingBuses: ApproachingBus[] = (data.busList || [])
        .map((raw): ApproachingBus | null => {
            const lat = parseFiniteNumber(raw.lat);
            const lng = parseFiniteNumber(raw.lng);
            const displayRouteCode = String(raw.displayRouteCode || '').trim();
            if (!displayRouteCode) return null;
            return {
                busId: String(raw.busId || `${displayRouteCode}-${raw.plate || ''}`),
                plate: String(raw.plate || raw.plateNumber || '').trim(),
                routeCode: String(raw.routeCode || '').trim(),
                displayRouteCode,
                displayName: String(raw.displayName || displayRouteCode).trim(),
                headSign: String(raw.headSign || raw.displayName || '').trim(),
                routeColor: normalizeBadgeColor(
                    typeof raw.routeColor === 'string' ? raw.routeColor : undefined,
                    getRouteColor(displayRouteCode)
                ),
                direction: parseDirection(raw.direction),
                timeDiffMinutes: parseFiniteNumber(raw.timeDiff),
                stopDiff: parseFiniteNumber(raw.stopDiff),
                lat: lat ?? stopMeta?.lat ?? 0,
                lng: lng ?? stopMeta?.lng ?? 0,
                bearing: parseFiniteNumber(raw.bearing),
                disabledPerson: String(raw.disabledPerson || '') === '1',
            };
        })
        .filter((b): b is ApproachingBus => b !== null)
        .sort((a, b) => {
            const tA = a.timeDiffMinutes ?? Number.POSITIVE_INFINITY;
            const tB = b.timeDiffMinutes ?? Number.POSITIVE_INFINITY;
            if (tA !== tB) return tA - tB;
            const sA = a.stopDiff ?? Number.POSITIVE_INFINITY;
            const sB = b.stopDiff ?? Number.POSITIVE_INFINITY;
            return sA - sB;
        });

    const scheduledRoutes: ScheduledStopRoute[] = (data.routeList || [])
        .map((raw): ScheduledStopRoute | null => {
            const displayRouteCode = String(raw.displayRouteCode || '').trim();
            if (!displayRouteCode) return null;
            return {
                routeCode: String(raw.routeCode || '').trim(),
                displayRouteCode,
                name: String(raw.name || displayRouteCode).trim(),
                headSign: String(raw.headSign || raw.name || '').trim(),
                routeColor: normalizeBadgeColor(
                    typeof raw.routeColor === 'string' ? raw.routeColor : undefined,
                    getRouteColor(displayRouteCode)
                ),
                direction: parseDirection(raw.direction),
                stopArrivalTime: String(raw.stopArrivalTime || '').trim(),
                nextTripArrivalTime: String(raw.nextTripArrivalTime || '').trim(),
            };
        })
        .filter((r): r is ScheduledStopRoute => r !== null);

    return {
        stopId,
        stopName: String(stopInfo.busStopName || stopMeta?.name || `Durak ${stopId}`).trim(),
        lat: parseFiniteNumber(stopInfo.lat) ?? stopMeta?.lat ?? 40.146601,
        lng: parseFiniteNumber(stopInfo.lng) ?? stopMeta?.lng ?? 26.408558,
        approachingBuses,
        scheduledRoutes,
        fetchedAt: Date.now(),
    };
}

interface CachedGeometryPayload {
    expiresAt: number;
    data: RouteGeometry;
}

function readGeometryCache(cacheKey: string): RouteGeometry | null {
    try {
        const raw = localStorage.getItem(cacheKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedGeometryPayload;
        if (!parsed?.expiresAt || Date.now() > parsed.expiresAt) {
            localStorage.removeItem(cacheKey);
            return null;
        }
        return parsed.data;
    } catch {
        return null;
    }
}

function writeGeometryCache(cacheKey: string, data: RouteGeometry): void {
    try {
        const payload: CachedGeometryPayload = {
            expiresAt: Date.now() + ROUTE_GEOM_TTL_MS,
            data,
        };
        localStorage.setItem(cacheKey, JSON.stringify(payload));
    } catch {
        // localStorage dolu/kapalıysa sessizce geç
    }
}

export async function getRouteGeometry(
    displayRouteCode: string,
    direction: KentkartDirection,
    signal?: AbortSignal
): Promise<RouteGeometry | null> {
    const cleanCode = displayRouteCode.trim();
    const cacheKey = `${ROUTE_GEOM_CACHE_PREFIX}${cleanCode}_${direction}`;
    const cached = readGeometryCache(cacheKey);
    if (cached) return cached;

    const url =
        `${KENTKART_BASE}/api/v2.0/route/info` +
        `?displayRouteCode=${encodeURIComponent(cleanCode)}` +
        `&direction=${direction}&resultType=101000&shapeId=&busStopId=` +
        `&region=${CANAKKALE_REGION}&authType=${AUTH_TYPE}&lang=tr`;

    const data = await fetchKentkartJson<{
        result?: { code?: number; message?: string };
        pathList?: Array<Record<string, unknown>>;
    }>(url, signal);

    const pathItem = data.pathList?.[0];
    if (!pathItem) return null;

    const rawPoints = Array.isArray(pathItem.pointList)
        ? (pathItem.pointList as Array<Record<string, unknown>>)
        : [];
    const points: [number, number][] = [];
    for (const p of rawPoints) {
        const lat = parseFiniteNumber(p.lat);
        const lng = parseFiniteNumber(p.lng);
        if (lat !== null && lng !== null) {
            points.push([lat, lng]);
        }
    }

    const rawStops = Array.isArray(pathItem.busStopList)
        ? (pathItem.busStopList as Array<Record<string, unknown>>)
        : [];
    const stops: RouteOrderedStop[] = [];
    for (let i = 0; i < rawStops.length; i++) {
        const s = rawStops[i];
        const id = String(s.stopId || '').trim();
        const name = String(s.stopName || '').trim();
        const lat = parseFiniteNumber(s.lat);
        const lng = parseFiniteNumber(s.lng);
        if (!id || !name || lat === null || lng === null) continue;
        stops.push({
            id,
            name,
            lat,
            lng,
            seq: parseFiniteNumber(s.seq) ?? i + 1,
            routes: String(s.routes || '')
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean),
            arrivalOffset: parseFiniteNumber(s.arrival_offset),
        });
    }

    const geometry: RouteGeometry = {
        displayRouteCode: cleanCode,
        direction,
        headSign: String(pathItem.headSign || '').trim(),
        points,
        stops,
    };

    if (geometry.points.length > 0 || geometry.stops.length > 0) {
        writeGeometryCache(cacheKey, geometry);
    }
    return geometry;
}

export async function getRouteLiveBuses(
    displayRouteCode: string,
    direction: KentkartDirection,
    signal?: AbortSignal
): Promise<LiveBusVehicle[]> {
    const cleanCode = displayRouteCode.trim();
    const url =
        `${KENTKART_BASE}/api/v2.0/route/info` +
        `?displayRouteCode=${encodeURIComponent(cleanCode)}` +
        `&direction=${direction}&resultType=010000&shapeId=&busStopId=` +
        `&region=${CANAKKALE_REGION}&authType=${AUTH_TYPE}&lang=tr`;

    const data = await fetchKentkartJson<{
        result?: { code?: number; message?: string };
        pathList?: Array<Record<string, unknown>>;
    }>(url, signal);

    const vehicles: LiveBusVehicle[] = [];
    const seen = new Set<string>();
    for (const pathItem of data.pathList || []) {
        const busList = Array.isArray(pathItem.busList)
            ? (pathItem.busList as Array<Record<string, unknown>>)
            : [];
        for (const raw of busList) {
            const lat = parseFiniteNumber(raw.lat);
            const lng = parseFiniteNumber(raw.lng);
            if (lat === null || lng === null) continue;
            const busId = String(raw.busId || raw.plateNumber || `${lat}-${lng}`);
            if (seen.has(busId)) continue;
            seen.add(busId);
            vehicles.push({
                busId,
                plateNumber: String(raw.plateNumber || raw.plate || '').trim(),
                lat,
                lng,
                bearing: parseFiniteNumber(raw.bearing),
                stopId: String(raw.stopId || '').trim(),
                busLabel: String(raw.busLabel || pathItem.headSign || cleanCode).trim(),
                disabledPerson: String(raw.disabledPerson || '') === '1',
                busCapacity: String(raw.busCapacity || '').trim(),
                busCapacityColor: String(raw.busCapacityColor || '').trim(),
                direction,
            });
        }
    }
    return vehicles;
}

export async function getRouteLiveBusesBothDirections(
    displayRouteCode: string,
    signal?: AbortSignal
): Promise<{ dir0: LiveBusVehicle[]; dir1: LiveBusVehicle[]; all: LiveBusVehicle[]; failedBoth: boolean }> {
    const [r0, r1] = await Promise.allSettled([
        getRouteLiveBuses(displayRouteCode, '0', signal),
        getRouteLiveBuses(displayRouteCode, '1', signal),
    ]);

    const failed0 = r0.status === 'rejected';
    const failed1 = r1.status === 'rejected';

    if (failed0 && failed1) {
        const err = r0.reason;
        if (err instanceof DOMException && err.name === 'AbortError') {
            throw err;
        }
        throw err instanceof Error ? err : new Error('Canlı araç verisi alınamadı');
    }

    const dir0 = r0.status === 'fulfilled' ? r0.value : [];
    const dir1 = r1.status === 'fulfilled' ? r1.value : [];

    const seen = new Set<string>();
    const all: LiveBusVehicle[] = [];
    for (const v of [...dir0, ...dir1]) {
        if (seen.has(v.busId)) continue;
        seen.add(v.busId);
        all.push(v);
    }

    return { dir0, dir1, all, failedBoth: false };
}
