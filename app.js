/* نور - تطبيق قرآن متكامل (PWA) */
'use strict';

/* ---------- أدوات عامة ---------- */
const AR_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];
const arNum = (v) => String(v).replace(/[0-9]/g, (d) => AR_DIGITS[Number(d)]);
const BISMILLAH = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
const $ = (sel, el) => (el || document).querySelector(sel);
const view = () => $('#view');
const esc = (v) => String(v).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]));

function store(key, val) {
    if (val === undefined) {
        try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    }
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* مليء أو محظور */ }
}

function vibrate(ms) { if ('vibrate' in navigator) navigator.vibrate(ms); }

function speak(text) {
    if (!('speechSynthesis' in window)) return false;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ar-SA'; u.rate = 0.9;
    const ar = speechSynthesis.getVoices().find((v) => v.lang && v.lang.startsWith('ar'));
    if (ar) u.voice = ar;
    speechSynthesis.speak(u);
    return true;
}

/* ---------- الإعدادات ---------- */
const DEFAULT_SETTINGS = { reciter: 'alafasy', label: 'الرياض', lat: 24.7136, lng: 46.6753 };
let settings = Object.assign({}, DEFAULT_SETTINGS, store('noor-settings') || {});
const saveSettings = () => store('noor-settings', settings);

/* ---------- نص القرآن ---------- */
const surahCache = {};
function fetchSurah(n, edition) {
    const key = edition + ':' + n;
    if (!surahCache[key]) {
        surahCache[key] = fetch(`https://api.alquran.cloud/v1/surah/${n}/${edition}`)
            .then((r) => { if (!r.ok) throw new Error('http'); return r.json(); })
            .then((j) => j.data.ayahs.map((a) => ({ n: a.numberInSurah, text: a.text.replace(/^﻿/, '') })));
        surahCache[key].catch(() => delete surahCache[key]);
    }
    return surahCache[key];
}

/* ---------- مشغل الصوت ---------- */
const audio = new Audio();
audio.preload = 'auto';
let activeBlobUrl = '';
let player = { queue: [], idx: -1, key: null, playing: false, gen: 0, onUpdate: null };

function ayahUrl(folder, s, a) {
    return `https://everyayah.com/data/${folder}/${String(s).padStart(3, '0')}${String(a).padStart(3, '0')}.mp3`;
}

function playerStop() {
    player.gen++;
    audio.pause();
    if (activeBlobUrl) { URL.revokeObjectURL(activeBlobUrl); activeBlobUrl = ''; }
    player = Object.assign(player, { queue: [], idx: -1, key: null, playing: false });
    notifyPlayer();
}
function notifyPlayer() { if (player.onUpdate) player.onUpdate(); }

async function playQueue(items) {
    const gen = ++player.gen;
    player.queue = items;
    player.error = null;
    for (let i = 0; i < items.length; i++) {
        if (gen !== player.gen) return;
        player.idx = i; player.key = items[i].key; player.playing = true;
        notifyPlayer();
        try {
            const item = items[i];
            if (item.saved) {
                const hit = await (await caches.open('noor-audio-v1')).match(item.url);
                if (!hit) throw new Error('missing offline ayah');
                const blob = await hit.blob();
                if (gen !== player.gen) return;
                if (activeBlobUrl) URL.revokeObjectURL(activeBlobUrl);
                activeBlobUrl = URL.createObjectURL(blob);
                audio.src = activeBlobUrl;
            } else audio.src = item.url;
            await new Promise((res, rej) => {
                const done = () => { audio.removeEventListener('ended', done); audio.removeEventListener('error', fail); res(); };
                const fail = () => { audio.removeEventListener('ended', done); audio.removeEventListener('error', fail); rej(new Error('audio')); };
                audio.addEventListener('ended', done);
                audio.addEventListener('error', fail);
                audio.play().catch(fail);
            });
        } catch {
            if (gen !== player.gen) return;
            player.playing = false; player.error = 'تعذر تشغيل الصوت. تحقق من الاتصال أو جهّز المقطع للعمل دون اتصال.';
            notifyPlayer();
            return;
        }
    }
    if (gen === player.gen) { player.key = null; player.playing = false; player.idx = -1; notifyPlayer(); }
}

/* ---------- الورد اليومي ---------- */
const WIRD_ITEMS = [
    { id: 'subhan', label: 'سُبْحَانَ اللَّهِ', target: 33 },
    { id: 'hamd', label: 'الْحَمْدُ لِلَّهِ', target: 33 },
    { id: 'akbar', label: 'اللَّهُ أَكْبَرُ', target: 34, hint: 'تسبيحات ما بعد الصلاة' },
    { id: 'salawat', label: 'اللَّهُمَّ صَلِّ عَلَى مُحَمَّدٍ وَعَلَى آلِ مُحَمَّدٍ', target: -1, hint: 'الصلاة على النبي ﷺ' },
    { id: 'adhkar-sabah', label: 'أذكار الصباح', target: 1, link: '#/adhkar', hint: 'تُقرأ كاملة من قسم الأذكار' },
    { id: 'adhkar-masaa', label: 'أذكار المساء', target: 1, link: '#/adhkar', hint: 'تُقرأ كاملة من قسم الأذكار' },
];
const todayKey = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const defaultWird = () => ({ day: todayKey(), counts: {}, salawatTarget: 100, history: {} });

function getWird() {
    const w = Object.assign(defaultWird(), store('noor-wird') || {});
    if (w.day !== todayKey()) {
        const done = WIRD_ITEMS.every((it) => Math.min(w.counts[it.id] || 0, it.target === -1 ? w.salawatTarget : it.target) >= (it.target === -1 ? w.salawatTarget : it.target));
        const nw = { day: todayKey(), counts: {}, salawatTarget: w.salawatTarget, history: Object.assign({}, w.history, { [w.day]: done }) };
        store('noor-wird', nw);
        return nw;
    }
    return w;
}
const wirdTarget = (it, w) => (it.target === -1 ? w.salawatTarget : it.target);
const wirdDone = (it, w) => Math.min(w.counts[it.id] || 0, wirdTarget(it, w));
const wirdComplete = (w) => WIRD_ITEMS.every((it) => wirdDone(it, w) >= wirdTarget(it, w));
const wirdProgress = (w) => {
    const t = WIRD_ITEMS.reduce((s, it) => s + wirdTarget(it, w), 0);
    const d = WIRD_ITEMS.reduce((s, it) => s + wirdDone(it, w), 0);
    return t ? d / t : 0;
};
function wirdStreak(w) {
    let n = 0; const d = new Date();
    if (w.day === todayKey() && wirdComplete(w)) n++;
    for (;;) { d.setDate(d.getDate() - 1); const p = (x) => String(x).padStart(2, '0'); const k = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; if (w.history[k]) n++; else break; }
    return n;
}

