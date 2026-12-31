// --- IL CIELO SOPRA FELTRE ------------------------------------------------------------------------------
// 1. Sfondo dell'app: il cielo vero sopra Feltre in questo momento (si aggiorna ogni 5 minuti).
//    È il cielo sopra la testa: al centro dello schermo lo zenit, in alto il Nord, a sinistra l'Est
//    (come una carta del cielo tenuta sopra la testa). Costellazioni, stelle, Via Lattea, Luna e pianeti.
// 2. Mappa del cielo (menu → Mappa del cielo), un po' come Stellarium: si trascina per guardarsi intorno,
//    si allarga con due dita, si tocca una stella / un pianeta / una costellazione per sapere cos'è.
//    Al centro il mirino dice che costellazione stai guardando. "Punta il telefono" usa la bussola:
//    alzi il telefono verso il cielo e la mappa segue. Si può cambiare l'ora (stasera, domani all'alba...).
// 3. Da dove guardi: di base Feltre; se il telefono dà la posizione (permesso concesso) sfondo e mappa
//    mostrano il cielo di dove sei. La posizione resta sul telefono (arrotondata a ~1 km), non va da nessuna parte.
//    Vicino all'orizzonte c'è anche la rifrazione dell'aria (le stelle basse si vedono un po' più in alto).
// 4. "Stasera in cielo" (pagina iniziale, chiuso finché non lo tocchi): Luna, pianeti, tramonto e una costellazione da cercare.
//    In più gli eventi: stelle cadenti (sciami), prossima Luna piena e nuova, pianeti nel periodo migliore,
//    Luna vicina a un pianeta. Se c'è uno sciame vicino al picco lo dice già sul tasto chiuso.
// 6. Carta del cielo da scaricare (PDF da stampare o immagine), per una data, un'ora e il posto scelto.
//    Nelle schede di stelle, pianeti e oggetti c'è anche la distanza e da quanto tempo viaggia la luce.
// 5. Nella mappa: "Trova il Nord" (guida passo passo alla Stella Polare, dal Grande Carro o da Cassiopea) e
//    la luce rossa per la notte (non abbaglia e non fa perdere la vista al buio).
// I conti sono in cielo-astro.js, i dati (stelle, figure, confini, nomi) in cielo-dati.js.

import { STARS, CONST, LINES, BOUNDS, NAMED, DSO, MW, ROMAN } from "./cielo-dati.js";
import * as A from "./cielo-astro.js";
import { notify } from "./ui.js";
import { STAR_DIST, DSO_DIST, factOfDay } from "./universo-dati.js";

const RAD = Math.PI / 180, DEG = 180 / Math.PI;
const SVGNS = "http://www.w3.org/2000/svg";
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// --- dati in vettori J2000 ---------------------------------------------------------------------------------
const NS = STARS.length / 4;
const SV = new Float64Array(NS * 3), SMAG = new Float32Array(NS), SCOL = new Array(NS);
const colorOf = (bv) => bv < 0 ? "#b4c6ff" : bv < 0.3 ? "#d6e0ff" : bv < 0.6 ? "#f7f5ff" : bv < 1.0 ? "#fff1dd" : bv < 1.4 ? "#ffd9a8" : "#ffbe7a";
for (let i = 0; i < NS; i++) {
    const v = A.vec(STARS[4 * i] / 100, STARS[4 * i + 1] / 100);
    SV[3 * i] = v[0]; SV[3 * i + 1] = v[1]; SV[3 * i + 2] = v[2];
    SMAG[i] = STARS[4 * i + 2] / 100; SCOL[i] = colorOf(STARS[4 * i + 3] / 100);
}
const toVecs = (flat) => { const n = flat.length / 2, o = new Float64Array(n * 3); for (let k = 0; k < n; k++) { const v = A.vec(flat[2 * k] / 100, flat[2 * k + 1] / 100); o[3 * k] = v[0]; o[3 * k + 1] = v[1]; o[3 * k + 2] = v[2]; } return o; };
const LV = {}, BV = {};
Object.entries(LINES).forEach(([id, ls]) => { LV[id] = ls.map(toVecs); });
Object.entries(BOUNDS).forEach(([id, ls]) => { BV[id] = ls.map(toVecs); });
const CINFO = {};
CONST.forEach(([id, name, latin, rank, ra, dec]) => { (CINFO[id] ||= { id, name, latin, rank, labels: [] }).labels.push(A.vec(ra, dec)); });
const NAMEDV = NAMED.map(([ra, dec, mag, name, c]) => ({ v: A.vec(ra / 100, dec / 100), mag: mag / 100, name, c }));
const DSOV = DSO.map(([ra, dec, name, c]) => ({ v: A.vec(ra / 100, dec / 100), name, c }));
const NMW = MW.length / 3, MWV = new Float64Array(NMW * 3), MWL = new Uint8Array(NMW);
for (let i = 0; i < NMW; i++) { const v = A.vec(MW[3 * i] / 100, MW[3 * i + 1] / 100); MWV.set(v, 3 * i); MWL[i] = MW[3 * i + 2]; }

export const constellationName = (id) => (CINFO[id] && CINFO[id].name) || id;
// In che costellazione cade una direzione J2000
const constOfVec = (v) => { const [ra, dec] = A.radec(v); return A.constellationAt(ra, dec, ROMAN); };

// --- proiezione (stereografica) ------------------------------------------------------------------------
// camera: righe = destra, su, avanti (in Est/Nord/Su). Un punto davanti ha z > 0.
const norm = (v) => { const r = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / r, v[1] / r, v[2] / r]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function cameraFrom(f, u) {
    f = norm(f);
    const d = dot(u, f);
    u = norm([u[0] - d * f[0], u[1] - d * f[1], u[2] - d * f[2]]);
    const r = cross(f, u);
    return [r[0], r[1], r[2], u[0], u[1], u[2], f[0], f[1], f[2]];
}
const cameraAltAz = (alt, az) => {
    const a = alt * RAD, z = az * RAD;
    return cameraFrom([Math.cos(a) * Math.sin(z), Math.cos(a) * Math.cos(z), Math.sin(a)], [-Math.sin(a) * Math.sin(z), -Math.sin(a) * Math.cos(z), Math.cos(a)]);
};
// Rifrazione: sotto i 15° di altezza l'aria alza un po' quello che vedi (all'orizzonte ~0,5°)
const SIN15 = Math.sin(15 * RAD), SINM2 = Math.sin(-2 * RAD);
function refractInPlace(o) {   // o = [Est, Nord, Su] unitario
    const u = o[2];
    if (u >= SIN15 || u <= SINM2) return o;
    const a = Math.asin(u), na = a + A.refraction(a * DEG) * RAD, h = Math.hypot(o[0], o[1]) || 1, c = Math.cos(na) / h;
    o[0] *= c; o[1] *= c; o[2] = Math.sin(na);
    return o;
}
export const apparent = (enu) => refractInPlace([enu[0], enu[1], enu[2]]);
// Da J2000 allo schermo: Hm (J2000 → Est/Nord/Su), rifrazione, camera C
function projector(Hm, C, S, cx, cy, zmin = -0.75) {
    const o = [0, 0, 0];
    return (v, i = 0) => {
        o[0] = Hm[0] * v[i] + Hm[1] * v[i + 1] + Hm[2] * v[i + 2]; o[1] = Hm[3] * v[i] + Hm[4] * v[i + 1] + Hm[5] * v[i + 2]; o[2] = Hm[6] * v[i] + Hm[7] * v[i + 1] + Hm[8] * v[i + 2];
        refractInPlace(o);
        const z = C[6] * o[0] + C[7] * o[1] + C[8] * o[2];
        if (z < zmin) return null;
        const x = C[0] * o[0] + C[1] * o[1] + C[2] * o[2], y = C[3] * o[0] + C[4] * o[1] + C[5] * o[2], k = 2 / (1 + z);
        return { x: cx + k * x * S, y: cy - k * y * S, z, k, up: o[2] };
    };
}

// --- DA DOVE GUARDI ---------------------------------------------------------------------------------------
// localStorage "skyPlace": { mode: "gps", lat, lon, acc, at } oppure { mode: "feltre" }; niente = non ancora scelto
const FELTRE = { ...A.FELTRE, gps: false };
const kmBetween = (a, b) => {
    const p1 = a.lat * RAD, p2 = b.lat * RAD, dp = p2 - p1, dl = (b.lon - a.lon) * RAD;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const readPlacePref = () => { try { return JSON.parse(localStorage.getItem("skyPlace") || "null"); } catch (e) { return null; } };
const savePlacePref = (p) => { try { localStorage.setItem("skyPlace", JSON.stringify(p)); } catch (e) { /* niente */ } };
const makePlace = (p) => ({ name: kmBetween(p, A.FELTRE) < 12 ? "Feltre" : null, lat: p.lat, lon: p.lon, gps: true, acc: p.acc, at: p.at });
let place = (() => { const p = readPlacePref(); return p && p.mode === "gps" && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? makePlace(p) : FELTRE; })();
export const currentSkyPlace = () => place;
const placeTitle = () => place.name ? `Cielo sopra ${place.name}` : "Cielo sopra di te";
const coordText = (p) => `${Math.abs(p.lat).toFixed(2).replace(".", ",")}° ${p.lat >= 0 ? "N" : "S"} · ${Math.abs(p.lon).toFixed(2).replace(".", ",")}° ${p.lon >= 0 ? "E" : "O"}`;
const geoPermission = async () => { try { return (await navigator.permissions.query({ name: "geolocation" })).state; } catch (e) { return "unknown"; } };
const getPosition = () => new Promise((res, rej) => {
    if (!navigator.geolocation) return rej({ code: 0 });
    navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: false, maximumAge: 20 * 60000, timeout: 20000 });
});
let locating = false;
// ask = true quando lo chiede la persona (tocco): il telefono può mostrare la richiesta del permesso
async function usePosition(ask) {
    if (locating) return false;
    locating = true; updatePlaceUi();
    try {
        const pos = await getPosition();
        const p = { mode: "gps", lat: Math.round(pos.coords.latitude * 100) / 100, lon: Math.round(pos.coords.longitude * 100) / 100,
            acc: Math.round(pos.coords.accuracy || 0), at: Date.now() };
        savePlacePref(p);
        const moved = !place.gps || kmBetween(place, p) > 1;
        place = makePlace(p);
        if (moved) placeChanged(); else updatePlaceUi();
        if (ask) notify(place.name ? `Cielo sopra ${place.name}: sei tu.` : `Ora vedi il cielo di dove sei (${coordText(place)}).`, "success");
        return true;
    } catch (e) {
        const denied = e && e.code === 1;
        if (denied && place.gps) { place = FELTRE; placeChanged(); }
        if (ask) notify(denied ? "Il telefono non ha dato la posizione. Per usarla permettila nelle impostazioni del browser per questo sito; intanto il cielo è quello di Feltre."
            : !navigator.geolocation ? "Questo browser non sa dare la posizione: resta il cielo di Feltre." : "Non riesco a sapere dove sei adesso: riprova tra poco (meglio all'aperto).", "warning", { duration: 8000 });
        return false;
    } finally { locating = false; updatePlaceUi(); }
}
function useFeltre() {
    savePlacePref({ mode: "feltre" });
    if (place.gps) { place = FELTRE; placeChanged(); } else updatePlaceUi();
}
function placeChanged() {
    if (bgState && bgState.draw) bgState.draw(true);
    if (document.getElementById("tonightSky")?.dataset.ready) renderTonight();
    updatePlaceUi();
    if (map) requestRender();
}
// senza chiedere niente: se il permesso c'è già (o era stato scelto "dove sono io") aggiorno la posizione
async function refreshPlaceQuietly() {
    const pref = readPlacePref();
    if (pref && pref.mode === "feltre") return;
    if (pref && pref.mode === "gps" && pref.at && Date.now() - pref.at < 15 * 60000 && place.gps) return;
    const st = await geoPermission();
    if (st === "granted" || (st === "unknown" && pref && pref.mode === "gps")) usePosition(false);
    else if (st === "denied" && place.gps) { place = FELTRE; placeChanged(); }
}

// --- disegni comuni -------------------------------------------------------------------------------------
function moonPath(ctx, x, y, r, illum, ang) {   // ang = verso il Sole (radianti, sullo schermo)
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath(); ctx.arc(0, 0, r, 0, 2 * Math.PI); ctx.fillStyle = "rgba(60, 66, 84, 0.9)"; ctx.fill();
    const rx = r * Math.abs(1 - 2 * illum);
    ctx.beginPath(); ctx.arc(0, 0, r, -Math.PI / 2, Math.PI / 2, false);
    ctx.ellipse(0, 0, rx, r, 0, Math.PI / 2, -Math.PI / 2, illum < 0.5);
    ctx.fillStyle = "#f4f1e6"; ctx.fill();
    ctx.restore();
}
const PLANET_COL = { Mercurio: "#e4d3b4", Venere: "#fff7dc", Marte: "#ff9466", Giove: "#ffe4b8", Saturno: "#f3dc94" };
let glowSprite = null;
function glow() {
    if (glowSprite) return glowSprite;
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,0.45)"); gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (glowSprite = c);
}
let mwSprite = null;
function mwBlob() {
    if (mwSprite) return mwSprite;
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(200,212,255,1)"); gr.addColorStop(0.5, "rgba(190,200,255,0.5)"); gr.addColorStop(1, "rgba(180,190,255,0)");
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (mwSprite = c);
}
const MW_ALPHA = [0, 0.03, 0.045, 0.06, 0.08, 0.1];

