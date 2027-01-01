import { useCallback, useEffect, useMemo, useState } from 'react';

type BeforeInstallPromptEvent = Event & {
    readonly platforms: string[];
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type NavigatorWithStandalone = Navigator & {
    standalone?: boolean;
};

export type InstallPlatform =
    | 'native'
    | 'ios-safari'
    | 'ios-other'
    | 'android-manual'
    | 'desktop-manual';

const TOAST_KEY = 'pwa_install_toast_dismissed_v1';
const VISIT_COUNT_KEY = 'pwa_browser_visits_v1';
const VISIT_SESSION_FLAG = 'pwa_visit_counted_v1';
const REMINDER_SNOOZE_KEY = 'pwa_install_banner_snooze_until_v1';
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_TOAST = 'Uygulamayı ana ekrana ekleyerek daha hızlı kullanabilirsiniz.';
const IOS_FALLBACK = 'Safari üzerinden Paylaş > Ana Ekrana Ekle seçeneği ile ekleyebilirsiniz.';
const UNSUPPORTED = 'Tarayıcı menüsünden "Ana ekrana ekle" veya "Uygulamayı yükle" seçeneğini kullanabilirsiniz.';

const isIosDevice = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isAndroidDevice = () => /android/i.test(navigator.userAgent);
const isSafariBrowser = () =>
    /safari/i.test(navigator.userAgent) && !/chrome|crios|android/i.test(navigator.userAgent);

const isStandaloneMode = () => {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    return (navigator as NavigatorWithStandalone).standalone === true;
};

function readVisitCount(): number {
    try {
        const current = Number(localStorage.getItem(VISIT_COUNT_KEY) || '0');
        const safe = Number.isFinite(current) && current >= 0 ? Math.floor(current) : 0;
        if (!sessionStorage.getItem(VISIT_SESSION_FLAG)) {
            const next = safe + 1;
            localStorage.setItem(VISIT_COUNT_KEY, String(next));
            sessionStorage.setItem(VISIT_SESSION_FLAG, '1');
            return next;
        }
        return safe;
    } catch {
        return 1;
    }
}

function isSnoozed(): boolean {
    try {
        const until = Number(localStorage.getItem(REMINDER_SNOOZE_KEY) || '0');
        return Number.isFinite(until) && Date.now() < until;
    } catch {
        return false;
    }
}

export type InstallPromptState = {
    canInstall: boolean;
    isInstalled: boolean;
    isSupported: boolean;
    isIos: boolean;
    installPlatform: InstallPlatform;
    visitCount: number;
    showToast: boolean;
    toastMessage: string;
    showReminder: boolean;
    showGuide: boolean;
    setShowGuide: (open: boolean) => void;
    promptInstall: () => Promise<void>;
    dismissToast: () => void;
    snoozeReminder: (days?: number) => void;
    muteReminder: () => void;
};

export const useInstallPrompt = (): InstallPromptState => {
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
    const [isInstalled, setIsInstalled] = useState<boolean>(() =>
        typeof window !== 'undefined' ? isStandaloneMode() : false
    );
    const [visitCount] = useState<number>(() => {
        if (typeof window === 'undefined' || isStandaloneMode()) return 1;
        return readVisitCount();
    });
    const [showToast, setShowToast] = useState(false);
    const [toastMessage, setToastMessage] = useState(DEFAULT_TOAST);
    const [showReminder, setShowReminder] = useState<boolean>(() => {
        if (typeof window === 'undefined' || isStandaloneMode()) return false;
        return !isSnoozed();
    });
    const [showGuide, setShowGuide] = useState(false);

    const isIos = useMemo(() => isIosDevice(), []);
    const isAndroid = useMemo(() => isAndroidDevice(), []);
    const isSafari = useMemo(() => isSafariBrowser(), []);
    const isSupported = useMemo(() => 'BeforeInstallPromptEvent' in window, []);

    const installPlatform: InstallPlatform = deferredPrompt
        ? 'native'
        : isIos && isSafari
            ? 'ios-safari'
            : isIos
                ? 'ios-other'
                : isAndroid
                    ? 'android-manual'
                    : 'desktop-manual';

    useEffect(() => {
        const onBeforeInstallPrompt = (event: Event) => {
            event.preventDefault();
            setDeferredPrompt(event as BeforeInstallPromptEvent);
            if (!isInstalled && !isSnoozed()) {
                setShowReminder(true);
            }
        };

        const onInstalled = () => {
            setDeferredPrompt(null);
            setIsInstalled(true);
            setShowToast(false);
            setShowReminder(false);
            setShowGuide(false);
        };

        window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
        window.addEventListener('appinstalled', onInstalled);

        return () => {
            window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
            window.removeEventListener('appinstalled', onInstalled);
        };
    }, [isInstalled]);

    const dismissToast = useCallback(() => {
        sessionStorage.setItem(TOAST_KEY, '1');
        setShowToast(false);
    }, []);

    const snoozeReminder = useCallback((days = 3) => {
        try {
            localStorage.setItem(REMINDER_SNOOZE_KEY, String(Date.now() + days * DAY_MS));
        } catch {
            // sessizce geç
        }
        setShowReminder(false);
        setShowGuide(false);
    }, []);

    const muteReminder = useCallback(() => {
        snoozeReminder(30);
    }, [snoozeReminder]);

    const promptInstall = useCallback(async () => {
        if (isInstalled) return;

        if (deferredPrompt) {
            await deferredPrompt.prompt();
            const choice = await deferredPrompt.userChoice;
            setDeferredPrompt(null);
            setShowToast(false);
            if (choice.outcome === 'accepted') {
                setShowReminder(false);
                setShowGuide(false);
            } else {
                snoozeReminder(3);
            }
            return;
        }

        // Native prompt yoksa akıllı rehberi doğrudan aç
        setShowReminder(true);
        setShowGuide(true);
        setToastMessage(isIos && isSafari ? IOS_FALLBACK : UNSUPPORTED);
    }, [deferredPrompt, isInstalled, isIos, isSafari, snoozeReminder]);

    return {
        canInstall: !!deferredPrompt,
        isInstalled,
        isSupported,
        isIos,
        installPlatform,
        visitCount,
        showToast,
        toastMessage,
        showReminder,
        showGuide,
        setShowGuide,
        promptInstall,
        dismissToast,
        snoozeReminder,
        muteReminder,
    };
};

function getGuideSteps(platform: InstallPlatform): string[] {
    switch (platform) {
        case 'ios-safari':
            return [
                'Alt kısımdaki Paylaş (kare + yukarı ok) simgesine dokun.',
                'Listeden "Ana Ekrana Ekle" seçeneğini seç ve "Ekle"ye bas.',
            ];
        case 'ios-other':
            return [
                'Bu sayfayı Safari tarayıcısında aç.',
                'Paylaş > "Ana Ekrana Ekle" yolunu izleyerek ana ekranına ekle.',
            ];
        case 'android-manual':
            return [
                'Tarayıcının sağ üstündeki üç nokta (⋮) menüsüne dokun.',
                '"Ana ekrana ekle" veya "Uygulamayı yükle" seçeneğine bas.',
            ];
        default:
            return [
                'Adres çubuğunun sağındaki Yükle / Bilgisayar simgesine veya tarayıcı menüsüne (⋮) tıkla.',
                '"18 Mart Portal\'ı yükle" veya "Ana ekrana ekle" seçeneğini onayla.',
            ];
    }
}

export const InstallReminderBanner = ({
    installPrompt,
}: {
    installPrompt: InstallPromptState;
}) => {
    if (installPrompt.isInstalled || !installPrompt.showReminder) return null;

    const heading =
        installPrompt.visitCount >= 3
            ? 'Ana ekrana ekleyip tek dokunuşla aç'
            : '18 Mart Portal\'ı uygulama gibi kullan';
    const guideSteps = getGuideSteps(installPrompt.installPlatform);

    return (
        <aside className="pwa-reminder-banner" role="region" aria-label="Ana ekrana ekleme hatırlatması">
            <div className="pwa-reminder-top">
                <img src="/favicon.png" alt="" className="pwa-reminder-icon" />
                <div className="pwa-reminder-text">
                    <strong>{heading}</strong>
                    <span>
                        Tarayıcı açmadan daha hızlı eriş, canlı otobüs ve yemek menüsünü tek dokunuşla gör.
                    </span>
                </div>
                <button
                    type="button"
                    className="pwa-reminder-close"
                    onClick={installPrompt.muteReminder}
                    title="30 gün boyunca gösterme"
                    aria-label="Bir daha gösterme"
                >
                    ×
                </button>
            </div>

            <div className="pwa-reminder-actions">
                <button
                    type="button"
                    className="pwa-reminder-primary"
                    onClick={() => void installPrompt.promptInstall()}
                >
                    Ana Ekrana Ekle
                </button>
                <button
                    type="button"
                    className="pwa-reminder-secondary"
                    onClick={() => installPrompt.snoozeReminder(3)}
                >
                    Daha sonra
                </button>
                <button
                    type="button"
                    className="pwa-reminder-muted"
                    onClick={installPrompt.muteReminder}
                >
                    Bir daha gösterme
                </button>
            </div>

            {installPrompt.showGuide && installPrompt.installPlatform !== 'native' && (
                <ol className="pwa-reminder-guide">
                    {guideSteps.map((step, i) => (
                        <li key={i}>{step}</li>
                    ))}
                </ol>
            )}
        </aside>
    );
};

export const InstallToast = ({
    isVisible,
    message,
    onDismiss,
}: {
    isVisible: boolean;
    message: string;
    onDismiss: () => void;
}) => {
    useEffect(() => {
        if (!isVisible) return;
        const timer = window.setTimeout(() => onDismiss(), 7000);
        return () => window.clearTimeout(timer);
    }, [isVisible, onDismiss]);

    if (!isVisible) return null;

    return (
        <div className="pwa-toast" role="status" aria-live="polite">
            <span>{message}</span>
            <button type="button" onClick={onDismiss} aria-label="Toast mesajini kapat">
                Kapat
            </button>
        </div>
    );
};
