const CACHE_VERSION = "v11-__REVISION__";
const STATIC_CACHE = `portal-static-${CACHE_VERSION}`;
const RUNTIME_CACHE = `portal-runtime-${CACHE_VERSION}`;
const API_CACHE = "portal-api-v10";
const FONT_CACHE = "portal-fonts-v10";
const OFFLINE_URL = "/offline.html";

const APP_SHELL = [
  /* BUILD_ASSETS */
  "/index.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/favicon.png",
  "/logo.png",
  OFFLINE_URL,
];

const PUBLIC_API_PREFIXES = ["/meals", "/weather", "/bus", "/calendar"];

const isPrivateOrAuthRequest = (requestUrl) => {
  const path = requestUrl.pathname;
  return (
    path.startsWith("/auth") ||
    path.startsWith("/calendar/my") ||
    path.startsWith("/notes") ||
    path.includes("meal-ratings")
  );
};

const isPublicApiRequest = (requestUrl, request) => {
  if (isPrivateOrAuthRequest(requestUrl)) return false;
  if (PUBLIC_API_PREFIXES.some((prefix) => requestUrl.pathname.startsWith(prefix))) {
    return true;
  }
  if (requestUrl.origin !== self.location.origin && request.destination === "") {
    return PUBLIC_API_PREFIXES.some((prefix) => requestUrl.pathname.startsWith(prefix));
  }
  return false;
};

const isGoogleFontRequest = (requestUrl) => {
  return (
    requestUrl.hostname === "fonts.googleapis.com" ||
    requestUrl.hostname === "fonts.gstatic.com"
  );
};

const shouldCacheStatic = (requestUrl, request) => {
  if (requestUrl.origin !== self.location.origin) return false;
  return ["style", "script", "image", "font"].includes(request.destination);
};

const fetchWithTimeout = (request, timeoutMs) => {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    fetch(request)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
};

const cacheResponse = async (cacheName, request, response) => {
  if (!response || !response.ok) return;
  if (response.type === "opaque") return;
  try {
    const copy = response.clone();
    const cache = await caches.open(cacheName);
    await cache.put(request, copy);
  } catch {
    // sessizce geç
  }
};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(APP_SHELL))
  );

});

self.addEventListener("activate", (event) => {
  const keep = new Set([STATIC_CACHE, RUNTIME_CACHE, API_CACHE, FONT_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => /^portal-(static|runtime|api|fonts)-/.test(k) && !keep.has(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const requestUrl = new URL(request.url);
  if (isPrivateOrAuthRequest(requestUrl)) return;

  // 1) Sayfa navigasyonu: 2.5sn içinde ağdan getir, yoksa önbellekteki SPA'yı aç (offline-first)
  if (request.mode === "navigate") {
    event.respondWith(
      fetchWithTimeout(request, 2500)
        .then((response) => {
          // Offline HTML and its matching bundles are installed as one release.
          return response;
        })
        .catch(() =>
          caches
            .match("/index.html")
            .then((cached) => cached || caches.match(OFFLINE_URL))
        )
    );
    return;
  }

  // 2) Genel API (yemek, otobüs, akademik takvim, hava): 3.5sn ağ, olmazsa anında önbellek
  if (isPublicApiRequest(requestUrl, request)) {
    event.respondWith(
      fetchWithTimeout(request, 3500)
        .then(async (response) => {
          if (requestUrl.pathname.startsWith("/meals/") && response.ok) {
            try {
              const bodyText = await response.clone().text();
              if (bodyText.trim() === "[]") {
                const cached = await caches.match(request);
                if (cached) {
                  return cached;
                }
                return response;
              }
            } catch {
              // gövde okunamazsa normal akışa devam et
            }
          }
          cacheResponse(API_CACHE, request, response);
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 3) Google Fonts: Stale-while-revalidate (çevrimdışında da Sora fontu çalışsın)
  if (isGoogleFontRequest(requestUrl)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            cacheResponse(FONT_CACHE, request, response);
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
    return;
  }

  // 4) Statik Vite dosyaları (/assets/*, ikonlar): Cache-first
  if (shouldCacheStatic(requestUrl, request)) {
    // Use the install-time request key for immutable build assets (Vary: Origin).
    const key = APP_SHELL.includes(requestUrl.pathname) ? request.url : request;
    event.respondWith(
      caches.match(key).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            cacheResponse(RUNTIME_CACHE, request, response);
            return response;
          })
      )
    );
    return;
  }
});
