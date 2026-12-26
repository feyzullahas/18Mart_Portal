// Share only in-flight requests. The next refresh still checks the server.
export function shareRequest<T>(load: (url: string) => Promise<T>) {
    const pending = new Map<string, Promise<T>>();
    return (url: string) => {
        const existing = pending.get(url);
        if (existing) return existing;
        const request = load(url).finally(() => pending.delete(url));
        pending.set(url, request);
        return request;
    };
}
