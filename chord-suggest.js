// --- SUGGERIMENTI DEGLI ACCORDI MENTRE SCRIVI -------------------------------------------------------------
// Nelle caselle del testo (editor della canzone, Aggiungi / Proponi canzone, Revisiona proposta): appena scrivi
// "[" compare sotto il cursore una barra con gli accordi già usati nella canzone (prima i più usati). Scrivendo
// le prime lettere la barra si restringe ("[Mi" -> Mi, Mim, Mi7...); se nella canzone non ce n'è nessuno che
// comincia così propone gli accordi più comuni. Un tocco (oppure Invio o Tab sul primo) scrive l'accordo e chiude
// la parentesi. Esc chiude la barra.

import { classifyBracket } from "./song-doctor.js";

const IDS = ["lyricsEditor", "propLyrics", "reviewLyrics"];
const ROOTS = ["Do", "Re", "Mi", "Fa", "Sol", "La", "Si", "Do#", "Re#", "Fa#", "Sol#", "La#", "Reb", "Mib", "Solb", "Lab", "Sib"];
const SUFFIXES = ["", "m", "7", "m7", "maj7", "sus4", "sus2", "4", "9", "6", "dim", "aug"];
const COMMON = ROOTS.flatMap(r => SUFFIXES.map(s => r + s));
const MAX = 10;

let bar = null, state = null;   // state: { ta, start, end, items, active }
const px = (v) => parseFloat(v) || 0;

// accordi della canzone, dal più usato (a parità, nell'ordine in cui compaiono)
function songChords(text, skipAt) {
    const count = new Map();
    const re = /\[([^\]\n]*)\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
        if (m.index === skipAt) continue;
        const c = classifyBracket(m[1]);
        const parts = c.kind === "chord" ? [m[1].trim()] : c.kind === "multi" ? c.parts : [];
        parts.forEach(p => { if (classifyBracket(p).kind === "chord") count.set(p, (count.get(p) || 0) + 1); });
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
}

// il cursore è dentro una [ ancora aperta? -> { start (dopo la [), prefix, closeAfter }
function bracketAtCaret(ta) {
    if (ta.selectionStart !== ta.selectionEnd) return null;
    const pos = ta.selectionStart, v = ta.value;
    const lineStart = v.lastIndexOf("\n", pos - 1) + 1;
    const before = v.slice(lineStart, pos);
    const open = before.lastIndexOf("[");
    if (open < 0 || before.indexOf("]", open) >= 0) return null;
    const prefix = before.slice(open + 1);
    if (prefix.length > 8 || /\s/.test(prefix)) return null;
    return { start: lineStart + open + 1, prefix, closeAfter: v[pos] === "]" };
}

function candidates(ta, info) {
    const used = songChords(ta.value, info.start - 1);
    const p = info.prefix.toLowerCase();
    let list = used.filter(c => c.toLowerCase().startsWith(p));
    if (p && list.length < MAX) list = list.concat(COMMON.filter(c => c.toLowerCase().startsWith(p) && !list.includes(c)));
    return list.slice(0, MAX);
}

function barEl() {
    if (bar) return bar;
    bar = document.createElement("div");
    bar.className = "chord-suggest";
    bar.setAttribute("role", "listbox");
    bar.hidden = true;
    // toccare la barra non deve chiudere la tastiera né togliere il fuoco alla casella
    bar.addEventListener("pointerdown", (e) => e.preventDefault());
    bar.addEventListener("mousedown", (e) => e.preventDefault());
    bar.addEventListener("click", (e) => {
        const b = e.target.closest("[data-chord]");
        if (b) pick(b.dataset.chord);
    });
    document.body.appendChild(bar);
    return bar;
}

function hide() {
    state = null;
    if (bar) bar.hidden = true;
}

