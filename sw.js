/* DOMUS+ — service worker: abre o site mesmo sem ligação (rede primeiro, cópia local como alternativa).
   Os pedidos à API da ESP32 nunca são guardados em cache. */
const CACHE = "domus-v21";
const SHELL = ["./", "index.html", "style.css", "interativo.css", "app.js", "interativo.js?v=21", "previsao.js?v=21", "energia.js?v=21", "comandos.js?v=21", "cuidar.js?v=21", "casa.js?v=21", "planos.js?v=21", "aovivo.js?v=21", "icon.svg", "manifest.webmanifest"];

self.addEventListener("install", (event) => {
    event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
    event.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
        .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
    // cache: "no-cache" obriga a confirmar com o servidor se há versão nova
    // (sem isto, o navegador podia mostrar uma versão antiga durante 10 minutos)
    event.respondWith(
        fetch(new Request(event.request.url, { cache: "no-cache", credentials: "same-origin" }))
            .then((response) => {
                const copy = response.clone();
                caches.open(CACHE).then((cache) => cache.put(event.request, copy));
                return response;
            })
            .catch(() => caches.match(event.request))
    );
});
