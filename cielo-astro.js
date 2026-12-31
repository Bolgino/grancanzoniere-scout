// --- CONTI DEL CIELO (senza pagina: si possono provare anche fuori dal browser) ----------------------------
// Posizioni di stelle, Sole, Luna e pianeti viste da un luogo a un'ora, e in che costellazione cade un punto.
// Precisione: stelle e confini ~1', Sole ~1', pianeti qualche ' (elementi orbitali JPL), Luna ~0,3°.

export const FELTRE = { name: "Feltre", lat: 46.0186, lon: 11.9077 };

const RAD = Math.PI / 180, DEG = 180 / Math.PI;
const J2000 = 2451545.0, B1875 = 2405889.258550475;
const wrap360 = (x) => ((x % 360) + 360) % 360;

export const julian = (ms) => ms / 86400000 + 2440587.5;

// Tempo siderale locale in gradi
export function localSiderealDeg(ms, lonDeg) {
    const d = julian(ms) - J2000, T = d / 36525;
    const gmst = 280.46061837 + 360.98564736629 * d + 0.000387933 * T * T - T * T * T / 38710000;
    return wrap360(gmst + lonDeg);
}

// --- vettori e matrici 3x3 (righe)
export const vec = (raDeg, decDeg) => {
    const a = raDeg * RAD, d = decDeg * RAD, c = Math.cos(d);
    return [c * Math.cos(a), c * Math.sin(a), Math.sin(d)];
};
export const radec = (v) => {
    const r = Math.hypot(v[0], v[1], v[2]);
    return [wrap360(Math.atan2(v[1], v[0]) * DEG), Math.asin(Math.max(-1, Math.min(1, v[2] / r))) * DEG];
};
export const mul = (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
export const mmul = (a, b) => {
    const r = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
};
export const transpose = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

// Precessione IAU 1976 (Lieske) da J2000 a un'altra data (giorno giuliano)
export function precessionFromJ2000(jd) {
    const T = (jd - J2000) / 36525, s = RAD / 3600;
    const zeta = (2306.2181 * T + 0.30188 * T * T + 0.017998 * T * T * T) * s;
    const z = (2306.2181 * T + 1.09468 * T * T + 0.018203 * T * T * T) * s;
    const th = (2004.3109 * T - 0.42665 * T * T - 0.041833 * T * T * T) * s;
    const cz = Math.cos(zeta), sz = Math.sin(zeta), cZ = Math.cos(z), sZ = Math.sin(z), ct = Math.cos(th), st = Math.sin(th);
    return [
        cZ * ct * cz - sZ * sz, -cZ * ct * sz - sZ * cz, -cZ * st,
        sZ * ct * cz + cZ * sz, -sZ * ct * sz + cZ * cz, -sZ * st,
        st * cz, -st * sz, ct,
    ];
}

// Matrice da equatoriale della data a orizzontale (Est, Nord, Su) per un luogo e un'ora
export function horizonMatrix(ms, place) {
    const L = localSiderealDeg(ms, place.lon) * RAD, p = place.lat * RAD;
    const cl = Math.cos(L), sl = Math.sin(L), cp = Math.cos(p), sp = Math.sin(p);
    // x' = cosδ cosH, y' = -cosδ sinH, z' = sinδ   (H = tempo siderale - ascensione retta)
    const R = [cl, sl, 0, -sl, cl, 0, 0, 0, 1];
    const A = [0, 1, 0, -sp, 0, cp, cp, 0, sp];   // Est = y', Nord = z' cosφ - x' sinφ, Su = z' sinφ + x' cosφ
    return mmul(A, R);
}

// Da J2000 a orizzontale (precessione compresa)
export function j2000ToHorizon(ms, place) {
    return mmul(horizonMatrix(ms, place), precessionFromJ2000(julian(ms)));
}

export const altAz = (enu) => {   // [altezza, azimut da nord verso est] in gradi
    const [e, n, u] = enu, r = Math.hypot(e, n, u);
    return [Math.asin(Math.max(-1, Math.min(1, u / r))) * DEG, wrap360(Math.atan2(e, n) * DEG)];
};
export const enuFromAltAz = (alt, az) => {
    const a = alt * RAD, z = az * RAD, c = Math.cos(a);
    return [c * Math.sin(z), c * Math.cos(z), Math.sin(a)];
};

// Rifrazione atmosferica (Bennett), in gradi da aggiungere all'altezza vera
export const refraction = (alt) => alt < -1.5 ? 0 : 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * RAD) / 60;

// --- In che costellazione cade un punto (Roman 1987: confini dell'equinozio 1875)
const P1875 = precessionFromJ2000(B1875);
export function constellationAt(raJ2000, decJ2000, ROMAN) {
    const [ra, dec] = radec(mul(P1875, vec(raJ2000, decJ2000)));
    const h = ra / 15;
    for (const [lo, hi, dlo, id] of ROMAN) if (dec >= dlo && h >= lo && h < hi) return id;
    return "Oct";
}