// ==========================================================================================================
// 1. SFONDO
// ==========================================================================================================
let bgState = null;
export function startSkyBackground() {
    const bg = document.getElementById("dynamic-background");
    if (!bg || bgState) return;
    const host = document.getElementById("night-sky") || bg;
    const cv = document.createElement("canvas"); cv.className = "sky-bg-canvas";
    const svg = document.createElementNS(SVGNS, "svg"); svg.setAttribute("class", "sky-bg-svg"); svg.setAttribute("aria-hidden", "true");
    host.appendChild(cv); host.appendChild(svg);
    bgState = { cv, svg, w: 0, h: 0 };
    let first = true;
    const draw = (force) => {
        // la barra del browser sul telefono cambia l'altezza mentre scorri: ridisegno solo se cambia davvero
        const w = window.innerWidth, h = window.innerHeight;
        const hh = w === bgState.w ? Math.max(h, bgState.h) : h;
        if (!force && w === bgState.w && Math.abs(hh - bgState.h) < 120) return;
        bgState.w = w; bgState.h = hh;
        try { drawBackground(cv, svg, Date.now(), w, hh, first && navigator.onLine !== false); bg.classList.add("real-sky"); }
        catch (e) { console.warn("Cielo di sfondo non disegnato:", e); }
        first = false;
    };
    bgState.draw = draw;
    draw(true);
    setInterval(() => draw(true), 5 * 60000);
    let rt = 0;
    window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => draw(false), 400); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) { draw(true); refreshPlaceQuietly(); } });
    setTimeout(refreshPlaceQuietly, 1500);   // il cielo di dove sei, se il telefono lo permette già
    startTonightCard();
}

