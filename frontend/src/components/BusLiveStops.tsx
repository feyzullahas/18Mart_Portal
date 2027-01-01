import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiBell, FiChevronLeft, FiRefreshCw, FiSearch } from 'react-icons/fi';
import type { BusLineSummary } from '../services/busService';
import {
    findNearestStops,
    formatDistance,
    getBadgeTextColor,
    getFavoriteStopIds,
    getQuickCampusStops,
    getRouteColor,
    getStopArrivals,
    getStopById,
    resolveMunicipalitySlug,
    saveFavoriteStopIds,
    searchStops,
    type KentkartStop,
    type NearbyKentkartStop,
    type StopArrivalsResult,
} from '../services/kentkartService';
import {
    playBusAlertChime,
    requestBrowserNotificationPermission,
    sendBrowserBusNotification,
    vibrateBusAlert,
} from '../services/busAlertService';
import type { MapBusItem, MapStopItem } from './LiveBusMap';

const LiveBusMap = lazy(() => import('./LiveBusMap'));
const EMPTY_BUSES: MapBusItem[] = [];

type DiscoveryTab = 'quick' | 'nearby' | 'favorites';

interface BusAlertConfig {
    stopId: string;
    stopName: string;
    busId: string;
    routeCode: string;
    direction: '0' | '1';
    thresholdMinutes: number;
}

interface TriggeredBusAlert {
    routeCode: string;
    stopName: string;
    etaMinutes: number;
    stopDiff: number | null;
}

const ALERT_THRESHOLDS = [2, 3, 5];

const POLL_INTERVAL_MS = 15000;

interface BusLiveStopsProps {
    selectedStopId: string | null;
    onSelectStop: (stopId: string | null) => void;
    availableLines: BusLineSummary[];
    onOpenLine: (slug: string) => void;
}

