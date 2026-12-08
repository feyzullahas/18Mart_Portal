const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://18-mart-portal-4orl.vercel.app';
const CAL_TYPES_CACHE_KEY = 'calendar_types_cache_v1';
const CAL_EVENTS_CACHE_PREFIX = 'calendar_events_cache_v2_';

export interface CalendarEvent {
    id?: number;
    start: string; // YYYY-MM-DD
    end: string;
    title: string;
    description?: string;
    type: string;
    category_label?: string;
    section?: string;
    start_formatted: string;
    end_formatted: string;
    days_left: number;
    is_past: boolean;
    is_active: boolean;
}

export interface CalendarInfo {
    id: string;
    name: string;
    academic_year?: string;
    events: CalendarEvent[];
    source_url?: string;
    pdf_url?: string | null;
}

export interface CalendarType {
    id: string;
    name: string;
    category?: string;
    has_sub?: boolean;
    pdf_url?: string | null;
}

export interface CalendarListResponse {
    academic_year?: string;
    calendars: CalendarType[];
    sub_calendars: { [key: string]: CalendarType[] };
    source?: string;
}

interface CreateMyCalendarEventPayload {
    date: string;
    title: string;
    description?: string;
}

interface UpdateMyCalendarEventPayload {
    date: string;
    title: string;
    description?: string;
}

const getEndOfToday = () => {
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    return midnight.getTime();
};

const readDailyCache = <T,>(key: string): T | null => {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { data: T; expiresAt: number };
        if (!parsed?.expiresAt || Date.now() > parsed.expiresAt) {
            localStorage.removeItem(key);
            return null;
        }
        return parsed.data;
    } catch {
        return null;
    }
};

const writeDailyCache = <T,>(key: string, data: T) => {
    try {
        localStorage.setItem(key, JSON.stringify({ data, expiresAt: getEndOfToday() }));
    } catch {
        // sessizce geç
    }
};

const getAuthHeaders = (): Record<string, string> => {
    const token = localStorage.getItem('token');

    const headers: Record<string, string> = {
        'Content-Type': 'application/json'
    };

    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }

    return headers;
};

export const calendarService = {
    async getTypes(): Promise<CalendarListResponse> {
        const cached = readDailyCache<CalendarListResponse>(CAL_TYPES_CACHE_KEY);
        if (cached && cached.calendars?.length > 0) return cached;

        const response = await fetch(`${API_BASE_URL}/calendar/list`);
        if (!response.ok) throw new Error('Takvim listesi alınamadı');
        const data = (await response.json()) as CalendarListResponse;
        if (data?.calendars?.length > 0) {
            writeDailyCache(CAL_TYPES_CACHE_KEY, data);
        }
        return data;
    },

    async getEvents(calendarId: string = 'general'): Promise<CalendarInfo> {
        const cacheKey = `${CAL_EVENTS_CACHE_PREFIX}${calendarId}`;
        const cached = readDailyCache<CalendarInfo>(cacheKey);
        if (cached && cached.events?.length > 0) return cached;

        const response = await fetch(`${API_BASE_URL}/calendar/?id=${encodeURIComponent(calendarId)}`);
        if (!response.ok) throw new Error('Takvim verileri alınamadı');
        const data = (await response.json()) as CalendarInfo;
        if (data?.events?.length > 0) {
            writeDailyCache(cacheKey, data);
        }
        return data;
    },

    async getMyEvents(): Promise<CalendarInfo> {
        const response = await fetch(`${API_BASE_URL}/calendar/my`, {
            headers: getAuthHeaders()
        });
        if (!response.ok) throw new Error('Benim takvimim verileri alınamadı');
        return response.json();
    },

    async createMyEvent(payload: CreateMyCalendarEventPayload): Promise<void> {
        const response = await fetch(`${API_BASE_URL}/calendar/my`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({ detail: 'Görev kaydedilemedi' }));
            throw new Error(err.detail || 'Görev kaydedilemedi');
        }
    },

    async updateMyEvent(eventId: number, payload: UpdateMyCalendarEventPayload): Promise<void> {
        const response = await fetch(`${API_BASE_URL}/calendar/my/${eventId}`, {
            method: 'PUT',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({ detail: 'Görev güncellenemedi' }));
            throw new Error(err.detail || 'Görev güncellenemedi');
        }
    },

    async deleteMyEvent(eventId: number): Promise<void> {
        const response = await fetch(`${API_BASE_URL}/calendar/my/${eventId}`, {
            method: 'DELETE',
            headers: getAuthHeaders()
        });

        if (!response.ok) {
            const err = await response.json().catch(() => ({ detail: 'Görev silinemedi' }));
            throw new Error(err.detail || 'Görev silinemedi');
        }
    }
};