function drawBackground(cv, svg, t, w, h, animate) {
    const mobile = w <= 768;
    const S = Math.max(w, h) / 4, cx = w / 2, cy = h / 2;   // l'orizzonte tocca il lato più lungo
    const Hm = A.j2000ToHorizon(t, place);
    const C = [-1, 0, 0, 0, 1, 0, 0, 0, 1];                 // guardo in su: destra = Ovest, su = Nord
    const P = projector(Hm, C, S, cx, cy, -0.02);
    // canvas: Via Lattea e stelle deboli
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + "px"; cv.style.height = h + "px";
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    const blob = mwBlob();
    for (let i = 0; i < NMW; i++) {
        const p = P(MWV, 3 * i); if (!p) continue;
        const r = p.k * S * 4.6 * RAD;
        ctx.globalAlpha = MW_ALPHA[MWL[i]] * clamp(p.z * 5, 0, 1);
        ctx.drawImage(blob, p.x - r, p.y - r, 2 * r, 2 * r);
    }
    ctx.globalCompositeOperation = "source-over";
    const lim = mobile ? 4.6 : 5.2;
    for (let i = 0; i < NS; i++) {
        const m = SMAG[i]; if (m <= 3.6) continue; if (m > lim) break;
        const p = P(SV, 3 * i); if (!p || p.z < 0) continue;
        if (p.x < -2 || p.y < -2 || p.x > w + 2 || p.y > h + 2) continue;
        ctx.globalAlpha = (0.35 + (lim - m) * 0.35) * clamp(p.z * 4, 0.2, 1);
        ctx.fillStyle = SCOL[i];
        ctx.beginPath(); ctx.arc(p.x, p.y, 0.45 + (lim - m) * 0.32, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // svg: figure, stelle luminose, nomi, Luna e pianeti
    const out = [];
    const f1 = (x) => x.toFixed(1);
    let li = 0;
    Object.entries(LV).forEach(([id, polys]) => {
        let d = "";
        polys.forEach(arr => {
            let prev = null;
            for (let k = 0; k < arr.length / 3; k++) {
                const p = P(arr, 3 * k);
                if (p && p.z > 0 && prev) d += `M${f1(prev.x)} ${f1(prev.y)}L${f1(p.x)} ${f1(p.y)}`;
                prev = p && p.z > 0 ? p : null;
            }
        });
        if (d) out.push(`<path class="sky-line" pathLength="1" style="animation-delay:${(0.4 + (li++ % 7) * 0.18).toFixed(2)}s" d="${d}"/>`);
    });
    let tw = 0;
    for (let i = 0; i < NS; i++) {
        const m = SMAG[i]; if (m > 3.6) break;
        const p = P(SV, 3 * i); if (!p || p.z < 0) continue;
        if (p.x < -4 || p.y < -4 || p.x > w + 4 || p.y > h + 4) continue;
        const r = clamp(0.9 + (3.8 - m) * 0.55, 0.9, 3.4) * (mobile ? 0.9 : 1);
        const cls = ["sky-star"]; let style = "";
        if (m < 1.3) cls.push("sky-bright");
        if (m < 2.2 && tw < 24) { cls.push("sky-tw"); style = ` style="--d:${(3 + (i % 5) * 0.7).toFixed(1)}s;animation-delay:${((i * 0.37) % 4).toFixed(2)}s"`; tw++; }
        out.push(`<circle class="${cls.join(" ")}"${style} cx="${f1(p.x)}" cy="${f1(p.y)}" r="${r.toFixed(2)}" fill="${SCOL[i]}" opacity="${clamp(0.55 + p.z, 0.55, 1).toFixed(2)}"/>`);
    }
    // nomi delle costellazioni (le più note), senza sovrapporli
    const boxes = [];
    const free = (b) => !boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    Object.values(CINFO).sort((a, b) => a.rank - b.rank).forEach(c => {
        if (c.rank > (mobile ? 2 : 3)) return;
        c.labels.forEach(v => {
            const p = P(v); if (!p || p.z < 0.12) return;
            const wd = c.name.length * 6.4 + 6, b = { x: p.x - wd / 2, y: p.y - 9, w: wd, h: 14 };
            if (b.x < 4 || b.x + b.w > w - 4 || b.y < 50 || b.y + b.h > h - 4 || !free(b)) return;
            boxes.push(b);
            out.push(`<text class="sky-name" x="${f1(p.x)}" y="${f1(p.y)}" text-anchor="middle">${esc(c.name)}</text>`);
        });
    });
    // Luna e pianeti
    const sys = A.solarSystem(t, place);
    const sun = sys.find(b => b.kind === "sole");
    sys.forEach(b => {
        if (b.kind === "sole") return;
        const v = A.mul(C, apparent(b.enu)); if (v[2] < 0.02) return;
        const k = 2 / (1 + v[2]), x = cx + k * v[0] * S, y = cy - k * v[1] * S;
        if (x < 0 || y < 0 || x > w || y > h) return;
        if (b.kind === "luna") {
            const r = mobile ? 6 : 8, ill = b.phase.illum;
            const sv = A.mul(C, apparent(sun.enu)), ang = Math.atan2(-(sv[1] - v[1]), sv[0] - v[0]);
            const rx = r * Math.abs(1 - 2 * ill);
            out.push(`<g class="sky-moon" transform="translate(${f1(x)} ${f1(y)}) rotate(${f1(ang * DEG)})"><circle r="${r}" fill="rgba(70,76,96,0.85)"/>`
                + `<path fill="#f3efe2" d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${f1(rx)} ${r} 0 0 ${ill < 0.5 ? 0 : 1} 0 ${-r}Z"/></g>`);
            out.push(`<text class="sky-planet-name" x="${f1(x)}" y="${f1(y + r + 12)}" text-anchor="middle">Luna</text>`);
        } else if (b.mag < 1.6) {
            const r = clamp(2.2 + (1 - b.mag) * 0.6, 1.8, 4);
            out.push(`<circle class="sky-planet" cx="${f1(x)}" cy="${f1(y)}" r="${r.toFixed(1)}" fill="${PLANET_COL[b.name]}"/>`);
            out.push(`<text class="sky-planet-name" x="${f1(x + r + 4)}" y="${f1(y + 3)}">${b.name}</text>`);
        }
    });
    svg.setAttribute("width", w); svg.setAttribute("height", h); svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.classList.toggle("sky-anim", !!animate);
    svg.innerHTML = out.join("");
}

// ==========================================================================================================
// 2. MAPPA DEL CIELO
// ==========================================================================================================
const LAYERS_DEF = [["lines", "Figure"], ["names", "Nomi"], ["bounds", "Confini"], ["mw", "Via Lattea"], ["ground", "Terreno"]];
const loadLayers = () => { try { return { lines: 1, names: 1, bounds: 0, mw: 1, ground: 1, ...JSON.parse(localStorage.getItem("skyLayers") || "{}") }; } catch (e) { return { lines: 1, names: 1, bounds: 0, mw: 1, ground: 1 }; } };
const CARD = [["N", 0], ["NE", 45], ["E", 90], ["SE", 135], ["S", 180], ["SO", 225], ["O", 270], ["NO", 315]];
const brightness = (m) => m < 0.5 ? "tra le più luminose del cielo" : m < 1.5 ? "molto luminosa" : m < 3 ? "si vede bene" : m < 4.5 ? "debole" : "si vede solo con il cielo molto buio";
const dsoKind = (n) => /Nebulosa/.test(n) ? "Nebulosa" : /Galassia/.test(n) ? "Galassia" : "Ammasso di stelle";
const normTxt = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const fmtWhen = (ms) => new Date(ms).toLocaleString("it-IT", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

let map = null;   // stato della mappa aperta

// opts (facoltativo): { t: ora da mostrare (ms), target: { kind: "costellazione", id } da mettere al centro, guide: true = "Trova il Nord" }
export function openSkyMap(opts) {
    if (map) return;
    const el = document.createElement("div");
    el.className = "sky-map";
    el.innerHTML = `<svg class="sky-defs" width="0" height="0" aria-hidden="true"><filter id="skyRedF" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.5 0.45 0.25 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter></svg><canvas class="sky-canvas"></canvas><div class="sky-aim"></div>
        <div class="sky-top">
            <button type="button" class="sky-btn" data-act="close" title="Chiudi"><i class="bi bi-x-lg"></i></button>
            <button type="button" class="sky-title" data-act="place" title="Da dove guardi"><b class="sky-place-title">${esc(placeTitle())}</b><span class="sky-when"></span></button>
            <button type="button" class="sky-btn" data-act="search" title="Cerca"><i class="bi bi-search"></i></button>
            <button type="button" class="sky-btn" data-act="layers" title="Cosa mostrare e ora"><i class="bi bi-sliders"></i></button>
            <button type="button" class="sky-btn" data-act="red" title="Luce rossa per la notte"><i class="bi bi-moon-stars"></i></button>
        </div>
        <div class="sky-panel sky-search" hidden><input type="search" class="sky-q" placeholder="Cerca una costellazione, una stella, un pianeta…" autocomplete="off"><div class="sky-results"></div></div>
        <div class="sky-panel sky-ask" hidden>
            <b>Vuoi il cielo di dove sei?</b>
            <div class="small mt-1">Con la posizione del telefono la mappa e lo sfondo mostrano il cielo proprio sopra di te, anche quando non sei a Feltre (al campo, in gita...). La posizione resta sul telefono.</div>
            <div class="sky-chips mt-2"><button type="button" class="sky-chip on" data-act="place-gps"><i class="bi bi-geo-alt"></i> Usa la mia posizione</button><button type="button" class="sky-chip" data-act="place-feltre">Resta su Feltre</button></div>
        </div>
        <div class="sky-panel sky-layers" hidden>
            <div class="sky-panel-title">Da dove guardi</div>
            <div class="sky-chips"><button type="button" class="sky-chip" data-act="place-gps"><i class="bi bi-geo-alt"></i> Dove sono io</button><button type="button" class="sky-chip" data-act="place-feltre">Feltre</button></div>
            <div class="sky-place-info"></div>
            <div class="sky-panel-title mt-2">Cosa mostrare</div>
            <div class="sky-chips">${LAYERS_DEF.map(([k, l]) => `<button type="button" class="sky-chip" data-layer="${k}">${l}</button>`).join("")}</div>
            <div class="sky-panel-title mt-2">Giorno e ora</div>
            <div class="d-flex gap-2 flex-wrap align-items-center"><input type="datetime-local" class="sky-dt">
                <button type="button" class="sky-chip" data-act="tonight">Stasera alle 21</button></div>
            <div class="sky-panel-title mt-2">Carta del cielo</div>
            <div class="sky-chips"><button type="button" class="sky-chip" data-act="chart-pdf"><i class="bi bi-file-earmark-pdf"></i> Scarica da stampare</button><button type="button" class="sky-chip" data-act="chart-png"><i class="bi bi-image"></i> Immagine</button></div>
        </div>
        <div class="sky-info" hidden></div>
        <div class="sky-panel sky-guide" hidden></div>
        <div class="sky-bottom">
            <div class="sky-looking"></div>
            <div class="sky-tools">
                <button type="button" class="sky-chip" data-act="compass" hidden><i class="bi bi-compass"></i> Punta il telefono</button>
                <button type="button" class="sky-chip" data-act="north"><i class="bi bi-signpost-2"></i> Trova il Nord</button>
                <div class="sky-time"><button type="button" class="sky-chip" data-act="minus">−1 h</button><button type="button" class="sky-chip" data-act="now">Adesso</button><button type="button" class="sky-chip" data-act="plus">+1 h</button></div>
            </div>
        </div>`;
    document.body.appendChild(el);
    document.body.classList.add("sky-open");
    const portrait = window.innerHeight > window.innerWidth;
    map = { el, cv: el.querySelector(".sky-canvas"), az: 180, alt: 35, fov: portrait ? 80 : 100, live: true, t: Date.now(),
        compass: null, layers: loadLayers(), sel: null, frame: 0, anim: null, pointers: new Map(), timer: 0, last: null,
        red: (() => { try { return localStorage.getItem("skyRed") === "1"; } catch (e) { return false; } })(), guide: null };
    el.classList.toggle("sky-red", map.red);
    if (opts && Number.isFinite(opts.t)) { map.live = false; map.t = opts.t; }
    if ("DeviceOrientationEvent" in window && (navigator.maxTouchPoints || 0) > 0) el.querySelector("[data-act=compass]").hidden = false;
    refreshLayerChips();
    updatePlaceUi();
    refreshPlaceQuietly();
    setTimeout(maybeAskPlace, 600);
    try { history.pushState({ ...(history.state || {}), sky: true }, "", location.href); } catch (e) { /* niente */ }
    bindMap();
    resizeMap();
    map.timer = setInterval(() => { if (map && map.live) requestRender(); }, 20000);
    requestRender();
    if (opts && typeof opts.onClose === "function") map.onClose = opts.onClose;
    if (opts && opts.target) { renderMap(); goTo(findTarget(opts.target)); }
    if (opts && opts.guide) { renderMap(); startNorthGuide(); }
}

export function closeSkyMap(fromBack = false) {
    if (!map) return;
    stopCompass();
    clearInterval(map.timer);
    window.removeEventListener("resize", resizeMap);
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("keydown", onKey);
    map.el.remove();
    document.body.classList.remove("sky-open");
    const after = map.onClose;
    map = null;
    let done = false;
    const run = () => { if (done || !after) return; done = true; try { after(); } catch (e) { console.error(e); } };
    if (!fromBack && history.state && history.state.sky) {
        // chi ha aperto la mappa riprende dopo il "torna indietro" (che chiude le finestre aperte)
        if (after) { window.addEventListener("popstate", () => setTimeout(run, 0), { once: true }); setTimeout(run, 600); }
        try { history.back(); } catch (e) { run(); }
    } else run();
}
// Un oggetto da mostrare dato solo col nome ({ kind: "stella", name: "Vega" }): lo cerca tra quelli della mappa
function findTarget(t) {
    if (!t || t.v || t.b || t.kind === "costellazione") return t;
    if (t.kind === "stella") { const s = NAMEDV.find(x => x.name === t.name); return s ? { kind: "stella", name: s.name, v: s.v, mag: s.mag } : null; }
    if (t.kind === "dso") { const o = DSOV.find(x => x.name === t.name); return o ? { kind: "dso", name: o.name, v: o.v } : null; }
    if (["pianeta", "luna", "sole"].includes(t.kind)) return { kind: t.kind, name: t.name, b: { name: t.name } };
    return t;
}
const onPop = (e) => { if (map && !(e.state && e.state.sky)) closeSkyMap(true); };
const onKey = (e) => {
    if (!map) return;
    if (e.key === "Escape") { const open = map.el.querySelector(".sky-panel:not([hidden]), .sky-info:not([hidden])"); if (open) { hidePanels(); } else closeSkyMap(); }
};

function resizeMap() {
    if (!map) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = window.innerWidth, h = window.innerHeight;
    map.cv.width = Math.round(w * dpr); map.cv.height = Math.round(h * dpr);
    map.cv.style.width = w + "px"; map.cv.style.height = h + "px";
    map.dpr = dpr; map.w = w; map.h = h;
    requestRender();
}
function requestRender() { if (map && !map.frame) map.frame = requestAnimationFrame(() => { if (!map) return; map.frame = 0; renderMap(); }); }
const mapTime = () => map.live ? Date.now() : map.t;
const camOf = () => map.compass && map.compass.C ? map.compass.C : cameraAltAz(map.alt, map.az);
const scaleOf = () => Math.min(map.w, map.h) / 2 / (2 * Math.tan(map.fov * RAD / 4));

function posText(enu) {
    const [alt, az] = A.altAz(apparent(enu));
    if (alt < -0.5) return "adesso è sotto l'orizzonte";
    return `a ${A.directionName(az)}, alta ${Math.round(alt)}° sull'orizzonte`;
}

function renderMap() {
    const { w, h, dpr, layers } = map, ctx = map.cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = mapTime(), Hm = A.j2000ToHorizon(t, place), C = camOf(), K = A.mmul(C, Hm);
    const S = scaleOf(), cx = w / 2, cy = h / 2, P = projector(Hm, C, S, cx, cy);
    map.last = { t, Hm, C, K, S, cx, cy, P, pts: [] };
    const sunAlt = A.sunAltitude(t, place);
    // cielo: notte, crepuscolo o giorno
    const day = clamp((sunAlt + 12) / 18, 0, 1);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, `rgb(${Math.round(5 + 25 * day)}, ${Math.round(8 + 50 * day)}, ${Math.round(20 + 80 * day)})`);
    g.addColorStop(1, `rgb(${Math.round(12 + 50 * day)}, ${Math.round(18 + 70 * day)}, ${Math.round(36 + 90 * day)})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const starAlpha = 1 - 0.55 * day;
    // Via Lattea
    if (layers.mw) {
        ctx.globalCompositeOperation = "lighter";
        const blob = mwBlob();
        for (let i = 0; i < NMW; i++) {
            const p = P(MWV, 3 * i); if (!p) continue;
            const r = p.k * S * 4.6 * RAD;
            if (p.x < -r || p.y < -r || p.x > w + r || p.y > h + r) continue;
            ctx.globalAlpha = MW_ALPHA[MWL[i]] * 0.9 * starAlpha;
            ctx.drawImage(blob, p.x - r, p.y - r, 2 * r, 2 * r);
        }
        ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
    }
    // costellazione al centro del mirino
    const fwd = [C[6], C[7], C[8]];
    const centerJ = A.mul(A.transpose(Hm), fwd);
    const looking = constOfVec(centerJ);
    map.looking = looking;
    const poly = (arr, close) => {
        let prev = null, first = null;
        for (let k = 0; k < arr.length / 3; k++) {
            const p = P(arr, 3 * k);
            if (p && prev && Math.hypot(p.x - prev.x, p.y - prev.y) < Math.max(w, h)) { ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); }
            if (k === 0) first = p;
            prev = p;
        }
        if (close && prev && first && Math.hypot(first.x - prev.x, first.y - prev.y) < Math.max(w, h)) { ctx.moveTo(prev.x, prev.y); ctx.lineTo(first.x, first.y); }
    };
    // confini
    if (layers.bounds) {
        ctx.beginPath(); Object.values(BV).forEach(rs => rs.forEach(r => poly(r, true)));
        ctx.strokeStyle = "rgba(150, 170, 220, 0.22)"; ctx.lineWidth = 0.8; ctx.setLineDash([3, 4]); ctx.stroke(); ctx.setLineDash([]);
    }
    if (BV[looking]) {
        ctx.beginPath(); BV[looking].forEach(r => poly(r, true));
        ctx.strokeStyle = "rgba(255, 210, 120, 0.55)"; ctx.lineWidth = 1.2; ctx.setLineDash([5, 5]); ctx.stroke(); ctx.setLineDash([]);
    }
    // figure
    if (layers.lines) {
        ctx.beginPath(); Object.entries(LV).forEach(([id, ls]) => { if (id !== looking) ls.forEach(a => poly(a, false)); });
        ctx.strokeStyle = `rgba(120, 170, 255, ${0.42 * (0.6 + 0.4 * starAlpha)})`; ctx.lineWidth = 1; ctx.stroke();
        if (LV[looking]) { ctx.beginPath(); LV[looking].forEach(a => poly(a, false)); ctx.strokeStyle = "rgba(170, 215, 255, 0.95)"; ctx.lineWidth = 1.8; ctx.stroke(); }
    }
    // stelle
    const zoom = clamp(Math.pow(90 / map.fov, 0.35), 0.75, 2.2);
    const lim = clamp(4.7 + 1.6 * Math.log2(90 / map.fov), 4.2, 5.5) - 2.5 * day;
    const gl = glow();
    for (let i = 0; i < NS; i++) {
        const m = SMAG[i]; if (m > lim) break;
        const p = P(SV, 3 * i); if (!p) continue;
        if (p.x < -6 || p.y < -6 || p.x > w + 6 || p.y > h + 6) continue;
        const r = clamp((0.55 + (5.8 - m) * 0.5) * zoom, 0.5, 7);
        ctx.globalAlpha = starAlpha * clamp(0.45 + (lim - m) * 0.35, 0.35, 1);
        if (m < 1.5) { const gr = r * 4.5; ctx.drawImage(gl, p.x - gr, p.y - gr, 2 * gr, 2 * gr); }
        ctx.fillStyle = SCOL[i];
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill();
        if (m < 4) map.last.pts.push({ kind: "stella", x: p.x, y: p.y, i, m });
    }
    ctx.globalAlpha = 1;
    // oggetti famosi
    DSOV.forEach(o => {
        const p = P(o.v); if (!p || map.fov > 140) return;
        ctx.beginPath(); ctx.arc(p.x, p.y, 6, 0, 2 * Math.PI); ctx.strokeStyle = "rgba(255, 200, 230, 0.55)"; ctx.setLineDash([2, 2]); ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
        map.last.pts.push({ kind: "dso", x: p.x, y: p.y, o, pr: 2 });
    });
    // Sole, Luna, pianeti
    const sys = A.solarSystem(t, place), sun = sys[0];
    const sunC = A.mul(C, apparent(sun.enu));
    sys.forEach(b => {
        const v = A.mul(C, apparent(b.enu)); if (v[2] < -0.75) return;
        const k = 2 / (1 + v[2]), x = cx + k * v[0] * S, y = cy - k * v[1] * S;
        if (x < -30 || y < -30 || x > w + 30 || y > h + 30) return;
        if (b.kind === "sole") {
            const r = Math.max(9, k * S * 0.27 * RAD);
            ctx.drawImage(gl, x - r * 4, y - r * 4, r * 8, r * 8);
            ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = "#ffe36e"; ctx.fill();
        } else if (b.kind === "luna") {
            const r = Math.max(8, k * S * 0.26 * RAD);
            moonPath(ctx, x, y, r, b.phase.illum, Math.atan2(-(sunC[1] - v[1]), sunC[0] - v[0]));
        } else {
            const r = clamp((1.8 + (1.5 - b.mag) * 0.7) * zoom, 2, 6.5);
            ctx.globalAlpha = 0.9; ctx.drawImage(gl, x - r * 3.5, y - r * 3.5, r * 7, r * 7); ctx.globalAlpha = 1;
            ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fillStyle = PLANET_COL[b.name]; ctx.fill();
        }
        map.last.pts.push({ kind: b.kind, x, y, b, pr: 3 });
    });
    // terreno
    const n = [C[2], C[5], C[8]];   // "su" nel sistema della camera
    if (layers.ground) {
        ctx.beginPath();
        if (Math.abs(n[2]) < 1e-4) {   // orizzonte dritto che passa per il centro
            const d = [n[0], -n[1]], L = 4 * Math.max(w, h), tx = -d[1], ty = d[0];
            ctx.moveTo(cx + tx * L, cy + ty * L); ctx.lineTo(cx - tx * L, cy - ty * L);
            ctx.lineTo(cx - tx * L - d[0] * L, cy - ty * L - d[1] * L); ctx.lineTo(cx + tx * L - d[0] * L, cy + ty * L - d[1] * L); ctx.closePath();
            ctx.fillStyle = "rgba(10, 20, 14, 0.94)"; ctx.fill();
        } else {
            const hx = cx + S * 2 * n[0] / n[2], hy = cy - S * 2 * n[1] / n[2], hr = S * 2 / Math.abs(n[2]);
            if (n[2] > 0) { ctx.rect(0, 0, w, h); ctx.arc(hx, hy, hr, 0, 2 * Math.PI, true); ctx.fillStyle = "rgba(10, 20, 14, 0.94)"; ctx.fill("evenodd"); }
            else { ctx.arc(hx, hy, hr, 0, 2 * Math.PI); ctx.fillStyle = "rgba(10, 20, 14, 0.94)"; ctx.fill(); }
            ctx.beginPath(); ctx.arc(hx, hy, hr, 0, 2 * Math.PI); ctx.strokeStyle = "rgba(140, 190, 140, 0.55)"; ctx.lineWidth = 1.2; ctx.stroke();
        }
    }
    const visibleAt = (enu) => !layers.ground || A.altAz(enu)[0] > -0.3;
    // nomi
    const boxes = [];
    const free = (b) => !boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const label = (txt, x, y, font, color, center = true, force = false) => {
        ctx.font = font;
        const wd = ctx.measureText(txt).width, b = { x: center ? x - wd / 2 : x, y: y - 11, w: wd, h: 14 };
        if (b.y < 66 || b.y > h - 165) return;   // non sotto la barra in alto né sotto il riquadro in basso
        if (!force && (!free(b) || b.x < 2 || b.x + b.w > w - 2)) return;
        boxes.push(b); ctx.fillStyle = color; ctx.textAlign = center ? "center" : "left"; ctx.fillText(txt, x, y);
    };
    const enuOf = (v) => A.mul(Hm, v);
    sys.forEach(b => {
        const pt = map.last.pts.find(q => q.b === b); if (!pt || !visibleAt(b.enu)) return;
        label(b.name, pt.x + (b.kind === "pianeta" ? 8 : 0), pt.y + (b.kind === "pianeta" ? 4 : 22), "600 12px system-ui, sans-serif", b.kind === "sole" ? "#ffe36e" : b.kind === "luna" ? "#f4f1e6" : "#ffd59a", b.kind !== "pianeta");
    });
    if (layers.names) {
        const info = CINFO[looking];
        if (info) info.labels.forEach(v => { const p = P(v); if (p && visibleAt(enuOf(v))) label(info.name, p.x, p.y, "italic 600 15px Georgia, serif", "#d7ebff", true, true); });
        Object.values(CINFO).sort((a, b) => a.rank - b.rank).forEach(c => {
            if (c.id === looking || (map.fov > 110 && c.rank > 2)) return;
            c.labels.forEach(v => { const p = P(v); if (p && visibleAt(enuOf(v))) label(c.name, p.x, p.y, "italic 13px Georgia, serif", "rgba(130, 180, 255, 0.85)"); });
        });
        const ml = map.fov > 110 ? 1.0 : map.fov > 60 ? 2.0 : 9;
        // durante "Trova il Nord" i nomi di quelle stelle li scrive la guida
        const g = map.guide, hideNames = !g ? null : new Set(g.step === 0 ? [] : g.step === 1 ? (g.method === "carro" ? ["Merak", "Dubhe", "Stella Polare"] : ["Navi", "Stella Polare"]) : ["Stella Polare"]);
        NAMEDV.forEach(s => {
            if (s.mag > ml || (hideNames && hideNames.has(s.name))) return;
            const p = P(s.v); if (!p || !visibleAt(enuOf(s.v))) return;
            label(s.name, p.x + 7, p.y - 5, "12px system-ui, sans-serif", "rgba(255, 255, 255, 0.78)", false);
        });
        if (map.fov <= 140) DSOV.forEach(o => { const p = P(o.v); if (p && visibleAt(enuOf(o.v))) label(o.name, p.x, p.y + 18, "11px system-ui, sans-serif", "rgba(255, 200, 230, 0.75)"); });
    }
    // punti cardinali sull'orizzonte
    CARD.forEach(([lbl, az]) => {
        const v = A.mul(C, A.enuFromAltAz(0, az)); if (v[2] < -0.6) return;
        const k = 2 / (1 + v[2]), x = cx + k * v[0] * S, y = cy - k * v[1] * S;
        if (x < 0 || x > w || y < 0 || y > h) return;
        ctx.font = lbl.length === 1 ? "700 16px system-ui, sans-serif" : "600 12px system-ui, sans-serif";
        ctx.textAlign = "center"; ctx.fillStyle = lbl.length === 1 ? "#ffcf6b" : "rgba(255, 207, 107, 0.7)";
        ctx.fillText(lbl, x, y - 8);
    });
    if (map.guide) drawGuide(ctx, Hm, C, S, cx, cy, w, h);
    // luce rossa: tutto in scala di rosso (grigi → rossi), più scuro
    if (map.red) {
        ctx.globalCompositeOperation = "saturation"; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = "#d40000"; ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "source-over";
    }
    // in alto e in basso
    const when = map.el.querySelector(".sky-when");
    const dayTxt = sunAlt > 0 ? " · è giorno: le stelle ci sono ma il Sole non le fa vedere" : sunAlt > -12 ? " · crepuscolo" : "";
    when.textContent = (map.live ? `Adesso, ${new Date(t).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })}` : fmtWhen(t)) + dayTxt;
    map.el.querySelector("[data-act=now]").classList.toggle("on", map.live);
    const [calt0, caz] = A.altAz(fwd), calt = Math.round(calt0);
    const ci = CINFO[looking];
    map.el.querySelector(".sky-looking").innerHTML = ci ? `<span class="sky-looking-lbl">${calt0 < -0.5 && layers.ground ? "Sotto l'orizzonte" : "Stai guardando"}</span>
        <b>${esc(ci.name)}</b> <span class="sky-latin">${esc(ci.latin)}</span>
        <span class="sky-dir">${A.directionName(caz)} · ${calt === 0 ? "sull'orizzonte" : calt > 0 ? `${calt}° sopra l'orizzonte` : `${-calt}° sotto l'orizzonte`}</span>` : "";
}

// --- interazione ------------------------------------------------------------------------------------------
function bindMap() {
    const { el, cv } = map;
    window.addEventListener("resize", resizeMap);
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    el.addEventListener("click", (e) => {
        const b = e.target.closest("[data-act], [data-layer], [data-go]");
        if (!b) return;
        if (b.dataset.layer) { map.layers[b.dataset.layer] = map.layers[b.dataset.layer] ? 0 : 1; try { localStorage.setItem("skyLayers", JSON.stringify(map.layers)); } catch (err) { /* niente */ } refreshLayerChips(); requestRender(); return; }
        if (b.dataset.go !== undefined) { goTo(searchItems()[+b.dataset.go]); return; }
        const act = b.dataset.act;
        if (act === "close") closeSkyMap();
        else if (act === "search") togglePanel(".sky-search");
        else if (act === "layers") { togglePanel(".sky-layers"); syncDt(); }
        else if (act === "now") { map.live = true; requestRender(); syncDt(); }
        else if (act === "minus" || act === "plus") { map.t = mapTime() + (act === "plus" ? 1 : -1) * 3600000; map.live = false; requestRender(); syncDt(); }
        else if (act === "place") { togglePanel(".sky-layers"); syncDt(); }
        else if (act === "place-gps") { hidePanels(); usePosition(true); }
        else if (act === "place-feltre") { hidePanels(); useFeltre(); }
        else if (act === "tonight") { const d = new Date(); d.setHours(21, 0, 0, 0); map.t = d.getTime(); map.live = false; requestRender(); syncDt(); }
        else if (act === "compass") { if (map.compass) stopCompass(true); else startCompass(); }
        else if (act === "info-close") hideInfo();
        else if (act === "center" && map.sel) goTo(map.sel);
        else if (act === "chart-pdf" || act === "chart-png") {
            const fmt = act === "chart-pdf" ? "pdf" : "png";
            downloadSkyChart({ t: mapTime(), style: fmt === "pdf" ? "print" : (map.red ? "print" : "dark"), format: fmt })
                .then(() => notify("Carta del cielo scaricata: è il cielo dell'ora che vedi nella mappa.", "success"))
                .catch(err => notify("Non riesco a fare la carta: " + err.message, "danger"));
        }
        else if (act === "red") { map.red = !map.red; map.el.classList.toggle("sky-red", map.red); try { localStorage.setItem("skyRed", map.red ? "1" : "0"); } catch (err) { /* niente */ } requestRender(); }
        else if (act === "north") startNorthGuide();
        else if (act === "guide-next") { map.guide.step++; showGuideStep(); }
        else if (act === "guide-prev") { map.guide.step--; showGuideStep(); }
        else if (act === "guide-switch") { map.guide = { method: map.guide.method === "carro" ? "cassiopea" : "carro", step: 0 }; showGuideStep(); }
        else if (act === "guide-close") stopGuide();
    });
    el.querySelector(".sky-dt").addEventListener("change", (e) => { const v = Date.parse(e.target.value); if (Number.isFinite(v)) { map.t = v; map.live = false; requestRender(); } });
    el.querySelector(".sky-q").addEventListener("input", renderResults);
    // trascinare, allargare, toccare
    cv.addEventListener("pointerdown", (e) => {
        cv.setPointerCapture(e.pointerId);
        map.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        map.anim = null;
        if (map.pointers.size === 1) map.tap = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
        else { map.tap = null; const [a, b] = [...map.pointers.values()]; map.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), fov: map.fov }; }
    });
    cv.addEventListener("pointermove", (e) => {
        const p = map.pointers.get(e.pointerId); if (!p) return;
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        if (map.pointers.size >= 2 && map.pinch) {
            const [a, b] = [...map.pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
            if (d > 10) { map.fov = clamp(map.pinch.fov * map.pinch.d / d, 8, 180); requestRender(); }
            return;
        }
        if (map.tap && Math.hypot(e.clientX - map.tap.x, e.clientY - map.tap.y) > 8) map.tap.moved = true;
        if (map.tap && !map.tap.moved) return;
        if (map.compass) stopCompass(true);
        const degPx = DEG / scaleOf();   // gradi per pixel al centro
        map.az = (map.az - dx * degPx / Math.max(Math.cos(map.alt * RAD), 0.25) + 360) % 360;
        map.alt = clamp(map.alt + dy * degPx, -60, 90);
        requestRender();
    });
    const up = (e) => {
        map.pointers.delete(e.pointerId);
        if (map.pointers.size < 2) map.pinch = null;
        if (map.tap && !map.tap.moved && Date.now() - map.tap.t < 600 && map.pointers.size === 0) onTap(e.clientX, e.clientY);
        if (map.pointers.size === 0) map.tap = null;
    };
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", (e) => { map.pointers.delete(e.pointerId); map.tap = null; map.pinch = null; });
    cv.addEventListener("wheel", (e) => { e.preventDefault(); map.fov = clamp(map.fov * Math.exp(e.deltaY * 0.0012), 8, 180); requestRender(); }, { passive: false });
}
// titolo e riquadro "Da dove guardi"
function updatePlaceUi() {
    if (!map) return;
    const t = map.el.querySelector(".sky-place-title");
    if (t) t.innerHTML = `${place.gps ? '<i class="bi bi-geo-alt-fill sky-gps"></i> ' : ""}${esc(placeTitle())}`;
    map.el.querySelectorAll(".sky-layers [data-act=place-gps]").forEach(b => b.classList.toggle("on", place.gps));
    map.el.querySelectorAll(".sky-layers [data-act=place-feltre]").forEach(b => b.classList.toggle("on", !place.gps));
    const info = map.el.querySelector(".sky-place-info");
    if (!info) return;
    const hhmm = (ms) => new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
    const acc = place.acc ? ` (±${place.acc < 1000 ? place.acc + " m" : Math.round(place.acc / 1000) + " km"})` : "";
    info.innerHTML = locating ? `<span class="spinner-border spinner-border-sm me-1"></span> Cerco dove sei...`
        : place.gps ? `Posizione del telefono: ${coordText(place)}${acc}${place.at ? `, presa alle ${hhmm(place.at)}` : ""}. Resta solo sul telefono.`
        : `Feltre (${coordText(A.FELTRE)}). Con "Dove sono io" il cielo è quello di dove sei.`;
}
// la prima volta che si apre la mappa: chiedo se usare la posizione (senza far partire da solo la richiesta del telefono)
async function maybeAskPlace() {
    if (!map || readPlacePref() || !navigator.geolocation) return;
    const st = await geoPermission();
    if (!map || st === "granted" || st === "denied") return;
    if (map.el.querySelector(".sky-panel:not([hidden]), .sky-info:not([hidden])")) return;
    map.el.querySelector(".sky-ask").hidden = false;
}
function refreshLayerChips() { map.el.querySelectorAll("[data-layer]").forEach(b => b.classList.toggle("on", !!map.layers[b.dataset.layer])); }
function syncDt() {
    const t = new Date(mapTime()), pad = (x) => String(x).padStart(2, "0");
    const dt = map.el.querySelector(".sky-dt");
    if (dt) dt.value = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}T${pad(t.getHours())}:${pad(t.getMinutes())}`;
}
function hidePanels() { map.el.querySelectorAll(".sky-panel, .sky-info").forEach(p => { p.hidden = true; }); map.sel = null; if (map.guide) { map.guide = null; requestRender(); } }
function togglePanel(sel) {
    const p = map.el.querySelector(sel), open = p.hidden;
    hidePanels();
    p.hidden = !open;
    if (open && sel === ".sky-search") { renderResults(); setTimeout(() => p.querySelector("input").focus(), 50); }
}
function hideInfo() { map.el.querySelector(".sky-info").hidden = true; map.sel = null; }

// cosa c'è in un punto dello schermo
function onTap(x, y) {
    const L = map.last; if (!L) return;
    let best = null, bd = 1e9;
    L.pts.forEach(q => {
        const d = Math.hypot(q.x - x, q.y - y) - (q.pr || 0) * 6 + (q.kind === "stella" ? q.m * 2 : 0);
        const lim = q.kind === "stella" ? (NAMEDV.length && q.m < 2 ? 26 : 16) : 30;
        if (Math.hypot(q.x - x, q.y - y) < lim && d < bd) { bd = d; best = q; }
    });
    let item;
    if (best && best.kind === "stella") {
        const i = best.i, v = [SV[3 * i], SV[3 * i + 1], SV[3 * i + 2]];
        const nm = NAMEDV.find(s => dot(s.v, v) > Math.cos(0.05 * RAD));
        item = { kind: "stella", name: nm ? nm.name : null, v, mag: SMAG[i] };
    } else if (best && best.kind === "dso") item = { kind: "dso", name: best.o.name, v: best.o.v };
    else if (best) item = { kind: best.kind, name: best.b.name, b: best.b };
    else {   // la costellazione in quel punto
        const X = (x - L.cx) / L.S, Y = -(y - L.cy) / L.S, r2 = X * X + Y * Y;
        const pc = [4 * X / (4 + r2), 4 * Y / (4 + r2), (4 - r2) / (4 + r2)];
        const enu = A.mul(A.transpose(L.C), pc), v = A.mul(A.transpose(L.Hm), enu);
        item = { kind: "costellazione", id: constOfVec(v), tapEnu: enu };
    }
    showInfo(item);
}
function enuOfItem(it) {
    const L = map.last, t = mapTime();
    if (it.b) { const b = A.solarSystem(t, place).find(x => x.name === it.b.name); return b ? b.enu : it.b.enu; }
    if (it.v) return A.mul(L.Hm, it.v);
    if (it.kind === "costellazione") { const c = CINFO[it.id]; return A.mul(L.Hm, c.labels[0]); }
    return null;
}
function showInfo(it) {
    map.sel = it;
    const box = map.el.querySelector(".sky-info");
    const enu = enuOfItem(it);
    let title = "", sub = "", more = "";
    if (it.kind === "stella") {
        const c = constOfVec(it.v);
        title = it.name || "Stella";
        sub = `Stella nella costellazione: <b>${esc(constellationName(c))}</b>`;
        more = `Luminosità: ${brightness(it.mag)} (magnitudine ${it.mag.toFixed(1).replace(".", ",")}).`;
        if (it.name && STAR_DIST[it.name]) more += `<br>${distText(STAR_DIST[it.name], mapTime())}`;
    } else if (it.kind === "dso") {
        title = it.name; sub = `${dsoKind(it.name)} nella costellazione: <b>${esc(constellationName(constOfVec(it.v)))}</b>`;
        more = /Galassia/.test(it.name) ? "Un'altra galassia: col cielo buio si vede come una macchiolina." : "Col binocolo si vede molto meglio.";
        if (DSO_DIST[it.name]) more += `<br>${distText(DSO_DIST[it.name][0], mapTime(), DSO_DIST[it.name][1].n)}`;
    } else if (it.kind === "pianeta") {
        title = it.name; sub = "Pianeta"; more = `Non brilla di luce sua: riflette quella del Sole. Luminosità: ${brightness(A.planetMag(it.name, mapTime()))}.`;
        const d = A.planetVec(it.name, mapTime()).d, min = d * 499.005 / 60;   // 1 UA = 499 secondi luce
        more += `<br>Adesso è a ${(d * 149.6).toFixed(0)} milioni di km: la sua luce ci mette ${min < 90 ? `${Math.round(min)} minuti` : `${(min / 60).toFixed(1).replace(".", ",")} ore`} ad arrivare.`;
    } else if (it.kind === "luna") {
        const ph = A.moonPhase(mapTime());
        title = "Luna"; sub = `Illuminata al ${Math.round(ph.illum * 100)}% · ${ph.illum > 0.97 ? "luna piena" : ph.illum < 0.03 ? "luna nuova" : ph.waxing ? "crescente" : "calante"}`;
        more = `È a circa ${(Math.round(A.moonOfDate(mapTime()).dist * 6.378) * 1000).toLocaleString("it-IT")} km: la sua luce arriva in poco più di un secondo.`;
    } else if (it.kind === "sole") {
        title = "Sole"; sub = "La nostra stella"; more = "<b>Non guardarlo mai direttamente</b>, e mai col binocolo.";
    } else if (it.kind === "costellazione") {
        const c = CINFO[it.id] || { name: it.id, latin: it.id };
        title = c.name; sub = `Costellazione · in latino <i>${esc(c.latin)}</i>`;
        const stars = NAMEDV.filter(s => s.c === it.id).map(s => s.name);
        if (stars.length) more = `Stelle principali: ${stars.slice(0, 4).map(esc).join(", ")}.`;
    }
    box.innerHTML = `<button type="button" class="sky-btn sky-info-x" data-act="info-close" title="Chiudi"><i class="bi bi-x"></i></button>
        <div class="sky-info-title">${esc(title)}</div><div class="sky-info-sub">${sub}</div>
        ${enu ? `<div class="sky-info-pos"><i class="bi bi-geo-alt"></i> ${posText(enu)}</div>` : ""}
        ${more ? `<div class="sky-info-more">${more}</div>` : ""}
        <button type="button" class="sky-chip mt-2" data-act="center"><i class="bi bi-crosshair"></i> Centra</button>`;
    map.el.querySelectorAll(".sky-panel").forEach(p => { p.hidden = true; });
    box.hidden = false;
}

// porta il mirino su un oggetto (girando piano)
function goTo(it) {
    if (!it || !map) return;
    if (map.compass) stopCompass(true);
    const enu = enuOfItem(it); if (!enu) return;
    const [alt, az] = A.altAz(enu);
    const a0 = map.alt, z0 = map.az, dz = ((az - z0 + 540) % 360) - 180, a1 = clamp(alt, -60, 90), t0 = performance.now();
    const token = {};   // un nuovo giro ferma quello di prima
    map.anim = token;
    const step = (now) => {
        if (!map || map.anim !== token) return;
        const k = Math.min(1, (now - t0) / 700), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        map.alt = a0 + (a1 - a0) * e; map.az = (z0 + dz * e + 360) % 360;
        renderMap();
        if (k < 1) requestAnimationFrame(step); else map.anim = null;
    };
    requestAnimationFrame(step);
    map.el.querySelectorAll(".sky-panel").forEach(p => { p.hidden = true; });
    showInfo(it);
}

// --- cerca -------------------------------------------------------------------------------------------------
let itemsCache = null;
function searchItems() {
    if (itemsCache) return itemsCache;
    const items = [];
    ["Luna", ...A.PLANETS, "Sole"].forEach(n => items.push({ kind: n === "Luna" ? "luna" : n === "Sole" ? "sole" : "pianeta", name: n, b: { name: n } }));
    Object.values(CINFO).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)).forEach(c => items.push({ kind: "costellazione", id: c.id, name: c.name, alt: c.latin, rank: c.rank }));
    NAMEDV.forEach(s => items.push({ kind: "stella", name: s.name, v: s.v, mag: s.mag, alt: constellationName(s.c) }));
    DSOV.forEach(o => items.push({ kind: "dso", name: o.name, v: o.v, alt: constellationName(o.c) }));
    return (itemsCache = items);
}
const KIND = { costellazione: "Costellazione", stella: "Stella", pianeta: "Pianeta", luna: "", sole: "", dso: "" };
function renderResults() {
    const q = normTxt(map.el.querySelector(".sky-q").value.trim());
    const items = searchItems();
    const list = items.map((it, i) => ({ it, i })).filter(({ it }) => !q || normTxt(it.name).includes(q) || (it.alt && normTxt(it.alt).includes(q)));
    const top = q ? list.slice(0, 40) : list.filter(({ it }) => (it.kind !== "costellazione" || it.rank === 1) && (it.kind !== "stella" || it.mag < 1)).slice(0, 40);
    map.el.querySelector(".sky-results").innerHTML = top.map(({ it, i }) => {
        const enu = enuOfItem(it), up = enu && A.altAz(enu)[0] > 0;
        return `<button type="button" class="sky-res" data-go="${i}"><b>${esc(it.name)}</b><span>${esc([KIND[it.kind] || (it.kind === "dso" ? dsoKind(it.name) : ""), it.alt].filter(Boolean).join(" · "))}</span>
            <small class="${up ? "up" : ""}">${up ? "in cielo adesso" : "sotto l'orizzonte"}</small></button>`;
    }).join("") || `<div class="sky-empty">Niente con questo nome.</div>`;
}