/* ---------- المواقيت والقبلة ---------- */
const PRAYERS = [
    { key: 'Fajr', name: 'الفجر' }, { key: 'Sunrise', name: 'الشروق' }, { key: 'Dhuhr', name: 'الظهر' },
    { key: 'Asr', name: 'العصر' }, { key: 'Maghrib', name: 'المغرب' }, { key: 'Isha', name: 'العشاء' },
];
async function fetchTimings() {
    const d = new Date();
    const ds = `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
    const r = await fetch(`https://api.aladhan.com/v1/timings/${ds}?latitude=${settings.lat}&longitude=${settings.lng}&method=4`);
    if (!r.ok) throw new Error('http');
    const j = await r.json();
    return {
        timings: j.data.timings,
        hijri: { day: j.data.date.hijri.day, monthAr: j.data.date.hijri.month.ar, year: j.data.date.hijri.year, weekdayAr: j.data.date.hijri.weekday.ar },
    };
}
function qiblaDirection(lat, lng) {
    const kaaba = { lat: 21.4225, lng: 39.8262 };
    const rad = Math.PI / 180;
    const dLng = (kaaba.lng - lng) * rad;
    const y = Math.sin(dLng);
    const x = Math.cos(lat * rad) * Math.tan(kaaba.lat * rad) - Math.sin(lat * rad) * Math.cos(dLng);
    return ((Math.atan2(y, x) / rad) + 360) % 360;
}

/* ---------- التنقل ---------- */
const NAV = [
    ['#/', 'الرئيسية', '⌂'], ['#/quran', 'المصحف', '📖'], ['#/tahfeez', 'التحفيظ', '🔁'], ['#/wird', 'الورد', '📿'],
    ['#/adhkar', 'الأذكار', '🤲'], ['#/tasbih', 'السبحة', '◉'], ['#/prayer', 'المواقيت', '🕰'], ['#/qibla', 'القبلة', '🧭'],
    ['#/stories', 'قصص', '📜'], ['#/athan', 'المؤذن', '🔊'],
];
function renderNav(active) {
    $('#bottomnav').innerHTML = NAV.map(([h, l, ic]) => `<a href="${h}" class="${h === active ? 'active' : ''}"><span class="ic">${ic}</span>${l}</a>`).join('');
}

const SECTIONS = [
    ['#/quran', 'المصحف', 'قراءة وتفسير واستماع', '📖'],
    ['#/tahfeez', 'التحفيظ', 'تكرار مقطع بعدد مرات تختاره', '🔁'],
    ['#/wird', 'الورد اليومي', 'تسبيحك وصلاة على النبي ﷺ', '📿'],
    ['#/adhkar', 'الأذكار', 'أذكار الصباح والمساء ناطقة', '🤲'],
    ['#/tasbih', 'السبحة', 'عدّاد التسبيح باللمس', '◉'],
    ['#/prayer', 'المواقيت', 'أوقات الصلاة والتاريخ الهجري', '🕰'],
    ['#/qibla', 'القبلة', 'اتجاه الكعبة من موقعك', '🧭'],
    ['#/stories', 'قصص القرآن', 'قصص مُختارة بمراجعها', '📜'],
    ['#/athan', 'المؤذن', 'تسجيلات أذان من الحرمين', '🔊'],
];

