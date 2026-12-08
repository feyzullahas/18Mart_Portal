import { useState, useEffect, useCallback } from 'react';
import '../styles/Meals.css';
import { mealService, type KykDay, type OsemDay } from '../services/mealService';

const formatTotalCalories = (value?: number | string | null): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') {
        return value > 0 ? `${value} kcal` : null;
    }
    const trimmed = value.trim();
    if (!trimmed || trimmed === '0') return null;
    return /kcal$/i.test(trimmed) ? trimmed : `${trimmed} kcal`;
};

export const Meals = ({ isOpen: propIsOpen, onToggle }: { isOpen?: boolean; onToggle?: () => void } = {}) => {
    const [activeTab, setActiveTab] = useState<'osem' | 'kyk'>('osem');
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

    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth() + 1;
    const OSEM_CACHE_KEY = `meals_osem_cache_v3_${year}_${month}`;
    const KYK_CACHE_KEY = `meals_kyk_cache_v2_${year}_${month}`;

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

    const isOsemClosedDay = (day: OsemDay) => {
        return day.menu.length === 1 && day.menu[0]?.name === 'ÖSEM kapalı';
    };

    const parseDate = (dateRaw?: string, fallbackText?: string): Date | null => {
        if (dateRaw) {
            const [y, m, d] = dateRaw.split('-').map((p) => Number(p));
            if (y && m && d) return new Date(y, m - 1, d);
        }
        if (!fallbackText) return null;
        const months: Record<string, number> = {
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
        const parsedMonth = months[monthKey];
        const parsedYear = Number(parts[2]);
        if (!day || parsedMonth === undefined || !parsedYear) return null;
        return new Date(parsedYear, parsedMonth, day);
    };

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

    useEffect(() => {
        // 1) Varsa cache'i anında göster
        const cachedOsem = getCachedData<OsemDay[]>(OSEM_CACHE_KEY);
        if (cachedOsem && cachedOsem.length > 0) {
            const filtered = cachedOsem.filter((day) => !isOsemClosedDay(day));
            setOsemData(filtered);
            setDefaultOsemIndex(filtered);
            setLoadingOsem(false);
        }

        const cachedKyk = getCachedData<KykDay[]>(KYK_CACHE_KEY);
        if (cachedKyk && cachedKyk.length > 0) {
            setKykData(cachedKyk);
            setDefaultKykIndex(cachedKyk);
            setLoadingKyk(false);
        }

        // 2) Arka planda güncel veriyi çek (stale-while-revalidate)
        const refreshOsem = async () => {
            if (!cachedOsem) setLoadingOsem(true);
            setOsemError(null);
            try {
                const osem = await fetchOsemData();
                const filtered = osem.filter((day) => !isOsemClosedDay(day));
                setOsemData(filtered);
                setDefaultOsemIndex(filtered);
                if (filtered.length > 0) {
                    setCachedData(OSEM_CACHE_KEY, filtered);
                } else {
                    localStorage.removeItem(OSEM_CACHE_KEY);
                }
            } catch (err) {
                console.error(err);
                if (!cachedOsem) setOsemError('ÖSEM verisi çekilemedi');
            } finally {
                setLoadingOsem(false);
            }
        };

        const refreshKyk = async () => {
            if (!cachedKyk) setLoadingKyk(true);
            setKykError(null);
            try {
                const kyk = await fetchKykData();
                setKykData(kyk);
                setDefaultKykIndex(kyk);
                if (kyk.length > 0) {
                    setCachedData(KYK_CACHE_KEY, kyk);
                } else {
                    localStorage.removeItem(KYK_CACHE_KEY);
                }
            } catch (err) {
                console.error(err);
                if (!cachedKyk) setKykError('KYK verisi çekilemedi');
            } finally {
                setLoadingKyk(false);
            }
        };

        void Promise.all([refreshOsem(), refreshKyk()]);
    }, [fetchOsemData, fetchKykData, OSEM_CACHE_KEY, KYK_CACHE_KEY]);

    const currentOsemDay = osemData[selectedOsemIndex];
    const currentKykDay = kykData[selectedKykIndex];

    const osemTotalCal = formatTotalCalories(currentOsemDay?.total_calories);
    const kykBreakfastTotalCal = formatTotalCalories(currentKykDay?.total_calories_breakfast);
    const kykDinnerTotalCal = formatTotalCalories(currentKykDay?.total_calories_dinner);

    // ÖSEM navigasyon
    const goToPrevOsem = () => {
        setSelectedOsemIndex(selectedOsemIndex > 0 ? selectedOsemIndex - 1 : osemData.length - 1);
    };
    const goToNextOsem = () => {
        setSelectedOsemIndex(selectedOsemIndex < osemData.length - 1 ? selectedOsemIndex + 1 : 0);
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
                    <div className="loading-indicator">
                        <div className="loading-spinner"></div>
                    </div>
                ) : activeTab === 'kyk' && loadingKyk && !currentKykDay ? (
                    <div className="loading-indicator">
                        <div className="loading-spinner"></div>
                    </div>
                ) : activeTab === 'osem' && osemError && !currentOsemDay ? (
                    <div className="error-message">{osemError}</div>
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
                            <button className="nav-btn" onClick={goToPrevOsem}>◀</button>
                            <div className="day-info">
                                <span className="day-date">{currentOsemDay.date}</span>
                                {currentOsemDay.isToday && <span className="today-badge">Bugün</span>}
                            </div>
                            <button className="nav-btn" onClick={goToNextOsem}>▶</button>
                        </div>

                        {/* Menü */}
                        <div className="meal-column single">
                            <h3>Öğle Yemeği</h3>
                            <div className="meal-items">
                                {currentOsemDay.menu.map((m, i) => (
                                    <div key={i} className="meal-row">
                                        <span className="meal-name">{m.name}</span>
                                        {m.calories != null && m.calories > 0 && (
                                            <span className="cal">{m.calories} kcal</span>
                                        )}
                                    </div>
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
                                                {m.calories != null && m.calories > 0 && (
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
                                            <div key={i} className="meal-row">
                                                <span className="meal-name">{m.name}</span>
                                                {m.calories != null && m.calories > 0 && (
                                                    <span className="cal">{m.calories} kcal</span>
                                                )}
                                            </div>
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
                    </div>
                ) : activeTab === 'osem' ? (
                    <div className="error-message">Güncel ÖSEM yemek menüsü bulunamadı</div>
                ) : (
                    <div className="error-message">Bu ay için Çanakkale KYK yemek menüsü henüz yayınlanmadı</div>
                )}
            </div>
        </div>
    );
};