// --- bussola: punta il telefono --------------------------------------------------------------------------
async function startCompass() {
    try {
        if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
            const r = await DeviceOrientationEvent.requestPermission();
            if (r !== "granted") { notify("Senza il permesso per i sensori la mappa non può seguire il telefono.", "warning"); return; }
        }
    } catch (e) { notify("Non riesco a usare i sensori del telefono.", "warning"); return; }
    const ev = "ondeviceorientationabsolute" in window ? "deviceorientationabsolute" : "deviceorientation";
    const c = { ev, f: null, u: null, C: null, got: false, warned: false };
    c.handler = (e) => onOrient(e, c);
    window.addEventListener(ev, c.handler);
    map.compass = c;
    map.el.querySelector("[data-act=compass]").classList.add("on");
    hideInfo();
    setTimeout(() => {
        if (map && map.compass === c && !c.got) { stopCompass(); notify("Questo telefono non ha la bussola, o il browser non la fa usare. Trascina la mappa con il dito.", "warning", { duration: 7000 }); }
    }, 2500);
    notify("Alza il telefono verso il cielo: la mappa segue dove punti. Se sbaglia direzione, muovi il telefono a forma di 8 per sistemare la bussola.", "info", { duration: 6000 });
}
function stopCompass(keepView = false) {
    if (!map || !map.compass) return;
    const c = map.compass;
    window.removeEventListener(c.ev, c.handler);
    if (keepView && c.C) { const [alt, az] = A.altAz([c.C[6], c.C[7], c.C[8]]); map.alt = alt; map.az = az; }
    map.compass = null;
    map.el.querySelector("[data-act=compass]").classList.remove("on");
    requestRender();
}
function onOrient(e, c) {
    if (e.beta == null || e.gamma == null) return;
    let alpha = e.alpha;
    if (typeof e.webkitCompassHeading === "number" && !Number.isNaN(e.webkitCompassHeading)) alpha = 360 - e.webkitCompassHeading;   // iPhone
    else if (alpha == null) return;
    else if (c.ev === "deviceorientation" && e.absolute !== true && !c.warned) { c.warned = true; notify("La bussola di questo telefono non dice dov'è il Nord: la direzione potrebbe essere sbagliata.", "warning", { duration: 6000 }); }
    c.got = true;
    const a = alpha * RAD, b = e.beta * RAD, g = e.gamma * RAD;
    const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    // dal telefono a Est / Nord / Su (W3C: R = Rz(alpha) Rx(beta) Ry(gamma))
    const R = [cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG,
        cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB,
        -cB * sG, sB, cB * cG];
    const ang = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * RAD;
    const upDev = [Math.sin(ang), Math.cos(ang), 0];          // il lato alto dello schermo, nel telefono
    let f = A.mul(R, [0, 0, -1]), u = A.mul(R, upDev);      // la fotocamera guarda dietro lo schermo
    if (c.f) {   // un po' di morbidezza contro i tremolii
        const k = 0.25;
        f = norm(c.f.map((x, i) => x + (f[i] - x) * k)); u = norm(c.u.map((x, i) => x + (u[i] - x) * k));
    }
    c.f = f; c.u = u; c.C = cameraFrom(f, u);
    requestRender();
}

