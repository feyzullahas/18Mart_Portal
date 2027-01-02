import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Home } from './components/Home';
// Keep global page styles in their original cascade order.
import './styles/Meals.css';
import './styles/Bus.css';
import './styles/Calendar.css';
import './styles/Schedule.css';
import { Auth } from './components/Auth';
import { InstallReminderBanner, InstallToast, useInstallPrompt } from './components/InstallPrompt';
import { UserMenu } from './components/UserMenu';
import './styles/ProfileSettings.css';
import { GlassSkeleton } from './components/GlassSkeleton';
import { FiHome, FiCalendar, FiBookOpen } from 'react-icons/fi';
import { MdRestaurantMenu } from 'react-icons/md';
import { FaBus } from 'react-icons/fa6';
import { type IconType } from 'react-icons';
import './App.css';
import './styles/Home.css';

function PageLoadError() {
    return (
        <div role="alert">
            <p>Sayfa yüklenemedi. Bağlantınızı kontrol edin.</p>
            <button type="button" onClick={() => window.location.reload()}>Yenile</button>
        </div>
    );
}

const Meals = lazy(() => import('./components/Meals')
    .then(m => ({ default: m.Meals ?? PageLoadError })).catch(() => ({ default: PageLoadError })));
const Bus = lazy(() => import('./components/Bus')
    .then(m => ({ default: m.Bus ?? PageLoadError })).catch(() => ({ default: PageLoadError })));
const Calendar = lazy(() => import('./components/Calendar')
    .then(m => ({ default: m.Calendar ?? PageLoadError })).catch(() => ({ default: PageLoadError })));
const Schedule = lazy(() => import('./components/Schedule')
    .then(m => ({ default: m.Schedule ?? PageLoadError })).catch(() => ({ default: PageLoadError })));
const ProfileSettings = lazy(() => import('./components/ProfileSettings')
    .then(m => ({ default: m.ProfileSettings ?? PageLoadError })).catch(() => ({ default: PageLoadError })));

type PortalPage = 'home' | 'meals' | 'calendar' | 'bus' | 'schedule' | 'profile';

interface NavItem {
    key: PortalPage;
    label: string;
    title: string;
    icon: IconType;
}

const NAV_ITEMS: NavItem[] = [
    { key: 'home', label: 'Ana Sayfa', title: 'Ana Sayfa', icon: FiHome },
    { key: 'meals', label: 'Yemek', title: 'Günün Yemek Menüsü', icon: MdRestaurantMenu },
    { key: 'bus', label: 'Otobüs', title: 'Otobüs Saatleri', icon: FaBus },
    { key: 'schedule', label: 'Program', title: 'Ders Programım', icon: FiBookOpen },
    { key: 'calendar', label: 'Takvim', title: 'Akademik Takvim', icon: FiCalendar },
];

const IGNORE_SWIPE_SELECTOR =
    'input, textarea, select, [contenteditable="true"], .leaflet-container, .bus-map-shell, .schedule-scroll-container, [data-no-tab-swipe="true"], [role="dialog"], .auth-modal-overlay, .home-customizer-overlay';

const shouldIgnoreSwipeTarget = (target: EventTarget | null, boundary: HTMLElement | null): boolean => {
    if (!(target instanceof Element)) return false;
    let node: Element | null = target;
    while (node && node !== boundary) {
        if (node.matches(IGNORE_SWIPE_SELECTOR)) return true;
        if (node instanceof HTMLElement && node.scrollWidth > node.clientWidth + 2) {
            const overflowX = window.getComputedStyle(node).overflowX;
            if (overflowX === 'auto' || overflowX === 'scroll') return true;
        }
        node = node.parentElement;
    }
    return false;
};

type PageTransitionDir = 'none' | 'left' | 'right';

