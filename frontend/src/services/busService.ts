import { shareRequest } from './shareRequest';

const PROD_API_BASE_URL = 'https://18-mart-portal-4orl.vercel.app';
const BUS_LINES_CACHE_KEY = 'bus_lines_cache_v1';
const BUS_DETAIL_CACHE_PREFIX = 'bus_line_detail_v1_';
const BUS_FAVORITES_KEY = 'bus_favorite_lines_v1';

const resolveApiBaseUrl = () => {
    const envApiUrl = import.meta.env.VITE_API_URL;
    if (envApiUrl) {
        return envApiUrl.replace(/\/$/, '');
    }

    if (import.meta.env.DEV) {
        return 'http://localhost:8000';
    }

    return PROD_API_BASE_URL;
};

export const API_BASE_URL = resolveApiBaseUrl();

export interface BusLineSummary {
    slug: string;
    code: string;
    name: string;
    color: string;
    is_campus: boolean;
    stops: string[];
    day_badges: string[];
    official_url: string;
}

export interface BusLinesResponse {
    lines: BusLineSummary[];
    stops_index: Array<{ stop: string; slugs: string[] }>;
    updated_at: string;
    source: string;
}

export interface BusDayType {
    code: string;
    label: string;
    weekdays: number[]; // ISO: 1=Pzt ... 7=Paz
}

export interface BusTrip {
    times: string[];
    no: string;
    note: string;
}

export interface BusScheduleTable {
    day_type: string;
    direction: 'gidis' | 'donus' | string;
    stops: string[];
    trips: BusTrip[];
}

export interface BusAnnouncement {
    title: string;
    date: string;
    summary: string;
    url: string;
}

export interface BusLineDetail {
    slug: string;
    code: string;
    name: string;
    color: string;
    day_types: BusDayType[];
    schedules: BusScheduleTable[];
    route_stops: {
        gidis: string[];
        donus: string[];
    };
    info?: string | null;
    announcements: BusAnnouncement[];
    official_url: string;
    updated_at: string;
}

type CachedPayload<T> = {
    data: T;
    expiresAt: number;
};

const getEndOfTodayTimestamp = () => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    return midnight.getTime();
};

const getCachedData = <T,>(key: string): T | null => {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CachedPayload<T>;
        if (!parsed?.expiresAt || Date.now() > parsed.expiresAt) {
            localStorage.removeItem(key);
            return null;
        }
        return parsed.data;
    } catch {
        return null;
    }
};

const setDailyCachedData = <T,>(key: string, data: T) => {
    try {
        const payload: CachedPayload<T> = {
            data,
            expiresAt: getEndOfTodayTimestamp(),
        };
        localStorage.setItem(key, JSON.stringify(payload));
    } catch {
        // localStorage dolu/kapalıysa sessizce geç
    }
};

const fetchLines = shareRequest(async (url): Promise<BusLinesResponse> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Otobüs hatları alınamadı');
    const data = (await response.json()) as BusLinesResponse;
    if (data?.lines?.length > 0) {
        setDailyCachedData(BUS_LINES_CACHE_KEY, data);
    }
    return data;
});

export const busService = {
    getCachedLines(): BusLinesResponse | null {
        return getCachedData<BusLinesResponse>(BUS_LINES_CACHE_KEY);
    },

    async getLines(forceRefresh = false): Promise<BusLinesResponse> {
        if (!forceRefresh) {
            const cached = this.getCachedLines();
            if (cached && cached.lines.length > 0) return cached;
        }
        const url = `${API_BASE_URL}/bus/lines${forceRefresh ? '?refresh=true' : ''}`;
        return fetchLines(url);
    },

    getCachedLineDetail(slug: string): BusLineDetail | null {
        return getCachedData<BusLineDetail>(`${BUS_DETAIL_CACHE_PREFIX}${slug}`);
    },

    async getLineDetail(slug: string, forceRefresh = false): Promise<BusLineDetail> {
        if (!forceRefresh) {
            const cached = this.getCachedLineDetail(slug);
            if (cached) return cached;
        }
        const url = `${API_BASE_URL}/bus/lines/${encodeURIComponent(slug)}${forceRefresh ? '?refresh=true' : ''}`;
        const response = await fetch(url);
        if (!response.ok) throw new Error('Hat sefer saatleri alınamadı');
        const data = (await response.json()) as BusLineDetail;
        setDailyCachedData(`${BUS_DETAIL_CACHE_PREFIX}${slug}`, data);
        return data;
    },

    getFavorites(): string[] {
        try {
            const raw = localStorage.getItem(BUS_FAVORITES_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
        } catch {
            return [];
        }
    },

    saveFavorites(slugs: string[]): void {
        try {
            localStorage.setItem(BUS_FAVORITES_KEY, JSON.stringify(slugs));
        } catch {
            // sessizce geç
        }
    },

    async prefetchDailySchedule(): Promise<void> {
        const cached = this.getCachedLines();
        if (cached && cached.lines.length > 0) return;
        try {
            await this.getLines();
        } catch {
            // Prefetch hataları kullanıcı akışını engellememeli.
        }
    },
};
