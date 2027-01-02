import { useCallback, useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FiMaximize2, FiNavigation } from 'react-icons/fi';
import { useTheme } from '../context/ThemeContext';
import { getBadgeTextColor, getRouteColor, getRouteDirectionInfo } from '../services/kentkartService';

export interface MapPolylineItem {
    points: [number, number][];
    color: string;
    dashed?: boolean;
}

export interface MapStopItem {
    id: string;
    name: string;
    lat: number;
    lng: number;
    seq?: number;
    dirHint?: string;
    routes?: string[];
    distanceLabel?: string;
}

export interface MapBusItem {
    id: string;
    routeCode: string;
    color: string;
    lat: number;
    lng: number;
    bearing?: number | null;
    plate?: string;
    label?: string;
    stopName?: string;
    etaMinutes?: number | null;
    stopDiff?: number | null;
    disabledPerson?: boolean;
    capacityColor?: string;
    direction?: string;
    directionLabel?: string;
}

export interface LiveBusMapProps {
    mode: 'route' | 'stop' | 'discover';
    routeColor?: string;
    polylines?: MapPolylineItem[];
    stops?: MapStopItem[];
    highlightedStop?: { id: string; name: string; lat: number; lng: number } | null;
    buses: MapBusItem[];
    focusedBusId?: string | null;
    userLocation?: { lat: number; lng: number } | null;
    onStopSelect?: (stopId: string) => void;
    onRequestLocation?: () => void;
    height?: number;
    fitKey?: string;
}

const DEFAULT_CENTER: [number, number] = [40.146601, 26.408558];
const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> &middot; Kentkart';

function escapeHtml(raw: string): string {
    return raw.replace(/[&<>"']/g, (ch) => {
        switch (ch) {
            case '&': return '&amp;';
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '"': return '&quot;';
            case "'": return '&#39;';
            default: return ch;
        }
    });
}

function buildBusIcon(bus: MapBusItem, mode: 'route' | 'stop' | 'discover', isFocused: boolean): L.DivIcon {
    const bg = bus.color || '#2563eb';
    const fg = getBadgeTextColor(bg);
    const hasBearing = typeof bus.bearing === 'number' && Number.isFinite(bus.bearing);
    const etaLabel =
        mode === 'stop' && typeof bus.etaMinutes === 'number'
            ? bus.etaMinutes <= 0
                ? '<1dk'
                : `${bus.etaMinutes}dk`
            : '';
    const pillText = etaLabel
        ? `${escapeHtml(bus.routeCode)} · ${escapeHtml(etaLabel)}`
        : escapeHtml(bus.routeCode);

    const arrowHtml = hasBearing
        ? `<span class="kk-bus-arrow-wrap" style="transform: rotate(${Math.round(bus.bearing as number)}deg)"><span class="kk-bus-arrow" style="border-bottom-color: ${escapeHtml(bg)}"></span></span>`
        : '';

    return L.divIcon({
        className: `kk-bus-icon-root ${isFocused ? 'focused' : ''}`,
        html: `<div class="kk-bus-marker">${arrowHtml}<span class="kk-bus-pill" style="background:${escapeHtml(bg)};color:${escapeHtml(fg)}">${pillText}</span></div>`,
        iconSize: [etaLabel ? 78 : 48, 36],
        iconAnchor: [etaLabel ? 39 : 24, 18],
        popupAnchor: [0, -18],
    });
}

