export function playBusAlertChime(): void {
    try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        const playTone = (freq: number, start: number, duration: number) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, start);
            gain.gain.setValueAtTime(0.001, start);
            gain.gain.exponentialRampToValueAtTime(0.18, start + 0.025);
            gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(start);
            osc.stop(start + duration);
        };

        playTone(880, now, 0.2);
        playTone(1174.66, now + 0.18, 0.28);

        window.setTimeout(() => {
            void ctx.close().catch(() => {});
        }, 650);
    } catch {
        // Ses API'si engelliyse sessizce geç
    }
}

export function vibrateBusAlert(): void {
    try {
        navigator.vibrate?.([220, 100, 220]);
    } catch {
        // Titreşim desteklenmiyorsa sessizce geç
    }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
        return 'unsupported';
    }
    if (Notification.permission === 'granted' || Notification.permission === 'denied') {
        return Notification.permission;
    }
    try {
        return await Notification.requestPermission();
    } catch {
        return 'default';
    }
}

export function sendBrowserBusNotification(title: string, body: string): void {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;
    try {
        new Notification(title, {
            body,
            icon: '/icon-192.png',
        });
    } catch {
        // Safari/mobil tarayıcılarda new Notification engelliyse sessizce geç
    }
}
