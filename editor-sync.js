// --- TESTO E ANTEPRIMA AFFIANCATI ------------------------------------------------------------------------
// Dove la casella del testo (con gli accordi tra [ ]) e l'anteprima stanno una accanto all'altra (editor della
// canzone, Aggiungi / Proponi canzone, Revisiona proposta):
//  - le righe sono allineate: la riga 12 del testo sta alla stessa altezza della riga 12 dell'anteprima, anche
//    quando una riga va a capo (la casella del testo prende lo stesso interlinea dell'anteprima);
//  - una fascia leggera segna la riga su cui stai scrivendo, sia nel testo sia nell'anteprima;
//  - doppio tocco (o doppio clic) su un punto dell'anteprima: il cursore va nel testo esattamente lì; su un
//    accordo seleziona l'accordo tra le [ ], pronto da riscrivere.
// Quando le due caselle sono una sotto l'altra (telefono in verticale) resta il doppio tocco e la riga segnata
// nell'anteprima; l'allineamento non serve.
// L'anteprima deve essere fatta con lyricsToHtml(..., withSource = true): righe con data-line, pezzi con data-o.

const PAIRS = [
    ["lyricsEditor", "previewArea"],
    ["propLyrics", "propPreviewArea"],
    ["reviewLyrics", "reviewPreviewArea"],
];
const links = [];
let lastTap = null;

const px = (v) => parseFloat(v) || 0;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
const setStyle = (el, prop, val, important = false) => {
    if (val === null) { if (el.style.getPropertyValue(prop)) el.style.removeProperty(prop); return; }
    if (el.style.getPropertyValue(prop) !== val || (important && el.style.getPropertyPriority(prop) !== "important")) el.style.setProperty(prop, val, important ? "important" : "");
};
const lineEls = (pv) => [...pv.querySelectorAll(":scope > [data-line]")];

function link(ta, pv) {
    const L = { ta, pv, side: false, mirror: null, band: null, frame: 0, rowsT: [] };
    links.push(L);
    const schedule = () => { if (!L.frame) L.frame = requestAnimationFrame(() => { L.frame = 0; align(L); markCurrent(L); }); };
    L.schedule = schedule;
    new MutationObserver(schedule).observe(pv, { childList: true });
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(schedule);
        ro.observe(ta); ro.observe(pv);
        if (ta.parentElement) ro.observe(ta.parentElement);
    }
    ta.addEventListener("input", schedule);
    ta.addEventListener("focus", () => markCurrent(L));
    ta.addEventListener("blur", () => setTimeout(() => markCurrent(L), 0));
    ta.addEventListener("keyup", () => markCurrent(L));
    ta.addEventListener("click", () => markCurrent(L));
    schedule();
}

// --- ALLINEAMENTO -----------------------------------------------------------------------------------------
function isSide(L) {
    const { ta, pv } = L;
    if (!visible(ta) || !visible(pv)) return false;
    const a = ta.getBoundingClientRect(), b = pv.getBoundingClientRect();
    return a.right <= b.left + 2 && a.width > 120 && b.width > 120;   // testo a sinistra, anteprima a destra
}

function reset(L) {
    const { ta, pv } = L;
    ["font-size", "line-height", "padding-top", "height", "overflow-y"].forEach(p => setStyle(ta, p, null));
    setStyle(pv, "padding-top", null);
    pv.removeAttribute("data-src-offset");
    lineEls(pv).forEach(el => { setStyle(el, "min-height", null); setStyle(el, "white-space", null); clearBreaks(el); });
    if (L.band) L.band.hidden = true;
    L.side = false;
}

function mirrorFor(L) {
    if (!L.mirror) {
        L.mirror = document.createElement("div");
        L.mirror.setAttribute("aria-hidden", "true");
        L.mirror.style.cssText = "position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;box-sizing:content-box;padding:0;border:0;margin:0;";
        document.body.appendChild(L.mirror);
    }
    const cs = getComputedStyle(L.ta), m = L.mirror.style;
    ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "wordSpacing", "lineHeight", "tabSize",
        "whiteSpace", "overflowWrap", "wordBreak", "textTransform", "fontVariantLigatures"].forEach(k => { m[k] = cs[k]; });
    if (cs.whiteSpace === "normal") m.whiteSpace = "pre-wrap";
    m.width = Math.max(0, L.ta.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)) + "px";
    return L.mirror;
}

