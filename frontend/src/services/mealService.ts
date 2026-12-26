import { shareRequest } from './shareRequest';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'https://18-mart-portal-4orl.vercel.app';

export interface MealItem {
    name: string;
    calories?: number | null;
}

export interface OsemDay {
    date: string;
    dateRaw: string;
    menu: MealItem[];
    total_calories?: number | string | null;
    isToday?: boolean;
}

export interface KykTakeawayOption {
    code: string;
    title: string;
    items: string[];
}

export interface KykDay {
    date: string;
    dateRaw?: string;
    breakfast: MealItem[];
    dinner: MealItem[];
    takeaway?: KykTakeawayOption[];
    total_calories_breakfast?: number | string | null;
    total_calories_dinner?: number | string | null;
    isToday?: boolean;
    isError?: boolean;
    errorMessage?: string;
}

const loadOsem = shareRequest(async (url): Promise<OsemDay[]> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('ÖSEM yemekleri alınamadı');
    return response.json();
});

const loadKyk = shareRequest(async (url): Promise<KykDay[]> => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('KYK yemekleri alınamadı');
    return response.json();
});

export const mealService = {
    getOsemMeals() {
        return loadOsem(`${API_BASE_URL}/meals/osem`);
    },

    async getKykMeals(year?: number, month?: number): Promise<KykDay[]> {
        const params = new URLSearchParams();
        if (year !== undefined) params.set('year', year.toString());
        if (month !== undefined) params.set('month', month.toString());
        const qs = params.toString();
        const url = `${API_BASE_URL}/meals/kyk${qs ? '?' + qs : ''}`;
        return loadKyk(url);
    }
};
