import { useEffect, useState } from 'react';
import { FiChevronRight, FiCloud, FiCloudRain, FiCloudSnow, FiSun, FiCalendar, FiFileText, FiPlus } from 'react-icons/fi';
import { FaBus } from 'react-icons/fa6';
import { useAuth } from '../context/AuthContext';
import { API_BASE_URL, busService } from '../services/busService';
import { mealService, type KykDay, type OsemDay } from '../services/mealService';
import type { CurrentWeather } from '../services/weatherService';
import {
    loadHomeLayout,
    saveHomeLayout,
    type HomeCardId,
    type HomeLayoutConfig,
} from '../services/homeLayoutService';
import type { Course } from './Schedule';
import { HomeNotes } from './HomeNotes';
import { HomeBusWidget } from './HomeBusWidget';
import { HomeUpcomingCalendar } from './HomeUpcomingCalendar';
import { HomeCustomizerModal } from './HomeCustomizerModal';
import { Weather } from './Weather';

type MealTab = 'osem' | 'kyk';
interface Props {
    onNavigate: (page: 'bus' | 'calendar' | 'schedule' | 'meals') => void;
    onOpenBusStop?: (stopId: string) => void;
    onLogin: () => void;
    mealTab: MealTab;
    onMealTab: (tab: MealTab) => void;
    customizeOpen?: boolean;
    onCustomizeOpenChange?: (open: boolean) => void;
}

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const short = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const dateKey = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
const dateLabel = (d: Date) => d.toLocaleDateString('tr-TR', {day:'numeric', month:'long', weekday:'long'});

function useToday() {
    const [date, setDate] = useState(() => new Date());
    useEffect(() => {
        const refresh = () => {
            const now = new Date();
            setDate(old => dateKey(old) === dateKey(now) ? old : now);
        };
        const timer = window.setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, []);
    return date;
}

async function daily<T>(key: string, load: () => Promise<T[]>): Promise<T[]> {
    try {
        const cached = JSON.parse(localStorage.getItem(key) || 'null');
        if (cached?.expiresAt > Date.now() && cached.data?.length) return cached.data;
    } catch { /* Storage may be unavailable. */ }
    const data = await load();
    if (data.length) {
        const expiresAt = new Date().setHours(24,0,0,0);
        try { localStorage.setItem(key, JSON.stringify({ data, expiresAt })); } catch { /* Display without caching. */ }
    }
    return data;
}

const formatHomeCal = (value?: number | string | null): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return value > 0 ? `${value} kcal` : null;
    const trimmed = value.trim();
    if (!trimmed || trimmed === '0') return null;
    return /kcal$/i.test(trimmed) ? trimmed : `${trimmed} kcal`;
};

