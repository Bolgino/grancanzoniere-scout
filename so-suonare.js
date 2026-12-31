// --- LE CANZONI CHE SO SUONARE ----------------------------------------------------------------------------
// Scegli gli accordi che sai fare e l'app trova le canzoni che puoi già suonare: così come sono, col capotasto
// (stessa tonalità, accordi più facili) o cambiando tono (si canta un po' più alto o più basso).
// Un accordo è "radice + tipo" (Lam7 = La + m7). Con "accordi simili" basta l'accordo base: La al posto di La7,
// Lam al posto di Lam7, Do al posto di Do/Si o Domaj7.
// Qui solo i conti; la finestra è in script.js (window.openPlayable).

import { chordInfo } from "./chords.js";
import { extractChords } from "./music-utils.js";

export const PC_NAME = ["Do", "Do#", "Re", "Mib", "Mi", "Fa", "Fa#", "Sol", "Lab", "La", "Sib", "Si"];
const FAM_LABEL = { "": "", m: "m", "7": "7", m7: "m7", maj7: "maj7", mmaj7: "m(maj7)", sus4: "sus4", sus2: "sus2", "7sus4": "7sus4", dim: "dim", aug: "aug", "5": "5" };
const SIMPLE = { "7": "", maj7: "", sus4: "", sus2: "", "7sus4": "", "5": "", m7: "m", mmaj7: "m" };
// i primi accordi che si imparano
export const BEGINNER = ["0:", "2:", "4:", "7:", "9:", "2:m", "4:m", "9:m"];

// "9:m7" = La minore settima. null se non è un accordo (annotazioni come [Rit.] o [x2])
export function chordKey(name) {
    const info = chordInfo(name);
    if (!info) return null;
    const s = new Set(info.ints.map(i => ((i % 12) + 12) % 12));
    const h = (i) => s.has(i);
    let fam;
    if (h(3) && h(6) && !h(7)) fam = "dim";
    else if (h(4) && h(8) && !h(7)) fam = "aug";
    else if (h(3)) fam = h(10) ? "m7" : h(11) ? "mmaj7" : "m";
    else if (h(4)) fam = h(10) ? "7" : h(11) ? "maj7" : "";
    else if (h(5)) fam = h(10) ? "7sus4" : "sus4";
    else if (h(2)) fam = "sus2";
    else fam = "5";
    return `${info.root}:${fam}`;
}
export const simplify = (k) => { const [r, f] = k.split(":"); return `${r}:${SIMPLE[f] ?? f}`; };
export const shiftKey = (k, s) => { const [r, f] = k.split(":"); return `${(((+r + s) % 12) + 12) % 12}:${f}`; };
export const keyName = (k) => { const [r, f] = k.split(":"); return PC_NAME[+r] + (FAM_LABEL[f] ?? f); };

// accordi di una canzone (come si vede di solito: col tono salvato)
export function songKeys(s) {
    const keys = new Set();
    for (const c of extractChords(s.lyrics || "")) {
        const k = chordKey(c);
        if (k) keys.add(shiftKey(k, s.savedTranspose || 0));
    }
    return keys;
}

// Accordi del canzoniere dal più usato (in quante canzoni compare)
export function chordsInSongbook(songs) {
    const n = new Map();
    songs.forEach(s => songKeys(s).forEach(k => n.set(k, (n.get(k) || 0) + 1)));
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
}

// known: chiavi degli accordi che sai; opts: { similar, capo, tone }
// Per ogni canzone la soluzione più comoda: così com'è, col capotasto più basso, col cambio di tono più piccolo.
export function analyze(songs, known, opts = {}) {
    const { similar = true, capo = true, tone = true } = opts;
    const norm = (k) => similar ? simplify(k) : k;
    const K = new Set([...known].map(norm));
    const res = { now: [], capo: [], tone: [], almost: [], learn: [] };
    const learn = new Map();
    for (const s of songs) {
        const ref = [...songKeys(s)].map(norm);
        if (!ref.length) continue;
        const uniq = [...new Set(ref)];
        const missing = (sh) => uniq.map(k => shiftKey(k, sh)).filter(k => !K.has(k));
        const m0 = missing(0);
        if (!m0.length) { res.now.push({ s, shapes: uniq }); continue; }
        let done = false;
        if (capo) for (let c = 1; c <= 7 && !done; c++) {
            if (!missing(-c).length) { res.capo.push({ s, capo: c, shapes: [...new Set(uniq.map(k => shiftKey(k, -c)))] }); done = true; }
        }
        if (!done && tone) {
            for (const t of [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5, 6]) {
                if (!missing(t).length) { res.tone.push({ s, tone: t, shapes: [...new Set(uniq.map(k => shiftKey(k, t)))] }); done = true; break; }
            }
        }
        if (!done && m0.length === 1) {
            res.almost.push({ s, missing: m0[0], shapes: uniq });
            learn.set(m0[0], (learn.get(m0[0]) || 0) + 1);
        }
    }
    res.learn = [...learn.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => ({ key: k, n }));
    const byTitle = (a, b) => (a.s.title || "").localeCompare(b.s.title || "", "it");
    res.now.sort(byTitle); res.capo.sort((a, b) => a.capo - b.capo || byTitle(a, b)); res.tone.sort((a, b) => Math.abs(a.tone) - Math.abs(b.tone) || byTitle(a, b)); res.almost.sort(byTitle);
    return res;
}