// --- TROVA IL NORD CON LE STELLE ------------------------------------------------------------------------
const starV = (name) => { const s = NAMEDV.find(x => x.name === name); return s ? s.v : null; };
const vsum = (...vs) => norm(vs.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]));
function startNorthGuide(method) {
    if (!map) return;
    if (map.compass) stopCompass(true);
    hidePanels();
    const Hm = A.j2000ToHorizon(mapTime(), place), altOf = (v) => A.altAz(apparent(A.mul(Hm, v)))[0];
    if (!method) method = altOf(starV("Dubhe")) >= 12 || altOf(starV("Dubhe")) >= altOf(starV("Navi")) ? "carro" : "cassiopea";
    map.guide = { method, step: 0 };
    showGuideStep();
}
function stopGuide() { if (!map) return; map.guide = null; map.el.querySelector(".sky-guide").hidden = true; requestRender(); }
// gira la vista (anche lo zoom) verso una direzione Est/Nord/Su
function flyTo(enu, fov) {
    const [alt, az] = A.altAz(enu);
    const a0 = map.alt, z0 = map.az, f0 = map.fov, dz = ((az - z0 + 540) % 360) - 180, a1 = clamp(alt, -60, 90), f1 = fov || f0, t0 = performance.now();
    const token = {};   // un nuovo giro ferma quello di prima
    map.anim = token;
    const step = (now) => {
        if (!map || map.anim !== token) return;
        const k = Math.min(1, (now - t0) / 800), e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        map.alt = a0 + (a1 - a0) * e; map.az = (z0 + dz * e + 360) % 360; map.fov = f0 + (f1 - f0) * e;
        renderMap();
        if (k < 1) requestAnimationFrame(step); else map.anim = null;
    };
    requestAnimationFrame(step);
}
function showGuideStep() {
    const g = map.guide; if (!g) return;
    const Hm = A.j2000ToHorizon(mapTime(), place), enu = (v) => apparent(A.mul(Hm, v));
    const P = starV("Stella Polare"), D = starV("Dubhe"), M = starV("Merak"), N = starV("Navi");
    const polAlt = A.altAz(enu(P))[0], lat = Math.round(place.lat);
    const low = (v) => A.altAz(enu(v))[0] < 3;
    let text = "", look = null, fov = 60;
    if (g.step === 0) {
        if (g.method === "carro") {
            look = enu(vsum(D, M, starV("Mizar") || D)); fov = 55;
            text = `Cerca il <b>Grande Carro</b>: sette stelle luminose a forma di pentolino col manico. È una parte dell'Orsa Maggiore${place.lat >= 41 ? " e da qui non tramonta mai: c'è tutte le notti dell'anno" : ""}.`;
        } else {
            look = enu(CINFO.Cas.labels[0]); fov = 55;
            text = `Cerca <b>Cassiopea</b>: cinque stelle a forma di W (o di M, dipende dall'ora). Sta dall'altra parte della Polare rispetto al Grande Carro: quando il Carro è basso, Cassiopea è alta.`;
        }
        if (low(g.method === "carro" ? D : N)) text += ` <i>Adesso è bassa o sotto l'orizzonte: prova con ${g.method === "carro" ? "Cassiopea" : "il Grande Carro"}.</i>`;
    } else if (g.step === 1) {
        if (g.method === "carro") {
            look = enu(vsum(D, P)); fov = 75;
            text = `Le due stelle in fondo al pentolino, <b>Merak</b> e <b>Dubhe</b>, sono i «puntatori». Prolunga la loro distanza circa <b>5 volte</b>, dalla parte dell'apertura del pentolino.`;
        } else {
            look = enu(vsum(N, P)); fov = 75;
            text = `La Polare è circa <b>a metà strada</b> fra Cassiopea e il Grande Carro. Dalla stella al centro della W (<b>Navi</b>) vai verso il Carro: a metà strada c'è una stella da sola, non tanto luminosa.`;
        }
    } else {
        g.step = 2;
        if (polAlt < 0) {
            look = enu(P); fov = 90;
            text = `Da qui la Stella Polare <b>non si vede</b>: è sotto l'orizzonte, perché sei nell'emisfero sud.`;
        } else {
            look = A.enuFromAltAz(Math.max(polAlt / 2, 8), 0); fov = clamp(polAlt * 1.7 + 20, 55, 130);
            text = `Ecco la <b>Stella Polare</b>, la punta della coda dell'Orsa Minore (il Piccolo Carro). Non è la più luminosa, ma è quella che non si sposta mai: tutto il cielo le gira intorno. <b>Proprio sotto di lei, sull'orizzonte, c'è il Nord.</b> E la sua altezza sull'orizzonte è uguale alla latitudine di dove sei: qui circa ${lat}°.`;
        }
    }
    // dove guardare nel cielo vero: direzione e altezza (un pugno col braccio teso copre circa 10°)
    const tgt = g.step === 2 ? P : g.method === "carro" ? D : N;
    const [ta, tz] = A.altAz(enu(tgt));
    const fists = Math.round(ta / 5) / 2, fistTxt = fists < 0.5 ? "appena sopra l'orizzonte" : `circa ${fists === 0.5 ? "mezzo pugno" : fists === 1 ? "1 pugno" : Number.isInteger(fists) ? `${fists} pugni` : `${Math.floor(fists)} ${Math.floor(fists) === 1 ? "pugno" : "pugni"} e mezzo`} col braccio teso sopra l'orizzonte`;
    const where = ta < 0 ? "" : `<div class="sky-guide-where"><i class="bi bi-eye"></i> Nel cielo vero ${g.step === 2 ? "la Polare è" : g.method === "carro" ? "il Carro è" : "Cassiopea è"} a <b>${A.directionName(tz)}</b>, alt${g.step === 2 || g.method === "cassiopea" ? "a" : "o"} ${Math.round(ta)}° (${fistTxt}).</div>`;
    const intro = g.step === 0 ? `<div class="sky-guide-where small">Fai i passi qui sulla mappa, poi cerca le stesse stelle nel cielo vero. Se hai "Punta il telefono", accendilo: la mappa segue dove guardi.</div>` : "";
    const box = map.el.querySelector(".sky-guide");
    box.innerHTML = `<button type="button" class="sky-btn sky-info-x" data-act="guide-close" title="Chiudi"><i class="bi bi-x"></i></button>
        <div class="sky-panel-title"><i class="bi bi-signpost-2"></i> Trova il Nord · ${g.step + 1} di 3</div>
        <div class="sky-guide-text">${text}</div>${where}${intro}
        <div class="sky-chips mt-2">
            ${g.step > 0 ? `<button type="button" class="sky-chip" data-act="guide-prev"><i class="bi bi-chevron-left"></i> Indietro</button>` : ""}
            ${g.step < 2 ? `<button type="button" class="sky-chip on" data-act="guide-next">Avanti <i class="bi bi-chevron-right"></i></button>` : `<button type="button" class="sky-chip on" data-act="guide-close">Fatto</button>`}
            ${g.step < 2 ? `<button type="button" class="sky-chip" data-act="guide-switch">${g.method === "carro" ? "Prova con Cassiopea" : "Prova col Grande Carro"}</button>` : ""}
        </div>`;
    map.el.querySelectorAll(".sky-panel, .sky-info").forEach(p => { if (p !== box) p.hidden = true; });
    box.hidden = false;
    if (look) flyTo(look, fov); else requestRender();
}
function drawGuide(ctx, Hm, C, S, cx, cy, w, h) {
    const g = map.guide;
    const toS = (enu) => { const v = A.mul(C, enu); if (v[2] < -0.6) return null; const k = 2 / (1 + v[2]); return { x: cx + k * v[0] * S, y: cy - k * v[1] * S }; };
    const enu = (v) => apparent(A.mul(Hm, v));
    const P = starV("Stella Polare"), D = starV("Dubhe"), M = starV("Merak"), N = starV("Navi");
    const ring = (v, txt, color, r = 11) => {
        const p = toS(enu(v)); if (!p) return;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.setLineDash([]); ctx.stroke();
        if (txt) { ctx.font = "700 13px system-ui, sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = color; ctx.fillText(txt, p.x + r + 5, p.y + 4); }
    };
    const arc = (a, b, color, dash, ext = 1) => {   // lungo il cerchio massimo da a verso b (ext = quante volte la distanza)
        const ang = Math.acos(clamp(dot(a, b), -1, 1)), ax = norm(cross(a, b));
        const rot = (v, t) => { const c = Math.cos(t), s = Math.sin(t), k = cross(ax, v), d = dot(ax, v); return [v[0] * c + k[0] * s + ax[0] * d * (1 - c), v[1] * c + k[1] * s + ax[1] * d * (1 - c), v[2] * c + k[2] * s + ax[2] * d * (1 - c)]; };
        ctx.beginPath(); let first = true, last = null, prev = null;
        for (let i = 0; i <= 40; i++) {
            const p = toS(rot(a, ang * ext * i / 40));
            if (!p) { first = true; continue; }
            if (first) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
            first = false; prev = last; last = p;
        }
        ctx.strokeStyle = color; ctx.lineWidth = 2.2; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]);
        if (prev && last) {   // punta della freccia
            const an = Math.atan2(last.y - prev.y, last.x - prev.x);
            ctx.beginPath(); ctx.moveTo(last.x, last.y);
            ctx.lineTo(last.x - 12 * Math.cos(an - 0.45), last.y - 12 * Math.sin(an - 0.45));
            ctx.lineTo(last.x - 12 * Math.cos(an + 0.45), last.y - 12 * Math.sin(an + 0.45)); ctx.closePath();
            ctx.fillStyle = color; ctx.fill();
        }
    };
    const Y = "#ffcf6b";
    if (g.step === 0) {
        if (g.method === "carro") ["Dubhe", "Merak", "Mizar"].forEach(n => ring(starV(n), "", "rgba(255, 207, 107, 0.7)", 9));
        else ring(N, "", "rgba(255, 207, 107, 0.7)", 9);
    } else if (g.step === 1) {
        if (g.method === "carro") {
            ring(M, "Merak", Y); ring(D, "Dubhe", Y);
            const eM = enu(M), eD = enu(D), eP = enu(P);
            arc(eD, eP, Y, [7, 6]);
            const pm = toS(eM), pd = toS(eD);
            if (pm && pd) { ctx.beginPath(); ctx.moveTo(pm.x, pm.y); ctx.lineTo(pd.x, pd.y); ctx.strokeStyle = Y; ctx.lineWidth = 3; ctx.stroke(); }
            ring(P, "?", "rgba(255, 207, 107, 0.8)", 14);
        } else {
            ring(N, "Navi", Y);
            arc(enu(N), enu(P), Y, [7, 6]);
            arc(enu(P), enu(D), "rgba(255, 207, 107, 0.35)", [3, 6]);
            ring(P, "?", "rgba(255, 207, 107, 0.8)", 14);
        }
    } else {
        const eP = enu(P);
        if (A.altAz(eP)[0] < 0) return;
        ring(P, "Stella Polare", "#9ff2c0", 14);
        const hz = norm([eP[0], eP[1], 0]);
        arc(eP, hz, "#9ff2c0", [7, 6]);
        const ph = toS(A.enuFromAltAz(0, A.altAz(eP)[1]));
        if (ph) { ctx.font = "800 26px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.fillStyle = "#9ff2c0"; ctx.fillText("Nord", ph.x, ph.y - 16); }
    }
}