// posizione del cursore sullo schermo (casella "copiata" invisibile con lo stesso stile)
function caretRect(ta, pos) {
    const cs = getComputedStyle(ta);
    const m = document.createElement("div");
    ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight", "tabSize",
        "whiteSpace", "overflowWrap", "wordBreak", "paddingTop", "paddingLeft", "paddingRight", "paddingBottom",
        "borderTopWidth", "borderLeftWidth", "borderRightWidth", "borderBottomWidth", "boxSizing"]
        .forEach(k => { m.style[k] = cs[k]; });
    if (cs.whiteSpace === "normal") m.style.whiteSpace = "pre-wrap";
    m.style.position = "absolute"; m.style.visibility = "hidden"; m.style.left = "-10000px"; m.style.top = "0";
    m.style.width = ta.offsetWidth + "px"; m.style.borderStyle = "solid"; m.style.borderColor = "transparent";
    m.textContent = ta.value.slice(0, pos);
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    m.appendChild(mark);
    document.body.appendChild(m);
    const top = mark.offsetTop, left = mark.offsetLeft, h = px(cs.lineHeight) || px(cs.fontSize) * 1.4;
    m.remove();
    const r = ta.getBoundingClientRect();
    return { top: r.top + top - ta.scrollTop, left: r.left + left - ta.scrollLeft, height: h, taRect: r };
}

function show(ta) {
    const info = bracketAtCaret(ta);
    if (!info) return hide();
    const items = candidates(ta, info);
    if (!items.length) return hide();
    const b = barEl();
    const same = state && state.ta === ta && state.items.join("|") === items.join("|");
    state = { ta, ...info, items, active: same ? state.active : 0 };
    b.innerHTML = items.map((c, i) => `<button type="button" class="chord-suggest-chip${i === state.active ? " active" : ""}" role="option" data-chord="${c.replace(/"/g, "&quot;")}"></button>`).join("");
    b.querySelectorAll("[data-chord]").forEach(el => { el.textContent = el.dataset.chord; });
    b.hidden = false;
    b.style.left = "0px";   // larghezza misurata con tutto lo spazio a disposizione
    // sotto la riga del cursore (sopra, se sotto non c'è spazio: tastiera del telefono)
    const c = caretRect(ta, ta.selectionStart);
    const vv = window.visualViewport;
    const vh = vv ? vv.height + vv.offsetTop : window.innerHeight, vw = window.innerWidth;
    const bh = b.offsetHeight, bw = b.offsetWidth;
    let top = c.top + c.height + 2;
    if (top + bh > vh - 8) top = c.top - bh - 4;
    const left = Math.max(8, Math.min(c.left - 12, vw - bw - 8));
    b.style.top = (top + window.scrollY) + "px";
    b.style.left = (left + window.scrollX) + "px";
}

function pick(chord) {
    if (!state) return;
    const { ta, start, closeAfter } = state;
    const end = ta.selectionStart + (closeAfter ? 1 : 0);
    const text = chord + "]";
    ta.focus();
    ta.setSelectionRange(start, end);
    let ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (e) { ok = false; }   // così "Annulla" funziona
    if (!ok || ta.value.slice(start, start + text.length) !== text) {
        ta.setRangeText(text, start, end, "end");
        ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
    hide();
}

function onKey(e) {
    if (!state || bar.hidden || state.ta !== e.target) return;
    const n = state.items.length;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return hide(); }
    if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) { e.preventDefault(); return pick(state.items[state.active]); }
    if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && e.altKey) {
        e.preventDefault();
        state.active = (state.active + (e.key === "ArrowRight" ? 1 : -1) + n) % n;
        bar.querySelectorAll(".chord-suggest-chip").forEach((el, i) => el.classList.toggle("active", i === state.active));
    }
}

function attach(ta) {
    if (!ta || ta.dataset.chordSuggest) return;
    ta.dataset.chordSuggest = "1";
    const update = () => requestAnimationFrame(() => { if (document.activeElement === ta) show(ta); });
    ta.addEventListener("input", update);
    ta.addEventListener("click", update);
    ta.addEventListener("keyup", (e) => { if (!["Enter", "Tab", "Escape"].includes(e.key)) update(); });
    ta.addEventListener("keydown", onKey);
    ta.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== ta) hide(); }, 120));
    ta.addEventListener("scroll", () => { if (state && state.ta === ta) show(ta); });
}

window.addEventListener("scroll", () => { if (state) show(state.ta); }, { passive: true });
window.addEventListener("resize", () => { if (state) show(state.ta); });

function start() { IDS.forEach(id => attach(document.getElementById(id))); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