function Menu({ date, tab, select, open }: {
    date: Date; tab: MealTab; select: Props['onMealTab']; open: () => void;
}) {
    const [osem, setOsem] = useState<OsemDay[] | null>();
    const [kyk, setKyk] = useState<KykDay[] | null>();
    const year = date.getFullYear(), month = date.getMonth() + 1;
    useEffect(() => {
        let active = true;
        const suffix = '_cache_v4_' + year + '_' + month;
        daily('meals_osem' + suffix, mealService.getOsemMeals)
            .then(data => active && setOsem(data)).catch(() => active && setOsem(null));
        daily('meals_kyk' + suffix, () => mealService.getKykMeals(year, month))
            .then(data => active && setKyk(data)).catch(() => active && setKyk(null));
        return () => { active = false; };
    }, [month, year]);

    const today = dateKey(date);
    const list = tab === 'osem' ? osem : kyk;
    const day = list?.find(d => d.dateRaw && d.dateRaw >= today &&
        ('menu' in d ? d.menu.some(i => i.name !== 'ÖSEM kapalı') : !d.isError));
    const isWeekend = date.getDay() === 0 || date.getDay() === 6;
    const isOsemWeekendClosed = tab === 'osem' && isWeekend && (!day || day.dateRaw !== today);
    const heading = day && day.dateRaw !== today && !isOsemWeekendClosed ? 'Sıradaki menü' : 'Günün menüsü';
    const footerLabel = tab === 'kyk' && day && !('menu' in day) && day.takeaway?.length
        ? "Tüm menüyü ve Al Götür'ü gör"
        : 'Tüm menüyü gör';

    const renderOsemContent = (osemDay: OsemDay) => {
        const showItemCals = osemDay.menu.length > 0 && osemDay.menu.every(i => i.calories != null && i.calories > 0);
        const totalCal = formatHomeCal(osemDay.total_calories);
        return (
            <span className="day-menu-groups">
                <span className="day-menu-group">
                    <span className="day-menu-group-head">
                        <span>Öğle Yemeği</span>
                        {totalCal && <span className="day-menu-group-cal">{totalCal}</span>}
                    </span>
                    <span className="day-menu-list">
                        {osemDay.menu.map((item, idx) => (
                            <span className="day-menu-item" key={`${item.name}-${idx}`}>
                                <span className="day-menu-item-name">{item.name}</span>
                                {showItemCals && item.calories != null && (
                                    <span className="day-menu-item-cal">{item.calories} kcal</span>
                                )}
                            </span>
                        ))}
                    </span>
                </span>
            </span>
        );
    };

    const renderKykContent = (kykDay: KykDay) => {
        const breakfastCal = formatHomeCal(kykDay.total_calories_breakfast);
        const dinnerCal = formatHomeCal(kykDay.total_calories_dinner);
        return (
            <span className="day-menu-groups">
                {kykDay.breakfast.length > 0 && (
                    <span className="day-menu-group">
                        <span className="day-menu-group-head">
                            <span>Kahvaltı</span>
                            {breakfastCal && <span className="day-menu-group-cal">{breakfastCal}</span>}
                        </span>
                        <span className="day-menu-list">
                            {kykDay.breakfast.map((item, idx) => (
                                <span className="day-menu-item day-menu-item-bullet" key={`b-${item.name}-${idx}`}>
                                    <span className="day-menu-item-name">{item.name}</span>
                                </span>
                            ))}
                        </span>
                    </span>
                )}
                {kykDay.dinner.length > 0 && (
                    <span className="day-menu-group">
                        <span className="day-menu-group-head">
                            <span>Akşam Yemeği</span>
                            {dinnerCal && <span className="day-menu-group-cal">{dinnerCal}</span>}
                        </span>
                        <span className="day-menu-list">
                            {kykDay.dinner.map((item, idx) => (
                                <span className="day-menu-item day-menu-item-bullet" key={`d-${item.name}-${idx}`}>
                                    <span className="day-menu-item-name">{item.name}</span>
                                </span>
                            ))}
                        </span>
                    </span>
                )}
            </span>
        );
    };

    return <section className="day-panel day-menu">
        <div className="day-heading">
            <h2>{heading}</h2>
            <div className="day-switch" role="group" aria-label="Yemek kaynağı">
                {(['osem','kyk'] as const).map(key => <button type="button" key={key} aria-pressed={tab === key}
                    onClick={() => select(key)}>{key === 'osem' ? 'ÖSEM' : 'KYK'}</button>)}
            </div>
        </div>
        <button type="button" className="day-menu-link" onClick={open}>
            {list === undefined ? (
                <span className="day-menu-state">Menü yükleniyor…</span>
            ) : list === null ? (
                <span className="day-menu-state">Menü alınamadı. Tekrar dene</span>
            ) : !day ? (
                tab === 'osem' && isWeekend ? (
                    <span className="day-menu-weekend">Bugün hafta sonu olduğu için ÖSEM kapalı.</span>
                ) : (
                    <span className="day-menu-state">Menü yayımlanmadı</span>
                )
            ) : (
                <>
                    {isOsemWeekendClosed ? (
                        <>
                            <span className="day-menu-weekend">Bugün hafta sonu olduğu için ÖSEM kapalı.</span>
                            <span className="day-menu-next-date">Sıradaki menü · {day.date}</span>
                        </>
                    ) : (
                        day.dateRaw !== today && <span className="day-menu-next-date">{day.date}</span>
                    )}
                    {'menu' in day ? renderOsemContent(day) : renderKykContent(day)}
                </>
            )}
            <span className="day-menu-footer">
                <span>{footerLabel}</span>
                <FiChevronRight />
            </span>
        </button>
    </section>;
}