function align(L) {
    const { ta, pv } = L;
    pv.toggleAttribute("data-src-linked", visible(ta) && visible(pv));
    if (!isSide(L)) { if (L.side) reset(L); return; }
    L.side = true;
    const lines = lineEls(pv);
    if (!lines.length) return;

    // 1. stesso carattere e stesso interlinea dell'anteprima
    const pcs = getComputedStyle(pv);
    const H = px(pcs.lineHeight) || px(pcs.fontSize) * 2.8;
    setStyle(ta, "font-size", pcs.fontSize, true);
    setStyle(ta, "line-height", H + "px", true);
    setStyle(ta, "overflow-y", "hidden", true);

    // 2. ogni riga dell'anteprima va a capo negli stessi punti della casella del testo (che va a capo prima,
    //    perché ci sono le [ ]): così anche dentro una riga lunga le parole stanno una accanto all'altra
    const src = ta.value.split("\n");
    const mir = mirrorFor(L);
    mir.innerHTML = src.map(l => `<div>${escapeHtml(l) || "&#8203;"}</div>`).join("");
    const kids = mir.children;
    L.rowsT = [];
    lines.forEach((el, i) => {
        clearBreaks(el);
        setStyle(el, "white-space", "pre", true);
        const k = kids[i];
        const rows = k ? Math.max(1, Math.round(k.getBoundingClientRect().height / H)) : 1;
        L.rowsT[i] = rows;
        if (rows > 1 && k.firstChild && src[i]) insertBreaks(el, src[i], wrapOffsets(k.firstChild, H));
        setStyle(el, "min-height", (rows * H) + "px");
    });

    // 3. la prima riga del testo alla stessa altezza della prima riga dell'anteprima: aggiungo spazio sopra
    //    alla casella che parte più in alto (calcolato ogni volta dalle posizioni di partenza)
    setStyle(ta, "padding-top", null);
    setStyle(pv, "padding-top", null);
    const tcs = getComputedStyle(ta);
    const taFirst = ta.getBoundingClientRect().top + px(tcs.borderTopWidth) + px(tcs.paddingTop);
    const pvFirst = lines[0].getBoundingClientRect().top;
    const delta = pvFirst - taFirst;
    if (delta > 0.5) setStyle(ta, "padding-top", (px(tcs.paddingTop) + delta) + "px", true);
    else if (delta < -0.5) setStyle(pv, "padding-top", (px(getComputedStyle(pv).paddingTop) - delta) + "px", true);
    pv.toggleAttribute("data-src-offset", delta < -120);   // tanto spazio vuoto sopra l'anteprima: lo spiego

    // 4. la casella del testo non scorre dentro di sé: è alta quanto serve (almeno quanto l'anteprima)
    const tcs2 = getComputedStyle(ta);
    const content = px(tcs2.paddingTop) + px(tcs2.paddingBottom) + px(tcs2.borderTopWidth) + px(tcs2.borderBottomWidth)
        + L.rowsT.reduce((a, b) => a + b, 0) * H;
    const pvBottom = pv.getBoundingClientRect().bottom - ta.getBoundingClientRect().top;
    const want = Math.ceil(Math.max(content + H, pvBottom, px(tcs2.minHeight)));
    setStyle(ta, "height", want + "px", true);
    if (ta.scrollHeight > ta.clientHeight + 1) setStyle(ta, "height", (want + ta.scrollHeight - ta.clientHeight) + "px", true);
    if (ta.scrollTop) ta.scrollTop = 0;
}

// Dove va a capo una riga nella casella del testo: posizioni (nella riga) dei caratteri che iniziano una nuova riga
function wrapOffsets(textNode, H) {
    const len = textNode.data.length;
    if (len < 2) return [];
    const r = document.createRange();
    const topAt = (j) => {
        r.setStart(textNode, j); r.setEnd(textNode, j + 1);
        const rs = r.getClientRects();
        return (rs.length ? rs[rs.length - 1] : r.getBoundingClientRect()).top;
    };
    const offs = [];
    let lo = 0, rowTop = topAt(0);
    while (offs.length < 200) {
        if (lo + 1 >= len || topAt(len - 1) <= rowTop + H / 2) break;
        let a = lo + 1, b = len - 1;
        while (a < b) { const m = (a + b) >> 1; if (topAt(m) > rowTop + H / 2) b = m; else a = m + 1; }
        offs.push(a);
        rowTop = topAt(a);
        lo = a;
    }
    return offs;
}

function clearBreaks(lineEl) {
    const brs = lineEl.querySelectorAll("br.src-br");
    if (!brs.length) return;
    brs.forEach(b => b.remove());
    lineEl.normalize();
}