// --- Sole, Luna e pianeti ------------------------------------------------------------------------------
const OBL = 23.43928 * RAD;
const ECL2EQ = [1, 0, 0, 0, Math.cos(OBL), -Math.sin(OBL), 0, Math.sin(OBL), Math.cos(OBL)];

// Elementi orbitali JPL (Standish), validi 1800-2050: a, e, I, L, longitudine del perielio, del nodo + variazioni per secolo
const ELEM = {
    Mercurio: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593, 0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    Venere:   [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255, 0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
    Terra:    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0, 0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
    Marte:    [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891, 0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    Giove:    [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909, -0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    Saturno:  [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448, -0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
};
function helio(name, T) {
    const k = ELEM[name];
    const a = k[0] + k[6] * T, e = k[1] + k[7] * T, I = (k[2] + k[8] * T) * RAD, L = k[3] + k[9] * T,
        wb = k[4] + k[10] * T, Om = (k[5] + k[11] * T) * RAD;
    const w = (wb * RAD) - Om;
    let M = wrap360(L - wb); if (M > 180) M -= 360; M *= RAD;
    let E = M + e * Math.sin(M);
    for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
    const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(Om), sO = Math.sin(Om), cI = Math.cos(I), sI = Math.sin(I);
    return [
        (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
        (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
        (sw * sI) * xp + (cw * sI) * yp,
    ];
}
export const PLANETS = ["Mercurio", "Venere", "Marte", "Giove", "Saturno"];

// Posizione J2000 (vettore equatoriale, in UA dalla Terra) di un pianeta
export function planetVec(name, ms) {
    const T = (julian(ms) - J2000) / 36525;
    const p = helio(name, T), E = helio("Terra", T);
    const g = [p[0] - E[0], p[1] - E[1], p[2] - E[2]];
    return { v: mul(ECL2EQ, g), r: Math.hypot(...p), d: Math.hypot(...g), rE: Math.hypot(...E) };
}
// Magnitudine approssimata (per la grandezza del puntino)
export function planetMag(name, ms) {
    const { r, d, rE } = planetVec(name, ms);
    const cosPh = (r * r + d * d - rE * rE) / (2 * r * d), ph = Math.acos(Math.max(-1, Math.min(1, cosPh))) * DEG;
    const i = ph, base = { Mercurio: -0.42, Venere: -4.40, Marte: -1.52, Giove: -9.40, Saturno: -8.88 }[name];
    const phase = { Mercurio: 0.038 * i - 0.000273 * i * i + 0.000002 * i * i * i, Venere: 0.0009 * i + 0.000239 * i * i - 0.00000065 * i * i * i,
        Marte: 0.016 * i, Giove: 0.005 * i, Saturno: 0.044 * i }[name];
    return base + 5 * Math.log10(r * d) + phase;   // (Saturno senza gli anelli)
}

// Sole: vettore equatoriale J2000 (direzione)
export function sunVec(ms) {
    const T = (julian(ms) - J2000) / 36525;
    const E = helio("Terra", T);
    return mul(ECL2EQ, [-E[0], -E[1], -E[2]]);
}

// Luna (formula breve dell'Astronomical Almanac): direzione equatoriale della DATA, distanza in raggi terrestri
export function moonOfDate(ms) {
    const T = (julian(ms) - J2000) / 36525, s = (x) => Math.sin(x * RAD), c = (x) => Math.cos(x * RAD);
    const lam = 218.32 + 481267.881 * T + 6.29 * s(135.0 + 477198.87 * T) - 1.27 * s(259.3 - 413335.36 * T)
        + 0.66 * s(235.7 + 890534.22 * T) + 0.21 * s(269.9 + 954397.74 * T) - 0.19 * s(357.5 + 35999.05 * T) - 0.11 * s(186.5 + 966404.03 * T);
    const bet = 5.13 * s(93.3 + 483202.02 * T) + 0.28 * s(228.2 + 960400.89 * T) - 0.28 * s(318.3 + 6003.15 * T) - 0.17 * s(217.6 - 407332.21 * T);
    const par = 0.9508 + 0.0518 * c(135.0 + 477198.87 * T) + 0.0095 * c(259.3 - 413335.36 * T) + 0.0078 * c(235.7 + 890534.22 * T) + 0.0028 * c(269.9 + 954397.74 * T);
    const eps = (23.439291 - 0.0130042 * T) * RAD;
    const l = lam * RAD, b = bet * RAD;
    const ecl = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
    const v = [ecl[0], Math.cos(eps) * ecl[1] - Math.sin(eps) * ecl[2], Math.sin(eps) * ecl[1] + Math.cos(eps) * ecl[2]];
    return { v, dist: 1 / Math.sin(par * RAD), lon: wrap360(lam) };
}

// Fase della Luna: 0 = nuova, 0.5 = piena; frazione illuminata
export function moonPhase(ms) {
    const sun = mul(precessionFromJ2000(julian(ms)), sunVec(ms));
    const { v } = moonOfDate(ms);
    const sr = radec(sun), mr = radec(v);
    // elongazione in longitudine (approssimata in ascensione retta + segno): serve solo per il disegno
    const cosE = (sun[0] * v[0] + sun[1] * v[1] + sun[2] * v[2]) / Math.hypot(...sun);
    const elong = Math.acos(Math.max(-1, Math.min(1, cosE)));
    const waxing = wrap360(mr[0] - sr[0]) < 180;
    return { illum: (1 - Math.cos(elong)) / 2, waxing, elong: elong * DEG };
}

// Tutti i corpi del sistema solare visti dal luogo: [{ name, enu, mag, kind }]
export function solarSystem(ms, place) {
    const H = horizonMatrix(ms, place), P = precessionFromJ2000(julian(ms)), HP = mmul(H, P);
    const out = [];
    out.push({ name: "Sole", kind: "sole", enu: mul(HP, sunVec(ms)), mag: -26.7 });
    const m = moonOfDate(ms), g = mul(H, m.v);
    const topo = [g[0] * m.dist, g[1] * m.dist, g[2] * m.dist - 1];   // dal punto della Terra dove sei (parallasse)
    const tr = Math.hypot(...topo);
    out.push({ name: "Luna", kind: "luna", enu: [topo[0] / tr, topo[1] / tr, topo[2] / tr], mag: -12, phase: moonPhase(ms) });
    for (const n of PLANETS) {
        const { v } = planetVec(n, ms), r = Math.hypot(...v);
        out.push({ name: n, kind: "pianeta", enu: mul(HP, [v[0] / r, v[1] / r, v[2] / r]), mag: planetMag(n, ms) });
    }
    return out;
}

// --- fasi della Luna, distanza dei pianeti dal Sole (per gli eventi del cielo) ----------------------------
const EQ2ECL = [1, 0, 0, 0, Math.cos(OBL), Math.sin(OBL), 0, -Math.sin(OBL), Math.cos(OBL)];
const eclLon = (vEqJ2000) => { const e = mul(EQ2ECL, vEqJ2000); return wrap360(Math.atan2(e[1], e[0]) * DEG); };
// longitudine del Sole dell'equinozio della data (gradi)
export const sunLonOfDate = (ms) => wrap360(eclLon(sunVec(ms)) + 1.3969713 * (julian(ms) - J2000) / 36525);
// età della Luna in gradi: 0 = nuova, 90 = primo quarto, 180 = piena, 270 = ultimo quarto
export const moonAge = (ms) => wrap360(moonOfDate(ms).lon - sunLonOfDate(ms));
// prossimo istante (dopo ms) in cui l'età della Luna vale target (0 = nuova, 180 = piena)
export function nextMoonPhase(ms, target) {
    const f = (t) => ((moonAge(t) - target + 540) % 360) - 180;   // da -180 a 180, cresce col tempo
    const step = 6 * 3600000;
    let ta = ms, fa = f(ta);
    for (let tb = ms + step; tb < ms + 32 * 86400000; tb += step) {
        const fb = f(tb);
        if (fa < 0 && fb >= 0 && fb - fa < 90) {
            let lo = ta, hi = tb;
            for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (f(m) < 0) lo = m; else hi = m; }
            return (lo + hi) / 2;
        }
        ta = tb; fa = fb;
    }
    return null;
}
// distanza (gradi) di un pianeta dal Sole vista dalla Terra, e se sta a est del Sole (si vede di sera)
export function planetElongation(name, ms) {
    const { v } = planetVec(name, ms), s = sunVec(ms);
    const c = (v[0] * s[0] + v[1] * s[1] + v[2] * s[2]) / (Math.hypot(...v) * Math.hypot(...s));
    const east = wrap360(eclLon(v) - eclLon(s)) < 180;
    return { elong: Math.acos(Math.max(-1, Math.min(1, c))) * DEG, evening: east };
}
// distanza in gradi fra due direzioni
export const separation = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))))) * DEG;

// Altezza del Sole (gradi), per sapere se è giorno, crepuscolo o notte
export const sunAltitude = (ms, place) => altAz(mul(j2000ToHorizon(ms, place), sunVec(ms)))[0];

// Punti cardinali in italiano
const DIRS = ["Nord", "Nord-Est", "Est", "Sud-Est", "Sud", "Sud-Ovest", "Ovest", "Nord-Ovest"];
export const directionName = (az) => DIRS[Math.round(wrap360(az) / 45) % 8];
