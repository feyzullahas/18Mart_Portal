import { useState, useEffect, useCallback } from 'react';
import '../styles/Meals.css';
import { mealService, type KykDay, type MealItem, type OsemDay } from '../services/mealService';
import { DishRow } from './DishRow';
import { GlassSkeleton } from './GlassSkeleton';

const OSEM_LAST_GOOD_KEY = 'meals_osem_last_good_v2';
const OSEM_SOURCE_URL = 'https://yemek.comu.edu.tr/';

const TR_MONTHS: Record<string, number> = {
    ocak: 0,
    subat: 1,
    mart: 2,
    nisan: 3,
    mayis: 4,
    haziran: 5,
    temmuz: 6,
    agustos: 7,
    eylul: 8,
    ekim: 9,
    kasim: 10,
    aralik: 11,
};

const isOsemClosedDay = (day: OsemDay): boolean =>
    day.menu.length === 1 && day.menu[0]?.name === 'ÖSEM kapalı';

const parseMealDate = (dateRaw?: string, fallbackText?: string): Date | null => {
    if (dateRaw) {
        const [y, m, d] = dateRaw.split('-').map((p) => Number(p));
        if (y && m && d) return new Date(y, m - 1, d);
    }
    if (!fallbackText) return null;
    const parts = fallbackText.trim().split(' ');
    if (parts.length < 3) return null;
    const day = Number(parts[0]);
    const monthKey = parts[1]
        .toLowerCase()
        .replace(/ş/g, 's')
        .replace(/ı/g, 'i')
        .replace(/ğ/g, 'g')
        .replace(/ü/g, 'u')
        .replace(/ö/g, 'o')
        .replace(/ç/g, 'c');
    const parsedMonth = TR_MONTHS[monthKey];
    const parsedYear = Number(parts[2]);
    if (!day || parsedMonth === undefined || !parsedYear) return null;
    return new Date(parsedYear, parsedMonth, day);
};

const getOsemMonthPrefix = (day: OsemDay): string | null => {
    const rawMatch = day.dateRaw?.match(/^(\d{4}-\d{2})/);
    if (rawMatch) return rawMatch[1];
    const dt = parseMealDate(undefined, day.date);
    if (!dt) return null;
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
};

const filterOsemDisplayDays = (days: OsemDay[], targetYear: number, targetMonth: number): OsemDay[] => {
    const openDays = days.filter((day) => !isOsemClosedDay(day));
    if (openDays.length === 0) return [];

    const currentPrefix = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
    const currentMonthDays = openDays.filter((day) => getOsemMonthPrefix(day) === currentPrefix);
    if (currentMonthDays.length > 0) return currentMonthDays;

    const latestPrefix = openDays.reduce<string>((max, day) => {
        const prefix = getOsemMonthPrefix(day);
        return prefix && prefix > max ? prefix : max;
    }, '');
    if (!latestPrefix) return openDays;
    return openDays.filter((day) => getOsemMonthPrefix(day) === latestPrefix);
};

const hasCompleteItemCalories = (items: MealItem[]): boolean =>
    items.length > 0 && items.every((m) => m.calories != null && m.calories > 0);

const formatTotalCalories = (value?: number | string | null): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') {
        return value > 0 ? `${value} kcal` : null;
    }
    const trimmed = value.trim();
    if (!trimmed || trimmed === '0') return null;
    return /kcal$/i.test(trimmed) ? trimmed : `${trimmed} kcal`;
};