type Lesson = Pick<Course, 'day' | 'name' | 'start_time' | 'location'>;
function Week({ date, demo, signedIn, open }: {date: Date; demo: boolean; signedIn: boolean; open: () => void}) {
    const today = (date.getDay()+6)%7;
    const [selected, setSelected] = useState(today);
    const [courses, setCourses] = useState<Lesson[] | null>(() => demo ? [
        { day: days[today], name: 'Veri Yapıları', start_time: '10:30', location: 'B204' },
        { day: days[today], name: 'Olasılık', start_time: '13:30', location: 'A102' },
        { day: days[(today+1)%7], name: 'Bilgisayar Ağları', start_time: '09:30', location: 'B201' },
    ] : null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (!signedIn || demo) return;
        const controller = new AbortController();
        fetch(API_BASE_URL + '/courses/', {
            signal: controller.signal,
            headers: {Authorization: 'Bearer ' + localStorage.getItem('token')},
        }).then(async response => {
            if (!response.ok) throw new Error();
            const data: Lesson[] = await response.json();
            if (!Array.isArray(data)) throw new Error();
            setCourses(data);
        }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
        return () => controller.abort();
    }, [demo, signedIn]);
    const lessons = courses?.filter(c => c.day === days[selected]).sort((a,b) => a.start_time.localeCompare(b.start_time));
    return <section className="day-panel day-week">
        <div className="day-heading"><h2>Ders programım</h2>
            <button className="day-link" onClick={open}>{signedIn || demo ? 'Tümü' : 'Giriş yap'}</button>
        </div>
        <div className="day-dates">
            {short.map((label,i) => {
                const d = new Date(date);
                d.setDate(date.getDate() + i - today);
                return <button key={label} onClick={() => setSelected(i)} aria-pressed={selected === i}
                    aria-current={today === i ? 'date' : undefined} aria-label={dateLabel(d)}>
                    {label}<span>{d.getDate()}</span>
                </button>;
            })}
        </div>
        {!signedIn && !demo ? <button className="day-empty" onClick={open}>Haftalık programını burada takip et.</button>
            : lessons?.length ? lessons.map((lesson,i) => <button className="day-lesson" key={i} onClick={open}>
                <time>{lesson.start_time.slice(0,5)}</time><span>{lesson.name}</span><small>{lesson.location}</small>
            </button>) : <button className="day-empty" onClick={open}>
                {failed ? 'Dersler alınamadı. Programı aç' : !courses ? 'Program yükleniyor…' :
                    !courses.length ? 'Programına ders ekle' : selected === today ? 'Bugün dersin yok.' : 'Bu gün için ders yok.'}
            </button>}
    </section>;
}

function QuickLinks({ navigate }: { navigate: Props['onNavigate'] }) {
    const [favorite, setFavorite] = useState('');
    useEffect(() => {
        let active = true;
        const [slug] = busService.getFavorites();
        busService.getLines().then(({lines}) => {
            const line = lines.find(l => l.slug === slug);
            if (line && active) setFavorite(line.code + ' · ' + line.name);
        }).catch(() => {});
        return () => { active = false; };
    }, []);
    return <div className="day-panel day-links">
        <button onClick={() => navigate('bus')}><FaBus /><span>{favorite || 'Otobüs saatleri'}</span><FiChevronRight /></button>
        <button onClick={() => navigate('calendar')}><FiCalendar /><span>Akademik takvim</span><FiChevronRight /></button>
    </div>;
}