// Distanza in anni luce detta in modo semplice, con l'anno in cui è partita la luce
function distText(ly, t, src) {
    const year = new Date(t).getFullYear();
    const fmt = (n) => n.toLocaleString("it-IT");
    const from = src ? ` <span class="sky-src">(${esc(src)})</span>` : ` <span class="sky-src">(Hipparcos)</span>`;
    if (ly >= 1e6) return `Distanza: circa ${fmt(ly / 1e6)} milioni di anni luce: la luce che vedi è partita ${fmt(ly / 1e6)} milioni di anni fa.${from}`;
    if (ly > 1000 && !src) return `Distanza: più di 1000 anni luce (da così lontano la misura è incerta).${from}`;
    const r = src ? ly : ly < 20 ? Math.round(ly * 10) / 10 : ly < 100 ? Math.round(ly) : Math.round(ly / 10) * 10;   // i numeri della NASA come sono
    const left = Math.round(year - ly);
    const when = ly < 3 ? "" : left > 0 ? `: la luce che vedi stanotte è partita intorno al ${left}` : `: la luce che vedi è partita circa ${fmt(Math.round(ly / 100) * 100)} anni fa`;
    return `Distanza: circa ${fmt(r)} anni luce${when}.${from}`;
}

// --- CARTA DEL CIELO DA STAMPARE O SALVARE ------------------------------------------------------------
// Il cielo sopra la testa a una data e ora: centro = zenit, bordo = orizzonte, N in alto ed E a sinistra
// (come una carta tenuta sopra la testa). style "print" = sfondo bianco e stelle nere, "dark" = come la mappa.
export function drawSkyChart(cv, { t = Date.now(), style = "print", size = 2000 } = {}) {
    const W = size, R = size * 0.46, cx = W / 2, cy = W / 2, S = R / 2;
    cv.width = W; cv.height = W;
    const ctx = cv.getContext("2d");
    const pr = style === "print";
    const C = { bg: pr ? "#ffffff" : "#070b18", disc: pr ? "#ffffff" : "#0b1226", line: pr ? "#8e9bb8" : "#4f6aa8", grid: pr ? "#c9cfdb" : "#24304f",
        star: pr ? "#000000" : null, name: pr ? "#2e3f74" : "#a9c6ff", sname: pr ? "#111111" : "#f2f4fa", planet: pr ? "#b04a00" : "#ffc98a", edge: pr ? "#222" : "#9fb0d4", mw: pr ? "rgba(120,130,160,1)" : "rgba(190,205,255,1)" };
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, W);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fillStyle = C.disc; ctx.fill(); ctx.clip();
    const Hm = A.j2000ToHorizon(t, place), Cm = [-1, 0, 0, 0, 1, 0, 0, 0, 1];   // destra = Ovest, su = Nord
    const P = projector(Hm, Cm, S, cx, cy, -0.05);
    const k = size / 2000;
    // Via Lattea
    const blob = mwBlob();
    if (pr) ctx.filter = "grayscale(1)";
    for (let i = 0; i < NMW; i++) {
        const p = P(MWV, 3 * i); if (!p || p.z < -0.02) continue;
        const r = p.k * S * 4.6 * RAD;
        ctx.globalAlpha = MW_ALPHA[MWL[i]] * (pr ? 0.55 : 0.9);
        ctx.drawImage(blob, p.x - r, p.y - r, 2 * r, 2 * r);
    }
    ctx.filter = "none"; ctx.globalAlpha = 1;
    // cerchi di altezza (30° e 60°)
    ctx.strokeStyle = C.grid; ctx.lineWidth = 2 * k; ctx.setLineDash([10 * k, 10 * k]);
    [30, 60].forEach(a => { const r = 2 * Math.tan((90 - a) * RAD / 2) * S; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.stroke(); });
    ctx.setLineDash([]);
    // figure
    ctx.beginPath();
    Object.values(LV).forEach(ls => ls.forEach(arr => {
        let prev = null;
        for (let j = 0; j < arr.length / 3; j++) {
            const p = P(arr, 3 * j);
            if (p && p.z > -0.02 && prev) { ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); }
            prev = p && p.z > -0.02 ? p : null;
        }
    }));
    ctx.strokeStyle = C.line; ctx.lineWidth = 2.2 * k; ctx.stroke();
    // stelle fino alla magnitudine 5
    for (let i = 0; i < NS; i++) {
        const m = SMAG[i]; if (m > 5) break;
        const p = P(SV, 3 * i); if (!p || p.z < 0) continue;
        const r = clamp(1.3 + (5.2 - m) * 2.2, 1.3, 12) * k;
        ctx.fillStyle = pr ? C.star : SCOL[i];
        if (pr) { ctx.beginPath(); ctx.arc(p.x, p.y, r + 1.6 * k, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); ctx.fillStyle = C.star; }
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 2 * Math.PI); ctx.fill();
    }
    // nomi (costellazioni, stelle), senza sovrapporli
    const boxes = [];
    const free = (b) => !boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
    const label = (txt, x, y, font, color, align = "center") => {
        ctx.font = font; const w = ctx.measureText(txt).width, h = parseInt(font.match(/(\d+)px/)[1], 10);
        const b = { x: align === "center" ? x - w / 2 : x, y: y - h, w, h: h * 1.25 };
        if (!free(b) || Math.hypot((b.x + w / 2) - cx, y - cy) > R - h) return;
        boxes.push(b); ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(txt, x, y);
    };
    const sys = A.solarSystem(t, place), sun = sys[0];
    sys.forEach(b => {
        if (b.kind === "sole") return;
        const v = A.mul(Cm, apparent(b.enu)); if (v[2] < 0.01) return;
        const kk = 2 / (1 + v[2]), x = cx + kk * v[0] * S, y = cy - kk * v[1] * S;
        if (b.kind === "luna") {
            const sv = A.mul(Cm, apparent(sun.enu));
            moonPath(ctx, x, y, 22 * k, b.phase.illum, Math.atan2(-(sv[1] - v[1]), sv[0] - v[0]));
            if (pr) { ctx.beginPath(); ctx.arc(x, y, 22 * k, 0, 2 * Math.PI); ctx.strokeStyle = "#444"; ctx.lineWidth = 2 * k; ctx.stroke(); }
            label("Luna", x, y + 52 * k, `700 ${28 * k | 0}px system-ui, sans-serif`, C.planet);
        } else if (b.mag < 2) {
            ctx.beginPath(); ctx.arc(x, y, 10 * k, 0, 2 * Math.PI); ctx.fillStyle = C.planet; ctx.fill();
            ctx.beginPath(); ctx.arc(x, y, 16 * k, 0, 2 * Math.PI); ctx.strokeStyle = C.planet; ctx.lineWidth = 3 * k; ctx.stroke();
            label(b.name, x + 24 * k, y + 9 * k, `700 ${28 * k | 0}px system-ui, sans-serif`, C.planet, "left");
        }
    });
    NAMEDV.forEach(st => {
        if (st.mag > 1.6 && !["Stella Polare", "Mizar", "Algol", "Mirfak", "Alpheratz", "Navi", "Dubhe", "Merak"].includes(st.name)) return;
        const p = P(st.v); if (!p || p.z < 0.03) return;
        label(st.name, p.x + 14 * k, p.y - 10 * k, `${24 * k | 0}px system-ui, sans-serif`, C.sname, "left");
    });
    Object.values(CINFO).sort((a, b) => a.rank - b.rank).forEach(c => c.labels.forEach(v => {
        const p = P(v); if (!p || p.z < 0.05) return;
        label(c.name.toUpperCase(), p.x, p.y, `italic ${(c.rank === 1 ? 27 : 23) * k | 0}px Georgia, serif`, C.name);
    }));
    ctx.restore();
    // bordo, tacche ogni 10° e punti cardinali (fuori dal cerchio)
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.strokeStyle = C.edge; ctx.lineWidth = 4 * k; ctx.stroke();
    for (let az = 0; az < 360; az += 10) {
        const a = az * RAD, dx = -Math.sin(a), dy = -Math.cos(a), l = az % 45 === 0 ? 26 : 14;
        ctx.beginPath(); ctx.moveTo(cx + dx * R, cy + dy * R); ctx.lineTo(cx + dx * (R + l * k), cy + dy * (R + l * k)); ctx.strokeStyle = C.edge; ctx.lineWidth = 3 * k; ctx.stroke();
    }
    CARD.forEach(([lbl, az]) => {
        const a = az * RAD, dx = -Math.sin(a), dy = -Math.cos(a), rr = R + (lbl.length === 1 ? 62 : 54) * k;
        ctx.font = lbl.length === 1 ? `800 ${48 * k | 0}px system-ui, sans-serif` : `700 ${30 * k | 0}px system-ui, sans-serif`;
        ctx.fillStyle = pr ? "#111" : "#ffcf6b"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(lbl, cx + dx * rr, cy + dy * rr);
    });
    ctx.textBaseline = "alphabetic";
    // scritte per i cerchi di altezza
    ctx.font = `${20 * k | 0}px system-ui, sans-serif`; ctx.fillStyle = pr ? "#8590a8" : "#56658a"; ctx.textAlign = "left";
    [30, 60].forEach(a => { const r = 2 * Math.tan((90 - a) * RAD / 2) * S; ctx.fillText(`${a}°`, cx + 6 * k, cy - r - 6 * k); });
    return { t, place: { ...place } };
}

