export type HomeCardId =
    | 'week'
    | 'menu'
    | 'liveBus'
    | 'notes'
    | 'quickLinks'
    | 'weather'
    | 'calendar';

export interface HomeCardDefinition {
    id: HomeCardId;
    title: string;
    description: string;
    defaultVisible: boolean;
}

export interface HomeLayoutConfig {
    order: HomeCardId[];
    hidden: HomeCardId[];
}

const HOME_LAYOUT_STORAGE_KEY = 'home_layout_v1';
const HOME_PINNED_STOP_KEY = 'home_pinned_stop_v1';

export const HOME_CARDS_REGISTRY: Record<HomeCardId, HomeCardDefinition> = {
    week: {
        id: 'week',
        title: 'Ders Programım',
        description: 'Haftalık ders takvimin ve günün dersleri',
        defaultVisible: true,
    },
    menu: {
        id: 'menu',
        title: 'Günün Menüsü',
        description: 'ÖSEM ve KYK günlük yemek listesi',
        defaultVisible: true,
    },
    liveBus: {
        id: 'liveBus',
        title: 'Canlı Durağım',
        description: 'Favori durağına yaklaşan otobüslerin canlı özeti',
        defaultVisible: true,
    },
    notes: {
        id: 'notes',
        title: 'Notlar',
        description: 'Kişisel hızlı notların ve hatırlatmaların',
        defaultVisible: true,
    },
    quickLinks: {
        id: 'quickLinks',
        title: 'Hızlı Erişim',
        description: 'Otobüs saatleri ve akademik takvim kısayolları',
        defaultVisible: true,
    },
    weather: {
        id: 'weather',
        title: 'Hava Durumu Kartı',
        description: 'Detaylı hava durumu kartını ana ekrana sabitler',
        defaultVisible: false,
    },
    calendar: {
        id: 'calendar',
        title: 'Yaklaşan Takvim',
        description: 'Akademik takvimdeki sıradaki önemli tarihler',
        defaultVisible: false,
    },
};

export const ALL_HOME_CARD_IDS: HomeCardId[] = [
    'week',
    'menu',
    'liveBus',
    'notes',
    'quickLinks',
    'weather',
    'calendar',
];

const DEFAULT_ORDER: HomeCardId[] = ['week', 'menu', 'liveBus', 'notes', 'quickLinks', 'weather', 'calendar'];
const DEFAULT_HIDDEN: HomeCardId[] = ['weather', 'calendar'];

export function getDefaultHomeLayout(): HomeLayoutConfig {
    return {
        order: [...DEFAULT_ORDER],
        hidden: [...DEFAULT_HIDDEN],
    };
}

function isHomeCardId(value: unknown): value is HomeCardId {
    return typeof value === 'string' && value in HOME_CARDS_REGISTRY;
}

export function loadHomeLayout(): HomeLayoutConfig {
    try {
        const raw = localStorage.getItem(HOME_LAYOUT_STORAGE_KEY);
        if (!raw) return getDefaultHomeLayout();
        const parsed = JSON.parse(raw) as Partial<HomeLayoutConfig>;
        if (!parsed || !Array.isArray(parsed.order) || !Array.isArray(parsed.hidden)) {
            return getDefaultHomeLayout();
        }

        const seenOrder = new Set<HomeCardId>();
        const order: HomeCardId[] = [];
        for (const id of parsed.order) {
            if (isHomeCardId(id) && !seenOrder.has(id)) {
                seenOrder.add(id);
                order.push(id);
            }
        }
        // Yeni eklenen kartları sona ekle
        for (const id of DEFAULT_ORDER) {
            if (!seenOrder.has(id)) {
                order.push(id);
            }
        }

        const seenHidden = new Set<HomeCardId>();
        const hidden: HomeCardId[] = [];
        for (const id of parsed.hidden) {
            if (isHomeCardId(id) && !seenHidden.has(id)) {
                seenHidden.add(id);
                hidden.push(id);
            }
        }
        // Yeni eklenen varsayılan-gizli kartları hidden listesine ekle (eğer kullanıcının eski kaydında yoksa)
        for (const id of DEFAULT_HIDDEN) {
            if (!parsed.order.includes(id) && !seenHidden.has(id)) {
                hidden.push(id);
            }
        }

        return { order, hidden };
    } catch {
        return getDefaultHomeLayout();
    }
}

export function saveHomeLayout(layout: HomeLayoutConfig): void {
    try {
        localStorage.setItem(HOME_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
    } catch {
        // localStorage dolu/kapalıysa sessizce geç
    }
}

export function resetHomeLayout(): HomeLayoutConfig {
    const def = getDefaultHomeLayout();
    saveHomeLayout(def);
    return def;
}

export function getHomePinnedStopId(): string | null {
    try {
        const val = localStorage.getItem(HOME_PINNED_STOP_KEY);
        return val && val.trim() ? val.trim() : null;
    } catch {
        return null;
    }
}

export function saveHomePinnedStopId(stopId: string): void {
    try {
        localStorage.setItem(HOME_PINNED_STOP_KEY, stopId);
    } catch {
        // sessizce geç
    }
}
