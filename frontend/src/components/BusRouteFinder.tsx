import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiNavigation, FiRepeat } from 'react-icons/fi';
import type { BusLineSummary } from '../services/busService';
import {
    findDirectRoutes,
    findNearestStops,
    getBadgeTextColor,
    getStopArrivals,
    getStopById,
    resolveMunicipalitySlug,
    searchStops,
    STUDENT_ROUTE_PRESETS,
    type KentkartStop,
    type StopArrivalsResult,
} from '../services/kentkartService';

interface BusRouteFinderProps {
    availableLines: BusLineSummary[];
    onOpenLine: (slug: string) => void;
    onOpenStop: (stopId: string) => void;
}

interface StopAutocompleteFieldProps {
    label: string;
    placeholder: string;
    selectedStop: KentkartStop | null;
    query: string;
    onQueryChange: (val: string) => void;
    onSelectStop: (stop: KentkartStop) => void;
    onClear: () => void;
    rightAction?: React.ReactNode;
}

const StopAutocompleteField = ({
    label,
    placeholder,
    selectedStop,
    query,
    onQueryChange,
    onSelectStop,
    onClear,
    rightAction,
}: StopAutocompleteFieldProps) => {
    const [open, setOpen] = useState(false);
    const wrapRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        const handleOutside = (e: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const suggestions = useMemo(() => searchStops(query, 8), [query]);

    return (
        <div className="bus-rf-field" ref={wrapRef}>
            <div className="bus-rf-label-row">
                <label className="bus-rf-label">{label}</label>
                {rightAction}
            </div>
            <div className="bus-rf-input-box">
                <input
                    type="text"
                    value={query}
                    placeholder={placeholder}
                    onFocus={() => setOpen(true)}
                    onChange={(e) => {
                        onQueryChange(e.target.value);
                        setOpen(true);
                    }}
                    aria-label={label}
                />
                {(query || selectedStop) && (
                    <button
                        type="button"
                        className="bus-search-clear"
                        onClick={() => {
                            onClear();
                            setOpen(true);
                        }}
                        aria-label={`${label} temizle`}
                    >
                        ×
                    </button>
                )}
            </div>

            {open && suggestions.length > 0 && (
                <div className="bus-rf-dropdown" role="listbox" aria-label={`${label} önerileri`}>
                    {suggestions.map((stop) => {
                        const dirHint = stop.nextStop
                            ? `${stop.nextStop} yönü`
                            : stop.directionHint
                                ? stop.directionHint
                                : `Durak #${stop.id}`;
                        return (
                            <button
                                key={stop.id}
                                type="button"
                                className="bus-rf-option"
                                onClick={() => {
                                    onSelectStop(stop);
                                    setOpen(false);
                                }}
                            >
                                <div className="bus-rf-option-main">
                                    <strong>{stop.name}</strong>
                                    <span>{dirHint}</span>
                                </div>
                                <small>{stop.routes.length} hat</small>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export const BusRouteFinder = ({
    availableLines,
    onOpenLine,
    onOpenStop,
}: BusRouteFinderProps) => {
    const [fromStop, setFromStop] = useState<KentkartStop | null>(null);
    const [toStop, setToStop] = useState<KentkartStop | null>(null);
    const [fromQuery, setFromQuery] = useState('');
    const [toQuery, setToQuery] = useState('');

    const [locating, setLocating] = useState(false);
    const [locError, setLocError] = useState<string | null>(null);

    const [arrivalsByStopId, setArrivalsByStopId] = useState<Record<string, StopArrivalsResult>>({});
    const [loadingEtaKey, setLoadingEtaKey] = useState<string>('');

    const applyStop = useCallback((side: 'from' | 'to', stop: KentkartStop) => {
        if (side === 'from') {
            setFromStop(stop);
            setFromQuery(stop.name);
        } else {
            setToStop(stop);
            setToQuery(stop.name);
        }
    }, []);

    const handleSwap = () => {
        const nextFrom = toStop;
        const nextTo = fromStop;
        setFromStop(nextFrom);
        setToStop(nextTo);
        setFromQuery(nextFrom ? nextFrom.name : toQuery);
        setToQuery(nextTo ? nextTo.name : fromQuery);
    };

    const handleUseMyLocation = () => {
        if (typeof navigator === 'undefined' || !navigator.geolocation) {
            setLocError('Tarayıcınız konum özelliğini desteklemiyor.');
            return;
        }
        setLocating(true);
        setLocError(null);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setLocating(false);
                const nearest = findNearestStops(pos.coords.latitude, pos.coords.longitude, 1)[0];
                if (nearest) {
                    applyStop('from', nearest);
                } else {
                    setLocError('Yakınınızda durak bulunamadı.');
                }
            },
            () => {
                setLocating(false);
                setLocError('Konum alınamadı. İzin verdiğinizden emin olun.');
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
        );
    };

    const matches = useMemo(() => {
        if (!fromStop || !toStop) return [];
        return findDirectRoutes(fromStop.id, toStop.id);
    }, [fromStop, toStop]);

    // Fetch live ETA once per unique boarding stop (max 3 stops)
    const boardingIdsKey = useMemo(() => {
        const unique = Array.from(new Set(matches.map((m) => m.boardingStopId))).slice(0, 3);
        return unique.join(',');
    }, [matches]);

    useEffect(() => {
        if (!boardingIdsKey) return;
        const ids = boardingIdsKey.split(',');
        const controller = new AbortController();

        Promise.allSettled(ids.map((id) => getStopArrivals(id, controller.signal)))
            .then((results) => {
                if (controller.signal.aborted) return;
                const map: Record<string, StopArrivalsResult> = {};
                results.forEach((r, idx) => {
                    if (r.status === 'fulfilled') {
                        map[ids[idx]] = r.value;
                    }
                });
                setArrivalsByStopId(map);
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoadingEtaKey(boardingIdsKey);
            });

        return () => controller.abort();
    }, [boardingIdsKey]);

    const loadingEta = Boolean(boardingIdsKey) && loadingEtaKey !== boardingIdsKey;

    const getLiveEtaHint = (routeCode: string, dir: '0' | '1', boardingStopId: string) => {
        const data = arrivalsByStopId[boardingStopId];
        if (!data) return null;
        const approaching = data.approachingBuses.find(
            (b) => b.displayRouteCode === routeCode && b.direction === dir
        );
        if (approaching && approaching.timeDiffMinutes !== null) {
            return {
                live: true,
                text:
                    approaching.timeDiffMinutes <= 0
                        ? '< 1 dk sonra durakta'
                        : `${approaching.timeDiffMinutes} dk sonra durakta`,
            };
        }
        const scheduled = data.scheduledRoutes.find(
            (r) => r.displayRouteCode === routeCode && r.direction === dir
        );
        if (scheduled?.nextTripArrivalTime) {
            return {
                live: false,
                text: `Sıradaki ${scheduled.nextTripArrivalTime}`,
            };
        }
        return null;
    };

    const validPresets = useMemo(
        () =>
            STUDENT_ROUTE_PRESETS.filter(
                (p) => Boolean(getStopById(p.fromId)) && Boolean(getStopById(p.toId))
            ),
        []
    );

    return (
        <div className="bus-route-finder">
            {/* Hazır Öğrenci Kısayolları */}
            {validPresets.length > 0 && (
                <div className="bus-rf-presets">
                    {validPresets.map((preset) => (
                        <button
                            key={preset.label}
                            type="button"
                            className="bus-rf-preset-chip"
                            onClick={() => {
                                const f = getStopById(preset.fromId);
                                const t = getStopById(preset.toId);
                                if (f && t) {
                                    applyStop('from', f);
                                    applyStop('to', t);
                                }
                            }}
                        >
                            {preset.label}
                        </button>
                    ))}
                </div>
            )}

            {/* Nereden -> Nereye Formu */}
            <div className="bus-rf-form">
                <StopAutocompleteField
                    label="Nereden"
                    placeholder="Başlangıç durağı seç (ör. Elbi KYK)"
                    selectedStop={fromStop}
                    query={fromQuery}
                    onQueryChange={(v) => {
                        setFromQuery(v);
                        if (fromStop && v !== fromStop.name) setFromStop(null);
                    }}
                    onSelectStop={(stop) => applyStop('from', stop)}
                    onClear={() => {
                        setFromStop(null);
                        setFromQuery('');
                    }}
                    rightAction={
                        <button
                            type="button"
                            className="bus-rf-gps-link"
                            onClick={handleUseMyLocation}
                            disabled={locating}
                        >
                            <FiNavigation aria-hidden="true" /> {locating ? 'Konum...' : 'Konumum'}
                        </button>
                    }
                />

                <div className="bus-rf-swap-row">
                    <button
                        type="button"
                        className="bus-rf-swap-btn"
                        onClick={handleSwap}
                        title="Başlangıç ve varış duraklarını değiştir"
                        aria-label="Durakları değiştir"
                    >
                        <FiRepeat aria-hidden="true" /> Yönü değiştir
                    </button>
                </div>

                <StopAutocompleteField
                    label="Nereye"
                    placeholder="Varış durağı seç (ör. İskele, 17 Burda)"
                    selectedStop={toStop}
                    query={toQuery}
                    onQueryChange={(v) => {
                        setToQuery(v);
                        if (toStop && v !== toStop.name) setToStop(null);
                    }}
                    onSelectStop={(stop) => applyStop('to', stop)}
                    onClear={() => {
                        setToStop(null);
                        setToQuery('');
                    }}
                />
            </div>

            {locError && (
                <div className="bus-location-error" role="alert">
                    {locError}
                </div>
            )}

            {/* Sonuçlar */}
            {!fromStop || !toStop ? (
                <div className="bus-empty-state compact">
                    Başlangıç ve varış duraklarını seçerek direkt giden hatları, tahmini süreyi ve canlı varışı anında görebilirsiniz.
                </div>
            ) : fromStop.id === toStop.id ? (
                <div className="bus-empty-state compact">
                    Farklı bir varış durağı seçin.
                </div>
            ) : matches.length === 0 ? (
                <div className="bus-empty-state compact">
                    Bu iki durak arasında aktarmasız tek hat bulunamadı.
                    <span className="bus-empty-sub">
                        İskele veya Kampüs Kapı üzerinden aktarma yaparak ulaşabilirsiniz.
                    </span>
                </div>
            ) : (
                <div className="bus-rf-results">
                    <div className="bus-section-heading">
                        <span>Aktarmasız Hatlar ({matches.length})</span>
                        {loadingEta && <small className="bus-rf-eta-loading">Canlı varış alınıyor...</small>}
                    </div>

                    {matches.map((m) => {
                        const matchedSlug = resolveMunicipalitySlug(m.code, availableLines);
                        const eta = getLiveEtaHint(m.code, m.dir, m.boardingStopId);
                        return (
                            <div key={`${m.code}-${m.dir}-${m.boardingStopId}`} className="bus-rf-card">
                                <div className="bus-rf-card-top">
                                    <span
                                        className="bus-code-badge compact"
                                        style={{
                                            backgroundColor: m.color,
                                            color: getBadgeTextColor(m.color),
                                        }}
                                    >
                                        {m.code}
                                    </span>
                                    <div className="bus-rf-card-title">
                                        <strong>~{m.estimatedMinutes} dk · {m.stopCount} durak</strong>
                                        <span>{m.headSign}</span>
                                    </div>
                                    {eta && (
                                        <span className={`bus-eta-pill small ${eta.live ? 'soon' : 'scheduled'}`}>
                                            {eta.text}
                                        </span>
                                    )}
                                </div>

                                <div className="bus-rf-card-meta">
                                    <span>
                                        Biniş: <strong>{m.boardingStopName}</strong>
                                        {m.boardingNextStop ? ` (${m.boardingNextStop} yönü)` : ''}
                                    </span>
                                    <span>
                                        İniş: <strong>{m.alightingStopName}</strong>
                                    </span>
                                </div>

                                <div className="bus-rf-card-actions">
                                    {matchedSlug && (
                                        <button
                                            type="button"
                                            className="bus-rf-action-btn primary"
                                            onClick={() => onOpenLine(matchedSlug)}
                                        >
                                            Canlı takip
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        className="bus-rf-action-btn"
                                        onClick={() => onOpenStop(m.boardingStopId)}
                                    >
                                        Durak panosu
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <div className="bus-source-footer">
                Tahmini süreler Kentkart güzergâh verilerine göre hesaplanır.
            </div>
        </div>
    );
};
