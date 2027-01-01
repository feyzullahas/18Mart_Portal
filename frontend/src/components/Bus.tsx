import { useState, useEffect, useMemo } from 'react';
import { FiChevronLeft, FiChevronRight, FiRepeat } from 'react-icons/fi';
import {
    busService,
    type BusDayType,
    type BusLineDetail,
    type BusLineSummary,
} from '../services/busService';
import {
    getBadgeTextColor,
    getRouteLiveBusesBothDirections,
    resolveKentkartRouteCode,
} from '../services/kentkartService';
import { BusLiveStops } from './BusLiveStops';
import { BusLineLiveSection } from './BusLineLiveSection';
import { BusRouteFinder } from './BusRouteFinder';
import { GlassSkeleton } from './GlassSkeleton';
import '../styles/Bus.css';

type FilterTab = 'campus' | 'all' | 'favorites';
type MainMode = 'lines' | 'stops' | 'route';
type DetailTab = 'schedule' | 'live';

const getTodayIsoWeekday = (date: Date): number => {
    const jsDay = date.getDay(); // 0=Paz, 1=Pzt ... 6=Cmt
    return jsDay === 0 ? 7 : jsDay;
};

const findTodayMatchingDayTypeCode = (dayTypes: BusDayType[], now: Date): string => {
    if (dayTypes.length === 0) return '';
    const todayIso = getTodayIsoWeekday(now);
    const matches = dayTypes.filter((dt) => dt.weekdays.includes(todayIso));
    if (matches.length > 0) {
        // Daha spesifik kuralı tercih et (ör. Cuma için [5], hafta içi [1..5] yerine)
        matches.sort((a, b) => a.weekdays.length - b.weekdays.length);
        return matches[0].code;
    }
    return '';
};

const pickDefaultDayTypeCode = (dayTypes: BusDayType[], now: Date): string => {
    return findTodayMatchingDayTypeCode(dayTypes, now) || dayTypes[0]?.code || '';
};

const parseTimeToMinutes = (timeStr: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
};

const formatRemaining = (diffMinutes: number): string => {
    if (diffMinutes <= 1) return 'Şimdi kalkıyor';
    if (diffMinutes < 60) return `${diffMinutes} dk sonra`;
    const hours = Math.floor(diffMinutes / 60);
    const mins = diffMinutes % 60;
    return mins > 0 ? `${hours} sa ${mins} dk sonra` : `${hours} saat sonra`;
};

const formatDirectionTitle = (stops: string[], direction: string): string => {
    if (stops.length >= 2) {
        const first = stops[0].replace(/\s*(Kalkış|Varış)$/i, '');
        const last = stops[stops.length - 1].replace(/\s*(Kalkış|Varış)$/i, '');
        return `${first} – ${last}`;
    }
    return direction === 'donus' ? 'Dönüş' : 'Gidiş';
};