function ring(pct, size, strokeW) {
    const r = (size - strokeW) / 2 - 2, c = 2 * Math.PI * r, half = size / 2;
    return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
        <circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="var(--hairline)" stroke-width="${strokeW}"/>
        <circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="var(--gold)" stroke-width="${strokeW}" stroke-linecap="round" stroke-dasharray="${pct * c} ${c}" transform="rotate(-90 ${half} ${half})"/>
        <text x="${half}" y="${half + size * 0.07}" text-anchor="middle" font-size="${size * 0.22}" font-weight="700" fill="var(--ink)">${arNum(Math.round(pct * 100))}٪</text>
    </svg>`;
}

function offlineBanner() {
    return navigator.onLine ? '' : '<div class="offline-note">أنت دون اتصال الآن: يعمل المحتوى المجهز مسبقاً (النص المحفوظ، صوت التحفيظ المُحمّل، الورد، الأذكار، القصص)، ويحتاج الباقي للإنترنت.</div>';
}

/* ---------- الرئيسية ---------- */
async function renderHome() {
    const w = getWird();
    const p = wirdProgress(w);
    const st = wirdStreak(w);
    view().innerHTML = `
        <div class="hero" style="background-image:url(hero.jpg)">
            <div class="hero-overlay"><p class="hero-bismillah">${BISMILLAH}</p><p class="hero-date" id="home-hijri"></p></div>
        </div>
        <a class="next-card" href="#/prayer" id="home-next" style="display:none">
            <span class="lbl">الصلاة القادمة</span><span class="name"></span><span class="time"></span>
        </a>
        <a class="wird-card" href="#/wird">
            ${ring(p, 52, 5)}
            <span class="txt"><strong>وردك اليوم</strong><span>${p >= 1 ? 'أتممته، تقبل الله' : st > 0 ? `سلسلة المواظبة ${arNum(st)} ${st === 1 ? 'يوم' : 'أيام'}` : 'تابع تسبيحك وصلاة على النبي ﷺ'}</span></span>
            <span class="go">‹</span>
        </a>
        ${offlineBanner()}
        <div class="band" style="background-image:url(pattern.jpg)"></div>
        <div class="home-grid">${SECTIONS.map(([h, l, d, ic]) => `<a href="${h}"><span class="ic">${ic}</span><span class="lb">${l}</span><span class="ds">${d}</span></a>`).join('')}</div>`;
    fetchTimings().then((t) => {
        $('#home-hijri').textContent = `${t.hijri.weekdayAr}، ${arNum(t.hijri.day)} ${t.hijri.monthAr} ${arNum(t.hijri.year)}هـ`;
        $('#hijri-date').textContent = `${arNum(t.hijri.day)} ${t.hijri.monthAr} ${arNum(t.hijri.year)}هـ`;
        const now = new Date();
        for (const pr of PRAYERS) {
            const [h, m] = t.timings[pr.key].split(':').map(Number);
            const at = new Date(); at.setHours(h, m, 0, 0);
            if (at > now) {
                const el = $('#home-next');
                if (el) { el.style.display = 'flex'; el.querySelector('.name').textContent = pr.name; el.querySelector('.time').textContent = arNum(t.timings[pr.key]); }
                break;
            }
        }
    }).catch(() => {});
}

/* ---------- المصحف ---------- */
let quranState = { surah: 1, tafsir: false };
async function renderQuran() {
    const reciter = RECITERS.find((r) => r.id === settings.reciter) || RECITERS[0];
    view().innerHTML = `
        <section class="section"><h2>القارئ</h2>
            <div class="chips">${RECITERS.map((r) => `<button class="chip ${r.id === reciter.id ? 'sel' : ''}" data-reciter="${r.id}">${r.name}</button>`).join('')}</div>
        </section>
        <section class="section">
            <button class="surah-current" id="surah-toggle"><span class="nm" id="surah-name"></span><span class="meta" id="surah-meta"></span></button>
            <div class="surah-list" id="surah-list" style="display:none">${SURAHS.map((s) => `<button class="surah-row ${s.n === quranState.surah ? 'sel' : ''}" data-surah="${s.n}"><span class="surah-num">${arNum(s.n)}</span><span class="surah-name">${s.name.replace('سُورَةُ ', '')}</span><span class="meta">${s.type} • ${arNum(s.ayahs)}</span></button>`).join('')}</div>
        </section>
        <section class="section">
            <div class="controls">
                <button class="btn primary" id="play-surah">▶ استماع للسورة كاملة</button>
                <button class="btn" id="toggle-tafsir">${quranState.tafsir ? 'إخفاء التفسير' : 'إظهار التفسير الميسر'}</button>
            </div>
            <div id="player-line" class="progress-line"></div>
            <div id="mushaf-body"><p class="loading">جارٍ تحميل السورة…</p></div>
        </section>`;
    $('#surah-toggle').onclick = () => { const l = $('#surah-list'); l.style.display = l.style.display === 'none' ? 'block' : 'none'; };
    $('#surah-list').onclick = (e) => { const b = e.target.closest('[data-surah]'); if (b) { quranState.surah = Number(b.dataset.surah); playerStop(); renderQuran(); } };
    view().querySelectorAll('[data-reciter]').forEach((b) => b.onclick = () => { settings.reciter = b.dataset.reciter; saveSettings(); playerStop(); renderQuran(); });
    $('#toggle-tafsir').onclick = () => { quranState.tafsir = !quranState.tafsir; renderQuran(); };
    $('#play-surah').onclick = async () => {
        if (player.playing) { playerStop(); return; }
        const ayahs = await fetchSurah(quranState.surah, 'quran-uthmani');
        const items = [];
        if (quranState.surah !== 1 && quranState.surah !== 9) items.push({ url: ayahUrl(reciter.folder, 1, 1), key: `s${quranState.surah}-a0` });
        ayahs.forEach((a) => items.push({ url: ayahUrl(reciter.folder, quranState.surah, a.n), key: `s${quranState.surah}-a${a.n}` }));
        playQueue(items);
    };
    player.onUpdate = () => {
        const line = $('#player-line');
        if (line) line.textContent = player.error || (player.key ? (player.playing ? 'جارٍ التشغيل…' : '') : '');
        view().querySelectorAll('.ayah').forEach((el) => el.classList.toggle('active', 's' + quranState.surah + '-a' + el.dataset.ayah === player.key));
        const btn = $('#play-surah'); if (btn) btn.textContent = player.playing ? '⏸ إيقاف' : '▶ استماع للسورة كاملة';
    };
    try {
        const [ayahs, tafsirAyahs] = await Promise.all([
            fetchSurah(quranState.surah, 'quran-uthmani'),
            quranState.tafsir ? fetchSurah(quranState.surah, 'ar.muyassar') : Promise.resolve(null),
        ]);
        const info = SURAHS.find((s) => s.n === quranState.surah);
        $('#surah-name').textContent = info.name;
        $('#surah-meta').textContent = `${info.type} • ${arNum(info.ayahs)} آيات ▾`;
        $('#mushaf-body').innerHTML = `
            ${quranState.surah !== 1 && quranState.surah !== 9 ? `<p class="bismillah">${BISMILLAH}</p>` : ''}
            <div class="mushaf">${ayahs.map((a) => `
                <div class="ayah" data-ayah="${a.n}">
                    <p class="ayah-text">${esc(a.text)}<span class="ayah-num"> ﴿${arNum(a.n)}﴾ </span></p>
                    <div class="controls"><button class="mini" data-play-ayah="${a.n}">▶ استماع</button></div>
                    ${quranState.tafsir && tafsirAyahs ? `<p class="tafsir">${esc((tafsirAyahs.find((t) => t.n === a.n) || {}).text || '')}</p>` : ''}
                </div>`).join('')}</div>`;
        view().querySelectorAll('[data-play-ayah]').forEach((b) => b.onclick = () => {
            const n = Number(b.dataset.playAyah);
            playQueue([{ url: ayahUrl(reciter.folder, quranState.surah, n), key: `s${quranState.surah}-a${n}` }]);
        });
    } catch {
        $('#mushaf-body').innerHTML = '<div class="error">تعذر تحميل السورة. تحقق من الاتصال؛ السور التي فتحتها سابقاً تعمل دون اتصال.</div>';
    }
}

/* ---------- التحفيظ ---------- */
const OFFLINE_RECITERS = [
    { id: 'alafasy64', name: 'مشاري راشد العفاسي', folder: 'Alafasy_64kbps' },
    { id: 'muaiqly64', name: 'ماهر المعيقلي', folder: 'Maher_AlMuaiqly_64kbps' },
];
let tahfeez = { surah: 112, from: 1, to: 4, repeat: 3, offlineReciter: 'alafasy64', ...(store('noor-tahfeez') || {}) };
const saveTahfeez = () => store('noor-tahfeez', tahfeez);
const textUrl = (n) => `https://api.alquran.cloud/v1/surah/${n}/quran-uthmani`;
function rangeItems(s, folder, saved = false) {
    const items = [];
    if (s.from === 1 && s.surah !== 1 && s.surah !== 9) items.push({ url: ayahUrl(folder, 1, 1), ayah: 0, saved });
    for (let a = s.from; a <= s.to; a++) items.push({ url: ayahUrl(folder, s.surah, a), ayah: a, saved });
    return items;
}

async function renderTahfeez() {
    const info = SURAHS.find((s) => s.n === tahfeez.surah) || SURAHS[0];
    tahfeez.from = Math.min(Math.max(1, tahfeez.from), info.ayahs);
    tahfeez.to = Math.min(Math.max(tahfeez.from, tahfeez.to), info.ayahs);
    const off = OFFLINE_RECITERS.find((r) => r.id === tahfeez.offlineReciter) || OFFLINE_RECITERS[0];
    const reciter = RECITERS.find((r) => r.id === settings.reciter) || RECITERS[0];

    view().innerHTML = `
        <section class="section"><h2>التحفيظ بالتكرار</h2>
            <p class="meta">اختر السورة والمقطع وعدد المرات بنفسك، وسيُقرأ عليك المقطع ثم يتوقف. القارئ: ${reciter.name} (غيّره من المصحف).</p>
        </section>
        <section class="section">
            <button class="surah-current" id="surah-toggle"><span class="nm">${info.name}</span><span class="meta">${arNum(info.ayahs)} آيات ▾</span></button>
            <div class="surah-list" id="surah-list" style="display:none">${SURAHS.map((s) => `<button class="surah-row ${s.n === tahfeez.surah ? 'sel' : ''}" data-surah="${s.n}"><span class="surah-num">${arNum(s.n)}</span><span class="surah-name">${s.name.replace('سُورَةُ ', '')}</span><span class="meta">${arNum(s.ayahs)}</span></button>`).join('')}</div>
        </section>
        <section class="section">
            <div class="range-row">
                <label>من الآية <input type="number" id="from" min="1" max="${info.ayahs}" value="${tahfeez.from}"></label>
                <label>إلى الآية <input type="number" id="to" min="1" max="${info.ayahs}" value="${tahfeez.to}"></label>
            </div>
        </section>
        <section class="section repeat-box">
            <p class="repeat-title">كم مرة أكرر لك المقطع؟ اختر العدد بنفسك</p>
            <div class="repeat-grid" role="radiogroup">${[1,2,3,4,5,6,7,8,9,10].map((n) => `<button class="repeat-btn ${n === tahfeez.repeat ? 'sel' : ''}" data-repeat="${n}" role="radio" aria-checked="${n === tahfeez.repeat}">${arNum(n)}</button>`).join('')}</div>
            <p class="repeat-note" id="repeat-note"></p>
        </section>
        <section class="section">
            <div class="controls"><button class="btn primary" id="start-tahfeez"></button></div>
            <div id="player-line" class="progress-line"></div>
        </section>
        <section class="section">
            <h2>تجهيز التحفيظ دون اتصال</h2>
            <p class="meta">اختر قارئاً واحفظ الآيات المحددة ونصها قبل قطع الإنترنت. ثم اضغط «شغّل المقطع المحفوظ» لتسمعه بنفس القارئ.</p>
            <div class="chips">${OFFLINE_RECITERS.map((r) => `<button class="chip ${r.id === tahfeez.offlineReciter ? 'sel' : ''}" data-offreciter="${r.id}">${r.name}</button>`).join('')}</div>
            <div class="controls"><button class="btn" id="download-surah">تجهيز الآيات المحددة</button><button class="btn" id="play-saved" disabled>شغّل المقطع المحفوظ</button></div>
            <div id="dl-status" class="meta" role="status"></div>
        </section>
        <section class="section" id="tahfeez-text"></section>`;

    saveTahfeez();
    const updateNote = () => {
        $('#repeat-note').textContent = tahfeez.repeat === 1 ? 'سيُقرأ المقطع مرة واحدة ثم يتوقف.' : tahfeez.repeat === 2 ? 'سيُقرأ المقطع مرتين ثم يتوقف.' : `سيُقرأ المقطع ${arNum(tahfeez.repeat)} مرات ثم يتوقف.`;
        const count = tahfeez.repeat * (tahfeez.to - tahfeez.from + 1) + (tahfeez.from === 1 && tahfeez.surah !== 1 && tahfeez.surah !== 9 ? tahfeez.repeat : 0);
        $('#start-tahfeez').textContent = `▶ ابدأ التحفيظ (${arNum(count)} مقطعاً)`;
    };
    updateNote();

    $('#surah-toggle').onclick = () => { const l = $('#surah-list'); l.style.display = l.style.display === 'none' ? 'block' : 'none'; };
    $('#surah-list').onclick = (e) => { const b = e.target.closest('[data-surah]'); if (b) { tahfeez.surah = Number(b.dataset.surah); tahfeez.from = 1; tahfeez.to = Math.min(SURAHS.find((s) => s.n === tahfeez.surah).ayahs, 7); saveTahfeez(); playerStop(); renderTahfeez(); } };
    $('#from').onchange = (e) => { tahfeez.from = Number(e.target.value); playerStop(); renderTahfeez(); };
    $('#to').onchange = (e) => { tahfeez.to = Number(e.target.value); playerStop(); renderTahfeez(); };
    view().querySelectorAll('[data-repeat]').forEach((b) => b.onclick = () => {
        playerStop(); tahfeez.repeat = Number(b.dataset.repeat); saveTahfeez();
        view().querySelectorAll('[data-repeat]').forEach((x) => { x.classList.toggle('sel', Number(x.dataset.repeat) === tahfeez.repeat); x.setAttribute('aria-checked', String(Number(x.dataset.repeat) === tahfeez.repeat)); });
        updateNote();
    });
    view().querySelectorAll('[data-offreciter]').forEach((b) => b.onclick = () => { playerStop(); tahfeez.offlineReciter = b.dataset.offreciter; saveTahfeez(); renderTahfeez(); });

    $('#start-tahfeez').onclick = () => {
        if (player.playing) { playerStop(); return; }
        const items = [];
        for (let r = 1; r <= tahfeez.repeat; r++) {
            if (tahfeez.surah !== 1 && tahfeez.surah !== 9 && tahfeez.from === 1) items.push({ url: ayahUrl(reciter.folder, 1, 1), key: `r${r}-a0` });
            for (let a = tahfeez.from; a <= tahfeez.to; a++) items.push({ url: ayahUrl(reciter.folder, tahfeez.surah, a), key: `r${r}-a${a}` });
        }
        playQueue(items);
    };
    player.onUpdate = () => {
        const m = /^r(\d+)-a(\d+)$/.exec(player.key || '');
        const line = $('#player-line');
        if (line) line.textContent = player.error || (m ? `التكرار ${arNum(m[1])} من ${arNum(tahfeez.repeat)}${Number(m[2]) > 0 ? ` — الآية ${arNum(m[2])}` : ' — البسملة'}` : '');
        const btn = $('#start-tahfeez'); if (btn && player.playing) btn.textContent = '⏸ إيقاف'; else if (btn) updateNote();
        view().querySelectorAll('.ayah').forEach((el) => el.classList.toggle('active', m && Number(m[2]) === Number(el.dataset.ayah)));
    };

    const btn = $('#download-surah');
    const playSaved = $('#play-saved');
    const st = $('#dl-status');
    const passage = { ...tahfeez };
    const tracks = rangeItems(passage, off.folder, true);
    async function setDownloadState() {
        try {
            const cache = await caches.open('noor-audio-v1');
            const textStore = await caches.open('noor-data-v1');
            const ok = await textStore.match(textUrl(passage.surah)) && (await Promise.all(tracks.map(t => cache.match(t.url)))).every(Boolean);
            playSaved.disabled = !ok;
            st.textContent = ok ? 'المقطع محفوظ على هذا الجهاز.' : 'هذا المقطع غير محفوظ بعد.';
        } catch { st.textContent = 'التخزين غير متاح في هذا المتصفح.'; }
    }
    void setDownloadState();
    playSaved.onclick = () => {
        if (player.playing) { playerStop(); return; }
        const items = Array.from({length: tahfeez.repeat}, (_, i) => tracks.map(t => ({...t, key: `r${i+1}-a${t.ayah}`}))).flat();
        playQueue(items);
    };
    btn.onclick = async () => {
        btn.disabled = true;
        try {
            const cache = await caches.open('noor-audio-v1');
            const textStore = await caches.open('noor-data-v1');
            const uri = textUrl(passage.surah);
            if (!(await textStore.match(uri))) {
                const res = await fetch(uri);
                if (!res.ok || !(await res.clone().json()).data?.ayahs?.length) throw new Error('text unavailable');
                await textStore.put(uri, res);
            }
            for (const [i, t] of tracks.entries()) {
                if (!(await cache.match(t.url))) {
                    const res = await fetch(t.url);
                    if (res.status !== 200 || !res.headers.get('content-type')?.startsWith('audio/')) throw new Error('audio unavailable');
                    await cache.put(t.url, res);
                }
                st.textContent = `جارٍ التجهيز: ${arNum(i+1)} من ${arNum(tracks.length)}`;
            }
            await setDownloadState();
        } catch { st.textContent = 'تعذر تجهيز المقطع كاملاً. تحقق من الاتصال وأعد المحاولة.'; }
        finally { btn.disabled = false; }
    };

    try {
        const ayahs = await fetchSurah(tahfeez.surah, 'quran-uthmani');
        if (!st.isConnected) return;
        $('#tahfeez-text').innerHTML = `
            ${tahfeez.surah !== 1 && tahfeez.surah !== 9 && tahfeez.from === 1 ? `<p class="bismillah">${BISMILLAH}</p>` : ''}
            <div class="mushaf">${ayahs.filter((a) => a.n >= tahfeez.from && a.n <= tahfeez.to).map((a) => `
                <div class="ayah" data-ayah="${a.n}"><p class="ayah-text">${esc(a.text)}<span class="ayah-num"> ﴿${arNum(a.n)}﴾ </span></p></div>`).join('')}</div>`;
    } catch {
        if (!st.isConnected) return;
        $('#tahfeez-text').innerHTML = '<div class="error">تعذر تحميل النص. السور المفتوحة سابقاً تعمل دون اتصال.</div>';
    }
}

/* ---------- الورد ---------- */
function renderWird() {
    const w = getWird();
    const p = wirdProgress(w);
    const st = wirdStreak(w);
    const complete = wirdComplete(w);
    const doneItems = WIRD_ITEMS.filter((it) => wirdDone(it, w) >= wirdTarget(it, w)).length;

    view().innerHTML = `
        <section class="section"><h2>وردي اليوم</h2>
            <p class="meta">وردك اليومي من التسبيح والأذكار والصلاة على النبي ﷺ. يُحفظ على جهازك ويعمل دون اتصال.</p>
            <div class="wird-summary">${ring(p, 96, 8)}
                <div><p class="wird-status">${complete ? 'ما شاء الله، أتممت ورد اليوم كاملاً' : `أتممت ${arNum(doneItems)} من ${arNum(WIRD_ITEMS.length)} من ورد اليوم`}</p>
                ${st > 0 ? `<p class="wird-streak">سلسلة المواظبة: ${arNum(st)} ${st === 1 ? 'يوم' : st === 2 ? 'يومان' : st <= 10 ? 'أيام' : 'يوماً'} متتالية</p>` : ''}</div>
            </div>
        </section>
        <section class="section" id="wird-items"></section>
        <div class="controls"><button class="chip" id="wird-reset">تصفير ورد اليوم</button></div>`;

    const itemsEl = $('#wird-items');
    WIRD_ITEMS.forEach((it) => {
        const target = wirdTarget(it, w);
        const done = wirdDone(it, w);
        const finished = done >= target;
        const div = document.createElement('div');
        div.className = 'wird-item' + (finished ? ' done' : '');
        div.innerHTML = `
            <p class="wird-label">${it.label}</p>
            ${it.hint ? `<p class="meta">${it.hint}</p>` : ''}
            ${it.id === 'salawat' ? `<div class="chips">${[10, 50, 100, 1000].map((n) => `<button class="chip ${w.salawatTarget === n ? 'sel' : ''}" data-salawat="${n}">${arNum(n)}</button>`).join('')}</div>` : ''}
            <div class="wird-actions">
                <button class="wird-count" ${finished ? 'disabled' : ''}>${finished ? '✓' : arNum(target - done)}</button>
                <div class="wird-side">
                    <span class="meta">${finished ? 'تم، تقبل الله' : `المتبقي ${arNum(target - done)} من ${arNum(target)}`}</span>
                    ${it.link ? `<a class="inline" href="${it.link}">افتح الأذكار</a>` : ''}
                    ${done > 0 && !finished ? '<button class="mini" data-undo>تراجع</button>' : ''}
                </div>
            </div>`;
        div.querySelector('.wird-count').onclick = () => {
            const cur = getWird();
            vibrate(done + 1 === target ? 60 : 12);
            cur.counts[it.id] = Math.min((cur.counts[it.id] || 0) + 1, target);
            store('noor-wird', cur);
            renderWird();
        };
        const undo = div.querySelector('[data-undo]');
        if (undo) undo.onclick = () => { const cur = getWird(); cur.counts[it.id] = Math.max(0, (cur.counts[it.id] || 0) - 1); store('noor-wird', cur); renderWird(); };
        div.querySelectorAll('[data-salawat]').forEach((b) => b.onclick = () => { const cur = getWird(); cur.salawatTarget = Number(b.dataset.salawat); store('noor-wird', cur); renderWird(); });
        itemsEl.appendChild(div);
    });
    let confirmReset = false;
    $('#wird-reset').onclick = (e) => {
        if (!confirmReset) { confirmReset = true; e.target.textContent = 'اضغط مرة أخرى للتأكيد'; return; }
        const cur = getWird(); cur.counts = {}; store('noor-wird', cur); renderWird();
    };
}

/* ---------- الأذكار ---------- */
let adhkarState = { period: 'morning', counts: {} };
function renderAdhkar() {
    const list = adhkarState.period === 'morning' ? MORNING_ADHKAR : EVENING_ADHKAR;
    const key = (i) => `${adhkarState.period}-${i}`;
    const doneCount = list.filter((d, i) => (adhkarState.counts[key(i)] ?? d.count) === 0).length;
    view().innerHTML = `
        <section class="section"><h2>الأذكار الناطقة</h2>
            <p class="meta">اضغط «استمع» ليُقرأ الذكر بصوت جهازك، ويعمل القسم كاملاً دون اتصال.</p>
            <div class="chips">
                <button class="chip ${adhkarState.period === 'morning' ? 'sel' : ''}" data-period="morning">أذكار الصباح</button>
                <button class="chip ${adhkarState.period === 'evening' ? 'sel' : ''}" data-period="evening">أذكار المساء</button>
            </div>
            <p class="progress-line">أتممت ${arNum(doneCount)} من ${arNum(list.length)}</p>
        </section>
        <section class="section" id="dhikr-list"></section>
        <div class="controls"><button class="chip" id="adhkar-reset">إعادة العد من البداية</button></div>`;
    view().querySelectorAll('[data-period]').forEach((b) => b.onclick = () => { adhkarState.period = b.dataset.period; renderAdhkar(); });
    const listEl = $('#dhikr-list');
    list.forEach((d, i) => {
        const remaining = adhkarState.counts[key(i)] ?? d.count;
        const div = document.createElement('div');
        div.className = 'dhikr' + (remaining === 0 ? ' done' : '');
        div.innerHTML = `
            <p class="dhikr-text">${d.text}</p>
            ${d.note ? `<p class="meta">${d.note}</p>` : ''}
            <div class="controls">
                <button class="count-btn" ${remaining === 0 ? 'disabled' : ''}>${remaining === 0 ? '✓ تم' : `المتبقي ${arNum(remaining)}`}</button>
                <button class="mini" data-speak>🔊 استمع</button>
            </div>`;
        div.querySelector('.count-btn').onclick = () => {
            if (remaining > 0) { adhkarState.counts[key(i)] = remaining - 1; if (remaining - 1 === 0) vibrate(40); renderAdhkar(); }
        };
        div.querySelector('[data-speak]').onclick = (e) => { if (!speak(d.text)) e.target.textContent = 'النطق غير متاح'; };
        listEl.appendChild(div);
    });
    $('#adhkar-reset').onclick = () => { Object.keys(adhkarState.counts).forEach((k) => { if (k.startsWith(adhkarState.period)) delete adhkarState.counts[k]; }); renderAdhkar(); };
}

/* ---------- السبحة ---------- */
let tasbih = { phrase: 0, target: 33, count: 0 };
function renderTasbih() {
    const totals = store('noor-tasbih') || {};
    const done = tasbih.count >= tasbih.target;
    const p = Math.min(1, tasbih.count / tasbih.target);
    const r = 104, c = 2 * Math.PI * r;
    view().innerHTML = `
        <section class="section"><h2>السبحة</h2>
            <div class="chips">${TASBIH_PHRASES.map((ph, i) => `<button class="chip ${i === tasbih.phrase ? 'sel' : ''}" data-phrase="${i}">${ph}</button>`).join('')}</div>
            <div class="chips">${[33, 100, 1000].map((t) => `<button class="chip ${t === tasbih.target ? 'sel' : ''}" data-target="${t}">${arNum(t)}</button>`).join('')}</div>
        </section>
        <section class="section tasbih-stage">
            <button class="tasbih-btn" id="tasbih-tap" aria-label="سبّح">
                <svg viewBox="0 0 240 240" width="220" height="220" style="position:absolute;inset:10px">
                    <circle cx="120" cy="120" r="104" fill="none" stroke="var(--hairline)" stroke-width="6"/>
                    <circle cx="120" cy="120" r="104" fill="none" stroke="var(--green)" stroke-width="6" stroke-linecap="round" stroke-dasharray="${p * c} ${c}" transform="rotate(-90 120 120)"/>
                </svg>
                <span class="tasbih-count">${arNum(tasbih.count)}</span>
                <span class="tasbih-phrase">${TASBIH_PHRASES[tasbih.phrase]}</span>
            </button>
            ${done ? `<p class="progress-line" style="color:var(--green-2)">ما شاء الله، أتممت ${arNum(tasbih.target)}</p>` : ''}
            <div class="controls"><button class="chip" id="tasbih-reset">تصفير العدّ</button></div>
            <p class="meta">مجموع ما سبّحت بهذا الذكر على جهازك: ${arNum(totals[TASBIH_PHRASES[tasbih.phrase]] || 0)}</p>
        </section>`;
    $('#tasbih-tap').onclick = () => {
        if (done) return;
        tasbih.count++;
        vibrate(tasbih.count === tasbih.target ? 60 : 12);
        const t = store('noor-tasbih') || {};
        t[TASBIH_PHRASES[tasbih.phrase]] = (t[TASBIH_PHRASES[tasbih.phrase]] || 0) + 1;
        store('noor-tasbih', t);
        renderTasbih();
    };
    $('#tasbih-reset').onclick = () => { tasbih.count = 0; renderTasbih(); };
    view().querySelectorAll('[data-phrase]').forEach((b) => b.onclick = () => { tasbih.phrase = Number(b.dataset.phrase); tasbih.count = 0; renderTasbih(); });
    view().querySelectorAll('[data-target]').forEach((b) => b.onclick = () => { tasbih.target = Number(b.dataset.target); tasbih.count = 0; renderTasbih(); });
}

/* ---------- المواقيت ---------- */
async function renderPrayer() {
    view().innerHTML = `
        <section class="section"><h2>مواقيت الصلاة</h2>
            <p class="meta">${settings.label} • بتقويم أم القرى</p>
            <div class="controls"><button class="chip" id="geo">استخدم موقعي الحالي</button></div>
            <div class="chips">${CITIES.map((ct) => `<button class="chip ${settings.label === ct.name ? 'sel' : ''}" data-city="${ct.name}">${ct.name}</button>`).join('')}</div>
        </section>
        <section class="section" id="prayer-body"><p class="loading">جارٍ جلب المواقيت…</p></section>`;
    view().querySelectorAll('[data-city]').forEach((b) => b.onclick = () => {
        const ct = CITIES.find((x) => x.name === b.dataset.city);
        settings.label = ct.name; settings.lat = ct.lat; settings.lng = ct.lng; saveSettings(); renderPrayer();
    });
    $('#geo').onclick = () => {
        if (!('geolocation' in navigator)) return;
        navigator.geolocation.getCurrentPosition((pos) => {
            settings.label = 'موقعي الحالي'; settings.lat = Number(pos.coords.latitude.toFixed(4)); settings.lng = Number(pos.coords.longitude.toFixed(4));
            saveSettings(); renderPrayer();
        }, () => {}, { timeout: 10000 });
    };
    try {
        const t = await fetchTimings();
        $('#hijri-date').textContent = `${arNum(t.hijri.day)} ${t.hijri.monthAr} ${arNum(t.hijri.year)}هـ`;
        const now = new Date();
        let next = null;
        for (const pr of PRAYERS) { const [h, m] = t.timings[pr.key].split(':').map(Number); const at = new Date(); at.setHours(h, m, 0, 0); if (at > now) { next = pr.name; break; } }
        $('#prayer-body').innerHTML = `
            <p class="hijri">${t.hijri.weekdayAr}، ${arNum(t.hijri.day)} ${t.hijri.monthAr} ${arNum(t.hijri.year)}هـ</p>
            ${next ? `<div class="next"><span class="meta">الصلاة القادمة</span><span class="nm">${next}</span><span class="cd" id="countdown"></span></div>` : ''}
            <div class="prayers">${PRAYERS.map((pr) => `<div class="prayer-row ${next === pr.name ? 'next' : ''}"><span>${pr.name}</span><span dir="ltr">${arNum(t.timings[pr.key])}</span></div>`).join('')}</div>`;
        if (next) {
            const key = PRAYERS.find((p) => p.name === next).key;
            const tick = () => {
                const [h, m] = t.timings[key].split(':').map(Number);
                const at = new Date(); at.setHours(h, m, 0, 0);
                let s = Math.max(0, Math.floor((at - new Date()) / 1000));
                const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
                const el = $('#countdown');
                if (!el) { clearInterval(iv); return; }
                el.textContent = arNum((hh > 0 ? [hh, mm, ss] : [mm, ss]).map((x) => String(x).padStart(2, '0')).join(':'));
                el.dir = 'ltr';
            };
            const iv = setInterval(tick, 1000); tick();
        }
    } catch {
        $('#prayer-body').innerHTML = '<div class="error">تعذر جلب المواقيت. آخر مواقيت جُلبت وأنت متصل تظهر تلقائياً عند انقطاع الإنترنت لاحقاً.</div>';
    }
}

/* ---------- القبلة ---------- */
function renderQibla() {
    const dir = qiblaDirection(settings.lat, settings.lng);
    view().innerHTML = `
        <section class="section"><h2>اتجاه القبلة</h2>
            <p class="meta">من ${settings.label}: القبلة على ${arNum(Math.round(dir))}° من الشمال الجغرافي. تُحسب على جهازك فتعمل دون اتصال.</p>
            <div style="display:flex;justify-content:center;margin:18px 0">
                <svg viewBox="0 0 260 260" width="240" height="240">
                    <circle cx="130" cy="130" r="118" fill="none" stroke="var(--hairline)" stroke-width="2"/>
                    <circle cx="130" cy="130" r="104" fill="none" stroke="var(--hairline)" stroke-width="1"/>
                    ${Array.from({ length: 72 }).map((_, i) => { const a = i * 5 * Math.PI / 180; const major = i % 18 === 0; const r1 = major ? 104 : 110; return `<line x1="${130 + r1 * Math.sin(a)}" y1="${130 - r1 * Math.cos(a)}" x2="${130 + 116 * Math.sin(a)}" y2="${130 - 116 * Math.cos(a)}" stroke="var(--ink-2)" stroke-width="${major ? 1.5 : 0.75}" opacity="${major ? 0.9 : 0.5}"/>`; }).join('')}
                    <text x="130" y="30" text-anchor="middle" font-size="13" fill="var(--ink)">ش</text>
                    <text x="130" y="238" text-anchor="middle" font-size="13" fill="var(--ink-2)">ج</text>
                    <text x="234" y="135" text-anchor="middle" font-size="13" fill="var(--ink-2)">ق</text>
                    <text x="26" y="135" text-anchor="middle" font-size="13" fill="var(--ink-2)">غ</text>
                    <g id="needle" transform="rotate(${dir} 130 130)">
                        <polygon points="130,34 122,130 130,118 138,130" fill="var(--green)"/>
                        <rect x="123" y="18" width="14" height="14" rx="2" fill="var(--ink)"/>
                    </g>
                    <circle cx="130" cy="130" r="5" fill="var(--ink)"/>
                </svg>
            </div>
            <div class="controls"><button class="chip" id="compass">تفعيل البوصلة الحية</button></div>
            <p class="meta" id="compass-note">بدون البوصلة الحية: وجّه أعلى هاتفك إلى الشمال الجغرافي (ش)، فيشير السهم إلى القبلة.</p>
        </section>`;
    $('#compass').onclick = async () => {
        try {
            if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
                const res = await DeviceOrientationEvent.requestPermission();
                if (res !== 'granted') { $('#compass-note').textContent = 'لم يُسمح بالوصول إلى البوصلة.'; return; }
            }
        } catch { $('#compass-note').textContent = 'تعذر تفعيل البوصلة.'; return; }
        const handler = (e) => {
            const h = typeof e.webkitCompassHeading === 'number' ? e.webkitCompassHeading : e.alpha !== null ? 360 - e.alpha : null;
            if (h !== null) {
                const heading = ((h % 360) + 360) % 360;
                $('#needle').setAttribute('transform', `rotate(${dir - heading} 130 130)`);
                $('#compass-note').textContent = `أدر هاتفك حتى يتجه السهم إلى أعلى الشاشة. (اتجاه هاتفك الآن: ${arNum(Math.round(heading))}°)`;
            }
        };
        window.addEventListener('deviceorientationabsolute', handler, true);
        window.addEventListener('deviceorientation', handler, true);
        $('#compass-note').textContent = 'البوصلة الحية مفعّلة. أدر هاتفك حتى يتجه السهم إلى أعلى.';
    };
}