function buildBusPopupHtml(bus: MapBusItem): string {
    const lines: string[] = [];
    const bg = escapeHtml(bus.color || '#2563eb');
    const fg = escapeHtml(getBadgeTextColor(bus.color || '#2563eb'));
    const dirLabel =
        bus.directionLabel ||
        (bus.direction === '0' || bus.direction === '1'
            ? getRouteDirectionInfo(bus.routeCode, bus.direction).towardLabel
            : '');

    lines.push(
        `<div class="kk-popup-head"><span class="kk-popup-badge" style="background:${bg};color:${fg}">${escapeHtml(bus.routeCode)}</span><strong>${escapeHtml(bus.label || bus.routeCode)}</strong></div>`
    );

    if (typeof bus.etaMinutes === 'number') {
        const etaTxt = bus.etaMinutes <= 0 ? '1 dk içinde' : `${bus.etaMinutes} dk`;
        const stopsTxt = typeof bus.stopDiff === 'number' ? ` · ${bus.stopDiff} durak` : '';
        lines.push(`<div class="kk-popup-eta">Varış: <strong>${escapeHtml(etaTxt)}</strong>${escapeHtml(stopsTxt)}</div>`);
    }

    if (dirLabel) {
        lines.push(`<div class="kk-popup-row">Yön: <strong>${escapeHtml(dirLabel)}</strong></div>`);
    }
    if (bus.plate) {
        lines.push(`<div class="kk-popup-row">Plaka: <strong>${escapeHtml(bus.plate)}</strong></div>`);
    }
    if (bus.stopName) {
        lines.push(`<div class="kk-popup-row">Konum: <strong>${escapeHtml(bus.stopName)}</strong> civarı</div>`);
    }

    const badges: string[] = [];
    if (bus.disabledPerson) badges.push('Engelli erişimli');
    if (bus.capacityColor) {
        badges.push(
            `<span class="kk-cap-dot" style="background:${escapeHtml(bus.capacityColor)}"></span> Doluluk`
        );
    }
    if (badges.length > 0) {
        lines.push(`<div class="kk-popup-tags">${badges.join(' · ')}</div>`);
    }

    return `<div class="kk-popup">${lines.join('')}</div>`;
}

function buildStopPopupHtml(
    stop: MapStopItem,
    selectable: boolean,
    isHighlighted = false
): string {
    const seqPrefix = typeof stop.seq === 'number' ? `<span class="kk-popup-seq">#${stop.seq}</span>` : '';
    const title = isHighlighted ? `${escapeHtml(stop.name)} (Seçili Durak)` : escapeHtml(stop.name);
    const dirHtml = stop.dirHint
        ? `<div class="kk-popup-dir">${escapeHtml(stop.dirHint)}</div>`
        : '';
    const distHtml = stop.distanceLabel
        ? `<div class="kk-popup-dist">${escapeHtml(stop.distanceLabel)}</div>`
        : '';
    let routesHtml = '';
    if (stop.routes && stop.routes.length > 0) {
        const shown = stop.routes.slice(0, 5);
        const extra = stop.routes.length - shown.length;
        const pills = shown.map((code) => {
            const bg = getRouteColor(code);
            const fg = getBadgeTextColor(bg);
            return `<span class="kk-popup-route-pill" style="background:${escapeHtml(bg)};color:${escapeHtml(fg)}">${escapeHtml(code)}</span>`;
        });
        if (extra > 0) {
            pills.push(`<span class="kk-popup-route-pill more">+${extra}</span>`);
        }
        routesHtml = `<div class="kk-popup-routes">${pills.join('')}</div>`;
    }
    const btn =
        selectable && !isHighlighted
            ? `<button type="button" class="kk-popup-action" data-stop-id="${escapeHtml(stop.id)}">Duraktaki otobüsleri gör</button>`
            : '';
    return `<div class="kk-popup"><div class="kk-popup-stop-title">${seqPrefix}<strong>${title}</strong></div>${dirHtml}${distHtml}${routesHtml}${btn}</div>`;
}

