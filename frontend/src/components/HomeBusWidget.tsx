import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import {
    getBadgeTextColor,
    getFavoriteStopIds,
    getQuickCampusStops,
    getStopArrivals,
    getStopById,
    type KentkartStop,
    type StopArrivalsResult,
} from '../services/kentkartService';
import {
    getHomePinnedStopId,
    saveHomePinnedStopId,
} from '../services/homeLayoutService';

const POLL_INTERVAL_MS = 20000;
const FALLBACK_STOP_ID = '474'; // KAMPÜS KAPI

interface HomeBusWidgetProps {
    onOpenBusStop: (stopId: string) => void;
}

export function HomeBusWidget({ onOpenBusStop }: HomeBusWidgetProps) {
    const [pinnedStopId, setPinnedStopId] = useState<string>(() => {
        const pinned = getHomePinnedStopId();
        if (pinned && getStopById(pinned)) return pinned;
        const fav = getFavoriteStopIds()[0];
        if (fav && getStopById(fav)) return fav;
        return getStopById(FALLBACK_STOP_ID)?.id || getQuickCampusStops()[0]?.id || FALLBACK_STOP_ID;
    });

    const [pickingStop, setPickingStop] = useState(false);
    const [arrivals, setArrivals] = useState<StopArrivalsResult | null>(null);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const abortRef = useRef<AbortController | null>(null);

    const stopMeta = useMemo(() => getStopById(pinnedStopId), [pinnedStopId]);

    const pickerStops = useMemo<KentkartStop[]>(() => {
        const seen = new Set<string>();
        const list: KentkartStop[] = [];
        for (const id of getFavoriteStopIds()) {
            const s = getStopById(id);
            if (s && !seen.has(s.id)) {
                seen.add(s.id);
                list.push(s);
            }
        }
        for (const s of getQuickCampusStops()) {
            if (!seen.has(s.id)) {
                seen.add(s.id);
                list.push(s);
            }
        }
        return list;
    }, []);

    const loadArrivals = useCallback(async (stopId: string, silent = false) => {
        if (abortRef.current) abortRef.current.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        if (!silent) setLoading(true);
        setFailed(false);

        try {
            const data = await getStopArrivals(stopId, controller.signal);
            if (!controller.signal.aborted) {
                setArrivals(data);
            }
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            if (!controller.signal.aborted) setFailed(true);
        } finally {
            if (!controller.signal.aborted) setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadArrivals(pinnedStopId, false);

        const intervalId = window.setInterval(() => {
            if (!document.hidden) {
                void loadArrivals(pinnedStopId, true);
            }
        }, POLL_INTERVAL_MS);

        const onVisibility = () => {
            if (!document.hidden) {
                void loadArrivals(pinnedStopId, true);
            }
        };
        document.addEventListener('visibilitychange', onVisibility);

        return () => {
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', onVisibility);
            abortRef.current?.abort();
        };
    }, [pinnedStopId, loadArrivals]);

    const handleChooseStop = (stopId: string) => {
        saveHomePinnedStopId(stopId);
        setPinnedStopId(stopId);
        setPickingStop(false);
    };

    const topApproaching = arrivals?.approachingBuses.slice(0, 3) || [];
    const topScheduled =
        arrivals?.scheduledRoutes.filter((r) => Boolean(r.nextTripArrivalTime)).slice(0, 3) || [];
    const dirHint = stopMeta?.nextStop ? `${stopMeta.nextStop} yönü` : stopMeta?.directionHint || '';

    return (
        <section className="day-panel day-live-bus">
            <div className="day-heading">
                <h2 className="day-live-bus-title">
                    <span className={`day-live-dot ${failed ? 'offline' : ''}`} aria-hidden="true" />
                    Canlı Durağım
                </h2>
                <div className="day-live-bus-actions">
                    <button
                        type="button"
                        className="day-link"
                        aria-expanded={pickingStop}
                        onClick={() => setPickingStop((v) => !v)}
                    >
                        {pickingStop ? 'Kapat' : 'Değiştir'}
                    </button>
                    <button
                        type="button"
                        className="day-link"
                        onClick={() => onOpenBusStop(pinnedStopId)}
                    >
                        Tümü
                    </button>
                </div>
            </div>

            {pickingStop && (
                <div className="day-bus-picker" role="listbox" aria-label="Durak seç">
                    {pickerStops.map((stop) => (
                        <button
                            key={stop.id}
                            type="button"
                            className={stop.id === pinnedStopId ? 'active' : ''}
                            onClick={() => handleChooseStop(stop.id)}
                        >
                            <strong>{stop.name}</strong>
                            <span>{stop.nextStop ? `${stop.nextStop} yönü` : stop.directionHint}</span>
                        </button>
                    ))}
                </div>
            )}

            <button
                type="button"
                className="day-bus-body"
                onClick={() => onOpenBusStop(pinnedStopId)}
            >
                <div className="day-bus-stop-row">
                    <div>
                        <strong className="day-bus-stop-name">
                            {arrivals?.stopName || stopMeta?.name || `Durak ${pinnedStopId}`}
                        </strong>
                        {dirHint && <small className="day-bus-stop-dir">{dirHint}</small>}
                    </div>
                    <FiChevronRight />
                </div>

                {loading && !arrivals ? (
                    <div className="day-bus-note">Canlı otobüsler alınıyor…</div>
                ) : failed && !arrivals ? (
                    <div className="day-bus-note">Canlı veri alınamadı · Durak panosunu aç</div>
                ) : topApproaching.length > 0 ? (
                    <div className="day-bus-arrivals">
                        {topApproaching.map((bus) => {
                            const eta =
                                bus.timeDiffMinutes === null
                                    ? '—'
                                    : bus.timeDiffMinutes <= 0
                                        ? '< 1 dk'
                                        : `${bus.timeDiffMinutes} dk`;
                            return (
                                <div key={`${bus.busId}-${bus.displayRouteCode}`} className="day-bus-row">
                                    <span
                                        className="day-bus-badge"
                                        style={{
                                            backgroundColor: bus.routeColor,
                                            color: getBadgeTextColor(bus.routeColor),
                                        }}
                                    >
                                        {bus.displayRouteCode}
                                    </span>
                                    <span className="day-bus-row-label">
                                        {bus.headSign || bus.displayName}
                                    </span>
                                    <strong className={`day-bus-eta ${bus.timeDiffMinutes !== null && bus.timeDiffMinutes <= 3 ? 'soon' : ''}`}>
                                        {eta}
                                    </strong>
                                </div>
                            );
                        })}
                    </div>
                ) : topScheduled.length > 0 ? (
                    <div className="day-bus-scheduled-wrap">
                        <span className="day-bus-note">Şu an yaklaşan araç yok · Sıradaki seferler:</span>
                        <div className="day-bus-scheduled-pills">
                            {topScheduled.map((r) => (
                                <span key={`${r.routeCode}-${r.direction}`} className="day-bus-sched-pill">
                                    <b
                                        style={{
                                            backgroundColor: r.routeColor,
                                            color: getBadgeTextColor(r.routeColor),
                                        }}
                                    >
                                        {r.displayRouteCode}
                                    </b>
                                    <span>{r.nextTripArrivalTime}</span>
                                </span>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="day-bus-note">Şu an yaklaşan araç yok · Saatleri gör</div>
                )}
            </button>
        </section>
    );
}