const pad2 = (n) => String(n).padStart(2, "0");
// sulla carta, per chi usa la posizione del telefono, il posto è scritto solo al decimo di grado (~10 km): basta per il
// cielo e non dice dove sei di preciso, se la carta viene condivisa
const approxPlace = (p) => `circa ${Math.abs(p.lat).toFixed(1).replace(".", ",")}° ${p.lat >= 0 ? "N" : "S"}, ${Math.abs(p.lon).toFixed(1).replace(".", ",")}° ${p.lon >= 0 ? "E" : "O"}`;
export function chartFileName(t, ext) {
    const d = new Date(t);
    const pl = (place.name || "dove-sei").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-");
    return `cielo-${pl}-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}.${ext}`;
}
// testi per la carta: titolo, data, cosa c'è stasera
export function chartTexts(t) {
    const when = new Date(t).toLocaleString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
    const ph = A.moonPhase(t);
    const sys = A.solarSystem(t, place);
    const moon = sys.find(b => b.kind === "luna");
    const up = sys.filter(b => b.kind === "pianeta" && b.mag < 2 && A.altAz(b.enu)[0] > 0).map(b => `${b.name} (a ${A.directionName(A.altAz(b.enu)[1])})`);
    const moonTxt = `Luna ${ph.illum > 0.97 ? "piena" : ph.illum < 0.03 ? "nuova" : ph.waxing ? "crescente" : "calante"}, illuminata al ${Math.round(ph.illum * 100)}%${A.altAz(moon.enu)[0] > 0 ? `, in cielo a ${A.directionName(A.altAz(moon.enu)[1])}` : ", sotto l'orizzonte"}.`;
    const ev = skyEvents(t).filter(e => e.kind === "sciame" && e.important).map(e => e.text.replace(/<[^>]+>/g, ""));
    return {
        title: place.name ? `Il cielo sopra ${place.name}` : "Il cielo sopra di te",
        sub: `${when.charAt(0).toUpperCase() + when.slice(1)} · ${place.name ? `${place.name} (${coordText(place)})` : approxPlace(place)}`,
        how: "Come si usa: tieni la carta sopra la testa con la N verso nord. Il centro è il punto sopra di te, il bordo è l'orizzonte. Per guardare verso sud, girala in modo da avere la S in basso, davanti a te: E e O sono invertiti rispetto a una cartina perché guardi in su.",
        sky: [moonTxt, up.length ? `Pianeti in cielo: ${up.join(", ")}.` : "Nessun pianeta luminoso in cielo a quest'ora."].concat(ev),
        credits: "Stelle: catalogo Hipparcos (ESA) tramite d3-celestial di O. Frohn (BSD-3); figure e confini delle costellazioni: IAU; posizioni di Sole, Luna e pianeti calcolate dall'app. Fonti complete in GranCanzoniere, menu Crediti e fonti.",
    };
}
function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
// format "pdf" (A4 da stampare) o "png"
export async function downloadSkyChart({ t = Date.now(), style = "print", format = "pdf" } = {}) {
    const cv = document.createElement("canvas");
    drawSkyChart(cv, { t, style, size: format === "pdf" ? 2000 : 1600 });
    const tx = chartTexts(t);
    if (format === "pdf") {
        if (!window.jspdf || !window.jspdf.jsPDF) throw new Error("manca la libreria per i PDF (serve internet la prima volta)");
        const doc = new window.jspdf.jsPDF({ format: "a4", orientation: "portrait", unit: "mm" });
        const dark = style !== "print";
        if (dark) { doc.setFillColor(7, 11, 24); doc.rect(0, 0, 210, 297, "F"); doc.setTextColor(235, 240, 250); } else doc.setTextColor(20, 24, 40);
        doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.text(tx.title, 105, 16, { align: "center" });
        doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.text(tx.sub, 105, 23, { align: "center" });
        doc.addImage(cv.toDataURL(dark ? "image/jpeg" : "image/png", 0.92), dark ? "JPEG" : "PNG", 17, 28, 176, 176);
        let y = 212;
        doc.setFontSize(10);
        const para = (txt, bold) => { doc.setFont("helvetica", bold ? "bold" : "normal"); const lines = doc.splitTextToSize(txt, 180); doc.text(lines, 15, y); y += lines.length * 4.6 + 1.8; };
        para(tx.how);
        para("In cielo a quell'ora", true); y -= 1;
        tx.sky.forEach(s => para(s));
        doc.setFontSize(8); doc.setTextColor(dark ? 150 : 110, dark ? 160 : 115, dark ? 185 : 130);
        const cr = doc.splitTextToSize(tx.credits, 180); doc.text(cr, 15, 287 - cr.length * 3.4);
        doc.save(chartFileName(t, "pdf"));
        return;
    }
    // immagine: carta con titolo sopra
    const out = document.createElement("canvas"), W = cv.width, H = W + 260;
    out.width = W; out.height = H;
    const c = out.getContext("2d"), dark = style !== "print";
    c.fillStyle = dark ? "#070b18" : "#ffffff"; c.fillRect(0, 0, W, H);
    c.fillStyle = dark ? "#eef2fb" : "#141828"; c.textAlign = "center";
    c.font = `800 ${W * 0.04 | 0}px system-ui, sans-serif`; c.fillText(tx.title, W / 2, W * 0.065);
    c.font = `${W * 0.022 | 0}px system-ui, sans-serif`; c.fillText(tx.sub, W / 2, W * 0.105);
    c.drawImage(cv, 0, 150);
    c.font = `${W * 0.016 | 0}px system-ui, sans-serif`; c.fillStyle = dark ? "#8f9bb8" : "#5b6378";
    c.fillText("Stelle: Hipparcos (ESA) via d3-celestial · costellazioni IAU · GranCanzoniere", W / 2, H - 30);
    await new Promise((res) => out.toBlob((b) => { saveBlob(b, chartFileName(t, "png")); res(); }, "image/png"));
}

// --- STASERA IN CIELO (pagina iniziale) ---------------------------------------------------------------
// Costellazioni facili da trovare a occhio nudo, con come riconoscerle
const EASY = {
    Ori: "Tre stelle in fila (la Cintura) in mezzo a un grande rettangolo: in alto a sinistra la rossa Betelgeuse, in basso a destra la bianca Rigel.",
    Tau: "Una V di stelle con la rossa Aldebaran, e poco più in alto il mucchietto delle Pleiadi. Si trova seguendo la Cintura di Orione verso destra in alto.",
    Gem: "Due stelle luminose e vicine, Castore e Polluce, come due teste: da lì scendono due file di stelle, i corpi dei gemelli.",
    Aur: "Un pentagono di stelle con Capella, gialla e luminosissima: d'inverno è quasi sopra la testa.",
    CMa: "Sirio, la stella più luminosa di tutto il cielo: la trovi seguendo la Cintura di Orione verso sinistra in basso.",
    Leo: "Un punto interrogativo rovesciato (la falce, la testa del leone) che finisce in Regolo, e dietro un triangolo di stelle (la coda).",
    Boo: "Un aquilone che parte da Arturo, la stella arancione più luminosa del cielo di primavera: ci arrivi seguendo la curva del manico del Grande Carro.",
    Vir: "Spica, bianco-azzurra: continua la curva del manico del Grande Carro, passa da Arturo e prosegui fino a lei.",
    CrB: "Un semicerchio di sette stelline, come una piccola corona, accanto a Boote.",
    Lyr: "Vega, bianco-azzurra e luminosissima, con accanto un piccolo parallelogramma di stelle. È un vertice del Triangolo estivo.",
    Cyg: "Una grande croce lungo la Via Lattea, con Deneb in cima: per questo la chiamano anche Croce del Nord.",
    Aql: "Altair, luminosa, con due stelline ai lati quasi in fila. È il vertice basso del Triangolo estivo (con Vega e Deneb).",
    Sco: "Bassa a Sud d'estate: una lunga S di stelle con la rossa Antares nel cuore e la coda a uncino.",
    Sgr: "La Teiera: otto stelle a forma di teiera, basse a Sud d'estate, dove la Via Lattea è più luminosa.",
    Peg: "Il Grande Quadrato: quattro stelle che fanno un quadrato enorme, alto in cielo d'autunno.",
    And: "Una fila di stelle che parte da un angolo del Quadrato di Pegaso; accanto, col cielo buio, la macchiolina della Galassia di Andromeda.",
    Per: "Un arco di stelle tra Cassiopea e le Pleiadi; d'agosto da qui sembrano arrivare le stelle cadenti (le Perseidi).",
    Cas: "Cinque stelle a forma di W (o di M), dall'altra parte della Stella Polare rispetto al Grande Carro.",
    UMa: "Il Grande Carro: sette stelle a forma di pentolino col manico. Le due in fondo al pentolino puntano verso la Stella Polare.",
};
const CIRCUMPOLAR = new Set(["UMa", "Cas"]);
const hhmm = (ms) => new Date(ms).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
// primo istante in [t0, t1] in cui f passa per il valore v (dir: -1 in discesa, +1 in salita, 0 qualsiasi)
function crossing(f, t0, t1, v, dir = 0, step = 10 * 60000) {
    let ta = t0, fa = f(t0) - v;
    for (let tb = t0 + step; tb <= t1 + 1; tb += step) {
        const fb = f(tb) - v;
        if ((fa < 0) !== (fb < 0) && (!dir || (dir > 0 ? fb > fa : fb < fa))) {
            let lo = ta, hi = tb, flo = fa;
            for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2, fm = f(m) - v; if ((fm < 0) === (flo < 0)) { lo = m; flo = fm; } else hi = m; }
            return (lo + hi) / 2;
        }
        ta = tb; fa = fb;
    }
    return null;
}
export function tonightInfo(now = Date.now()) {
    const d = new Date(now);
    if (d.getHours() < 5) d.setDate(d.getDate() - 1);   // fino alle 5 di mattina è ancora "stanotte"
    const at = (dd, h, m = 0) => { const x = new Date(d); x.setDate(x.getDate() + dd); x.setHours(h, m, 0, 0); return x.getTime(); };
    const noon = at(0, 12), end = at(1, 1), morning = at(1, 10);
    const sunAlt = (t) => A.sunAltitude(t, place);
    const sunset = crossing(sunAlt, noon, noon + 12 * 3600000, -0.833, -1);
    const dark = crossing(sunAlt, noon, noon + 14 * 3600000, -12, -1);
    const sunrise = crossing(sunAlt, noon + 12 * 3600000, morning, -0.833, 1);
    const bodyAlt = (name) => (t) => { const b = A.solarSystem(t, place).find(x => x.name === name); return A.altAz(apparent(b.enu))[0]; };
    // Luna
    const moonAlt = bodyAlt("Luna"), m0 = sunset || at(0, 18), m1 = sunrise || at(1, 7);
    const upAt0 = moonAlt(m0) > 0, upAt1 = moonAlt(m1) > 0;
    const rise = crossing(moonAlt, m0, m1, 0, 1), set = crossing(moonAlt, m0, m1, 0, -1);
    const ph = A.moonPhase(at(0, 21));
    let moonWhen;
    if (upAt0 && upAt1 && !set) moonWhen = "in cielo tutta la notte";
    else if (upAt0 && set) moonWhen = `in cielo già al tramonto, tramonta alle ${hhmm(set)}`;
    else if (rise && set && set > rise) moonWhen = `sorge alle ${hhmm(rise)}, tramonta alle ${hhmm(set)}`;
    else if (rise) moonWhen = `sorge alle ${hhmm(rise)}`;
    else moonWhen = "stanotte non si vede";
    const moonName = ph.illum > 0.97 ? "Luna piena" : ph.illum < 0.03 ? "Luna nuova" : ph.waxing ? "Luna crescente" : "Luna calante";
    // pianeti
    const planets = [];
    for (const name of A.PLANETS) {
        const f = bodyAlt(name), w0 = name === "Venere" || name === "Mercurio" ? (sunset || at(0, 17)) + 20 * 60000 : (dark || at(0, 19)), w1 = end;
        let first = null, last = null;
        for (let t = w0; t <= w1; t += 10 * 60000) if (f(t) > 8) { if (first === null) first = t; last = t; }
        if (first === null) continue;
        const mag = A.planetMag(name, first);
        if (name === "Mercurio" && mag > 1) continue;
        const b = A.solarSystem(first, place).find(x => x.name === name);
        const dir = A.directionName(A.altAz(b.enu)[1]);
        const when = first <= w0 + 10 * 60000 && last >= w1 - 10 * 60000 ? "tutta la sera" : first <= w0 + 10 * 60000 ? `fino alle ${hhmm(last)}` : last >= w1 - 10 * 60000 ? `dalle ${hhmm(first)}` : `dalle ${hhmm(first)} alle ${hhmm(last)}`;
        planets.push({ name, mag, when, dir });
    }
    planets.sort((a, b) => a.mag - b.mag);
    // costellazione da cercare (alle 21)
    const t21 = at(0, 21), Hm = A.j2000ToHorizon(t21, place);
    const cands = Object.keys(EASY).filter(id => CINFO[id]).map(id => ({ id, alt: A.altAz(A.mul(Hm, CINFO[id].labels[0]))[0] })).filter(c => c.alt > 25);
    const seasonal = cands.filter(c => !CIRCUMPOLAR.has(c.id)).sort((a, b) => b.alt - a.alt);
    const pool = (seasonal.length ? seasonal : cands.sort((a, b) => b.alt - a.alt)).slice(0, 3);
    const dayN = Math.floor(at(0, 12) / 86400000);
    const pick = pool.length ? pool[dayN % pool.length] : null;
    return { sunset, dark, sunrise, moon: { name: moonName, illum: ph.illum, waxing: ph.waxing, when: moonWhen }, planets,
        find: pick ? { id: pick.id, name: CINFO[pick.id].name, hint: EASY[pick.id], t: t21 } : null, t21, events: skyEvents(t21) };
}