export const Bus = ({
    isOpen: propIsOpen,
    onToggle,
    initialMode,
    initialStopId,
    navigationToken,
}: {
    isOpen?: boolean;
    onToggle?: () => void;
    initialMode?: MainMode;
    initialStopId?: string | null;
    navigationToken?: number;
} = {}) => {
    const [lines, setLines] = useState<BusLineSummary[]>([]);
    const [loadingLines, setLoadingLines] = useState(true);
    const [linesError, setLinesError] = useState<string | null>(null);

    const [mainMode, setMainMode] = useState<MainMode>(initialMode ?? 'lines');
    const [selectedStopId, setSelectedStopId] = useState<string | null>(initialStopId ?? null);
    const [detailTab, setDetailTab] = useState<DetailTab>('schedule');
    const [liveBusCount, setLiveBusCount] = useState<number | null>(null);

    useEffect(() => {
        if (navigationToken === undefined) return;
        setSelectedSlug(null);
        if (initialMode) {
            setMainMode(initialMode);
        }
        setSelectedStopId(initialStopId ?? null);
    }, [navigationToken, initialMode, initialStopId]);

    const [filterTab, setFilterTab] = useState<FilterTab>('campus');
    const [favorites, setFavorites] = useState<string[]>(() => busService.getFavorites());

    const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
    const [detail, setDetail] = useState<BusLineDetail | null>(null);
    const [loadingDetail, setLoadingDetail] = useState(false);
    const [detailError, setDetailError] = useState<string | null>(null);

    const [selectedDayType, setSelectedDayType] = useState<string>('');
    const [selectedDirection, setSelectedDirection] = useState<string>('gidis');
    const [selectedStopIndex, setSelectedStopIndex] = useState<number>(0);
    const [showFullTable, setShowFullTable] = useState(false);
    const [showStops, setShowStops] = useState(false);
    const [showAnnouncements, setShowAnnouncements] = useState(false);

    const [now, setNow] = useState<Date>(() => new Date());
    const [localOpen, setLocalOpen] = useState(false);
    const isOpen = propIsOpen !== undefined ? propIsOpen : localOpen;
    const handleToggle = onToggle ?? (() => setLocalOpen((prev) => !prev));

    // Geri sayımı her 30 saniyede bir client tarafında güncelle (0 sunucu isteği)
    useEffect(() => {
        if (!isOpen) return;
        setNow(new Date());
        const timer = window.setInterval(() => setNow(new Date()), 30000);
        return () => window.clearInterval(timer);
    }, [isOpen]);

    // Hat listesini yükle (önce localStorage cache)
    useEffect(() => {
        if (!isOpen) return;

        let cancelled = false;
        const loadLines = async () => {
            const cached = busService.getCachedLines();
            if (cached && cached.lines.length > 0) {
                setLines(cached.lines);
                setLoadingLines(false);
                return;
            }

            setLoadingLines(true);
            setLinesError(null);
            try {
                const data = await busService.getLines();
                if (!cancelled) {
                    setLines(data.lines);
                }
            } catch (err) {
                console.error(err);
                if (!cancelled) {
                    setLinesError('Otobüs hatları yüklenemedi. Lütfen tekrar deneyin.');
                }
            } finally {
                if (!cancelled) setLoadingLines(false);
            }
        };

        void loadLines();
        return () => {
            cancelled = true;
        };
    }, [isOpen]);

    // Seçilen hattın detayını yükle (on-demand + daily localStorage cache)
    useEffect(() => {
        if (!selectedSlug) {
            setDetail(null);
            setDetailError(null);
            return;
        }

        let cancelled = false;
        const applyDetailDefaults = (loaded: BusLineDetail) => {
            setDetail(loaded);
            const defaultDay = pickDefaultDayTypeCode(loaded.day_types, new Date());
            setSelectedDayType(defaultDay);
            const firstSched =
                loaded.schedules.find((s) => s.day_type === defaultDay) ?? loaded.schedules[0];
            setSelectedDirection(firstSched?.direction ?? 'gidis');
            setSelectedStopIndex(0);
            setShowFullTable(false);
            setShowStops(false);
            setShowAnnouncements(false);
        };

        const loadDetail = async () => {
            const cached = busService.getCachedLineDetail(selectedSlug);
            if (cached) {
                applyDetailDefaults(cached);
                setLoadingDetail(false);
                return;
            }

            setLoadingDetail(true);
            setDetailError(null);
            try {
                const data = await busService.getLineDetail(selectedSlug);
                if (!cancelled) {
                    applyDetailDefaults(data);
                }
            } catch (err) {
                console.error(err);
                if (!cancelled) {
                    setDetailError('Hat sefer saatleri alınamadı.');
                }
            } finally {
                if (!cancelled) setLoadingDetail(false);
            }
        };

        void loadDetail();
        return () => {
            cancelled = true;
        };
    }, [selectedSlug]);

    const toggleFavorite = (slug: string, e: React.MouseEvent) => {
        e.stopPropagation();
        setFavorites((prev) => {
            const next = prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug];
            busService.saveFavorites(next);
            return next;
        });
    };

    const campusCount = useMemo(() => lines.filter((l) => l.is_campus).length, [lines]);

    const filteredLines = useMemo(() => {
        let list = lines;

        if (filterTab === 'campus') {
            list = lines.filter((l) => l.is_campus);
        } else if (filterTab === 'favorites') {
            list = lines.filter((l) => favorites.includes(l.slug));
        }

        // Favori hatları üste al
        return [...list].sort((a, b) => {
            const aFav = favorites.includes(a.slug) ? 0 : 1;
            const bFav = favorites.includes(b.slug) ? 0 : 1;
            return aFav - bFav;
        });
    }, [lines, filterTab, favorites]);

    const todayDayTypeCode = useMemo(
        () => (detail ? findTodayMatchingDayTypeCode(detail.day_types, now) : ''),
        [detail, now]
    );

    const schedulesForSelectedDay = useMemo(() => {
        if (!detail) return [];
        return detail.schedules.filter((s) => s.day_type === selectedDayType);
    }, [detail, selectedDayType]);

    const activeSchedule = useMemo(() => {
        if (schedulesForSelectedDay.length === 0) return null;
        return (
            schedulesForSelectedDay.find((s) => s.direction === selectedDirection) ??
            schedulesForSelectedDay[0]
        );
    }, [schedulesForSelectedDay, selectedDirection]);

    // Gün değiştiğinde mevcut yön yoksa ilk geçerli yöne geç
    useEffect(() => {
        if (schedulesForSelectedDay.length > 0) {
            const exists = schedulesForSelectedDay.some((s) => s.direction === selectedDirection);
            if (!exists) {
                setSelectedDirection(schedulesForSelectedDay[0].direction);
            }
            setSelectedStopIndex(0);
        }
    }, [selectedDayType, schedulesForSelectedDay, selectedDirection]);

    const activeStopIdx = activeSchedule
        ? Math.min(selectedStopIndex, Math.max(0, activeSchedule.stops.length - 1))
        : 0;

    // Seçili durak için saat listesi + gece yarısı geçişini doğru ele alan dakika hesabı
    const timedDepartures = useMemo(() => {
        if (!activeSchedule) return [];
        let seenLateEvening = false;
        const rows: Array<{
            time: string;
            serviceMinutes: number;
            no: string;
            note: string;
        }> = [];

        for (const trip of activeSchedule.trips) {
            const rawTime = trip.times[activeStopIdx] || '';
            const mins = parseTimeToMinutes(rawTime);
            if (mins === null) continue;
            if (mins >= 20 * 60) seenLateEvening = true;
            const serviceMinutes = seenLateEvening && mins < 4 * 60 ? mins + 24 * 60 : mins;
            rows.push({
                time: rawTime,
                serviceMinutes,
                no: trip.no,
                note: trip.note,
            });
        }
        return rows;
    }, [activeSchedule, activeStopIdx]);

    const isViewingTodaySchedule = Boolean(todayDayTypeCode && selectedDayType === todayDayTypeCode);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();

    const nextDepartureIdx = useMemo(() => {
        if (!isViewingTodaySchedule || timedDepartures.length === 0) return -1;
        return timedDepartures.findIndex((d) => d.serviceMinutes >= nowMinutes);
    }, [isViewingTodaySchedule, timedDepartures, nowMinutes]);

    const nextDeparture = nextDepartureIdx >= 0 ? timedDepartures[nextDepartureIdx] : null;
    const followingDepartures =
        nextDepartureIdx >= 0
            ? timedDepartures.slice(nextDepartureIdx + 1, nextDepartureIdx + 3)
            : [];

    const activeRouteStops = useMemo(() => {
        if (!detail) return [];
        return selectedDirection === 'donus'
            ? detail.route_stops.donus
            : detail.route_stops.gidis;
    }, [detail, selectedDirection]);

    const selectedSummary = useMemo(
        () => lines.find((l) => l.slug === selectedSlug) ?? null,
        [lines, selectedSlug]
    );

    const activeLineCode = detail?.code || selectedSummary?.code || selectedSlug || '';
    const activeLineColor = detail?.color || selectedSummary?.color || '#2563eb';
    const activeLineOfficialUrl =
        detail?.official_url ||
        selectedSummary?.official_url ||
        (selectedSlug ? `https://ulasim.canakkale.bel.tr/hatlar/${selectedSlug}` : 'https://ulasim.canakkale.bel.tr/hatlar');

    // Hat açıldığında tek seferlik aktif araç sayısı önizlemesi (polling başlatmaz)
    useEffect(() => {
        if (!selectedSlug || !activeLineCode) {
            setLiveBusCount(null);
            return;
        }
        const controller = new AbortController();
        const kkCode = resolveKentkartRouteCode(activeLineCode, selectedSlug);
        setLiveBusCount(null);
        getRouteLiveBusesBothDirections(kkCode, controller.signal)
            .then((res) => {
                if (!controller.signal.aborted) {
                    setLiveBusCount(res.all.length);
                }
            })
            .catch(() => {
                if (!controller.signal.aborted) {
                    setLiveBusCount(null);
                }
            });
        return () => controller.abort();
    }, [selectedSlug, activeLineCode]);

    const openLine = (slug: string, initialDetailTab: DetailTab = 'schedule') => {
        setSelectedStopId(null);
        setMainMode('lines');
        setDetailTab(initialDetailTab);
        setSelectedSlug(slug);
    };

    const openStop = (stopId: string) => {
        setSelectedSlug(null);
        setMainMode('stops');
        setSelectedStopId(stopId);
    };

    return (
        <div className="bus-card">
            <div className="card-header" onClick={handleToggle}>
                <h2>Otobüs</h2>
                <span className={`toggle-icon ${isOpen ? 'open' : ''}`}>▼</span>
            </div>

            <div className={`card-content ${isOpen ? 'open' : ''}`}>
                {selectedSlug ? (
                    /* ========== HAT DETAY GÖRÜNÜMÜ (KOMPAKT) ========== */
                    <div className="bus-detail-view">
                        {/* Tek Satır Üst Bar: Geri + Hat Kodu/Adı + Favori + Canlı/Saatler */}
                        <div className="bus-detail-topbar">
                            <button
                                type="button"
                                className="bus-back-btn"
                                onClick={() => setSelectedSlug(null)}
                                aria-label="Hatlara dön"
                                title="Hatlara dön"
                            >
                                <FiChevronLeft aria-hidden="true" />
                            </button>

                            <span
                                className="bus-code-badge compact"
                                style={{
                                    backgroundColor: activeLineColor,
                                    color: getBadgeTextColor(activeLineColor),
                                }}
                            >
                                {detail?.code || selectedSummary?.code || selectedSlug.toUpperCase()}
                            </span>

                            <div className="bus-topbar-title">
                                {detail?.name || selectedSummary?.name || ''}
                            </div>

                            <div className="bus-detail-actions">
                                <button
                                    type="button"
                                    className={`bus-fav-btn ${favorites.includes(selectedSlug) ? 'active' : ''}`}
                                    onClick={(e) => toggleFavorite(selectedSlug, e)}
                                    title={favorites.includes(selectedSlug) ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                                >
                                    {favorites.includes(selectedSlug) ? '★' : '☆'}
                                </button>
                                <button
                                    type="button"
                                    className={`bus-live-map-btn ${detailTab === 'live' ? 'is-schedule' : ''}`}
                                    onClick={() => setDetailTab((t) => (t === 'live' ? 'schedule' : 'live'))}
                                    title={detailTab === 'live' ? 'Sefer saatlerini göster' : 'Canlı otobüs haritasını göster'}
                                >
                                    {detailTab === 'live' ? 'Saatler' : 'Canlı'}
                                </button>
                            </div>
                        </div>

                        {/* Hat İçi 2 Sekme: Sefer Saatleri | Canlı Takip */}
                        <div className="bus-segmented-tabs bus-detail-mode-tabs">
                            <button
                                type="button"
                                className={detailTab === 'schedule' ? 'active' : ''}
                                onClick={() => setDetailTab('schedule')}
                            >
                                Sefer Saatleri
                            </button>
                            <button
                                type="button"
                                className={detailTab === 'live' ? 'active' : ''}
                                onClick={() => setDetailTab('live')}
                            >
                                {liveBusCount !== null && liveBusCount > 0 && (
                                    <span className="bus-tab-live-dot" aria-hidden="true" />
                                )}
                                Canlı Takip
                                {liveBusCount !== null && liveBusCount > 0 ? ` (${liveBusCount})` : ''}
                            </button>
                        </div>

                        {detailTab === 'live' ? (
                            <BusLineLiveSection
                                lineCode={activeLineCode}
                                lineSlug={selectedSlug}
                                lineColor={activeLineColor}
                                officialUrl={activeLineOfficialUrl}
                                initialDirection={selectedDirection === 'donus' ? '1' : '0'}
                                onSelectStop={openStop}
                                onBusCountChange={setLiveBusCount}
                            />
                        ) : loadingDetail && !detail ? (
                            <GlassSkeleton variant="bus-detail" />
                        ) : detailError && !detail ? (
                            <div className="error-message">
                                <p>{detailError}</p>
                                <button
                                    type="button"
                                    className="bus-retry-btn"
                                    onClick={() => {
                                        const s = selectedSlug;
                                        setSelectedSlug(null);
                                        setTimeout(() => setSelectedSlug(s), 0);
                                    }}
                                >
                                    Tekrar Dene
                                </button>
                            </div>
                        ) : detail ? (
                            <>
                                {/* Tek Satır Yön Çubuğu (⇄ ile anında Gidiş/Dönüş değiştir) */}
                                {activeSchedule && (
                                    <div className="bus-direction-bar">
                                        <div className="bus-direction-current">
                                            <span className="dir-pill">
                                                {activeSchedule.direction === 'donus' ? 'Dönüş' : 'Gidiş'}
                                            </span>
                                            <span className="dir-route-text">
                                                {formatDirectionTitle(activeSchedule.stops, activeSchedule.direction)}
                                            </span>
                                        </div>
                                        {schedulesForSelectedDay.length > 1 && (
                                            <button
                                                type="button"
                                                className="bus-swap-btn"
                                                onClick={() => {
                                                    const other = schedulesForSelectedDay.find(
                                                        (s) => s.direction !== activeSchedule.direction
                                                    );
                                                    if (other) {
                                                        setSelectedDirection(other.direction);
                                                        setSelectedStopIndex(0);
                                                    }
                                                }}
                                                title="Yönü değiştir"
                                            >
                                                <FiRepeat aria-hidden="true" /> Değiştir
                                            </button>
                                        )}
                                    </div>
                                )}

                                {/* Kompakt Kontrol Satırı: Gün Tipi + Durak Seçici */}
                                {(detail.day_types.length > 1 || (activeSchedule && activeSchedule.stops.length > 1)) && (
                                    <div className="bus-controls-row">
                                        {detail.day_types.length > 0 && (
                                            <div className="bus-day-pills">
                                                {detail.day_types.map((dt) => {
                                                    const isTodayType = dt.code === todayDayTypeCode;
                                                    return (
                                                        <button
                                                            key={dt.code}
                                                            type="button"
                                                            className={selectedDayType === dt.code ? 'active' : ''}
                                                            onClick={() => setSelectedDayType(dt.code)}
                                                        >
                                                            {dt.label}
                                                            {isTodayType && <span className="bus-today-dot" title="Bugün" />}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        {activeSchedule && activeSchedule.stops.length > 1 && (
                                            <select
                                                className="bus-stop-select"
                                                value={activeStopIdx}
                                                onChange={(e) => setSelectedStopIndex(Number(e.target.value))}
                                                aria-label="Durak seçin"
                                            >
                                                {activeSchedule.stops.map((stop, idx) => (
                                                    <option key={stop} value={idx}>
                                                        {stop}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>
                                )}

                                {/* Sıradaki Sefer Kartı (Hemen Üstte) */}
                                {isViewingTodaySchedule && timedDepartures.length > 0 && (
                                    <div className={`bus-next-banner ${nextDeparture ? '' : 'ended'}`}>
                                        {nextDeparture ? (
                                            <>
                                                <div className="bus-next-main">
                                                    <span className="bus-next-label">Sıradaki Sefer</span>
                                                    <div className="bus-next-time-row">
                                                        <strong className="bus-next-time">{nextDeparture.time}</strong>
                                                        <span className="bus-next-countdown">
                                                            {formatRemaining(nextDeparture.serviceMinutes - nowMinutes)}
                                                        </span>
                                                    </div>
                                                </div>
                                                {followingDepartures.length > 0 && (
                                                    <div className="bus-next-following">
                                                        Sonraki:{' '}
                                                        <strong>
                                                            {followingDepartures.map((d) => d.time).join(' · ')}
                                                        </strong>
                                                    </div>
                                                )}
                                            </>
                                        ) : (
                                            <div className="bus-next-main">
                                                <span className="bus-next-label">Bugün için kalan sefer yok</span>
                                                <div className="bus-next-following">
                                                    İlk sefer: <strong>{timedDepartures[0]?.time}</strong>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Sefer Saatleri Chip Grid */}
                                {activeSchedule ? (
                                    <div className="bus-times-section">
                                        <div className="bus-times-header">
                                            <span>
                                                {activeSchedule.stops[activeStopIdx] || 'Kalkış Saatleri'}{' '}
                                                <small className="bus-times-count">({activeSchedule.trips.length} sefer)</small>
                                            </span>
                                            {activeSchedule.stops.length > 1 && (
                                                <button
                                                    type="button"
                                                    className="bus-text-toggle"
                                                    onClick={() => setShowFullTable((v) => !v)}
                                                >
                                                    {showFullTable ? 'Saat Kartları' : 'Tüm Tablo'}
                                                </button>
                                            )}
                                        </div>

                                        {!showFullTable ? (
                                            <div className="bus-time-grid">
                                                {timedDepartures.map((dep, idx) => {
                                                    const isNext = isViewingTodaySchedule && idx === nextDepartureIdx;
                                                    const isPast =
                                                        isViewingTodaySchedule &&
                                                        (nextDepartureIdx === -1 || idx < nextDepartureIdx);
                                                    return (
                                                        <div
                                                            key={`${dep.time}-${idx}`}
                                                            className={`bus-time-chip ${isNext ? 'next' : ''} ${isPast ? 'past' : ''}`}
                                                            title={dep.note || (dep.no ? `Sefer ${dep.no}` : undefined)}
                                                        >
                                                            <span>{dep.time}</span>
                                                            {dep.note && <span className="bus-time-note-dot">*</span>}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : (
                                            <div className="bus-table-wrap">
                                                <table className="bus-full-table">
                                                    <thead>
                                                        <tr>
                                                            <th>#</th>
                                                            {activeSchedule.stops.map((s) => (
                                                                <th key={s}>{s}</th>
                                                            ))}
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {activeSchedule.trips.map((trip, i) => (
                                                            <tr key={i}>
                                                                <td className="bus-trip-no">{trip.no || i + 1}</td>
                                                                {activeSchedule.stops.map((_, sIdx) => (
                                                                    <td key={sIdx}>{trip.times[sIdx] || '—'}</td>
                                                                ))}
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <div className="error-message">
                                        Bu hat için sefer saatleri henüz yayınlanmamış.
                                    </div>
                                )}

                                {/* Ek Bilgiler: Saatlerin Altında (Güzergâh Durakları, Hat Notu, Duyurular) */}
                                {activeRouteStops.length > 0 && (
                                    <div className="bus-collapsible">
                                        <button
                                            type="button"
                                            className="bus-collapsible-trigger"
                                            onClick={() => setShowStops((v) => !v)}
                                        >
                                            <span>
                                                Güzergâh Durakları ({activeRouteStops.length})
                                            </span>
                                            <span>{showStops ? '▲' : '▼'}</span>
                                        </button>
                                        {showStops && (
                                            <ol className="bus-stops-timeline">
                                                {activeRouteStops.map((stop, idx) => (
                                                    <li key={`${stop}-${idx}`}>{stop}</li>
                                                ))}
                                            </ol>
                                        )}
                                    </div>
                                )}

                                {(detail.info || detail.announcements.length > 0) && (
                                    <div className="bus-collapsible">
                                        <button
                                            type="button"
                                            className="bus-collapsible-trigger"
                                            onClick={() => setShowAnnouncements((v) => !v)}
                                        >
                                            <span>
                                                Hat Bilgisi &amp; Duyurular
                                                {detail.announcements.length > 0 ? ` (${detail.announcements.length})` : ''}
                                            </span>
                                            <span>{showAnnouncements ? '▲' : '▼'}</span>
                                        </button>
                                        {showAnnouncements && (
                                            <div className="bus-announcements-list">
                                                {detail.info && (
                                                    <div className="bus-notice-box">
                                                        <span className="bus-notice-icon">ℹ️</span>
                                                        <span>{detail.info}</span>
                                                    </div>
                                                )}
                                                {detail.announcements.map((a, idx) => (
                                                    <a
                                                        key={idx}
                                                        href={a.url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="bus-announcement-item"
                                                    >
                                                        <div className="bus-announcement-top">
                                                            <strong>{a.title}</strong>
                                                            {a.date && <span>{a.date}</span>}
                                                        </div>
                                                        {a.summary && <p>{a.summary}</p>}
                                                    </a>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className="bus-source-footer">
                                    Kaynak: Çanakkale Belediyesi ({detail.code}) ·{' '}
                                    <a href={activeLineOfficialUrl} target="_blank" rel="noopener noreferrer">
                                        Resmi harita
                                    </a>
                                </div>
                            </>
                        ) : null}
                    </div>
                ) : (
                    /* ========== ANA GÖRÜNÜM: HATLAR | DURAKLAR | ROTA ========== */
                    <div className="bus-content">
                        {selectedStopId === null && (
                            <div className="bus-segmented-tabs bus-main-mode-tabs">
                                <button
                                    type="button"
                                    className={mainMode === 'lines' ? 'active' : ''}
                                    onClick={() => setMainMode('lines')}
                                >
                                    Hatlar
                                </button>
                                <button
                                    type="button"
                                    className={mainMode === 'stops' ? 'active' : ''}
                                    onClick={() => setMainMode('stops')}
                                >
                                    Duraklar
                                </button>
                                <button
                                    type="button"
                                    className={mainMode === 'route' ? 'active' : ''}
                                    onClick={() => setMainMode('route')}
                                >
                                    Rota
                                </button>
                            </div>
                        )}

                        {mainMode === 'route' && selectedStopId === null ? (
                            <BusRouteFinder
                                availableLines={lines}
                                onOpenLine={(slug) => openLine(slug, 'live')}
                                onOpenStop={openStop}
                            />
                        ) : mainMode === 'stops' || selectedStopId !== null ? (
                            <BusLiveStops
                                selectedStopId={selectedStopId}
                                onSelectStop={(stopId) => {
                                    setSelectedStopId(stopId);
                                    if (stopId !== null) setMainMode('stops');
                                }}
                                availableLines={lines}
                                onOpenLine={(slug) => openLine(slug, 'live')}
                            />
                        ) : loadingLines && lines.length === 0 ? (
                            <GlassSkeleton variant="bus-lines" />
                        ) : linesError && lines.length === 0 ? (
                            <div className="error-message">
                                <p>{linesError}</p>
                                <button
                                    type="button"
                                    className="bus-retry-btn"
                                    onClick={() => {
                                        setLinesError(null);
                                        setLoadingLines(true);
                                        busService
                                            .getLines(true)
                                            .then((d) => setLines(d.lines))
                                            .catch(() => setLinesError('Otobüs hatları alınamadı.'))
                                            .finally(() => setLoadingLines(false));
                                    }}
                                >
                                    Tekrar Dene
                                </button>
                            </div>
                        ) : (
                            <>
                                {/* Sekmeler: Kampüs / Tümü / Favoriler */}
                                <div className="bus-segmented-tabs">
                                    <button
                                        type="button"
                                        className={filterTab === 'campus' ? 'active' : ''}
                                        onClick={() => setFilterTab('campus')}
                                    >
                                        Kampüs ({campusCount})
                                    </button>
                                    <button
                                        type="button"
                                        className={filterTab === 'all' ? 'active' : ''}
                                        onClick={() => setFilterTab('all')}
                                    >
                                        Tümü ({lines.length})
                                    </button>
                                    <button
                                        type="button"
                                        className={filterTab === 'favorites' ? 'active' : ''}
                                        onClick={() => setFilterTab('favorites')}
                                    >
                                        Favoriler ({favorites.length})
                                    </button>
                                </div>

                                {/* Hat Kartları */}
                                {filteredLines.length === 0 ? (
                                    <div className="bus-empty-state">
                                        {filterTab === 'favorites'
                                            ? 'Henüz favori hattınız yok. Sık kullandığınız hatları ★ ile sabitleyebilirsiniz.'
                                            : 'Gösterilecek otobüs hattı bulunamadı.'}
                                    </div>
                                ) : (
                                    <div className="bus-lines-list">
                                        {filteredLines.map((line) => {
                                            const isFav = favorites.includes(line.slug);
                                            const stopsPreview = line.stops.slice(0, 4).join(' · ');
                                            return (
                                                <div
                                                    key={line.slug}
                                                    className="bus-line-item"
                                                    onClick={() => openLine(line.slug, 'schedule')}
                                                    role="button"
                                                    tabIndex={0}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            openLine(line.slug, 'schedule');
                                                        }
                                                    }}
                                                >
                                                    <span
                                                        className="bus-code-badge"
                                                        style={{
                                                            backgroundColor: line.color,
                                                            color: getBadgeTextColor(line.color),
                                                        }}
                                                    >
                                                        {line.code}
                                                    </span>

                                                    <div className="bus-line-meta">
                                                        <div className="bus-line-name">{line.name}</div>
                                                        {stopsPreview && (
                                                            <div className="bus-line-stops">{stopsPreview}</div>
                                                        )}
                                                        {line.day_badges.length > 0 && (
                                                            <div className="bus-line-badges">
                                                                {line.day_badges.map((b) => (
                                                                    <span key={b} className="bus-day-badge">
                                                                        {b}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>

                                                    <div className="bus-line-right">
                                                        <button
                                                            type="button"
                                                            className={`bus-fav-btn ${isFav ? 'active' : ''}`}
                                                            onClick={(e) => toggleFavorite(line.slug, e)}
                                                            title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                                                        >
                                                            {isFav ? '★' : '☆'}
                                                        </button>
                                                        <span className="bus-line-arrow" aria-hidden="true">
                                                            <FiChevronRight />
                                                        </span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}

                                <div className="bus-source-footer">
                                    Veriler{' '}
                                    <a
                                        href="https://ulasim.canakkale.bel.tr/hatlar"
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        ulasim.canakkale.bel.tr
                                    </a>{' '}
                                    üzerinden günlük önbellekle çekilir.
                                </div>
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
