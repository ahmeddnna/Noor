// نور - عامل الخدمة: تخزين هيكل التطبيق، ونص القرآن، والصوتيات للعمل دون اتصال
const SHELL = 'noor-shell-v1';
const DATA = 'noor-data-v1';   // نص القرآن والتفسير والمواقيت
const AUDIO = 'noor-audio-v1'; // التلاوات المجهزة للتحفيظ دون اتصال

const SHELL_FILES = [
    './',
    './index.html',
    './styles.css',
    './app.js',
    './data.js',
    './manifest.webmanifest',
    './hero.jpg',
    './pattern.jpg',
    './icon-192.png',
    './icon-512.png',
];

self.addEventListener('install', (e) => {
    e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
    e.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA, AUDIO].includes(k)).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

async function networkFirst(req, cacheName) {
    const cache = await caches.open(cacheName);
    try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
    } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        throw err;
    }
}

async function cacheFirst(req, cacheName) {
    const cache = await caches.open(cacheName);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
}

self.addEventListener('fetch', (e) => {
    const url = new URL(e.request.url);
    if (e.request.method !== 'GET') return;

    if (url.origin === self.location.origin) {
        e.respondWith(cacheFirst(e.request, SHELL));
    } else if (url.hostname === 'everyayah.com') {
        // صوت التلاوة: المخزن أولاً حتى يعمل التحفيظ المجهز دون اتصال
        e.respondWith(cacheFirst(e.request, AUDIO));
    } else if (url.hostname === 'api.alquran.cloud' || url.hostname === 'api.aladhan.com' || url.hostname === 'archive.org') {
        // النص والتفسير والمواقيت والأذان: الشبكة أولاً مع نسخة مخزنة
        e.respondWith(networkFirst(e.request, DATA));
    }
});