export function Home({
    onNavigate,
    onOpenBusStop,
    onLogin,
    mealTab,
    onMealTab,
    customizeOpen,
    onCustomizeOpenChange,
}: Props) {
    const { user } = useAuth();
    const demo = import.meta.env.DEV && !user && new URLSearchParams(location.search).get('demo') === '1';
    const date = useToday();
    const [weather, setWeather] = useState<CurrentWeather | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [layout, setLayout] = useState<HomeLayoutConfig>(() => loadHomeLayout());
    const [localCustomizeOpen, setLocalCustomizeOpen] = useState(false);

    const isCustomizeOpen = customizeOpen !== undefined ? customizeOpen : localCustomizeOpen;
    const setCustomizeOpen = (open: boolean) => {
        if (onCustomizeOpenChange) onCustomizeOpenChange(open);
        else setLocalCustomizeOpen(open);
    };

    const handleLayoutChange = (next: HomeLayoutConfig) => {
        setLayout(next);
        saveHomeLayout(next);
    };

    const visibleCards = layout.order.filter((id) => !layout.hidden.includes(id));
    const isWeatherPinned = visibleCards.includes('weather');

    const code = weather?.current.weathercode ?? 3;
    const Icon = code === 0 ? FiSun : code >= 71 && code <= 77 ? FiCloudSnow : code >= 51 ? FiCloudRain : FiCloud;
    const name = user?.fullName?.trim()?.split(/\s+/)[0] || (demo ? 'Yusuf' : 'Çomülü');

    const renderCard = (id: HomeCardId) => {
        switch (id) {
            case 'week':
                return (
                    <Week
                        date={date}
                        key={`week-${dateKey(date)}`}
                        signedIn={!!user}
                        demo={demo}
                        open={user || demo ? () => onNavigate('schedule') : onLogin}
                    />
                );
            case 'menu':
                return (
                    <Menu
                        key={`menu-${dateKey(date)}`}
                        date={date}
                        tab={mealTab}
                        select={onMealTab}
                        open={() => onNavigate('meals')}
                    />
                );
            case 'liveBus':
                return (
                    <HomeBusWidget
                        key="liveBus"
                        onOpenBusStop={(stopId) => {
                            if (onOpenBusStop) onOpenBusStop(stopId);
                            else onNavigate('bus');
                        }}
                    />
                );
            case 'notes':
                return demo ? (
                    <section key="notes-demo" className="day-demo">
                        <div className="day-heading">
                            <h2>Notlar</h2>
                            <button className="day-link" onClick={onLogin} aria-label="Not eklemek için giriş yap">
                                <FiPlus />
                            </button>
                        </div>
                        <div className="day-panel day-links">
                            {['Kütüphaneye kitabı bırak', 'Proje dosyasını gönder'].map((note) => (
                                <button key={note} onClick={onLogin}>
                                    <FiFileText /><span>{note}</span><FiChevronRight />
                                </button>
                            ))}
                        </div>
                        <small>Örnek dersler ve notlar · <a href="/">Normal görünüme dön</a></small>
                    </section>
                ) : (
                    <HomeNotes key="notes" onOpenLogin={onLogin} />
                );
            case 'quickLinks':
                return <QuickLinks key="quickLinks" navigate={onNavigate} />;
            case 'weather':
                return (
                    <section key="weather" id="day-weather-card" className="portal-home-block day-panel day-weather-pinned">
                        <div className="day-heading"><h2>Hava Durumu</h2></div>
                        <Weather isOpen onCurrent={setWeather} />
                    </section>
                );
            case 'calendar':
                return (
                    <HomeUpcomingCalendar
                        key="calendar"
                        onOpenCalendar={() => onNavigate('calendar')}
                    />
                );
        }
    };

    const leftCards = visibleCards.filter((_, idx) => idx % 2 === 0);
    const rightCards = visibleCards.filter((_, idx) => idx % 2 === 1);

    return <div className="day-home">
        <div className="day-welcome">
            <div><h1>Merhaba {name}!</h1><p>{dateLabel(date)}</p></div>
            <button
                aria-expanded={isWeatherPinned ? true : expanded}
                aria-controls={isWeatherPinned ? 'day-weather-card' : 'day-weather'}
                aria-label="Hava durumu"
                onClick={() => {
                    if (isWeatherPinned) {
                        document.getElementById('day-weather-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    } else {
                        setExpanded(!expanded);
                    }
                }}
            >
                <Icon />{weather ? Math.round(weather.current.temperature_2m) + '°' : 'Hava'}
            </button>
        </div>

        {!isWeatherPinned && (
            <section id="day-weather" className="portal-home-block day-panel" hidden={!expanded}>
                <h3>Hava Durumu</h3><Weather isOpen onCurrent={setWeather} />
            </section>
        )}

        {visibleCards.length === 0 ? (
            <div className="day-panel day-empty-home">
                <p>Ana ekranında görünür kart yok.</p>
                <button type="button" className="day-customize-pill" onClick={() => setCustomizeOpen(true)}>
                    <FiPlus /> Kart Ekle
                </button>
            </div>
        ) : (
            <div className="day-grid">
                <div className="day-stack">{leftCards.map(renderCard)}</div>
                <div className="day-stack">{rightCards.map(renderCard)}</div>
            </div>
        )}

        <HomeCustomizerModal
            isOpen={isCustomizeOpen}
            layout={layout}
            onChange={handleLayoutChange}
            onClose={() => setCustomizeOpen(false)}
        />
    </div>;
}