// --- EVENTI DEL CIELO ---------------------------------------------------------------------------------
// Sciami di stelle cadenti (date IMO, ogni anno quasi uguali): [nome, inizio mese/giorno, picco, fine, quante all'ora
// al massimo (ZHR, cielo perfetto), da dove sembrano partire, quando guardare]
const SHOWERS = [
    ["Quadrantidi", [12, 28], [1, 3], [1, 12], 80, "Boote", "meglio dopo mezzanotte e prima dell'alba"],
    ["Liridi", [4, 14], [4, 22], [4, 30], 18, "Lira", "meglio dopo mezzanotte"],
    ["Eta Aquaridi", [4, 19], [5, 6], [5, 28], 50, "Acquario", "poco prima dell'alba, basse a Est: da noi se ne vedono poche"],
    ["Delta Aquaridi", [7, 12], [7, 30], [8, 23], 25, "Acquario", "dopo mezzanotte, basse a Sud"],
    ["Perseidi", [7, 17], [8, 12], [8, 24], 100, "Perseo", "già dalle 22, ma le più numerose dopo mezzanotte"],
    ["Draconidi", [10, 6], [10, 8], [10, 10], 10, "Dragone", "di sera, appena è buio"],
    ["Orionidi", [10, 2], [10, 21], [11, 7], 20, "Orione", "dopo mezzanotte"],
    ["Leonidi", [11, 6], [11, 17], [11, 30], 15, "Leone", "dopo mezzanotte"],
    ["Geminidi", [12, 4], [12, 14], [12, 20], 150, "Gemelli", "tutta la notte, dalle 21 in poi"],
    ["Ursidi", [12, 17], [12, 22], [12, 26], 10, "Orsa Minore", "tutta la notte, verso Nord"],
];
const dayMs = 86400000;
const fmtDay = (ms) => new Date(ms).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
const fmtDayShort = (ms) => new Date(ms).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
const inDays = (ms, now) => { const a = new Date(now); a.setHours(12, 0, 0, 0); const b = new Date(ms); b.setHours(12, 0, 0, 0); return Math.round((b - a) / dayMs); };
const whenDays = (n) => n === 0 ? "stanotte" : n === 1 ? "domani" : n === -1 ? "ieri" : n > 0 ? `tra ${n} giorni` : `${-n} giorni fa`;
export function skyEvents(now = Date.now()) {
    const ev = [];
    const y = new Date(now).getFullYear();
    const at = (yy, [m, d], h = 0) => new Date(yy, m - 1, d, h).getTime();
    // stelle cadenti
    for (const [name, a, p, b, zhr, rad, tip] of SHOWERS) {
        for (const yy of [y - 1, y, y + 1]) {
            const start = at(a[0] > b[0] ? yy - 1 : yy, a), end = at(yy, b, 23), peak = at(yy, p, 23);
            const dPeak = inDays(peak, now);
            if (now >= start && now <= end) {
                const moon = A.moonPhase(peak).illum;
                const near = Math.abs(dPeak) <= 3;
                const moonTxt = moon > 0.5 ? ` Quest'anno al picco c'è la Luna al ${Math.round(moon * 100)}%: con la sua luce se ne vedono meno.` : moon < 0.25 ? " Al picco la Luna non disturba: buona occasione." : "";
                ev.push({ kind: "sciame", important: near, short: name, icon: "bi-stars",
                    text: near ? `<b>Stelle cadenti: le ${name}</b>, picco ${dPeak === 0 ? "stanotte" : `${whenDays(dPeak)} (notte del ${fmtDayShort(peak)})`}. Fino a circa ${zhr} all'ora con cielo buio e pulito; ${tip}. Guarda un po' dappertutto: le scie sembrano partire da ${rad}.${moonTxt}`
                        : `<b>Sono attive le ${name}</b>, ma ${dPeak > 0 ? `il picco è ${whenDays(dPeak)} (${fmtDayShort(peak)})` : "il picco è passato"}: per ora poche.` });
            } else if (start > now && inDays(start, now) <= 10) {
                ev.push({ kind: "sciame", important: false, icon: "bi-stars", text: `<b>${name}</b>: stelle cadenti dal ${fmtDayShort(start)}, picco il ${fmtDayShort(peak)}.` });
            }
        }
    }
    // Luna piena e nuova
    const full = A.nextMoonPhase(now - 12 * 3600000, 180), nw = A.nextMoonPhase(now - 12 * 3600000, 0);
    const phaseTxt = (t, name, extra) => { const n = inDays(t, now); return `<b>${name}</b> ${n <= 0 ? "stanotte" : n === 1 ? "domani" : `${fmtDay(t)}`}${extra}`; };
    const phases = [];
    if (full) phases.push({ t: full, icon: "bi-moon-fill", text: phaseTxt(full, "Luna piena", ": la notte è chiara, si vedono solo le stelle più luminose.") });
    if (nw) phases.push({ t: nw, icon: "bi-moon", text: phaseTxt(nw, "Luna nuova", ": le notti intorno sono le più buie, le migliori per la Via Lattea.") });
    phases.sort((a, b) => a.t - b.t).forEach(x => ev.push({ kind: "luna", important: inDays(x.t, now) <= 0, icon: x.icon, text: x.text }));
    const whenDate = (t) => { const n = inDays(t, now); return n === 0 ? "oggi" : n > 0 ? `il ${fmtDayShort(t)}` : `(è stato il ${fmtDayShort(t)})`; };
    // pianeti nel periodo migliore
    for (const name of ["Marte", "Giove", "Saturno"]) {
        let best = null;
        for (let d = -20; d <= 60; d++) { const e = A.planetElongation(name, now + d * dayMs).elong; if (!best || e > best.e) best = { d, e }; }
        if (best && best.e > 170 && best.d > -20 && best.d < 60) {
            const t = now + best.d * dayMs, n = inDays(t, now);
            ev.push({ kind: "pianeta", important: Math.abs(n) <= 7, icon: "bi-globe2",
                text: `<b>${name} all'opposizione</b> ${whenDate(t)}: è il periodo migliore, è in cielo tutta la notte ed è più luminoso del solito.` });
        }
    }
    for (const [name, min] of [["Venere", 40], ["Mercurio", 17]]) {
        let best = null, prev = null, rising = null;
        for (let d = -15; d <= 40; d++) {
            const e = A.planetElongation(name, now + d * dayMs);
            if (prev && e.elong < prev.elong && rising && prev.elong >= min) { best = { d: d - 1, ...prev }; break; }
            rising = prev ? e.elong > prev.elong : null; prev = e;
        }
        if (best && best.d > -15) {
            const t = now + best.d * dayMs, n = inDays(t, now);
            ev.push({ kind: "pianeta", important: false, icon: "bi-globe2",
                text: `<b>${name} alla massima distanza dal Sole</b> ${whenDate(t)}: il periodo migliore per ${name === "Venere" ? "vederla" : "vederlo"}, ${best.evening ? "di sera a Ovest dopo il tramonto" : "di mattina a Est prima dell'alba"}.` });
        }
    }
    // Luna vicina a un pianeta stasera
    const sys = A.solarSystem(now, place), moon = sys.find(b => b.kind === "luna");
    sys.filter(b => b.kind === "pianeta" && b.mag < 1.5).forEach(b => {
        const sep = A.separation(moon.enu, b.enu);
        if (sep < 6 && A.altAz(moon.enu)[0] > 5 && A.altAz(b.enu)[0] > 5) ev.push({ kind: "vicini", important: true, short: `Luna e ${b.name}`, icon: "bi-moon-stars",
            text: `<b>Stasera la Luna è vicina a ${b.name}</b> (${Math.round(sep)}°): ${b.name} è il puntino luminoso accanto, ${A.directionName(A.altAz(b.enu)[1])}.` });
    });
    return ev;
}
// piccola Luna con la fase (lato illuminato a destra quando cresce)
function moonIcon(illum, waxing, r = 9) {
    const rx = (r * Math.abs(1 - 2 * illum)).toFixed(1);
    return `<svg class="tonight-moon" width="${2 * r + 2}" height="${2 * r + 2}" viewBox="${-r - 1} ${-r - 1} ${2 * r + 2} ${2 * r + 2}" aria-hidden="true"><g transform="rotate(${waxing ? 0 : 180})">`
        + `<circle r="${r}" fill="#3a4157"/><path fill="#f4f1e6" d="M0 ${-r}A${r} ${r} 0 0 1 0 ${r}A${rx} ${r} 0 0 ${illum < 0.5 ? 0 : 1} 0 ${-r}Z"/></g></svg>`;
}
let tonightOpen = false, tonightTimer = 0;
export function renderTonight() {
    const box = document.getElementById("tonightSky");
    if (!box) return;
    let info;
    try { info = tonightInfo(); } catch (e) { console.warn("Stasera in cielo non calcolato:", e); box.hidden = true; return; }
    box.hidden = false;
    const pl = info.planets.slice(0, 3).map(p => p.name).join(", ");
    const alert = info.events.find(e => e.important && e.short);   // avviso già sul tasto chiuso (stelle cadenti, Luna vicina a un pianeta)
    const toggle = `<button type="button" class="recent-toggle tonight-toggle${tonightOpen ? " open" : ""}" data-tonight="toggle" aria-expanded="${tonightOpen}">
        ${moonIcon(info.moon.illum, info.moon.waxing, 8)}<span>Stasera in cielo</span>
        ${alert ? `<span class="tonight-alert"><i class="bi ${alert.icon}"></i> ${esc(alert.short)}</span>` : `<span class="recent-count">${Math.round(info.moon.illum * 100)}%${pl ? " · " + esc(pl) : ""}</span>`}
        <i class="bi bi-chevron-down recent-chev"></i></button>`;
    if (!tonightOpen) { box.innerHTML = toggle; return; }
    const sun = [info.sunset && `tramonto ${hhmm(info.sunset)}`, info.dark && `buio dalle ${hhmm(info.dark)}`, info.sunrise && `alba ${hhmm(info.sunrise)}`].filter(Boolean).join(" · ");
    box.innerHTML = `${toggle}
        <div class="tonight-body">
            <div class="tonight-where">${esc(place.name ? `Cielo di ${place.name}` : "Cielo di dove sei")}${sun ? ` · ${sun}` : ""}</div>
            <button type="button" class="tonight-fact" data-tonight="fact"><i class="bi bi-lightbulb"></i><span class="tonight-fact-t"><span>Oggi scopri</span><b>${esc(factOfDay().fact.title)}</b></span><i class="bi bi-chevron-right"></i></button>
            <div class="tonight-row">${moonIcon(info.moon.illum, info.moon.waxing, 12)}<div><b>${info.moon.name}</b>, illuminata al ${Math.round(info.moon.illum * 100)}%<div class="small">${info.moon.when}</div></div></div>
            <div class="tonight-row"><i class="bi bi-globe2"></i><div><b>Pianeti</b>${info.planets.length
                ? info.planets.map(p => `<div class="small"><b>${p.name}</b> · ${p.when}, a ${p.dir}</div>`).join("")
                : `<div class="small">stasera nessun pianeta luminoso</div>`}</div></div>
            ${info.find ? `<div class="tonight-row"><i class="bi bi-stars"></i><div><b>Da cercare: ${esc(info.find.name)}</b><div class="small">${esc(info.find.hint)}</div></div></div>` : ""}
            ${info.events.length ? `<div class="tonight-events"><div class="tonight-ev-title">Eventi del cielo</div>${info.events.map(e => `<div class="tonight-ev${e.important ? " important" : ""}"><i class="bi ${e.icon}"></i><div>${e.text}</div></div>`).join("")}</div>` : ""}
            <div class="d-flex flex-wrap gap-2 mt-2">
                ${info.find ? `<button type="button" class="btn btn-sm btn-outline-light" data-tonight="find"><i class="bi bi-crosshair me-1"></i>Mostrala nella mappa</button>` : ""}
                <button type="button" class="btn btn-sm btn-outline-light" data-tonight="map"><i class="bi bi-stars me-1"></i>Mappa del cielo</button>
                <button type="button" class="btn btn-sm btn-outline-light" data-tonight="chart"><i class="bi bi-file-earmark-pdf me-1"></i>Carta di stasera</button>
                <button type="button" class="btn btn-sm btn-outline-light" data-tonight="universo"><i class="bi bi-rocket-takeoff me-1"></i>L'universo e le veglie</button>
            </div>
        </div>`;
}
export function startTonightCard() {
    const box = document.getElementById("tonightSky");
    if (!box || box.dataset.ready) return;
    box.dataset.ready = "1";
    box.addEventListener("click", (e) => {
        const b = e.target.closest("[data-tonight]"); if (!b) return;
        const a = b.dataset.tonight;
        if (a === "toggle") { tonightOpen = !tonightOpen; renderTonight(); }
        else if (a === "map") openSkyMap();
        else if (a === "chart") downloadSkyChart({ t: tonightInfo().t21 }).then(() => notify("Carta del cielo di stasera alle 21 scaricata.", "success")).catch(err => notify("Non riesco a fare la carta: " + err.message, "danger"));
        else if (a === "universo" || a === "fact") { if (window.openUniverse) window.openUniverse(a === "fact" ? { tab: "oggi" } : {}); }
        else if (a === "find") { const i = tonightInfo(); if (i.find) openSkyMap({ t: i.find.t, target: { kind: "costellazione", id: i.find.id } }); }
    });
    renderTonight();
    clearInterval(tonightTimer);
    tonightTimer = setInterval(renderTonight, 10 * 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) renderTonight(); });
}

// per le prove
export const _test = { cameraAltAz, constOfVec, tonightInfo, skyEvents, distText, get map() { return map; }, get place() { return place; } };
