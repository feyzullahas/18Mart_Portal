type SkeletonVariant = 'boot' | 'weather' | 'meals' | 'bus-lines' | 'bus-detail' | 'calendar';

interface GlassSkeletonProps {
    variant: SkeletonVariant;
}

export const GlassSkeleton = ({ variant }: GlassSkeletonProps) => {
    if (variant === 'boot') {
        return (
            <div className="glass-skeleton-boot" aria-busy="true" aria-label="Yükleniyor">
                <div className="sk-pill sk-w-45 sk-h-lg" />
                <div className="glass-skeleton-card">
                    <div className="sk-line sk-w-30" />
                    <div className="sk-line sk-w-60 sk-h-xl" />
                    <div className="sk-row">
                        <div className="sk-pill sk-flex-1 sk-h-md" />
                        <div className="sk-pill sk-flex-1 sk-h-md" />
                        <div className="sk-pill sk-flex-1 sk-h-md" />
                    </div>
                </div>
                <div className="glass-skeleton-card">
                    <div className="sk-line sk-w-40" />
                    <div className="sk-line sk-w-90" />
                    <div className="sk-line sk-w-75" />
                </div>
            </div>
        );
    }

    if (variant === 'weather') {
        return (
            <div className="glass-skeleton-stack" aria-busy="true" aria-label="Hava durumu yükleniyor">
                <div className="sk-row sk-between">
                    <div className="sk-row">
                        <div className="sk-circle sk-sz-52" />
                        <div className="sk-col">
                            <div className="sk-line sk-w-90px sk-h-xl" />
                            <div className="sk-line sk-w-120px" />
                        </div>
                    </div>
                    <div className="sk-line sk-w-90px sk-h-md" />
                </div>
                <div className="sk-row">
                    <div className="sk-pill sk-flex-1 sk-h-sm" />
                    <div className="sk-pill sk-flex-1 sk-h-sm" />
                    <div className="sk-pill sk-flex-1 sk-h-sm" />
                </div>
                <div className="sk-row">
                    {[0, 1, 2, 3, 4].map((i) => (
                        <div key={i} className="sk-box sk-flex-1 sk-h-72" />
                    ))}
                </div>
            </div>
        );
    }

    if (variant === 'meals') {
        return (
            <div className="glass-skeleton-stack" aria-busy="true" aria-label="Menü yükleniyor">
                <div className="sk-pill sk-w-100 sk-h-48" />
                <div className="glass-skeleton-card">
                    <div className="sk-line sk-w-35 sk-h-md" />
                    {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="sk-row sk-between">
                            <div className="sk-line sk-w-60" />
                            <div className="sk-pill sk-w-64px sk-h-sm" />
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    if (variant === 'bus-lines') {
        return (
            <div className="glass-skeleton-stack" aria-busy="true" aria-label="Otobüs hatları yükleniyor">
                <div className="sk-pill sk-w-100 sk-h-44" />
                <div className="sk-grid-2">
                    {[0, 1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="glass-skeleton-card sk-row">
                            <div className="sk-pill sk-w-52px sk-h-34" />
                            <div className="sk-col sk-flex-1">
                                <div className="sk-line sk-w-80" />
                                <div className="sk-line sk-w-55 sk-h-xs" />
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        );
    }

    if (variant === 'bus-detail') {
        return (
            <div className="glass-skeleton-stack" aria-busy="true" aria-label="Sefer saatleri yükleniyor">
                <div className="sk-pill sk-w-100 sk-h-44" />
                <div className="sk-box sk-w-100 sk-h-72" />
                <div className="glass-skeleton-card">
                    <div className="sk-time-grid">
                        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
                            <div key={i} className="sk-box sk-h-34" />
                        ))}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="glass-skeleton-card" aria-busy="true" aria-label="Takvim yükleniyor">
            <div className="sk-row sk-between">
                <div className="sk-circle sk-sz-34" />
                <div className="sk-line sk-w-140px sk-h-md" />
                <div className="sk-circle sk-sz-34" />
            </div>
            <div className="sk-cal-grid">
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((i) => (
                    <div key={i} className="sk-box sk-h-56" />
                ))}
            </div>
        </div>
    );
};
