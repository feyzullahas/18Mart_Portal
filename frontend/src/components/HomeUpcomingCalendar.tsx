import { useEffect, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import { calendarService, type CalendarEvent } from '../services/calendarService';

interface HomeUpcomingCalendarProps {
    onOpenCalendar: () => void;
}

export function HomeUpcomingCalendar({ onOpenCalendar }: HomeUpcomingCalendarProps) {
    const [events, setEvents] = useState<CalendarEvent[] | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let active = true;
        calendarService
            .getEvents('general')
            .then((info) => {
                if (!active) return;
                const upcoming = (info.events || []).filter((e) => !e.is_past).slice(0, 3);
                setEvents(upcoming);
            })
            .catch(() => {
                if (active) setFailed(true);
            });
        return () => {
            active = false;
        };
    }, []);

    return (
        <section className="day-panel day-calendar">
            <div className="day-heading">
                <h2>Yaklaşan Takvim</h2>
                <button type="button" className="day-link" onClick={onOpenCalendar}>
                    Tümü
                </button>
            </div>

            {failed ? (
                <button type="button" className="day-empty" onClick={onOpenCalendar}>
                    Takvim yüklenemedi. Takvimi aç
                </button>
            ) : events === null ? (
                <div className="day-bus-note" style={{ paddingBottom: 14 }}>
                    Takvim yükleniyor…
                </div>
            ) : events.length === 0 ? (
                <button type="button" className="day-empty" onClick={onOpenCalendar}>
                    Yaklaşan etkinlik bulunamadı.
                </button>
            ) : (
                <div className="day-calendar-list">
                    {events.map((evt, idx) => (
                        <button
                            key={`${evt.start}-${evt.title}-${idx}`}
                            type="button"
                            className="day-calendar-row"
                            onClick={onOpenCalendar}
                        >
                            <div className="day-calendar-text">
                                <strong>{evt.title}</strong>
                                <small>{evt.start_formatted}</small>
                            </div>
                            <span className={`day-calendar-badge ${evt.is_active || evt.days_left === 0 ? 'today' : ''}`}>
                                {evt.is_active || evt.days_left === 0
                                    ? 'Bugün'
                                    : `${evt.days_left} gün`}
                            </span>
                            <FiChevronRight />
                        </button>
                    ))}
                </div>
            )}
        </section>
    );
}
