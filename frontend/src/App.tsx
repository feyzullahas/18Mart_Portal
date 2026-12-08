import { useEffect, useRef, useState } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Weather } from './components/Weather';
import { Meals } from './components/Meals';
import { Bus } from './components/Bus';
import { Calendar } from './components/Calendar';
import { Schedule } from './components/Schedule';
import { Auth } from './components/Auth';
import { HomeNotes } from './components/HomeNotes';
import { InstallToast, useInstallPrompt } from './components/InstallPrompt';
import { UserMenu } from './components/UserMenu';
import { ProfileSettings } from './components/ProfileSettings';
import { GlassSkeleton } from './components/GlassSkeleton';
import { weatherService } from './services/weatherService';
import { busService } from './services/busService';
import { FiHome, FiCalendar, FiBookOpen } from 'react-icons/fi';
import { MdRestaurantMenu } from 'react-icons/md';
import { FaBus } from 'react-icons/fa6';
import { type IconType } from 'react-icons';
import './App.css';

type PortalPage = 'home' | 'meals' | 'calendar' | 'bus' | 'schedule' | 'profile';

interface NavItem {
    key: PortalPage;
    label: string;
    title: string;
    icon: IconType;
}

const AppContent = () => {
    const { user, isLoading } = useAuth();
    const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
    const [activePage, setActivePage] = useState<PortalPage>('home');
    const [calendarOpenToken, setCalendarOpenToken] = useState(0);
    const [isBootstrapping, setIsBootstrapping] = useState(true);
    const [closeTopMenuToken, setCloseTopMenuToken] = useState(0);
    const [isBottomNavCompact, setIsBottomNavCompact] = useState(false);
    const [isOffline, setIsOffline] = useState(() =>
        typeof navigator !== 'undefined' ? !navigator.onLine : false
    );
    const lastScrollYRef = useRef(0);
    const installPrompt = useInstallPrompt();

    const navItems: NavItem[] = [
        { key: 'home', label: 'Ana Sayfa', title: 'Ana Sayfa', icon: FiHome },
        { key: 'meals', label: 'Yemek', title: 'Günün Yemek Menüsü', icon: MdRestaurantMenu },
        { key: 'bus', label: 'Otobüs', title: 'Otobüs Saatleri', icon: FaBus },
        { key: 'schedule', label: 'Program', title: 'Ders Programım', icon: FiBookOpen },
        { key: 'calendar', label: 'Takvim', title: 'Akademik Takvim', icon: FiCalendar }
    ];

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

    useEffect(() => {
        if (isLoading) return;

        let cancelled = false;

        const getApiBaseUrl = () => {
            const envApiUrl = import.meta.env.VITE_API_URL;
            if (envApiUrl) {
                return envApiUrl.replace(/\/$/, '');
            }
            return import.meta.env.DEV ? 'http://localhost:8000' : 'https://18-mart-portal-4orl.vercel.app';
        };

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

        const setDailyCache = <T,>(key: string, data: T) => {
            const midnight = new Date();
            midnight.setHours(24, 0, 0, 0);
            localStorage.setItem(
                key,
                JSON.stringify({
                    data,
                    expiresAt: midnight.getTime()
                })
            );
        };

        const prefetchMeals = async () => {
            const now = new Date();
            const year = now.getFullYear();
            const month = now.getMonth() + 1;
            const osemKey = 'meals_osem_cache_v3';
            const kykKey = `meals_kyk_cache_v2_${year}_${month}`;
            const apiUrl = getApiBaseUrl();

            const cachedOsem = getCachedData<unknown[]>(osemKey);
            const cachedKyk = getCachedData<unknown[]>(kykKey);

            const requests: Promise<void>[] = [];

            if (!cachedOsem) {
                requests.push(
                    fetch(`${apiUrl}/meals/osem`)
                        .then((res) => {
                            if (!res.ok) throw new Error('ÖSEM prefetch başarısız');
                            return res.json();
                        })
                        .then((data) => {
                            setDailyCache(osemKey, data);
                        })
                        .catch(() => {
                            // Sessiz geç: prefetch başarısızlığı UI'ı bloklamamalı.
                        })
                );
            }

            if (!cachedKyk) {
                requests.push(
                    fetch(`${apiUrl}/meals/kyk?year=${year}&month=${month}`)
                        .then((res) => {
                            if (!res.ok) throw new Error('KYK prefetch başarısız');
                            return res.json();
                        })
                        .then((data) => {
                            setDailyCache(kykKey, data);
                        })
                        .catch(() => {
                            // Sessiz geç: prefetch başarısızlığı UI'ı bloklamamalı.
                        })
                );
            }

            if (requests.length > 0) {
                await Promise.all(requests);
            }
        };

        const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number): Promise<T | null> => {
            return new Promise((resolve) => {
                const timer = window.setTimeout(() => resolve(null), timeoutMs);
                promise
                    .then((result) => {
                        clearTimeout(timer);
                        resolve(result);
                    })
                    .catch(() => {
                        clearTimeout(timer);
                        resolve(null);
                    });
            });
        };

        const bootstrap = async () => {
            // İlk girişte verileri paralel ısıt; süreyi kısa tut.
            await withTimeout(
                Promise.allSettled([
                    weatherService.prefetchDailyWeather(),
                    busService.prefetchDailySchedule(),
                    prefetchMeals(),
                ]),
                2500
            );

            if (!cancelled) {
                setIsBootstrapping(false);
            }
        };

        void bootstrap();

        return () => {
            cancelled = true;
        };
    }, [isLoading]);

    if (isLoading || isBootstrapping) {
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
                        <>
                            <h1 className="portal-home-greeting">
                                Merhaba {user?.fullName?.trim()?.split(/\s+/)[0] || 'Çomülü'}!
                            </h1>
                            <div className="portal-home-sections">
                                <section className="portal-home-block portal-home-weather">
                                    <h3>Hava Durumu</h3>
                                    <Weather isOpen />
                                </section>
                                <section className="portal-home-block portal-home-notes">
                                    <HomeNotes onOpenLogin={() => setIsAuthModalOpen(true)} />
                                </section>
                                <section className="portal-home-block portal-home-shortcuts">
                                    <h3>Hızlı Erişim</h3>
                                    <div className="portal-shortcuts-grid">
                                        {navItems
                                            .filter((item) => item.key !== 'home')
                                            .map((item) => {
                                                const Icon = item.icon;
                                                return (
                                                    <button
                                                        key={item.key}
                                                        type="button"
                                                        className="portal-shortcut-tile"
                                                        onClick={() => {
                                                            setActivePage(item.key);
                                                            setCloseTopMenuToken((prev) => prev + 1);
                                                            if (item.key === 'calendar') {
                                                                setCalendarOpenToken((prev) => prev + 1);
                                                            }
                                                        }}
                                                    >
                                                        <span className="portal-shortcut-icon">
                                                            <Icon aria-hidden="true" />
                                                        </span>
                                                        <span className="portal-shortcut-label">{item.title}</span>
                                                    </button>
                                                );
                                            })}
                                    </div>
                                </section>
                            </div>
                        </>
                    )
                };
            case 'meals':
                return { title: 'Günün Yemek Menüsü', content: <Meals isOpen /> };
            case 'calendar':
                return { title: 'Takvimler', content: <Calendar isOpen openMyCalendarToken={calendarOpenToken} onOpenLogin={() => setIsAuthModalOpen(true)} /> };
            case 'bus':
                return { title: 'Otobüs Saatleri', content: <Bus isOpen /> };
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
                    {navItems.map((item) => (
                        <button
                            key={item.key}
                            type="button"
                            className={`portal-nav-btn ${activePage === item.key ? 'active' : ''}`}
                            onClick={() => {
                                setActivePage(item.key);
                                setCloseTopMenuToken(prev => prev + 1);
                                if (item.key === 'calendar') {
                                    setCalendarOpenToken(prev => prev + 1);
                                }
                            }}
                        >
                            {item.label}
                        </button>
                    ))}
                </nav>

                <div className="portal-auth">
                    <UserMenu
                        onOpenProfile={() => setActivePage('profile')}
                        onOpenLogin={() => setIsAuthModalOpen(true)}
                        onInstallApp={installPrompt.promptInstall}
                        showInstallOption={!installPrompt.isInstalled}
                        closeMenuToken={closeTopMenuToken}
                    />
                </div>
            </header>

            <main className="portal-main">
                {isOffline && (
                    <div className="portal-offline-banner" role="status">
                        <span className="offline-dot" aria-hidden="true" />
                        <span>Çevrimdışı mod — önbellekteki veriler gösteriliyor</span>
                    </div>
                )}
                <section className="portal-page-container">
                    <article key={activePage} className="portal-panel portal-panel-single portal-page-enter">
                        {currentPage.title && <h2>{currentPage.title}</h2>}
                        {currentPage.content}
                    </article>
                </section>
            </main>

            <nav
                className={`portal-bottom-nav ${isBottomNavCompact ? 'compact' : ''}`}
                aria-label="Ana gezinme"
            >
                {navItems.map((item) => {
                    const Icon = item.icon;
                    return (
                        <button
                            key={item.key}
                            type="button"
                            className={`portal-bottom-nav-btn ${activePage === item.key ? 'active' : ''}`}
                            onClick={() => {
                                setActivePage(item.key);
                                setCloseTopMenuToken(prev => prev + 1);
                                if (item.key === 'calendar') {
                                    setCalendarOpenToken(prev => prev + 1);
                                }
                            }}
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
