import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiChevronRight, FiList, FiMap, FiRefreshCw } from 'react-icons/fi';
import {
    getBadgeTextColor,
    getRouteGeometry,
    getRouteLiveBusesBothDirections,
    getStopById,
    resolveKentkartRouteCode,
    type KentkartDirection,
    type LiveBusVehicle,
    type RouteGeometry,
} from '../services/kentkartService';
import type { MapBusItem, MapPolylineItem, MapStopItem } from './LiveBusMap';

const LiveBusMap = lazy(() => import('./LiveBusMap'));

type DirFilter = '0' | '1' | 'both';
type LiveViewMode = 'map' | 'timeline';

const POLL_INTERVAL_MS = 15000;

interface BusLineLiveSectionProps {
    lineCode: string;
    lineSlug: string;
    lineColor: string;
    officialUrl: string;
    initialDirection: KentkartDirection;
    onSelectStop: (stopId: string) => void;
    onBusCountChange?: (count: number) => void;
}

export const BusLineLiveSection = ({
    lineCode,
    lineSlug,
    lineColor,
    officialUrl,
    initialDirection,
    onSelectStop,
    onBusCountChange,
}: BusLineLiveSectionProps) => {
    const kentkartCode = useMemo(
        () => resolveKentkartRouteCode(lineCode, lineSlug),
        [lineCode, lineSlug]
    );

    const [geom0, setGeom0] = useState<RouteGeometry | null>(null);
    const [geom1, setGeom1] = useState<RouteGeometry | null>(null);
    const [loadingGeom, setLoadingGeom] = useState(true);

    const [dir0Buses, setDir0Buses] = useState<LiveBusVehicle[]>([]);
    const [dir1Buses, setDir1Buses] = useState<LiveBusVehicle[]>([]);
    const [loadingBuses, setLoadingBuses] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
    const [secondsAgo, setSecondsAgo] = useState(0);

    const [dirFilter, setDirFilter] = useState<DirFilter>(initialDirection);
    const [viewMode, setViewMode] = useState<LiveViewMode>('map');
    const [focusedBusId, setFocusedBusId] = useState<string | null>(null);

    const autoSwitchedDirRef = useRef(false);
    const busAbortRef = useRef<AbortController | null>(null);

    // Load cached/live route geometry for both directions once per line
    useEffect(() => {
        autoSwitchedDirRef.current = false;
        setDirFilter(initialDirection);
        setFocusedBusId(null);

        const controller = new AbortController();
        setLoadingGeom(true);

        Promise.allSettled([
            getRouteGeometry(kentkartCode, '0', controller.signal),
            getRouteGeometry(kentkartCode, '1', controller.signal),
        ])
            .then(([r0, r1]) => {
                if (controller.signal.aborted) return;
                setGeom0(r0.status === 'fulfilled' ? r0.value : null);
                setGeom1(r1.status === 'fulfilled' ? r1.value : null);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingGeom(false);
            });

        return () => controller.abort();
    }, [kentkartCode, initialDirection]);

    const fetchLive = useCallback(async (silent = false) => {
        if (busAbortRef.current) busAbortRef.current.abort();
        const controller = new AbortController();
        busAbortRef.current = controller;

        if (!silent) setLoadingBuses(true);
        setError(null);

        try {
            const res = await getRouteLiveBusesBothDirections(kentkartCode, controller.signal);
            if (controller.signal.aborted) return;

            setDir0Buses(res.dir0);
            setDir1Buses(res.dir1);
            setLastUpdatedAt(Date.now());
            setSecondsAgo(0);
            onBusCountChange?.(res.all.length);

            if (!autoSwitchedDirRef.current) {
                autoSwitchedDirRef.current = true;
                const initialCount = initialDirection === '0' ? res.dir0.length : res.dir1.length;
                const otherCount = initialDirection === '0' ? res.dir1.length : res.dir0.length;
                if (initialCount === 0 && otherCount > 0) {
                    setDirFilter('both');
                }
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (!controller.signal.aborted) {
                setError('Kentkart canlı konum verisi şu an alınamıyor.');
            }
        } finally {
            if (!controller.signal.aborted) setLoadingBuses(false);
        }
    }, [kentkartCode, initialDirection, onBusCountChange]);

    // 15s polling (pauses automatically when tab is hidden)
    useEffect(() => {
        void fetchLive(false);

        const intervalId = window.setInterval(() => {
            if (!document.hidden) {
                void fetchLive(true);
            }
        }, POLL_INTERVAL_MS);

        const onVisibility = () => {
            if (!document.hidden) {
                void fetchLive(true);
            }
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', onVisibility);
            if (busAbortRef.current) busAbortRef.current.abort();
        };
    }, [fetchLive]);

    useEffect(() => {
        if (!lastUpdatedAt) return;
        const timer = window.setInterval(() => {
            setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 1000)));
        }, 1000);
        return () => window.clearInterval(timer);
    }, [lastUpdatedAt]);

    const visibleVehicles = useMemo(() => {
        if (dirFilter === '0') return dir0Buses;
        if (dirFilter === '1') return dir1Buses;
        const seen = new Set<string>();
        const merged: LiveBusVehicle[] = [];
        for (const v of [...dir0Buses, ...dir1Buses]) {
            if (seen.has(v.busId)) continue;
            seen.add(v.busId);
            merged.push(v);
        }
        return merged;
    }, [dirFilter, dir0Buses, dir1Buses]);

    const polylines = useMemo<MapPolylineItem[]>(() => {
        const list: MapPolylineItem[] = [];
        if ((dirFilter === '0' || dirFilter === 'both') && geom0 && geom0.points.length > 1) {
            list.push({ points: geom0.points, color: lineColor });
        }
        if ((dirFilter === '1' || dirFilter === 'both') && geom1 && geom1.points.length > 1) {
            list.push({
                points: geom1.points,
                color: lineColor,
                dashed: dirFilter === 'both',
            });
        }
        return list;
    }, [dirFilter, geom0, geom1, lineColor]);

    const mapStops = useMemo<MapStopItem[]>(() => {
        const activeStops =
            dirFilter === '1'
                ? geom1?.stops || []
                : geom0?.stops || geom1?.stops || [];
        return activeStops.map((s) => ({
            id: s.id,
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            seq: s.seq,
        }));
    }, [dirFilter, geom0, geom1]);

    const stopNameLookup = useMemo(() => {
        const map = new Map<string, string>();
        for (const s of geom0?.stops || []) map.set(s.id, s.name);
        for (const s of geom1?.stops || []) {
            if (!map.has(s.id)) map.set(s.id, s.name);
        }
        return map;
    }, [geom0, geom1]);

    const mapBuses = useMemo<MapBusItem[]>(() => {
        return visibleVehicles.map((v) => ({
            id: v.busId,
            routeCode: kentkartCode,
            color: lineColor,
            lat: v.lat,
            lng: v.lng,
            bearing: v.bearing,
            plate: v.plateNumber,
            label: v.busLabel,
            stopName: stopNameLookup.get(v.stopId) || getStopById(v.stopId)?.name,
            disabledPerson: v.disabledPerson,
            capacityColor: v.busCapacityColor,
            direction: v.direction,
        }));
    }, [visibleVehicles, kentkartCode, lineColor, stopNameLookup]);

    // Timeline view uses a single ordered stop list (default to Gidiş if 'both')
    const timelineGeom = useMemo(() => {
        if (dirFilter === '1') return geom1 || geom0;
        return geom0 || geom1;
    }, [dirFilter, geom0, geom1]);

    const busesByStopId = useMemo(() => {
        const grouped = new Map<string, LiveBusVehicle[]>();
        const pool =
            dirFilter === '1'
                ? dir1Buses
                : dirFilter === '0'
                    ? dir0Buses
                    : [...dir0Buses, ...dir1Buses];
        for (const bus of pool) {
            if (!bus.stopId) continue;
            const list = grouped.get(bus.stopId) || [];
            if (!list.some((b) => b.busId === bus.busId)) {
                list.push(bus);
            }
            grouped.set(bus.stopId, list);
        }
        return grouped;
    }, [dirFilter, dir0Buses, dir1Buses]);

    const totalCount = useMemo(() => {
        const ids = new Set([...dir0Buses, ...dir1Buses].map((v) => v.busId));
        return ids.size;
    }, [dir0Buses, dir1Buses]);

    return (
        <div className="bus-line-live-section">
            {/* Canlı durum çubuğu */}
            <div className="bus-live-status-bar">
                <span className={`bus-live-indicator ${error ? 'error' : ''}`}>
                    <span className="bus-live-dot" />
                    {error
                        ? 'Canlı veri alınamadı'
                        : `${totalCount} aktif araç`}
                </span>
                <div className="bus-live-status-right">
                    <span className="bus-live-updated">
                        {lastUpdatedAt ? `${secondsAgo} sn önce` : error ? '—' : 'Alınıyor...'}
                    </span>
                    <button
                        type="button"
                        className="bus-icon-btn small"
                        onClick={() => void fetchLive(false)}
                        title="Konumları yenile"
                        aria-label="Yenile"
                        disabled={loadingBuses}
                    >
                        <FiRefreshCw aria-hidden="true" />
                    </button>
                </div>
            </div>

            {/* Yön Filtresi + Harita/Çizgi Görünümü */}
            <div className="bus-live-controls-bar">
                <div className="bus-day-pills bus-dir-filter-pills">
                    <button
                        type="button"
                        className={dirFilter === '0' ? 'active' : ''}
                        onClick={() => {
                            setDirFilter('0');
                            setFocusedBusId(null);
                        }}
                    >
                        Gidiş ({dir0Buses.length})
                    </button>
                    <button
                        type="button"
                        className={dirFilter === '1' ? 'active' : ''}
                        onClick={() => {
                            setDirFilter('1');
                            setFocusedBusId(null);
                        }}
                    >
                        Dönüş ({dir1Buses.length})
                    </button>
                    <button
                        type="button"
                        className={dirFilter === 'both' ? 'active' : ''}
                        onClick={() => {
                            setDirFilter('both');
                            setFocusedBusId(null);
                        }}
                    >
                        İkisi ({totalCount})
                    </button>
                </div>

                <div className="bus-day-pills bus-view-mode-pills">
                    <button
                        type="button"
                        className={viewMode === 'map' ? 'active' : ''}
                        onClick={() => setViewMode('map')}
                    >
                        <FiMap aria-hidden="true" /> Harita
                    </button>
                    <button
                        type="button"
                        className={viewMode === 'timeline' ? 'active' : ''}
                        onClick={() => setViewMode('timeline')}
                    >
                        <FiList aria-hidden="true" /> Durak listesi
                    </button>
                </div>
            </div>

            {error && (
                <div className="bus-live-error-box">
                    <p>{error}</p>
                    <div className="bus-live-error-actions">
                        <button
                            type="button"
                            className="bus-retry-btn"
                            onClick={() => void fetchLive(false)}
                        >
                            Tekrar Dene
                        </button>
                        <a
                            href={officialUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bus-fallback-link"
                        >
                            Resmi harita
                        </a>
                    </div>
                </div>
            )}

            {viewMode === 'map' ? (
                <>
                    <Suspense
                        fallback={
                            <div className="bus-live-loading">
                                <div className="loading-spinner" />
                                <span>Harita yükleniyor...</span>
                            </div>
                        }
                    >
                        <LiveBusMap
                            mode="route"
                            routeColor={lineColor}
                            polylines={polylines}
                            stops={mapStops}
                            buses={mapBuses}
                            focusedBusId={focusedBusId}
                            onStopSelect={onSelectStop}
                            height={340}
                            fitKey={`route:${kentkartCode}:${dirFilter}`}
                        />
                    </Suspense>

                    {/* Aktif Araç Şeridi */}
                    {visibleVehicles.length > 0 ? (
                        <div className="bus-active-vehicles-strip">
                            {visibleVehicles.map((v) => {
                                const nearName =
                                    stopNameLookup.get(v.stopId) || getStopById(v.stopId)?.name;
                                return (
                                    <button
                                        key={v.busId}
                                        type="button"
                                        className={`bus-vehicle-chip ${focusedBusId === v.busId ? 'active' : ''}`}
                                        onClick={() => setFocusedBusId(v.busId)}
                                    >
                                        <span
                                            className="bus-vehicle-dot"
                                            style={{ backgroundColor: lineColor }}
                                        />
                                        <span className="bus-vehicle-plate">
                                            {v.plateNumber || `Araç ${v.busId}`}
                                        </span>
                                        {nearName && (
                                            <span className="bus-vehicle-loc">· {nearName}</span>
                                        )}
                                        <span className="bus-vehicle-dir">
                                            {v.direction === '1' ? 'Dönüş' : 'Gidiş'}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : !loadingBuses && !error ? (
                        <div className="bus-empty-state compact">
                            Şu an bu yönde aktif araç görünmüyor. Sefer saatleri sekmesinden sıradaki kalkışa bakabilirsiniz.
                        </div>
                    ) : null}
                </>
            ) : loadingGeom && !timelineGeom ? (
                <div className="bus-live-loading">
                    <div className="loading-spinner" />
                    <span>Durak çizgisi hazırlanıyor...</span>
                </div>
            ) : timelineGeom && timelineGeom.stops.length > 0 ? (
                <div className="bus-live-timeline">
                    {timelineGeom.headSign && (
                        <div className="bus-live-timeline-head">
                            {dirFilter === '1' ? 'Dönüş' : 'Gidiş'}: {timelineGeom.headSign}
                            {dirFilter === 'both' && ' (İki yönün araçları işaretlenir)'}
                        </div>
                    )}
                    {timelineGeom.stops.map((stop, idx) => {
                        const hereBuses = busesByStopId.get(stop.id) || [];
                        return (
                            <div
                                key={`${stop.id}-${idx}`}
                                className={`bus-live-stop-row ${hereBuses.length > 0 ? 'has-bus' : ''}`}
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
                                <div className="bus-live-rail">
                                    <span
                                        className="bus-live-node"
                                        style={{
                                            borderColor: lineColor,
                                            backgroundColor: hereBuses.length > 0 ? lineColor : undefined,
                                        }}
                                    />
                                </div>
                                <div className="bus-live-stop-content">
                                    <div className="bus-live-stop-name">
                                        {stop.name}
                                        <span className="bus-live-stop-jump" aria-hidden="true">
                                            <FiChevronRight />
                                        </span>
                                    </div>
                                    {hereBuses.map((bus) => (
                                        <div
                                            key={bus.busId}
                                            className="bus-live-bus-tag"
                                            style={{
                                                backgroundColor: lineColor,
                                                color: getBadgeTextColor(lineColor),
                                            }}
                                        >
                                            {bus.plateNumber || kentkartCode}
                                            <span>· {bus.direction === '1' ? 'Dönüş' : 'Gidiş'}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="bus-empty-state compact">
                    Bu hat için durak çizgisi Kentkart&apos;tan alınamadı.
                </div>
            )}

            <div className="bus-source-footer">
                Canlı konum: Kentkart ({kentkartCode}) ·{' '}
                <a href={officialUrl} target="_blank" rel="noopener noreferrer">
                    Resmi harita
                </a>
            </div>
        </div>
    );
};