// Va a capo nell'anteprima prima delle posizioni (nella riga scritta) indicate
function insertBreaks(lineEl, srcLine, offs) {
    if (!offs.length) return;
    const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    const brBefore = (node) => { const br = document.createElement("br"); br.className = "src-br"; node.parentNode.insertBefore(br, node); };
    let qi = 0, srcPos = 0;
    for (const n of nodes) {
        if (qi >= offs.length) break;
        if (n.nodeType === 1) {
            if (n.classList.contains("src-at")) { srcPos = +n.dataset.o; continue; }
            if (n.dataset && n.dataset.o != null && n.dataset.e != null) {     // accordo o annotazione [ ]
                const o = +n.dataset.o;
                while (qi < offs.length && offs[qi] <= o) {
                    const prev = n.previousSibling;
                    brBefore(prev && prev.nodeType === 1 && prev.classList.contains("chord-pad") ? prev : n);
                    qi++;
                }
                srcPos = Math.max(srcPos, +n.dataset.e);
            }
            continue;
        }
        if (n.parentElement.closest(".chord-span, .chord-note, .chord-pad")) continue;
        let node = n, c = 0;
        while (c < node.data.length && qi < offs.length) {
            while (srcPos < srcLine.length && srcLine[srcPos] !== node.data[c]) srcPos++;   // salto ** e __
            if (srcPos >= offs[qi]) { const rest = node.splitText(c); brBefore(rest); node = rest; c = 0; qi++; continue; }
            srcPos++; c++;
        }
    }
}

// --- RIGA SU CUI STAI SCRIVENDO -----------------------------------------------------------------------------
function caretLine(ta) {
    return ta.value.slice(0, ta.selectionStart).split("\n").length - 1;
}

function bandFor(L) {
    if (L.band && L.band.isConnected) return L.band;
    // contenitore comune alle due caselle
    let c = L.ta.parentElement;
    while (c && !c.contains(L.pv)) c = c.parentElement;
    if (!c) return null;
    if (getComputedStyle(c).position === "static") c.style.position = "relative";
    L.band = document.createElement("div");
    L.band.className = "src-band";
    L.band.hidden = true;
    c.appendChild(L.band);
    return L.band;
}

function markCurrent(L, flash = false) {
    const { ta, pv } = L;
    const focused = document.activeElement === ta;
    const lines = lineEls(pv);
    const i = focused || flash ? caretLine(ta) : -1;
    lines.forEach((el, k) => el.classList.toggle("src-current", k === i && !L.side));
    const band = L.side ? bandFor(L) : L.band;
    if (!band) return;
    if (!L.side || i < 0 || !lines[i]) { band.hidden = true; return; }
    const c = band.parentElement.getBoundingClientRect();
    const a = ta.getBoundingClientRect(), r = lines[i].getBoundingClientRect(), b = pv.getBoundingClientRect();
    band.style.top = (r.top - c.top) + "px";
    band.style.height = r.height + "px";
    band.style.left = (a.left - c.left) + "px";
    band.style.width = (b.right - a.left) + "px";
    band.hidden = false;
    band.classList.toggle("flash", flash);
    if (flash) { void band.offsetWidth; band.classList.add("flash"); }
}

document.addEventListener("selectionchange", () => {
    const L = links.find(x => x.ta === document.activeElement);
    if (L) markCurrent(L);
});

// --- DOPPIO TOCCO SULL'ANTEPRIMA: VAI AL PUNTO DEL TESTO --------------------------------------------------
function caretFromPoint(x, y) {
    if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y);
        if (p) return { node: p.offsetNode, offset: p.offset };
    }
    if (document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(x, y);
        if (r) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
}

// Riga dell'anteprima sotto il dito (o la più vicina)
function lineAt(pv, y, target) {
    const own = target && target.closest && target.closest("[data-line]");
    if (own && pv.contains(own)) return own;
    let best = null, dist = Infinity;
    lineEls(pv).forEach(el => {
        const r = el.getBoundingClientRect();
        const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        if (d < dist) { dist = d; best = el; }
    });
    return best;
}

