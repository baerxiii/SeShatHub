const PANTRY_CACHE = 'seshat-pantry-shell-v6';
const PANTRY_ASSETS = [
    './pantry.html', './pantry.css', './pantry.js', './pantry-pricing.js', './recipe-quantities.js',
    './seshat-core.js', './pantry.webmanifest', './pantry-icon.svg',
    './pantry-icon-192.png', './pantry-icon-512.png', './pantry-apple-touch-icon.png',
    './_offline/supabase-js-v2.js'
];

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(PANTRY_CACHE);
        await Promise.all(PANTRY_ASSETS.map(async asset => {
            try {
                const url = asset.includes('_offline/')
                    ? 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'
                    : new URL(asset, self.location.href);
                const request = new Request(url, {cache: 'reload', mode: asset.includes('_offline/') ? 'no-cors' : 'same-origin'});
                const controller = asset.includes('_offline/') ? new AbortController() : null;
                const timeout = controller ? setTimeout(() => controller.abort(), 8000) : null;
                let response;
                try {
                    response = await fetch(request, controller ? {signal: controller.signal} : undefined);
                } finally {
                    if (timeout) clearTimeout(timeout);
                }
                if (response.ok || response.type === 'opaque') await cache.put(new URL(asset, self.location.href), response);
            } catch (error) {
                console.warn('Unable to cache Pantry asset:', asset, error);
            }
        }));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(names.filter(name => name.startsWith('seshat-pantry-shell-') && name !== PANTRY_CACHE)
            .map(name => caches.delete(name)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
    const url = new URL(request.url);
    if (!PANTRY_ASSETS.some(asset => new URL(asset, self.location.href).pathname === url.pathname)) return;
    event.respondWith((async () => {
        const cache = await caches.open(PANTRY_CACHE);
        const cached = await cache.match(request, {ignoreSearch: true});
        if (url.pathname.endsWith('/_offline/supabase-js-v2.js') && cached) return cached;
        try {
            const response = await fetch(request);
            if (response.ok) await cache.put(request, response.clone());
            return response;
        } catch (error) {
            if (cached) return cached;
            throw error;
        }
    })());
});

self.addEventListener('push', event => {
    let payload = {};
    try {
        payload = event.data ? event.data.json() : {};
    } catch (error) {
        console.error('Unable to parse push notification:', error);
    }

    const title = payload.title || 'SeShat reminder';
    const options = {
        body: payload.body || 'Something is due soon.',
        icon: './icon.svg',
        badge: './icon.svg',
        tag: payload.tag || 'seshat-reminder',
        data: { url: payload.url || './index.html' }
    };

    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const target = new URL(event.notification.data?.url || './index.html', self.location.href).href;

    event.waitUntil((async () => {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
            if (client.url === target && 'focus' in client) {
                return client.focus();
            }
        }
        return self.clients.openWindow(target);
    })());
});