/* ---------- القصص ---------- */
function renderStories() {
    view().innerHTML = `
        <section class="section"><h2>قصص من القرآن</h2>
            <p class="meta">${arNum(STORIES.length)} قصص بمراجعها من المصحف، وتعمل دون اتصال.</p>
            <div id="stories-list"></div>
        </section>`;
    const listEl = $('#stories-list');
    STORIES.forEach((s, i) => {
        const div = document.createElement('div');
        div.className = 'story';
        div.innerHTML = `
            <button class="story-head"><span class="surah-num" style="border-radius:50%">${arNum(i + 1)}</span><span class="t">${s.title}</span><span class="meta">▾</span></button>
            <p class="meta">${s.source}</p>
            <div class="story-body" style="display:none"><p>${s.body}</p><p class="lesson">العبرة: ${s.lesson}</p></div>`;
        div.querySelector('.story-head').onclick = () => {
            const body = div.querySelector('.story-body');
            body.style.display = body.style.display === 'none' ? 'block' : 'none';
        };
        listEl.appendChild(div);
    });
}

/* ---------- المؤذن ---------- */
const ADHAN_BASE = 'https://archive.org/download/adhan-mp3-collection/';
function renderAthan() {
    view().innerHTML = `
        <section class="section"><h2>المؤذن</h2>
            <p class="meta">استمع إلى الأذان بأصوات مختلفة. ما استمعت إليه سابقاً يعمل دون اتصال.</p>
            <div class="prayers">${ADHAN_TRACKS.map((t) => `
                <div class="adhan-row" data-key="adhan-${t.id}"><span class="adhan-name">${t.name}</span>
                <button class="mini" data-adhan="${t.id}">▶ استماع</button></div>`).join('')}</div>
            <div id="player-line" class="progress-line"></div>
        </section>`;
    view().querySelectorAll('[data-adhan]').forEach((b) => b.onclick = () => {
        const t = ADHAN_TRACKS.find((x) => x.id === b.dataset.adhan);
        if (player.key === `adhan-${t.id}`) { playerStop(); return; }
        playQueue([{ url: ADHAN_BASE + t.file, key: `adhan-${t.id}` }]);
    });
    player.onUpdate = () => {
        view().querySelectorAll('.adhan-row').forEach((el) => el.classList.toggle('active', el.dataset.key === player.key));
        const line = $('#player-line'); if (line) line.textContent = player.error || '';
    };
}

/* ---------- الموجه ---------- */
const ROUTES = {
    '#/': renderHome, '#/quran': renderQuran, '#/tahfeez': renderTahfeez, '#/wird': renderWird,
    '#/adhkar': renderAdhkar, '#/tasbih': renderTasbih, '#/prayer': renderPrayer, '#/qibla': renderQibla,
    '#/stories': renderStories, '#/athan': renderAthan,
};
function route() {
    const hash = location.hash || '#/';
    const fn = ROUTES[hash] || renderHome;
    playerStop();
    player.error = null;
    renderNav(ROUTES[hash] ? hash : '#/');
    window.scrollTo(0, 0);
    fn();
}
window.addEventListener('hashchange', route);
window.addEventListener('online', route);

/* ---------- بدء التشغيل ---------- */
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
}
route();