export default function LiveBusMap({
    mode,
    routeColor = '#2563eb',
    polylines = [],
    stops = [],
    highlightedStop = null,
    buses,
    focusedBusId = null,
    userLocation = null,
    onStopSelect,
    onRequestLocation,
    height = 340,
    fitKey = '',
}: LiveBusMapProps) {
    const { theme } = useTheme();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const routeLayerRef = useRef<L.LayerGroup | null>(null);
    const busLayerRef = useRef<L.LayerGroup | null>(null);
    const userLayerRef = useRef<L.LayerGroup | null>(null);
    const busMarkersRef = useRef<Map<string, L.Marker>>(new Map());
    const lastFitKeyRef = useRef<string>('');
    const desiredFitKeyRef = useRef<string>('');
    const fitFnRef = useRef<() => boolean>(() => false);
    const onStopSelectRef = useRef(onStopSelect);
    useEffect(() => {
        onStopSelectRef.current = onStopSelect;
    }, [onStopSelect]);

    const fitCurrentContent = useCallback((): boolean => {
        const map = mapRef.current;
        if (!map) return false;
        map.invalidateSize({ animate: false });
        const size = map.getSize();
        if (size.x < 20 || size.y < 20) return false;

        const bounds = L.latLngBounds([]);
        for (const pl of polylines) {
            for (const pt of pl.points) bounds.extend(pt);
        }
        for (const s of stops) bounds.extend([s.lat, s.lng]);
        if (highlightedStop) bounds.extend([highlightedStop.lat, highlightedStop.lng]);
        if (mode === 'stop') {
            for (const b of buses) {
                if (b.lat && b.lng) bounds.extend([b.lat, b.lng]);
            }
            if (userLocation) bounds.extend([userLocation.lat, userLocation.lng]);
        } else if (mode === 'discover' && userLocation) {
            bounds.extend([userLocation.lat, userLocation.lng]);
        }

        if (bounds.isValid()) {
            const ne = bounds.getNorthEast();
            const sw = bounds.getSouthWest();
            if (ne.equals(sw)) {
                map.setView(ne, 15, { animate: false });
            } else {
                map.fitBounds(bounds, {
                    padding: [22, 22],
                    maxZoom: mode === 'stop' ? 16 : 15,
                    animate: false,
                });
            }
            return true;
        }
        map.setView(DEFAULT_CENTER, 13, { animate: false });
        return false;
    }, [polylines, stops, highlightedStop, buses, mode, userLocation]);

    useEffect(() => {
        fitFnRef.current = fitCurrentContent;
    }, [fitCurrentContent]);

    // Initialize Leaflet map once
    useEffect(() => {
        const el = containerRef.current;
        if (!el || mapRef.current) return;

        const map = L.map(el, {
            center: DEFAULT_CENTER,
            zoom: 13,
            zoomControl: true,
            attributionControl: true,
            scrollWheelZoom: false,
            zoomSnap: 0.1,
            zoomDelta: 1,
        });
        map.attributionControl.setPrefix(false);

        L.tileLayer(OSM_TILE_URL, {
            maxZoom: 19,
            attribution: TILE_ATTRIBUTION,
        }).addTo(map);

        routeLayerRef.current = L.layerGroup().addTo(map);
        userLayerRef.current = L.layerGroup().addTo(map);
        busLayerRef.current = L.layerGroup().addTo(map);
        mapRef.current = map;

        const handlePopupOpen = (evt: L.PopupEvent) => {
            const popupEl = evt.popup.getElement();
            if (!popupEl) return;
            const btn = popupEl.querySelector<HTMLButtonElement>('[data-stop-id]');
            if (!btn) return;
            btn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                const stopId = btn.getAttribute('data-stop-id');
                if (stopId && onStopSelectRef.current) {
                    map.closePopup();
                    onStopSelectRef.current(stopId);
                }
            };
        };

        map.on('popupopen', handlePopupOpen);

        // One-handed double-tap-hold-and-drag zoom (drag down = zoom in, drag up = zoom out)
        const DOUBLE_TAP_WINDOW_MS = 320;
        const TAP_MAX_DURATION_MS = 260;
        const TAP_MAX_MOVE_PX = 18;
        const DOUBLE_TAP_MAX_DIST_PX = 48;
        const DRAG_START_THRESHOLD_PX = 6;
        const PX_PER_ZOOM_LEVEL = 110;

        let lastTapTime = 0;
        let lastTapX = 0;
        let lastTapY = 0;
        let firstTapStartX = 0;
        let firstTapStartY = 0;
        let firstTapStartTime = 0;
        let firstTapMovedTooMuch = false;
        let isSecondTapCandidate = false;
        let isZoomDragging = false;
        let startY = 0;
        let startZoom = 13;
        let draggingWasEnabled = true;
        let reenableDblClickTimer: number | null = null;

        const isIgnoredMapControlTarget = (target: EventTarget | null): boolean => {
            if (!(target instanceof Element)) return false;
            return Boolean(
                target.closest('.leaflet-control, .bus-map-controls, .leaflet-popup, button, a')
            );
        };

        const abortZoomDrag = () => {
            if (isZoomDragging) {
                if (draggingWasEnabled && !map.dragging.enabled()) {
                    map.dragging.enable();
                }
                if (reenableDblClickTimer !== null) {
                    window.clearTimeout(reenableDblClickTimer);
                }
                reenableDblClickTimer = window.setTimeout(() => {
                    reenableDblClickTimer = null;
                    if (mapRef.current) {
                        mapRef.current.doubleClickZoom.enable();
                    }
                }, 350);
            }
            isSecondTapCandidate = false;
            isZoomDragging = false;
            firstTapStartTime = 0;
        };

        const onTouchStart = (e: TouchEvent) => {
            if (e.touches.length > 1) {
                abortZoomDrag();
                return;
            }
            if (e.touches.length !== 1 || isIgnoredMapControlTarget(e.target)) {
                firstTapStartTime = 0;
                return;
            }

            const t = e.touches[0];
            const now = Date.now();
            const isDoubleTap =
                lastTapTime > 0 &&
                now - lastTapTime <= DOUBLE_TAP_WINDOW_MS &&
                Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) <= DOUBLE_TAP_MAX_DIST_PX;

            if (isDoubleTap) {
                isSecondTapCandidate = true;
                isZoomDragging = false;
                startY = t.clientY;
                startZoom = map.getZoom();
                draggingWasEnabled = map.dragging.enabled();
                firstTapStartTime = 0;
            } else {
                isSecondTapCandidate = false;
                isZoomDragging = false;
                firstTapStartX = t.clientX;
                firstTapStartY = t.clientY;
                firstTapStartTime = now;
                firstTapMovedTooMuch = false;
            }
        };

        const onTouchMove = (e: TouchEvent) => {
            if (e.touches.length > 1) {
                abortZoomDrag();
                return;
            }
            if (e.touches.length !== 1) return;

            const t = e.touches[0];
            if (isSecondTapCandidate) {
                const dy = t.clientY - startY;
                if (!isZoomDragging && Math.abs(dy) >= DRAG_START_THRESHOLD_PX) {
                    isZoomDragging = true;
                    if (reenableDblClickTimer !== null) {
                        window.clearTimeout(reenableDblClickTimer);
                        reenableDblClickTimer = null;
                    }
                    map.dragging.disable();
                    map.doubleClickZoom.disable();
                }
                if (isZoomDragging) {
                    if (e.cancelable) e.preventDefault();
                    const deltaZoom = dy / PX_PER_ZOOM_LEVEL;
                    const minZoom = map.getMinZoom();
                    const maxZoom = map.getMaxZoom();
                    const targetZoom = Math.min(maxZoom, Math.max(minZoom, startZoom + deltaZoom));
                    map.setZoom(targetZoom, { animate: false });
                }
            } else if (firstTapStartTime > 0 && !firstTapMovedTooMuch) {
                if (Math.hypot(t.clientX - firstTapStartX, t.clientY - firstTapStartY) > TAP_MAX_MOVE_PX) {
                    firstTapMovedTooMuch = true;
                }
            }
        };

        const onTouchEnd = (e: TouchEvent) => {
            if (isZoomDragging) {
                if (e.cancelable) e.preventDefault();
                lastTapTime = 0;
                abortZoomDrag();
                return;
            }

            if (isSecondTapCandidate) {
                lastTapTime = 0;
                isSecondTapCandidate = false;
                firstTapStartTime = 0;
                return;
            }

            if (
                e.type === 'touchend' &&
                firstTapStartTime > 0 &&
                !firstTapMovedTooMuch &&
                Date.now() - firstTapStartTime <= TAP_MAX_DURATION_MS
            ) {
                lastTapTime = Date.now();
                lastTapX = firstTapStartX;
                lastTapY = firstTapStartY;
            }
            firstTapStartTime = 0;
        };

        el.addEventListener('touchstart', onTouchStart, { passive: true });
        el.addEventListener('touchmove', onTouchMove, { passive: false });
        el.addEventListener('touchend', onTouchEnd, { passive: false });
        el.addEventListener('touchcancel', onTouchEnd, { passive: false });

        const resizeObserver = new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
            if (
                desiredFitKeyRef.current &&
                lastFitKeyRef.current !== desiredFitKeyRef.current
            ) {
                if (fitFnRef.current()) {
                    lastFitKeyRef.current = desiredFitKeyRef.current;
                }
            }
        });
        resizeObserver.observe(el);

        const timer = window.setTimeout(() => {
            map.invalidateSize({ animate: false });
            if (desiredFitKeyRef.current && fitFnRef.current()) {
                lastFitKeyRef.current = desiredFitKeyRef.current;
            }
        }, 160);

        const busMarkers = busMarkersRef.current;
        return () => {
            window.clearTimeout(timer);
            if (reenableDblClickTimer !== null) {
                window.clearTimeout(reenableDblClickTimer);
            }
            el.removeEventListener('touchstart', onTouchStart);
            el.removeEventListener('touchmove', onTouchMove);
            el.removeEventListener('touchend', onTouchEnd);
            el.removeEventListener('touchcancel', onTouchEnd);
            resizeObserver.disconnect();
            map.off('popupopen', handlePopupOpen);
            map.remove();
            mapRef.current = null;
            routeLayerRef.current = null;
            busLayerRef.current = null;
            userLayerRef.current = null;
            busMarkers.clear();
        };
    }, []);

    // Draw route polylines & stop pins (separate layer so 15s bus polls never flicker them)
    useEffect(() => {
        const layer = routeLayerRef.current;
        if (!layer) return;
        layer.clearLayers();

        for (const pl of polylines) {
            if (pl.points.length < 2) continue;
            L.polyline(pl.points, {
                color: pl.color || routeColor,
                weight: 4.5,
                opacity: pl.dashed ? 0.72 : 0.88,
                dashArray: pl.dashed ? '7, 7' : undefined,
                lineJoin: 'round',
                lineCap: 'round',
            }).addTo(layer);
        }

        const selectable = Boolean(onStopSelect);
        const isDiscover = mode === 'discover';
        for (const stop of stops) {
            const isHighlighted = highlightedStop?.id === stop.id;
            if (isHighlighted) continue;
            const marker = L.circleMarker([stop.lat, stop.lng], {
                radius: isDiscover ? 7.5 : 4.5,
                color: '#ffffff',
                weight: isDiscover ? 2.2 : 1.8,
                fillColor: isDiscover ? '#0a72e8' : routeColor,
                fillOpacity: 0.95,
            });
            if (isDiscover) {
                marker.bindTooltip(escapeHtml(stop.name), {
                    direction: 'top',
                    offset: [0, -6],
                });
            }
            marker.bindPopup(buildStopPopupHtml(stop, selectable, false));
            marker.addTo(layer);
        }

        if (highlightedStop) {
            const pinIcon = L.divIcon({
                className: 'kk-stop-pin-root',
                html: `<div class="kk-stop-pin" title="${escapeHtml(highlightedStop.name)}"><span class="kk-stop-pin-core"></span></div>`,
                iconSize: [28, 28],
                iconAnchor: [14, 14],
                popupAnchor: [0, -14],
            });
            L.marker([highlightedStop.lat, highlightedStop.lng], {
                icon: pinIcon,
                zIndexOffset: 300,
            })
                .bindPopup(buildStopPopupHtml(highlightedStop, false, true))
                .addTo(layer);
        }
    }, [polylines, stops, highlightedStop, routeColor, onStopSelect, mode]);

    // Fit bounds only when the viewed route/stop key changes (stable against inline buses={[]})
    const hasGeometry =
        polylines.some((p) => p.points.length > 1) ||
        stops.length > 0 ||
        Boolean(highlightedStop);
    const effectiveFitKey =
        fitKey || `${mode}:${highlightedStop?.id || ''}:${polylines.length}:${stops.length}`;

    useEffect(() => {
        if (!hasGeometry) return;
        desiredFitKeyRef.current = effectiveFitKey;
        if (lastFitKeyRef.current === effectiveFitKey) return;

        const raf = window.requestAnimationFrame(() => {
            if (fitFnRef.current()) {
                lastFitKeyRef.current = effectiveFitKey;
            }
        });
        const refitTimer = window.setTimeout(() => {
            if (desiredFitKeyRef.current === effectiveFitKey && fitFnRef.current()) {
                lastFitKeyRef.current = effectiveFitKey;
            }
        }, 180);
        return () => {
            window.cancelAnimationFrame(raf);
            window.clearTimeout(refitTimer);
        };
    }, [effectiveFitKey, hasGeometry]);

    // Draw live buses without touching polylines or resetting map pan/zoom
    useEffect(() => {
        const layer = busLayerRef.current;
        if (!layer) return;
        layer.clearLayers();
        busMarkersRef.current.clear();

        for (const bus of buses) {
            if (!bus.lat || !bus.lng) continue;
            const isFocused = focusedBusId === bus.id;
            const marker = L.marker([bus.lat, bus.lng], {
                icon: buildBusIcon(bus, mode, isFocused),
                zIndexOffset: isFocused ? 1000 : 500,
            });
            marker.bindPopup(buildBusPopupHtml(bus));
            marker.addTo(layer);
            busMarkersRef.current.set(bus.id, marker);
        }
    }, [buses, mode, focusedBusId]);

    // Draw user GPS marker
    useEffect(() => {
        const layer = userLayerRef.current;
        if (!layer) return;
        layer.clearLayers();
        if (!userLocation) return;

        const userIcon = L.divIcon({
            className: 'kk-user-dot-root',
            html: '<div class="kk-user-dot"><span class="kk-user-pulse"></span><span class="kk-user-core"></span></div>',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
        });
        L.marker([userLocation.lat, userLocation.lng], {
            icon: userIcon,
            zIndexOffset: 400,
            interactive: false,
        }).addTo(layer);
    }, [userLocation]);

    // Fly to focused bus when selected from arrival board or bus strip
    useEffect(() => {
        if (!focusedBusId) return;
        const map = mapRef.current;
        const marker = busMarkersRef.current.get(focusedBusId);
        if (!map || !marker) return;
        const latLng = marker.getLatLng();
        map.flyTo(latLng, Math.max(map.getZoom(), 15), { duration: 0.55 });
        marker.openPopup();
    }, [focusedBusId]);

    return (
        <div
            className={`bus-map-shell ${theme === 'dark' ? 'theme-dark' : ''}`}
            data-no-tab-swipe="true"
        >
            <div
                ref={containerRef}
                className="bus-map-canvas"
                style={{ height: `${height}px` }}
                aria-label="Canlı otobüs haritası"
            />
            <div className="bus-map-controls">
                <button
                    type="button"
                    className="bus-map-ctrl-btn"
                    onClick={() => {
                        fitCurrentContent();
                    }}
                    title={mode === 'stop' ? 'Durağı ve araçları sığdır' : mode === 'discover' ? 'Durakları sığdır' : 'Tüm hattı sığdır'}
                >
                    <FiMaximize2 aria-hidden="true" /> Sığdır
                </button>
                {userLocation ? (
                    <button
                        type="button"
                        className="bus-map-ctrl-btn"
                        onClick={() => {
                            mapRef.current?.flyTo([userLocation.lat, userLocation.lng], 16, { duration: 0.45 });
                        }}
                        title="Konumuma git"
                    >
                        <FiNavigation aria-hidden="true" /> Konumum
                    </button>
                ) : onRequestLocation ? (
                    <button
                        type="button"
                        className="bus-map-ctrl-btn"
                        onClick={onRequestLocation}
                        title="Konumuma göre yakın durakları bul"
                    >
                        <FiNavigation aria-hidden="true" /> Konumum
                    </button>
                ) : null}
            </div>
        </div>
    );
}