export const BusLiveStops = ({
    selectedStopId,
    onSelectStop,
    availableLines,
    onOpenLine,
}: BusLiveStopsProps) => {
    const [searchQuery, setSearchQuery] = useState('');
    const [discoveryTab, setDiscoveryTab] = useState<DiscoveryTab>('quick');
    const [favoriteIds, setFavoriteIds] = useState<string[]>(() => getFavoriteStopIds());

    const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
    const [locating, setLocating] = useState(false);
    const [locationError, setLocationError] = useState<string | null>(null);

    const [arrivals, setArrivals] = useState<StopArrivalsResult | null>(null);
    const [loadingArrivals, setLoadingArrivals] = useState(false);
    const [arrivalsError, setArrivalsError] = useState<string | null>(null);
    const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
    const [secondsAgo, setSecondsAgo] = useState(0);
    const [showStopMap, setShowStopMap] = useState(false);
    const [showDiscoveryMap, setShowDiscoveryMap] = useState(true);
    const [focusedBusId, setFocusedBusId] = useState<string | null>(null);
    const [activeAlert, setActiveAlert] = useState<BusAlertConfig | null>(null);
    const [pickingAlertBusId, setPickingAlertBusId] = useState<string | null>(null);
    const [triggeredAlert, setTriggeredAlert] = useState<TriggeredBusAlert | null>(null);

    const abortRef = useRef<AbortController | null>(null);

    const toggleFavoriteStop = useCallback((stopId: string, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        setFavoriteIds((prev) => {
            const next = prev.includes(stopId)
                ? prev.filter((id) => id !== stopId)
                : [stopId, ...prev];
            saveFavoriteStopIds(next);
            return next;
        });
    }, []);

    const requestLocation = useCallback(() => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            setLocationError('Tarayıcınız konum özelliğini desteklemiyor.');
            return;
        }
        setLocating(true);
        setLocationError(null);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setUserLocation({
                    lat: pos.coords.latitude,
                    lng: pos.coords.longitude,
                });
                setLocating(false);
                setDiscoveryTab('nearby');
            },
            (err) => {
                setLocating(false);
                if (err.code === err.PERMISSION_DENIED) {
                    setLocationError('Konum izni verilmedi. Tarayıcı ayarlarından izin verip tekrar deneyebilirsiniz.');
                } else if (err.code === err.POSITION_UNAVAILABLE) {
                    setLocationError('Konum bilgisi şu an alınamıyor.');
                } else {
                    setLocationError('Konum alınırken zaman aşımı oluştu. Lütfen tekrar deneyin.');
                }
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );
    }, []);

    const loadArrivals = useCallback(async (stopId: string, silent = false) => {
        if (abortRef.current) {
            abortRef.current.abort();
        }
        const controller = new AbortController();
        abortRef.current = controller;

        if (!silent) {
            setLoadingArrivals(true);
        }
        setArrivalsError(null);

        try {
            const data = await getStopArrivals(stopId, controller.signal);
            if (!controller.signal.aborted) {
                setArrivals(data);
                setLastUpdatedAt(data.fetchedAt);
                setSecondsAgo(0);
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (!controller.signal.aborted) {
                setArrivalsError('Kentkart canlı durak verisi alınamadı. Lütfen tekrar deneyin.');
            }
        } finally {
            if (!controller.signal.aborted) {
                setLoadingArrivals(false);
            }
        }
    }, []);

    // Live polling every 15s for selected stop (pauses when tab is hidden)
    useEffect(() => {
        if (!selectedStopId) {
            setArrivals(null);
            setArrivalsError(null);
            setLastUpdatedAt(null);
            setShowStopMap(false);
            setFocusedBusId(null);
            return;
        }

        setArrivals(null);
        setShowStopMap(false);
        setFocusedBusId(null);
        setActiveAlert(null);
        setPickingAlertBusId(null);
        setTriggeredAlert(null);
        void loadArrivals(selectedStopId, false);

        const intervalId = window.setInterval(() => {
            if (!document.hidden) {
                void loadArrivals(selectedStopId, true);
            }
        }, POLL_INTERVAL_MS);

        const onVisibility = () => {
            if (!document.hidden) {
                void loadArrivals(selectedStopId, true);
            }
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', onVisibility);
            if (abortRef.current) {
                abortRef.current.abort();
            }
        };
    }, [selectedStopId, loadArrivals]);

    // Update "X sn önce" counter every second
    useEffect(() => {
        if (!lastUpdatedAt) return;
        const timer = window.setInterval(() => {
            setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000)));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [lastUpdatedAt]);

    // Check active arrival alarm on every live refresh
    useEffect(() => {
        if (!activeAlert || !arrivals || arrivals.stopId !== activeAlert.stopId) return;
        const match =
            arrivals.approachingBuses.find((b) => b.busId === activeAlert.busId) ||
            arrivals.approachingBuses.find(
                (b) =>
                    b.displayRouteCode === activeAlert.routeCode &&
                    b.direction === activeAlert.direction
            );
        if (!match || match.timeDiffMinutes === null) return;
        if (match.timeDiffMinutes <= activeAlert.thresholdMinutes) {
            playBusAlertChime();
            vibrateBusAlert();
            const etaTxt =
                match.timeDiffMinutes <= 0
                    ? '1 dk içinde durakta!'
                    : `${match.timeDiffMinutes} dk kaldı`;
            const stopsTxt =
                match.stopDiff !== null
                    ? ` (${match.stopDiff <= 0 ? 'durakta' : `${match.stopDiff} durak`})`
                    : '';
            sendBrowserBusNotification(
                `${activeAlert.routeCode} yaklaştı!`,
                `${activeAlert.stopName}: ${etaTxt}${stopsTxt}`
            );
            setTriggeredAlert({
                routeCode: activeAlert.routeCode,
                stopName: activeAlert.stopName,
                etaMinutes: match.timeDiffMinutes,
                stopDiff: match.stopDiff,
            });
            setActiveAlert(null);
        }
    }, [arrivals, activeAlert]);

    const quickStops = useMemo(() => getQuickCampusStops(), []);

    const favoriteStops = useMemo(
        () =>
            favoriteIds
                .map((id) => getStopById(id))
                .filter((s): s is KentkartStop => Boolean(s)),
        [favoriteIds]
    );

    const nearbyStops = useMemo<NearbyKentkartStop[]>(() => {
        if (!userLocation) return [];
        return findNearestStops(userLocation.lat, userLocation.lng, 15);
    }, [userLocation]);

    const searchResults = useMemo<Array<KentkartStop | NearbyKentkartStop>>(() => {
        const trimmed = searchQuery.trim();
        if (!trimmed) return [];
        const matches = searchStops(trimmed, 25);
        if (!userLocation) return matches;
        const nearbyMap = new Map(
            findNearestStops(userLocation.lat, userLocation.lng, 400).map((s) => [s.id, s])
        );
        return matches.map((s) => nearbyMap.get(s.id) ?? s);
    }, [searchQuery, userLocation]);

    const displayedStops: Array<KentkartStop | NearbyKentkartStop> = useMemo(() => {
        if (searchQuery.trim()) return searchResults;
        if (discoveryTab === 'nearby') return nearbyStops;
        if (discoveryTab === 'favorites') return favoriteStops;
        return quickStops;
    }, [searchQuery, searchResults, discoveryTab, nearbyStops, favoriteStops, quickStops]);

    const discoveryMapStops = useMemo<MapStopItem[]>(() => {
        return displayedStops.map((stop) => {
            const hasDist = 'distanceMeters' in stop;
            const dirHint = stop.nextStop
                ? `${stop.nextStop} yönü`
                : stop.directionHint
                    ? stop.directionHint
                    : `Durak #${stop.id}`;
            return {
                id: stop.id,
                name: stop.name,
                lat: stop.lat,
                lng: stop.lng,
                dirHint,
                routes: stop.routes,
                distanceLabel: hasDist
                    ? `${formatDistance(stop.distanceMeters)} · ~${stop.walkMinutes} dk yürüme`
                    : undefined,
            };
        });
    }, [displayedStops]);

    const selectedStopMeta = selectedStopId ? getStopById(selectedStopId) : undefined;

    const scheduledOnlyRoutes = useMemo(() => {
        if (!arrivals) return [];
        const approachingKeys = new Set(
            arrivals.approachingBuses.map((b) => `${b.displayRouteCode}|${b.direction}`)
        );
        return arrivals.scheduledRoutes.filter(
            (r) => !approachingKeys.has(`${r.displayRouteCode}|${r.direction}`)
        );
    }, [arrivals]);

    const mapBuses = useMemo<MapBusItem[]>(() => {
        if (!arrivals) return [];
        return arrivals.approachingBuses
            .filter((b) => b.lat && b.lng)
            .map((b) => ({
                id: b.busId,
                routeCode: b.displayRouteCode,
                color: b.routeColor,
                lat: b.lat,
                lng: b.lng,
                bearing: b.bearing,
                plate: b.plate,
                label: b.headSign || b.displayName,
                etaMinutes: b.timeDiffMinutes,
                stopDiff: b.stopDiff,
                disabledPerson: b.disabledPerson,
                direction: b.direction,
            }));
    }, [arrivals]);

    if (selectedStopId) {
        const isFav = favoriteIds.includes(selectedStopId);
        const stopTitle = arrivals?.stopName || selectedStopMeta?.name || `Durak ${selectedStopId}`;
        const directionSubtitle = selectedStopMeta?.nextStop
            ? `${selectedStopMeta.nextStop} yönü`
            : selectedStopMeta?.directionHint
                ? selectedStopMeta.directionHint
                : `Durak #${selectedStopId}`;

        return (
            <div className="bus-stops-board">
                {/* Üst Bar */}
                <div className="bus-detail-topbar">
                    <button
                        type="button"
                        className="bus-back-btn"
                        onClick={() => onSelectStop(null)}
                        aria-label="Duraklara dön"
                        title="Duraklara dön"
                    >
                        <FiChevronLeft aria-hidden="true" />
                    </button>
                    <div className="bus-stop-header-text">
                        <div className="bus-topbar-title">{stopTitle}</div>
                        <div className="bus-stop-header-sub">{directionSubtitle}</div>
                    </div>
                    <div className="bus-detail-actions">
                        <button
                            type="button"
                            className={`bus-fav-btn ${isFav ? 'active' : ''}`}
                            onClick={(e) => toggleFavoriteStop(selectedStopId, e)}
                            title={isFav ? 'Favori duraklardan çıkar' : 'Favori duraklara ekle'}
                        >
                            {isFav ? '★' : '☆'}
                        </button>
                        <button
                            type="button"
                            className="bus-icon-btn"
                            onClick={() => void loadArrivals(selectedStopId, false)}
                            title="Şimdi yenile"
                            aria-label="Yenile"
                            disabled={loadingArrivals}
                        >
                            <FiRefreshCw aria-hidden="true" />
                        </button>
                    </div>
                </div>

                {/* Canlı durum çubuğu */}
                <div className="bus-live-status-bar">
                    <span className={`bus-live-indicator ${arrivalsError ? 'error' : ''}`}>
                        <span className="bus-live-dot" />
                        {arrivalsError ? 'Bağlantı sorunu' : 'Canlı'}
                    </span>
                    <span className="bus-live-updated">
                        {lastUpdatedAt ? `${secondsAgo} sn önce` : arrivalsError ? '—' : 'Alınıyor...'}
                    </span>
                </div>

                {triggeredAlert && (
                    <div className="bus-alert-triggered" role="alert">
                        <div className="bus-alert-triggered-text">
                            <strong>{triggeredAlert.routeCode} yaklaştı</strong>
                            <span>
                                {triggeredAlert.stopName} ·{' '}
                                {triggeredAlert.etaMinutes <= 0
                                    ? '1 dk içinde durakta'
                                    : `${triggeredAlert.etaMinutes} dk kaldı`}
                                {triggeredAlert.stopDiff !== null
                                    ? ` (${triggeredAlert.stopDiff <= 0 ? 'Durakta' : `${triggeredAlert.stopDiff} durak`})`
                                    : ''}
                            </span>
                        </div>
                        <button
                            type="button"
                            className="bus-alert-dismiss-btn"
                            onClick={() => setTriggeredAlert(null)}
                        >
                            Tamam
                        </button>
                    </div>
                )}

                {activeAlert && (
                    <div className="bus-alert-active-bar" role="status">
                        <span>
                            <strong>{activeAlert.routeCode}</strong> ≤ {activeAlert.thresholdMinutes} dk kala uyarılacak
                        </span>
                        <button
                            type="button"
                            className="bus-alert-cancel-btn"
                            onClick={() => setActiveAlert(null)}
                        >
                            İptal
                        </button>
                    </div>
                )}

                {arrivalsError && (
                    <div className="bus-live-error-box">
                        <p>{arrivalsError}</p>
                        <button
                            type="button"
                            className="bus-retry-btn"
                            onClick={() => void loadArrivals(selectedStopId, false)}
                        >
                            Tekrar Dene
                        </button>
                    </div>
                )}

                {loadingArrivals && !arrivals ? (
                    <div className="bus-live-loading">
                        <div className="loading-spinner" />
                        <span>Durağa yaklaşan otobüsler alınıyor...</span>
                    </div>
                ) : arrivals ? (
                    <>
                        {/* Yaklaşan Otobüsler */}
                        <div className="bus-arrivals-section">
                            <div className="bus-section-heading">
                                <span>Yaklaşan Otobüsler</span>
                                <span className="bus-section-count">{arrivals.approachingBuses.length}</span>
                            </div>

                            {arrivals.approachingBuses.length === 0 ? (
                                <div className="bus-empty-state compact">
                                    Şu an bu durağa yaklaşan aktif araç görünmüyor.
                                    {scheduledOnlyRoutes.some((r) => r.nextTripArrivalTime) && (
                                        <span className="bus-empty-sub">
                                            Aşağıdan sıradaki planlı sefer saatlerini görebilirsiniz.
                                        </span>
                                    )}
                                </div>
                            ) : (
                                <div className="bus-arrivals-list">
                                    {arrivals.approachingBuses.map((bus) => {
                                        const isSoon =
                                            typeof bus.timeDiffMinutes === 'number' &&
                                            bus.timeDiffMinutes <= 3;
                                        const etaText =
                                            bus.timeDiffMinutes === null
                                                ? '—'
                                                : bus.timeDiffMinutes <= 0
                                                    ? '< 1 dk'
                                                    : `${bus.timeDiffMinutes} dk`;
                                        const matchedSlug = resolveMunicipalitySlug(
                                            bus.displayRouteCode,
                                            availableLines
                                        );

                                        const isAlertActiveForBus =
                                            activeAlert?.busId === bus.busId &&
                                            activeAlert.stopId === arrivals.stopId;
                                        const isPickingAlert = pickingAlertBusId === bus.busId;
                                        const canSetAlert =
                                            bus.timeDiffMinutes !== null && bus.timeDiffMinutes > 0;

                                        return (
                                            <div key={`${bus.busId}-${bus.displayRouteCode}`} className="bus-arrival-group">
                                                <div
                                                    className={`bus-arrival-item ${focusedBusId === bus.busId ? 'focused' : ''}`}
                                                    onClick={() => {
                                                        if (bus.lat && bus.lng) {
                                                            setShowStopMap(true);
                                                            setFocusedBusId(bus.busId);
                                                        }
                                                    }}
                                                    role="button"
                                                    tabIndex={0}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' || e.key === ' ') {
                                                            e.preventDefault();
                                                            if (bus.lat && bus.lng) {
                                                                setShowStopMap(true);
                                                                setFocusedBusId(bus.busId);
                                                            }
                                                        }
                                                    }}
                                                >
                                                    <span
                                                        className="bus-code-badge compact"
                                                        style={{
                                                            backgroundColor: bus.routeColor,
                                                            color: getBadgeTextColor(bus.routeColor),
                                                        }}
                                                    >
                                                        {bus.displayRouteCode}
                                                    </span>

                                                    <div className="bus-arrival-meta">
                                                        <div className="bus-arrival-head">
                                                            {bus.headSign || bus.displayName}
                                                        </div>
                                                        <div className="bus-arrival-sub">
                                                            {bus.plate && <span>{bus.plate}</span>}
                                                            {bus.disabledPerson && <span title="Engelli erişimli">Erişilebilir</span>}
                                                            {matchedSlug && (
                                                                <button
                                                                    type="button"
                                                                    className="bus-inline-line-link"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        onOpenLine(matchedSlug);
                                                                    }}
                                                                >
                                                                    Hattı aç
                                                                </button>
                                                            )}
                                                            {canSetAlert && (
                                                                <button
                                                                    type="button"
                                                                    className={`bus-alert-trigger-btn ${isAlertActiveForBus ? 'active' : ''}`}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setPickingAlertBusId((prev) =>
                                                                            prev === bus.busId ? null : bus.busId
                                                                        );
                                                                    }}
                                                                    title="Yaklaşınca uyar"
                                                                >
                                                                    <FiBell aria-hidden="true" />
                                                                    {isAlertActiveForBus
                                                                        ? `≤${activeAlert.thresholdMinutes} dk`
                                                                        : 'Uyar'}
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="bus-arrival-eta">
                                                        <span className={`bus-eta-pill ${isSoon ? 'soon' : ''}`}>
                                                            {etaText}
                                                        </span>
                                                        {bus.stopDiff !== null && (
                                                            <span className="bus-eta-stops">
                                                                {bus.stopDiff <= 0
                                                                    ? 'Durakta'
                                                                    : `${bus.stopDiff} durak`}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                {isPickingAlert && (
                                                    <div className="bus-alert-picker">
                                                        <span>Kaç dk kala uyarsın?</span>
                                                        <div className="bus-alert-threshold-group">
                                                            {ALERT_THRESHOLDS.map((min) => (
                                                                <button
                                                                    key={min}
                                                                    type="button"
                                                                    className={
                                                                        isAlertActiveForBus &&
                                                                        activeAlert.thresholdMinutes === min
                                                                            ? 'active'
                                                                            : ''
                                                                    }
                                                                    onClick={() => {
                                                                        void requestBrowserNotificationPermission();
                                                                        setActiveAlert({
                                                                            stopId: arrivals.stopId,
                                                                            stopName: arrivals.stopName,
                                                                            busId: bus.busId,
                                                                            routeCode: bus.displayRouteCode,
                                                                            direction: bus.direction,
                                                                            thresholdMinutes: min,
                                                                        });
                                                                        setTriggeredAlert(null);
                                                                        setPickingAlertBusId(null);
                                                                    }}
                                                                >
                                                                    {min} dk
                                                                </button>
                                                            ))}
                                                            <button
                                                                type="button"
                                                                className="cancel"
                                                                onClick={() => {
                                                                    if (isAlertActiveForBus) setActiveAlert(null);
                                                                    setPickingAlertBusId(null);
                                                                }}
                                                            >
                                                                İptal
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Durak & Yaklaşan Araç Haritası (Collapsible + Lazy) */}
                        <div className="bus-collapsible">
                            <button
                                type="button"
                                className="bus-collapsible-trigger"
                                onClick={() => setShowStopMap((v) => !v)}
                            >
                                <span>
                                    Durak haritasını göster
                                    {mapBuses.length > 0 ? ` (${mapBuses.length})` : ''}
                                </span>
                                <span>{showStopMap ? '▲' : '▼'}</span>
                            </button>
                            {showStopMap && (
                                <div className="bus-collapsible-map-body">
                                    <Suspense
                                        fallback={
                                            <div className="bus-live-loading">
                                                <div className="loading-spinner" />
                                                <span>Harita yükleniyor...</span>
                                            </div>
                                        }
                                    >
                                        <LiveBusMap
                                            mode="stop"
                                            highlightedStop={{
                                                id: arrivals.stopId,
                                                name: arrivals.stopName,
                                                lat: arrivals.lat,
                                                lng: arrivals.lng,
                                            }}
                                            buses={mapBuses}
                                            focusedBusId={focusedBusId}
                                            userLocation={userLocation}
                                            height={300}
                                            fitKey={`stop:${arrivals.stopId}`}
                                        />
                                    </Suspense>
                                </div>
                            )}
                        </div>

                        {/* Bu Duraktan Geçen Diğer Hatlar (Planlı Sıradaki Sefer) */}
                        {scheduledOnlyRoutes.length > 0 && (
                            <div className="bus-arrivals-section">
                                <div className="bus-section-heading">
                                    <span>Bu Duraktan Geçen Diğer Hatlar</span>
                                    <span className="bus-section-count">{scheduledOnlyRoutes.length}</span>
                                </div>
                                <div className="bus-scheduled-routes-grid">
                                    {scheduledOnlyRoutes.map((route) => {
                                        const matchedSlug = resolveMunicipalitySlug(
                                            route.displayRouteCode,
                                            availableLines
                                        );
                                        const timeHint = route.nextTripArrivalTime || route.stopArrivalTime;
                                        return (
                                            <div
                                                key={`${route.routeCode}-${route.direction}`}
                                                className={`bus-scheduled-route-chip ${matchedSlug ? 'clickable' : ''}`}
                                                onClick={() => {
                                                    if (matchedSlug) onOpenLine(matchedSlug);
                                                }}
                                                role={matchedSlug ? 'button' : undefined}
                                                tabIndex={matchedSlug ? 0 : undefined}
                                                onKeyDown={(e) => {
                                                    if (matchedSlug && (e.key === 'Enter' || e.key === ' ')) {
                                                        e.preventDefault();
                                                        onOpenLine(matchedSlug);
                                                    }
                                                }}
                                            >
                                                <span
                                                    className="bus-mini-route-pill"
                                                    style={{
                                                        backgroundColor: route.routeColor,
                                                        color: getBadgeTextColor(route.routeColor),
                                                    }}
                                                >
                                                    {route.displayRouteCode}
                                                </span>
                                                <span className="bus-scheduled-time">
                                                    {timeHint ? `Sıradaki ${timeHint}` : 'Aktif araç yok'}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </>
                ) : null}

                <div className="bus-source-footer">
                    Canlı otobüs verileri Kentkart üzerinden sağlanır.
                </div>
            </div>
        );
    }

    return (
        <div className="bus-stops-discovery">
            {/* Arama Kutusu */}
            <div className="bus-stop-search-row">
                <div className="bus-stop-search-box">
                    <FiSearch className="bus-search-icon" aria-hidden="true" />
                    <input
                        type="text"
                        inputMode="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Durak veya hat ara... (İskele, KYK, Ç3)"
                        aria-label="Durak veya hat ara"
                    />
                    {searchQuery && (
                        <button
                            type="button"
                            className="bus-search-clear"
                            onClick={() => setSearchQuery('')}
                            aria-label="Aramayı temizle"
                        >
                            ×
                        </button>
                    )}
                </div>
            </div>

            {locationError && (
                <div className="bus-location-error" role="alert">
                    {locationError}
                </div>
            )}

            {/* Arama yokken alt sekmeler */}
            {!searchQuery.trim() && (
                <div className="bus-segmented-tabs bus-stop-subtabs">
                    <button
                        type="button"
                        className={discoveryTab === 'quick' ? 'active' : ''}
                        onClick={() => setDiscoveryTab('quick')}
                    >
                        Popüler
                    </button>
                    <button
                        type="button"
                        className={discoveryTab === 'nearby' ? 'active' : ''}
                        onClick={() => {
                            setDiscoveryTab('nearby');
                            if (!userLocation && !locating) {
                                requestLocation();
                            }
                        }}
                    >
                        Yakınımda
                    </button>
                    <button
                        type="button"
                        className={discoveryTab === 'favorites' ? 'active' : ''}
                        onClick={() => setDiscoveryTab('favorites')}
                    >
                        Favoriler ({favoriteStops.length})
                    </button>
                </div>
            )}

            {/* Durak Haritası (Popüler / Yakınımda / Favoriler / Arama) */}
            {displayedStops.length > 0 && (
                <div className="bus-discovery-map-wrap">
                    <div className="bus-discovery-map-bar">
                        <span className="bus-discovery-map-label">
                            {displayedStops.length} durak haritada
                        </span>
                        <div className="bus-discovery-map-actions">
                            {discoveryTab === 'nearby' && userLocation && !searchQuery.trim() && (
                                <button
                                    type="button"
                                    className="bus-gps-refresh-link"
                                    onClick={requestLocation}
                                    disabled={locating}
                                >
                                    <FiRefreshCw aria-hidden="true" /> Konumu yenile
                                </button>
                            )}
                            <button
                                type="button"
                                className="bus-discovery-map-toggle"
                                onClick={() => setShowDiscoveryMap((v) => !v)}
                            >
                                {showDiscoveryMap ? 'Gizle' : 'Haritayı göster'}
                            </button>
                        </div>
                    </div>
                    {showDiscoveryMap && (
                        <Suspense
                            fallback={
                                <div className="bus-live-loading">
                                    <div className="loading-spinner" />
                                    <span>Harita yükleniyor...</span>
                                </div>
                            }
                        >
                            <LiveBusMap
                                mode="discover"
                                stops={discoveryMapStops}
                                buses={EMPTY_BUSES}
                                userLocation={userLocation}
                                onRequestLocation={requestLocation}
                                onStopSelect={(stopId) => onSelectStop(stopId)}
                                height={260}
                                fitKey={`discover:${searchQuery.trim() || discoveryTab}:${displayedStops.map((s) => s.id).slice(0, 6).join(',')}`}
                            />
                        </Suspense>
                    )}
                </div>
            )}

            {/* Durak Listesi */}
            {!searchQuery.trim() && discoveryTab === 'nearby' && !userLocation ? (
                <div className="bus-empty-state bus-gps-cta">
                    <p>Bulunduğunuz konuma en yakın durakları ve yürüyüş sürelerini görmek için konum izni verin.</p>
                    <button
                        type="button"
                        className="bus-retry-btn"
                        onClick={requestLocation}
                        disabled={locating}
                    >
                        {locating ? 'Konum alınıyor...' : 'Konumu paylaş'}
                    </button>
                </div>
            ) : displayedStops.length === 0 ? (
                <div className="bus-empty-state">
                    {searchQuery.trim()
                        ? `"${searchQuery}" ile eşleşen durak bulunamadı.`
                        : discoveryTab === 'favorites'
                            ? 'Henüz favori durağınız yok. Sık kullandığınız durakları yıldızla sabitleyebilirsiniz.'
                            : 'Gösterilecek durak bulunamadı.'}
                </div>
            ) : (
                <div className="bus-stops-grid">
                    {displayedStops.map((stop) => {
                        const isFav = favoriteIds.includes(stop.id);
                        const hasDist = 'distanceMeters' in stop;
                        const visibleRoutes = stop.routes.slice(0, 6);
                        const extraRoutes = stop.routes.length - visibleRoutes.length;
                        const dirHint = stop.nextStop
                            ? `${stop.nextStop} yönü`
                            : stop.directionHint
                                ? stop.directionHint
                                : `Durak #${stop.id}`;

                        return (
                            <div
                                key={stop.id}
                                className="bus-stop-card"
                                onClick={() => onSelectStop(stop.id)}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        onSelectStop(stop.id);
                                    }
                                }}
                            >
                                <div className="bus-stop-card-top">
                                    <div className="bus-stop-card-info">
                                        <div className="bus-stop-card-name">{stop.name}</div>
                                        <div className="bus-stop-card-dir">{dirHint}</div>
                                    </div>
                                    <div className="bus-stop-card-right">
                                        {hasDist && (
                                            <span className="bus-dist-badge">
                                                {formatDistance(stop.distanceMeters)} · ~{stop.walkMinutes} dk
                                            </span>
                                        )}
                                        <button
                                            type="button"
                                            className={`bus-fav-btn ${isFav ? 'active' : ''}`}
                                            onClick={(e) => toggleFavoriteStop(stop.id, e)}
                                            title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                                        >
                                            {isFav ? '★' : '☆'}
                                        </button>
                                    </div>
                                </div>

                                {visibleRoutes.length > 0 && (
                                    <div className="bus-stop-route-pills">
                                        {visibleRoutes.map((code) => {
                                            const bg = getRouteColor(code);
                                            return (
                                                <span
                                                    key={code}
                                                    className="bus-mini-route-pill"
                                                    style={{
                                                        backgroundColor: bg,
                                                        color: getBadgeTextColor(bg),
                                                    }}
                                                >
                                                    {code}
                                                </span>
                                            );
                                        })}
                                        {extraRoutes > 0 && (
                                            <span className="bus-mini-route-pill more">
                                                +{extraRoutes}
                                            </span>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="bus-source-footer">
                Canlı durak ve araç verileri Kentkart üzerinden sağlanır.
            </div>
        </div>
    );
};