// Dal punto toccato nell'anteprima alla posizione nella riga scritta: { start, end }
function sourceRange(lineEl, srcLine, target, x, y) {
    // un accordo o un'annotazione: seleziono quello che c'è tra le [ ]
    const piece = target && target.closest && target.closest("[data-o][data-e]");
    if (piece && lineEl.contains(piece)) return { start: +piece.dataset.o + 1, end: +piece.dataset.e - 1 };
    const pad = target && target.closest && target.closest(".chord-pad");
    const cp = caretFromPoint(x, y);
    if (!cp || !lineEl.contains(cp.node)) return { start: srcLine.length, end: srcLine.length };
    const pieceAt = cp.node.parentElement && cp.node.parentElement.closest("[data-o][data-e]");
    if (pieceAt && lineEl.contains(pieceAt)) return { start: +pieceAt.dataset.o + 1, end: +pieceAt.dataset.e - 1 };
    // testo: conto le lettere viste dall'inizio del pezzo e le ritrovo nella riga scritta (saltando ** e __)
    const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let base = 0, seen = "", nextChord = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeType === 1) {
            if (n.classList.contains("src-at")) { base = +n.dataset.o; seen = ""; }
            continue;
        }
        const inside = n.parentElement.closest(".chord-span, .chord-note, .chord-pad");
        if (n === cp.node) {
            if (inside && inside.classList.contains("chord-pad") || pad) {
                const next = inside ? inside.nextElementSibling : null;
                nextChord = next && next.dataset && next.dataset.o != null ? +next.dataset.o : null;
                const at = nextChord != null ? nextChord : base + seen.length;
                return { start: at, end: at };
            }
            if (inside) continue;
            seen += n.data.slice(0, cp.offset);
            let i = base, v = 0;
            while (v < seen.length && i < srcLine.length) { if (srcLine[i] === seen[v]) v++; i++; }
            // davanti a una lettera in **grassetto** o __corsivo__: il cursore va subito prima della lettera
            if (cp.offset < n.data.length) while (srcLine.startsWith("**", i) || srcLine.startsWith("__", i)) i += 2;
            return { start: i, end: i };
        }
        if (!inside) seen += n.data;
    }
    return { start: srcLine.length, end: srcLine.length };
}

function jump(L, x, y, target) {
    const { ta, pv } = L;
    const lineEl = lineAt(pv, y, target);
    if (!lineEl) return;
    const li = +lineEl.dataset.line;
    const src = ta.value.split("\n");
    if (li >= src.length) return;
    const { start, end } = sourceRange(lineEl, src[li], target, x, y);
    const before = src.slice(0, li).reduce((a, l) => a + l.length + 1, 0);
    const sel = window.getSelection && window.getSelection();
    if (sel) sel.removeAllRanges();
    try { ta.focus({ preventScroll: true }); } catch (e) { ta.focus(); }
    ta.setSelectionRange(before + start, before + Math.max(start, end));
    revealCaret(L, li);
    markCurrent(L, true);
}

// Porta in vista la riga col cursore (serve quando testo e anteprima sono uno sotto l'altra)
function revealCaret(L, li) {
    const { ta } = L;
    const cs = getComputedStyle(ta);
    const mir = mirrorFor(L);
    const src = ta.value.split("\n");
    mir.innerHTML = `<div>${src.slice(0, li).map(l => escapeHtml(l) || "&#8203;").join("<br>")}${li ? "<br>" : ""}<span>&#8203;</span></div>`;
    const mark = mir.querySelector("span");
    const lineTop = mark.offsetTop;
    const lh = px(cs.lineHeight) || 24;
    if (ta.scrollHeight > ta.clientHeight + 1) ta.scrollTop = Math.max(0, lineTop - ta.clientHeight / 3);
    const r = ta.getBoundingClientRect();
    const yOnScreen = r.top + px(cs.borderTopWidth) + px(cs.paddingTop) + lineTop - ta.scrollTop;
    const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (yOnScreen < 70 || yOnScreen + lh > vh - 20) window.scrollBy({ top: yOnScreen - vh / 3, behavior: "smooth" });
}

// doppio tocco / doppio clic (anche dove il telefono non manda "dblclick")
document.addEventListener("click", (e) => {
    const pv = e.target && e.target.closest ? e.target.closest("[data-src-linked]") : null;
    if (!pv) { lastTap = null; return; }
    const L = links.find(x => x.pv === pv);
    if (!L) return;
    const now = Date.now();
    if (lastTap && lastTap.pv === pv && now - lastTap.t < 450 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = null;
        if (window.cancelPendingChordSheet) window.cancelPendingChordSheet();
        e.preventDefault();
        e.stopImmediatePropagation();
        jump(L, e.clientX, e.clientY, e.target);
        return;
    }
    lastTap = { pv, t: now, x: e.clientX, y: e.clientY };
}, true);

window.addEventListener("resize", () => links.forEach(L => L.schedule()));

function start() {
    PAIRS.forEach(([t, p]) => {
        const ta = document.getElementById(t), pv = document.getElementById(p);
        if (ta && pv) link(ta, pv);
    });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