const AppContent = () => {
    const { user, isLoading } = useAuth();
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [activePage, setActivePage] = useState<PortalPage>('home');
    const [pageTransitionDir, setPageTransitionDir] = useState<PageTransitionDir>('none');
    const [mealTab, setMealTab] = useState<'osem' | 'kyk'>('osem');
    const [calendarOpenToken, setCalendarOpenToken] = useState<number>();
    const [closeTopMenuToken, setCloseTopMenuToken] = useState(0);
    const [homeCustomizeOpen, setHomeCustomizeOpen] = useState(false);
    const [busNav, setBusNav] = useState<{ mode?: 'lines' | 'stops' | 'route'; stopId?: string | null; token?: number }>({});
    const [isBottomNavCompact, setIsBottomNavCompact] = useState(false);
    const [isOffline, setIsOffline] = useState(() =>
        typeof navigator !== 'undefined' ? !navigator.onLine : false
    );
    const lastScrollYRef = useRef(0);
    const mainSwipeRef = useRef<HTMLElement | null>(null);
    const pagePanelRef = useRef<HTMLElement | null>(null);
    const bottomNavRef = useRef<HTMLElement | null>(null);
    const navIndicatorRef = useRef<HTMLSpanElement | null>(null);
    const installPrompt = useInstallPrompt();

    const activeNavIndex = NAV_ITEMS.findIndex((item) => item.key === activePage);

    const navigateToTab = useCallback(
        (targetPage: PortalPage) => {
            const targetIdx = NAV_ITEMS.findIndex((item) => item.key === targetPage);
            if (activeNavIndex >= 0 && targetIdx >= 0 && targetIdx !== activeNavIndex) {
                setPageTransitionDir(targetIdx > activeNavIndex ? 'left' : 'right');
            } else {
                setPageTransitionDir('none');
            }
            setActivePage(targetPage);
            setCloseTopMenuToken((prev) => prev + 1);
            if (targetPage === 'calendar') {
                setCalendarOpenToken((prev) => (prev ?? 0) + 1);
            }
        },
        [activeNavIndex]
    );

    useEffect(() => {
        if (user && isAuthModalOpen) {
            setActivePage('home');
            setIsAuthModalOpen(false);
        }
    }, [user, isAuthModalOpen]);

    // iOS 26 Liquid Glass alt menü: aşağı kaydırınca küçül (ikonlar), yukarı çıkınca büyü (ikon+yazı)
    useEffect(() => {
        let ticking = false;
        lastScrollYRef.current = window.scrollY;

        const handleScroll = () => {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(() => {
                const currentY = Math.max(0, window.scrollY);
                const maxScroll = Math.max(
                    0,
                    document.documentElement.scrollHeight - window.innerHeight
                );
                const delta = currentY - lastScrollYRef.current;

                if (currentY <= 24) {
                    setIsBottomNavCompact(false);
                    lastScrollYRef.current = currentY;
                } else if (currentY < maxScroll - 16) {
                    if (delta > 12 && currentY > 40) {
                        setIsBottomNavCompact(true);
                        setCloseTopMenuToken((prev) => prev + 1);
                        lastScrollYRef.current = currentY;
                    } else if (delta < -12) {
                        setIsBottomNavCompact(false);
                        lastScrollYRef.current = currentY;
                    }
                }
                ticking = false;
            });
        };

        window.addEventListener('scroll', handleScroll, { passive: true });
        return () => window.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        const onOffline = () => setIsOffline(true);
        const onOnline = () => setIsOffline(false);
        window.addEventListener('offline', onOffline);
        window.addEventListener('online', onOnline);
        return () => {
            window.removeEventListener('offline', onOffline);
            window.removeEventListener('online', onOnline);
        };
    }, []);

    useEffect(() => {
        setIsBottomNavCompact(false);
        lastScrollYRef.current = 0;
        window.scrollTo({ top: 0, behavior: 'auto' });
    }, [activePage]);

    // Sync sliding pill indicator position whenever activeNavIndex changes
    useEffect(() => {
        if (navIndicatorRef.current && activeNavIndex >= 0) {
            navIndicatorRef.current.style.setProperty('--nav-pill-pos', String(activeNavIndex));
        }
    }, [activeNavIndex]);

    // Mobile interactive horizontal swipe between bottom-nav tabs
    useEffect(() => {
        const container = mainSwipeRef.current;
        if (isLoading || !container) return;

        let tracking = false;
        let startX = 0;
        let startY = 0;
        let lastDx = 0;
        let startTime = 0;
        let axis: 'undecided' | 'horizontal' | 'vertical' = 'undecided';

        const resetVisuals = (snapIndex: number) => {
            bottomNavRef.current?.classList.remove('is-swiping');
            if (pagePanelRef.current) {
                pagePanelRef.current.classList.remove('is-swiping');
                pagePanelRef.current.style.transform = '';
            }
            if (navIndicatorRef.current && snapIndex >= 0) {
                navIndicatorRef.current.style.setProperty('--nav-pill-pos', String(snapIndex));
            }
        };

        const onTouchStart = (e: TouchEvent) => {
            if (
                window.innerWidth > 760 ||
                activeNavIndex < 0 ||
                isAuthModalOpen ||
                homeCustomizeOpen ||
                e.touches.length !== 1 ||
                shouldIgnoreSwipeTarget(e.target, container)
            ) {
                tracking = false;
                return;
            }
            tracking = true;
            axis = 'undecided';
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            lastDx = 0;
            startTime = Date.now();
        };

        const onTouchMove = (e: TouchEvent) => {
            if (!tracking) return;
            if (e.touches.length > 1) {
                tracking = false;
                resetVisuals(activeNavIndex);
                return;
            }

            const dx = e.touches[0].clientX - startX;
            const dy = e.touches[0].clientY - startY;
            lastDx = dx;

            if (axis === 'undecided') {
                if (Math.hypot(dx, dy) < 10) return;
                if (Math.abs(dx) > Math.abs(dy) * 1.35) {
                    axis = 'horizontal';
                } else {
                    axis = 'vertical';
                    tracking = false;
                    return;
                }
            }

            if (axis === 'horizontal') {
                if (e.cancelable) e.preventDefault();
                bottomNavRef.current?.classList.add('is-swiping');
                pagePanelRef.current?.classList.add('is-swiping');

                const rawProgress = -dx / Math.max(240, window.innerWidth);
                const atStart = activeNavIndex === 0 && rawProgress < 0;
                const atEnd = activeNavIndex === NAV_ITEMS.length - 1 && rawProgress > 0;
                const dampedProgress = atStart || atEnd ? rawProgress * 0.2 : rawProgress;
                const pillPos = Math.max(
                    -0.12,
                    Math.min(NAV_ITEMS.length - 1 + 0.12, activeNavIndex + dampedProgress)
                );

                navIndicatorRef.current?.style.setProperty('--nav-pill-pos', String(pillPos));

                if (pagePanelRef.current) {
                    const offsetFactor = atStart || atEnd ? 0.12 : 0.28;
                    const panelOffset = Math.max(-90, Math.min(90, dx * offsetFactor));
                    pagePanelRef.current.style.transform = `translate3d(${panelOffset}px, 0, 0)`;
                }
            }
        };

        const onTouchEnd = (e: TouchEvent) => {
            if (!tracking) return;
            tracking = false;

            if (axis !== 'horizontal') {
                resetVisuals(activeNavIndex);
                return;
            }

            const duration = Math.max(1, Date.now() - startTime);
            const velocity = Math.abs(lastDx) / duration;
            const shouldSwitch =
                e.type === 'touchend' &&
                (Math.abs(lastDx) >= 56 || (Math.abs(lastDx) >= 28 && velocity >= 0.35));

            if (shouldSwitch) {
                const step = lastDx < 0 ? 1 : -1;
                const nextIdx = activeNavIndex + step;
                if (nextIdx >= 0 && nextIdx < NAV_ITEMS.length) {
                    resetVisuals(nextIdx);
                    navigateToTab(NAV_ITEMS[nextIdx].key);
                    return;
                }
            }

            resetVisuals(activeNavIndex);
        };

        container.addEventListener('touchstart', onTouchStart, { passive: true });
        container.addEventListener('touchmove', onTouchMove, { passive: false });
        container.addEventListener('touchend', onTouchEnd, { passive: true });
        container.addEventListener('touchcancel', onTouchEnd, { passive: true });

        return () => {
            container.removeEventListener('touchstart', onTouchStart);
            container.removeEventListener('touchmove', onTouchMove);
            container.removeEventListener('touchend', onTouchEnd);
            container.removeEventListener('touchcancel', onTouchEnd);
            resetVisuals(activeNavIndex);
        };
    }, [isLoading, activeNavIndex, isAuthModalOpen, homeCustomizeOpen, navigateToTab]);

    if (isLoading) {
        return (
            <div className="portal-app portal-app-loading">
                <GlassSkeleton variant="boot" />
            </div>
        );
    }

    const renderActivePage = () => {
        switch (activePage) {
            case 'home':
                return {
                    title: '',
                    content: (
                        <Home
                            key={user?.id ?? 'guest'}
                            onLogin={() => setIsAuthModalOpen(true)}
                            onNavigate={page => {
                                if (page === 'calendar') setCalendarOpenToken(undefined);
                                setActivePage(page);
                            }}
                            onOpenBusStop={(stopId) => {
                                setBusNav((prev) => ({
                                    mode: 'stops',
                                    stopId,
                                    token: (prev.token ?? 0) + 1,
                                }));
                                setActivePage('bus');
                            }}
                            customizeOpen={homeCustomizeOpen}
                            onCustomizeOpenChange={setHomeCustomizeOpen}
                            mealTab={mealTab}
                            onMealTab={setMealTab}
                        />
                    )
                };
            case 'meals':
                return { title: 'Günün Yemek Menüsü', content: <Meals isOpen initialTab={mealTab} /> };
            case 'calendar':
                return { title: 'Takvimler', content: <Calendar isOpen openMyCalendarToken={calendarOpenToken} onOpenLogin={() => setIsAuthModalOpen(true)} /> };
            case 'bus':
                return {
                    title: 'Otobüs Saatleri',
                    content: (
                        <Bus
                            isOpen
                            initialMode={busNav.mode}
                            initialStopId={busNav.stopId}
                            navigationToken={busNav.token}
                        />
                    ),
                };
            case 'schedule':
                return {
                    title: 'Ders Programım',
                    content: user ? (
                        <Schedule isOpen />
                    ) : (
                        <div className="portal-locked-state" role="note" aria-label="Kilitle korunuyor">
                            <p>Programım hizmetini kullanmak için giriş yapın.</p>
                            <button
                                type="button"
                                className="portal-auth-btn portal-lock-action"
                                onClick={() => setIsAuthModalOpen(true)}
                            >
                                Giriş Yap
                            </button>
                        </div>
                    )
                };
            case 'profile':
                return {
                    title: '',
                    content: user ? <ProfileSettings /> : (
                        <div className="portal-locked-state" role="note" aria-label="Kilitle korunuyor">
                            <p>Bu özelliği kullanmak için giriş yapın.</p>
                            <button
                                type="button"
                                className="portal-auth-btn portal-lock-action"
                                onClick={() => setIsAuthModalOpen(true)}
                            >
                                Giriş Yap
                            </button>
                        </div>
                    )
                };
        }
    };

    const currentPage = renderActivePage();

    return (
        <div className="portal-app">
            <div className="portal-edge-fade top" aria-hidden="true" />
            <div className="portal-edge-fade bottom" aria-hidden="true" />
            <header className={`portal-navbar ${isBottomNavCompact ? 'mobile-hidden' : ''}`}>
                <button
                    type="button"
                    className="portal-brand portal-brand-btn"
                    onClick={() => {
                        setActivePage('home');
                        setCloseTopMenuToken(prev => prev + 1);
                    }}
                    aria-label="Ana sayfaya dön"
                >
                    <img src="/favicon.png" alt="18 Mart Portal" className="portal-logo" />
                    <div>
                        <h1>18 Mart Portal</h1>
                    </div>
                </button>

                <nav className="portal-nav" aria-label="Ana gezinme">
                    {NAV_ITEMS.map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            className={`portal-nav-btn ${activePage === item.key ? 'active' : ''}`}
                            onClick={() => navigateToTab(item.key)}
                        >
                            {item.label}
                        </button>
                    ))}
                </nav>

                <div className="portal-auth">
                    <UserMenu
                        onOpenProfile={() => setActivePage('profile')}
                        onOpenLogin={() => setIsAuthModalOpen(true)}
                        onCustomizeHome={() => {
                            setActivePage('home');
                            setHomeCustomizeOpen(true);
                        }}
                        onInstallApp={installPrompt.promptInstall}
                        showInstallOption={!installPrompt.isInstalled}
                        closeMenuToken={closeTopMenuToken}
                    />
                </div>
            </header>

            <main ref={mainSwipeRef} className="portal-main">
                {isOffline && (
                    <div className="portal-offline-banner" role="status">
                        <span className="offline-dot" aria-hidden="true" />
                        <span>Çevrimdışı mod — önbellekteki veriler gösteriliyor</span>
                    </div>
                )}
                <section className="portal-page-container">
                    {activePage === 'home' && !installPrompt.isInstalled && installPrompt.showReminder && (
                        <InstallReminderBanner installPrompt={installPrompt} />
                    )}
                    <article
                        ref={pagePanelRef}
                        key={activePage}
                        className={`portal-panel portal-panel-single ${
                            pageTransitionDir === 'left'
                                ? 'portal-page-enter-left'
                                : pageTransitionDir === 'right'
                                    ? 'portal-page-enter-right'
                                    : 'portal-page-enter'
                        }`}
                    >
                        {currentPage.title && <h2>{currentPage.title}</h2>}
                        <Suspense fallback={<GlassSkeleton variant="boot" />}>
                            {currentPage.content}
                        </Suspense>
                    </article>
                </section>
            </main>

            <nav
                ref={bottomNavRef}
                className={`portal-bottom-nav ${isBottomNavCompact ? 'compact' : ''}`}
                aria-label="Ana gezinme"
            >
                <span
                    ref={navIndicatorRef}
                    className={`portal-bottom-nav-indicator ${activeNavIndex < 0 ? 'hidden' : ''}`}
                    style={{ '--nav-pill-pos': Math.max(0, activeNavIndex) } as CSSProperties}
                    aria-hidden="true"
                />
                {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                        <button
                            key={item.key}
                            type="button"
                            className={`portal-bottom-nav-btn ${activePage === item.key ? 'active' : ''}`}
                            onClick={() => navigateToTab(item.key)}
                            aria-label={item.title}
                        >
                            <Icon className="nav-icon" aria-hidden="true" />
                            <span className="nav-label">{item.label}</span>
                        </button>
                    );
                })}
            </nav>

            <footer className="portal-footer">
                <p>Yazılım Geliştirme Kulübü - 18 Mart Portal</p>
            </footer>

            <InstallToast
                isVisible={installPrompt.showToast}
                message={installPrompt.toastMessage}
                onDismiss={installPrompt.dismissToast}
            />

            {isAuthModalOpen && (
                <div className="auth-modal-overlay" role="dialog" aria-modal="true" aria-label="Giriş ekranı">
                    <div className="auth-modal">
                        <Auth embedded onClose={() => setIsAuthModalOpen(false)} />
                    </div>
                </div>
            )}
        </div>
    );
};

function App() {
    return (
        <ThemeProvider>
            <AuthProvider>
                <AppContent />
            </AuthProvider>
        </ThemeProvider>
    );
}

export default App;