export const Meals = ({ isOpen: propIsOpen, onToggle, initialTab = 'osem' }: { initialTab?: 'osem' | 'kyk'; isOpen?: boolean; onToggle?: () => void } = {}) => {
    const [activeTab, setActiveTab] = useState<'osem' | 'kyk'>(initialTab);
    const [kykData, setKykData] = useState<KykDay[]>([]);
    const [osemData, setOsemData] = useState<OsemDay[]>([]);
    const [selectedOsemIndex, setSelectedOsemIndex] = useState(0);
    const [selectedKykIndex, setSelectedKykIndex] = useState(0);
    const [loadingOsem, setLoadingOsem] = useState(true);
    const [loadingKyk, setLoadingKyk] = useState(true);
    const [osemError, setOsemError] = useState<string | null>(null);
    const [kykError, setKykError] = useState<string | null>(null);
    const [localOpen, setLocalOpen] = useState(false);
    const isOpen = propIsOpen !== undefined ? propIsOpen : localOpen;
    const handleToggle = onToggle ?? (() => setLocalOpen(prev => !prev));

    const [now, setNow] = useState(() => new Date());
    const dayKey = now.toDateString();
    useEffect(() => {
        const checkDay = () => {
            const current = new Date();
            if (current.toDateString() !== dayKey) setNow(current);
        };
        const timer = window.setInterval(checkDay, 60000);
        document.addEventListener('visibilitychange', checkDay);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', checkDay);
        };
    }, [dayKey]);
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const OSEM_CACHE_KEY = `meals_osem_cache_v4_${year}_${month}`;
    const KYK_CACHE_KEY = `meals_kyk_cache_v4_${year}_${month}`;

    const getCachedData = <T,>(key: string): T | null => {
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

    const setCachedData = <T,>(key: string, data: T) => {
        try {
            const midnight = new Date();
            midnight.setHours(24, 0, 0, 0);
            const payload = {
                data,
                expiresAt: midnight.getTime(),
            };
            localStorage.setItem(key, JSON.stringify(payload));
        } catch {
            // localStorage erişilemiyorsa sessizce devam et
        }
    };

    const getPersistentCache = <T,>(key: string): T | null => {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as { data: T };
            return parsed?.data ?? null;
        } catch {
            return null;
        }
    };

    const setPersistentCache = <T,>(key: string, data: T) => {
        try {
            localStorage.setItem(key, JSON.stringify({ data, savedAt: Date.now() }));
        } catch {
            // localStorage erişilemiyorsa sessizce devam et
        }
    };

    const parseDate = parseMealDate;

    const getTargetDate = () => {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return today;
    };

    const pickDefaultIndex = <T extends { dateRaw?: string; date: string; isToday?: boolean }>(days: T[]) => {
        if (days.length === 0) return 0;
        const target = getTargetDate();
        const todayIdx = days.findIndex((d) => {
            const dt = parseDate(d.dateRaw, d.date);
            return dt?.getTime() === target.getTime();
        });
        if (todayIdx >= 0) return todayIdx;

        let nextIdx = -1;
        let nextDate: Date | null = null;
        for (let i = 0; i < days.length; i += 1) {
            const dt = parseDate(days[i].dateRaw, days[i].date);
            if (!dt || dt < target) continue;
            if (!nextDate || dt < nextDate) {
                nextDate = dt;
                nextIdx = i;
            }
        }
        if (nextIdx >= 0) return nextIdx;

        let prevIdx = -1;
        let prevDate: Date | null = null;
        for (let i = 0; i < days.length; i += 1) {
            const dt = parseDate(days[i].dateRaw, days[i].date);
            if (!dt) continue;
            if (!prevDate || dt > prevDate) {
                prevDate = dt;
                prevIdx = i;
            }
        }
        return prevIdx >= 0 ? prevIdx : 0;
    };

    const setDefaultOsemIndex = (osem: OsemDay[]) => {
        setSelectedOsemIndex(pickDefaultIndex(osem));
    };

    const setDefaultKykIndex = (kyk: KykDay[]) => {
        setSelectedKykIndex(pickDefaultIndex(kyk));
    };

    const fetchOsemData = useCallback(async () => {
        return mealService.getOsemMeals();
    }, []);

    const fetchKykData = useCallback(async () => {
        return mealService.getKykMeals(year, month);
    }, [year, month]);

    const refreshOsem = useCallback(async (fallbackData: OsemDay[] | null = null) => {
        if (!fallbackData || fallbackData.length === 0) {
            setLoadingOsem(true);
        }
        setOsemError(null);
        try {
            const osem = await fetchOsemData();
            const filtered = filterOsemDisplayDays(osem, year, month);
            if (filtered.length > 0) {
                setOsemData(filtered);
                setSelectedOsemIndex(pickDefaultIndex(filtered));
                setCachedData(OSEM_CACHE_KEY, filtered);
                setPersistentCache(OSEM_LAST_GOOD_KEY, filtered);
            } else if (fallbackData && fallbackData.length > 0) {
                // Boş yanıtta mevcut önbelleği asla silme
                setOsemData(fallbackData);
                setSelectedOsemIndex(pickDefaultIndex(fallbackData));
            } else {
                setOsemData([]);
                setSelectedOsemIndex(0);
            }
        } catch (err) {
            console.error(err);
            if (!fallbackData || fallbackData.length === 0) {
                setOsemError('ÖSEM verisi çekilemedi');
            }
        } finally {
            setLoadingOsem(false);
        }
    }, [fetchOsemData, OSEM_CACHE_KEY, year, month]);

    const retryOsem = useCallback(() => {
        const cached =
            getCachedData<OsemDay[]>(OSEM_CACHE_KEY) ||
            getPersistentCache<OsemDay[]>(OSEM_LAST_GOOD_KEY);
        const fallback = osemData.length > 0 ? osemData : cached;
        void refreshOsem(fallback && fallback.length > 0 ? fallback : null);
    }, [refreshOsem, osemData, OSEM_CACHE_KEY]);

    useEffect(() => {
        // 1) Varsa cache'i anında göster (günlük yoksa son başarılı ÖSEM önbelleğini kullan)
        const dailyOsem = getCachedData<OsemDay[]>(OSEM_CACHE_KEY);
        const lastGoodOsem = getPersistentCache<OsemDay[]>(OSEM_LAST_GOOD_KEY);
        const rawOsemFallback = (dailyOsem && dailyOsem.length > 0) ? dailyOsem : lastGoodOsem;
        const cachedOsem = rawOsemFallback ? filterOsemDisplayDays(rawOsemFallback, year, month) : null;

        if (cachedOsem && cachedOsem.length > 0) {
            setOsemData(cachedOsem);
            setDefaultOsemIndex(cachedOsem);
            setLoadingOsem(false);
        }

        const cachedKyk = getCachedData<KykDay[]>(KYK_CACHE_KEY);
        if (cachedKyk && cachedKyk.length > 0) {
            setKykData(cachedKyk);
            setDefaultKykIndex(cachedKyk);
            setLoadingKyk(false);
        }

        const refreshKyk = async () => {
            if (!cachedKyk) setLoadingKyk(true);
            setKykError(null);
            try {
                const kyk = await fetchKykData();
                if (kyk.length > 0) {
                    setKykData(kyk);
                    setDefaultKykIndex(kyk);
                    setCachedData(KYK_CACHE_KEY, kyk);
                } else if (cachedKyk && cachedKyk.length > 0) {
                    setKykData(cachedKyk);
                    setDefaultKykIndex(cachedKyk);
                } else {
                    setKykData([]);
                }
            } catch (err) {
                console.error(err);
                if (!cachedKyk) setKykError('KYK verisi çekilemedi');
            } finally {
                setLoadingKyk(false);
            }
        };

        void Promise.all([refreshOsem(cachedOsem), refreshKyk()]);
    }, [refreshOsem, fetchKykData, OSEM_CACHE_KEY, KYK_CACHE_KEY, dayKey]);

    const currentOsemDay = osemData[selectedOsemIndex];
    const currentKykDay = kykData[selectedKykIndex];

    const todayLocal = new Date();
    const todayIso = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;
    const latestOsemDate = osemData.reduce(
        (max, d) => (d.dateRaw && d.dateRaw > max ? d.dateRaw : max),
        ''
    );
    const isOsemOutdated =
        osemData.length > 0 &&
        Boolean(latestOsemDate) &&
        latestOsemDate < todayIso;

    const osemTotalCal = formatTotalCalories(currentOsemDay?.total_calories);
    const kykBreakfastTotalCal = formatTotalCalories(currentKykDay?.total_calories_breakfast);
    const kykDinnerTotalCal = formatTotalCalories(currentKykDay?.total_calories_dinner);

    const showOsemItemCals = currentOsemDay ? hasCompleteItemCalories(currentOsemDay.menu) : false;
    const showKykBreakfastItemCals = currentKykDay ? hasCompleteItemCalories(currentKykDay.breakfast) : false;
    const showKykDinnerItemCals = currentKykDay ? hasCompleteItemCalories(currentKykDay.dinner) : false;

    // ÖSEM navigasyon
    const canGoPrevOsem = selectedOsemIndex > 0;
    const canGoNextOsem = selectedOsemIndex < osemData.length - 1;
    const goToPrevOsem = () => {
        setSelectedOsemIndex((prev) => (prev > 0 ? prev - 1 : prev));
    };
    const goToNextOsem = () => {
        setSelectedOsemIndex((prev) => (prev < osemData.length - 1 ? prev + 1 : prev));
    };

    // KYK gün navigasyon
    const goToPrevKyk = () => {
        setSelectedKykIndex(selectedKykIndex > 0 ? selectedKykIndex - 1 : kykData.length - 1);
    };
    const goToNextKyk = () => {
        setSelectedKykIndex(selectedKykIndex < kykData.length - 1 ? selectedKykIndex + 1 : 0);
    };

    return (
        <div className="meals-card">
            <div className="card-header" onClick={handleToggle}>
                <h2>🍴 Günün Yemek Menüsü</h2>
                <span className={`toggle-icon ${isOpen ? 'open' : ''}`}>▼</span>
            </div>

            <div className={`card-content ${isOpen ? 'open' : ''}`}>
                {/* Tab Seçici */}
                <div className="tab-container">
                    <button
                        className={activeTab === 'osem' ? 'active' : ''}
                        onClick={() => setActiveTab('osem')}
                    >
                        ÖSEM (Üniversite)
                    </button>
                    <button
                        className={activeTab === 'kyk' ? 'active' : ''}
                        onClick={() => setActiveTab('kyk')}
                    >
                        KYK (Yurt)
                    </button>
                </div>

                {/* İçerik */}
                {activeTab === 'osem' && loadingOsem && !currentOsemDay ? (
                    <GlassSkeleton variant="meals" />
                ) : activeTab === 'kyk' && loadingKyk && !currentKykDay ? (
                    <GlassSkeleton variant="meals" />
                ) : activeTab === 'osem' && osemError && !currentOsemDay ? (
                    <div className="osem-empty-state">
                        <p>{osemError}</p>
                        <div className="osem-empty-actions">
                            <button type="button" className="osem-retry-btn" onClick={retryOsem}>
                                Tekrar Dene
                            </button>
                            <a
                                href={OSEM_SOURCE_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="osem-source-link"
                            >
                                ÇOMÜ Yemek Listesi ↗
                            </a>
                        </div>
                    </div>
                ) : activeTab === 'kyk' && kykData.length === 1 && kykData[0].isError ? (
                    <div className="error-message" style={{ padding: '20px' }}>
                        {kykData[0].errorMessage}
                    </div>
                ) : activeTab === 'kyk' && kykError && !currentKykDay ? (
                    <div className="error-message">
                        {kykError}
                    </div>
                ) : activeTab === 'osem' && currentOsemDay ? (
                    <div className="osem-section">
                        {/* Gün Seçici */}
                        <div className="day-navigator">
                            {canGoPrevOsem ? (
                                <button type="button" className="nav-btn" onClick={goToPrevOsem} aria-label="Önceki gün">◀</button>
                            ) : (
                                <span className="nav-btn-spacer" aria-hidden="true" />
                            )}
                            <div className="day-info">
                                <span className="day-date">{currentOsemDay.date}</span>
                                {currentOsemDay.isToday && <span className="today-badge">Bugün</span>}
                            </div>
                            {canGoNextOsem ? (
                                <button type="button" className="nav-btn" onClick={goToNextOsem} aria-label="Sonraki gün">▶</button>
                            ) : (
                                <span className="nav-btn-spacer" aria-hidden="true" />
                            )}
                        </div>

                        {isOsemOutdated && (
                            <div className="osem-stale-note">
                                <span>Güncel menüye ulaşılamıyor. Son kayıtlı menü gösteriliyor.</span>
                                <a
                                    href={OSEM_SOURCE_URL}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="osem-source-link"
                                >
                                    ÇOMÜ Yemek Listesi ↗
                                </a>
                            </div>
                        )}

                        {/* Menü */}
                        <div className="meal-column single">
                            <h3>Öğle Yemeği</h3>
                            <div className="meal-items">
                                {currentOsemDay.menu.map((m, i) => (
                                    <DishRow
                                        key={`${currentOsemDay.date}-${i}-${m.name}`}
                                        meal={m}
                                        showCalories={showOsemItemCals}
                                    />
                                ))}
                            </div>
                            {osemTotalCal && (
                                <div className="total-cal">Toplam: {osemTotalCal}</div>
                            )}
                            <div className="meal-note">Açık saatler: 11:30-14:00 ve 16:00-18:30</div>
                            <a
                                href="https://yukle.al/"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="osem-balance-btn"
                            >
                                Bakiye Yükle
                            </a>
                        </div>
                    </div>
                ) : activeTab === 'kyk' && currentKykDay ? (
                    <div className="kyk-section">
                        {/* Gün Seçici */}
                        <div className="day-navigator">
                            <button className="nav-btn" onClick={goToPrevKyk}>◀</button>
                            <div className="day-info">
                                <span className="day-date">{currentKykDay.date}</span>
                                {currentKykDay.isToday && <span className="today-badge">Bugün</span>}
                            </div>
                            <button className="nav-btn" onClick={goToNextKyk}>▶</button>
                        </div>

                        {/* Kahvaltı */}
                        <div className="kyk-meal-section">
                            <div className="meal-column">
                                <h3>Kahvaltı</h3>
                                {currentKykDay.breakfast.length > 0 ? (
                                    <div className="meal-items">
                                        {currentKykDay.breakfast.map((m, i) => (
                                            <div key={i} className="meal-row">
                                                <span className="meal-name">{m.name}</span>
                                                {showKykBreakfastItemCals && m.calories != null && m.calories > 0 && (
                                                    <span className="cal">{m.calories} kcal</span>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="meal-note">Kahvaltı menüsü bulunamadı</div>
                                )}
                                {kykBreakfastTotalCal && (
                                    <div className="total-cal">Toplam: {kykBreakfastTotalCal}</div>
                                )}
                            </div>
                        </div>

                        {/* Akşam Yemeği */}
                        <div className="kyk-meal-section">
                            <div className="meal-column">
                                <h3>Akşam Yemeği</h3>
                                {currentKykDay.dinner.length > 0 ? (
                                    <div className="meal-items">
                                        {currentKykDay.dinner.map((m, i) => (
                                            <DishRow
                                                key={`${currentKykDay.date}-${i}-${m.name}`}
                                                meal={m}
                                                showCalories={showKykDinnerItemCals}
                                            />
                                        ))}
                                    </div>
                                ) : (
                                    <div className="meal-note">Akşam yemeği menüsü bulunamadı</div>
                                )}
                                {kykDinnerTotalCal && (
                                    <div className="total-cal">Toplam: {kykDinnerTotalCal}</div>
                                )}
                            </div>
                        </div>

                        {/* Al Götür Menüsü */}
                        <div className="kyk-meal-section kyk-takeaway-section">
                            <div className="meal-column takeaway-column">
                                <div className="takeaway-header">
                                    <h3>Al Götür Menüsü</h3>
                                    {currentKykDay.takeaway && currentKykDay.takeaway.length > 0 && (
                                        <span className="takeaway-count-badge">
                                            {currentKykDay.takeaway.length} Seçenek
                                        </span>
                                    )}
                                </div>
                                {currentKykDay.takeaway && currentKykDay.takeaway.length > 0 ? (
                                    <div className="takeaway-options-grid">
                                        {currentKykDay.takeaway.map((option, optIdx) => (
                                            <div key={`${option.code}-${optIdx}`} className="takeaway-option-card">
                                                <div className="takeaway-option-header">
                                                    <span className="takeaway-code-badge">{option.code}</span>
                                                    <span className="takeaway-option-title">{option.title}</span>
                                                </div>
                                                <ul className="takeaway-option-items">
                                                    {option.items.map((item, itemIdx) => (
                                                        <li
                                                            key={itemIdx}
                                                            className={`takeaway-item-row ${itemIdx === 0 ? 'primary' : ''}`}
                                                        >
                                                            {item}
                                                        </li>
                                                    ))}
                                                </ul>
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="meal-note">Bu gün için Al Götür menüsü henüz eklenmedi</div>
                                )}
                            </div>
                        </div>
                    </div>
                ) : activeTab === 'osem' ? (
                    <div className="osem-empty-state">
                        <p>Güncel ÖSEM yemek menüsü şu an alınamıyor.</p>
                        <div className="osem-empty-actions">
                            <button type="button" className="osem-retry-btn" onClick={retryOsem}>
                                Tekrar Dene
                            </button>
                            <a
                                href={OSEM_SOURCE_URL}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="osem-source-link"
                            >
                                ÇOMÜ Yemek Listesi ↗
                            </a>
                        </div>
                    </div>
                ) : (
                    <div className="error-message">Bu ayın Çanakkale KYK menüsüne şu anda ulaşılamıyor.</div>
                )}
            </div>
        </div>
    );
};
