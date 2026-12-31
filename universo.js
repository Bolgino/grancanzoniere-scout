// --- L'UNIVERSO: OGGI SCOPRI, VEGLIE ALLE STELLE, CARTA DEL CIELO ---------------------------------------------
// Si apre dal menu (Il cielo) e da "Stasera in cielo". Quattro parti:
//  - Oggi scopri: una curiosità sull'universo al giorno (negli anniversari quella della scoperta), con la fonte;
//  - Veglie alle stelle: tracce pronte (tempi, giochi, domande, cosa guardare, canzoni), anche da scaricare in PDF;
//  - Carta del cielo: il cielo di una sera da stampare (PDF A4) o da salvare come immagine;
//  - Fonti: da dove vengono i numeri (e il bottone per i crediti di tutta l'app).
// Testi e fonti sono in universo-dati.js. Niente esce dal telefono: la posizione (se l'hai data) serve solo per
// disegnare la carta, e i link alle fonti si aprono solo se li tocchi.

import { openSheet, notify } from "./ui.js";
import { FACTS, VEGLIE, SOURCES, factOfDay } from "./universo-dati.js";
import { drawSkyChart, downloadSkyChart, currentSkyPlace, openSkyMap } from "./cielo.js";
import * as A from "./cielo-astro.js";

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad2 = (n) => String(n).padStart(2, "0");
const link = (s) => `<a href="${esc(s.u)}" target="_blank" rel="noopener noreferrer">${esc(s.n)}</a>`;
const LOOK_ICON = { stella: "bi-star", dso: "bi-stars", costellazione: "bi-bounding-box-circles", pianeta: "bi-circle-half", luna: "bi-moon" };

// stasera alle 21 (o adesso, se è già buio): l'ora giusta per guardare
function goodSkyTime(now = Date.now()) {
    if (A.sunAltitude(now, currentSkyPlace()) < -12) return now;
    const d = new Date(now);
    if (d.getHours() < 5) d.setDate(d.getDate() - 1);
    d.setHours(21, 0, 0, 0);
    return d.getTime();
}

// Lettere che i caratteri standard del PDF sanno scrivere (Windows-1252): le altre si tolgono o si sostituiscono
const CP1252 = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
export const pdfSafe = (s) => String(s).replace(/≈/g, "circa ").replace(/[−]/g, "-").replace(/[\u2009\u202f]/g, " ")
    .replace(/./gu, ch => (ch.codePointAt(0) <= 0xff || CP1252.has(ch)) ? ch : "");

// Traccia di una veglia in PDF (A4): da stampare e portare
export function vegliaPdf(v) {
    if (!window.jspdf || !window.jspdf.jsPDF) throw new Error("manca la libreria per i PDF (serve internet la prima volta)");
    const doc = new window.jspdf.jsPDF({ format: "a4", unit: "mm" });
    let y = 18;
    const need = (h) => { if (y + h > 282) { doc.addPage(); y = 18; } };
    const text = (t, { size = 10.5, bold = false, color = [25, 28, 40], indent = 0, gap = 1.6 } = {}) => {
        doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(size); doc.setTextColor(...color);
        const lines = doc.splitTextToSize(pdfSafe(t), 180 - indent), lh = size * 0.42;
        lines.forEach(l => { need(lh); doc.text(l, 15 + indent, y); y += lh; });
        y += gap;
    };
    const head = (t) => { y += 2; need(12); text(t, { size: 12.5, bold: true, color: [30, 60, 120], gap: 1 }); };
    text("Veglia alle stelle", { size: 10, color: [110, 115, 130], gap: 0.5 });
    text(v.title, { size: 19, bold: true, gap: 1 });
    text(v.tema, { size: 11.5, color: [60, 66, 85], gap: 3 });
    text(`Durata: ${v.durata}   ·   Per: ${v.perChi}`, { size: 10.5, bold: true });
    text(`Quando: ${v.quando}`);
    text(`Materiale: ${v.materiale}`);
    head("Come si svolge");
    v.momenti.forEach(([t, min, body], i) => { text(`${i + 1}. ${t} (${min} minuti)`, { bold: true, gap: 0.6 }); text(body, { indent: 5, gap: 2.2 }); });
    head("Domande per riflettere");
    v.domande.forEach(q => text(`•  ${q}`, { indent: 2, gap: 1.2 }));
    head("Cosa cercare nel cielo");
    text(v.look.map(l => l.name || l.label || l.id).join(", ") + ". Nell'app: menu, Il cielo, L'universo e le veglie, oppure la Mappa del cielo.");
    head("Fonti");
    v.src.forEach(s => { text(s.n, { size: 9, gap: 0.2 }); text(s.u, { size: 8, color: [60, 90, 160], indent: 4, gap: 1.4 }); });
    y += 2; text("Testi scritti per GranCanzoniere scout a partire dalle fonti qui sopra.", { size: 8, color: [120, 125, 140] });
    doc.save(`veglia-${v.id}.pdf`);
}

let sheet = null;
export function openUniverse(opts = {}) {
    if (sheet) sheet.close();
    const st = opts.restore ? { ...opts.restore } : { tab: opts.tab || "oggi", shift: 0, open: opts.veglia || null, chartT: goodSkyTime(), style: "print" };
    sheet = openSheet({ title: "L'universo", wide: true, html: `<div class="uni">
        <div class="uni-tabs" role="tablist">
            <button type="button" data-tab="oggi"><i class="bi bi-lightbulb"></i><span>Oggi scopri</span></button>
            <button type="button" data-tab="veglie"><i class="bi bi-fire"></i><span>Veglie alle stelle</span></button>
            <button type="button" data-tab="carta"><i class="bi bi-map"></i><span>Carta del cielo</span></button>
            <button type="button" data-tab="fonti"><i class="bi bi-journal-text"></i><span>Fonti</span></button>
        </div>
        <div class="uni-body"></div></div>`, onClose: () => { sheet = null; } });
    const me = sheet;
    const root = sheet.body.querySelector(".uni"), body = root.querySelector(".uni-body");

    // la mappa sta sotto le finestre: la finestra si nasconde finché la mappa è aperta, poi torna com'era
    // (se nel frattempo è stata chiusa, si riapre allo stesso punto)
    const scroller = () => me.el.querySelector(".app-sheet");
    const showInSky = (target, t) => {
        const snap = { ...st, scroll: scroller().scrollTop };
        me.el.style.display = "none";
        openSkyMap({ t: t ?? goodSkyTime(), target, onClose: () => {
            if (sheet === me) { me.el.style.display = ""; return; }
            if (!sheet) openUniverse({ restore: snap });
        } });
    };

    const renderOggi = () => {
        const { fact: f, index, anniversary } = factOfDay(Date.now(), st.shift);
        const today = new Date().toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
        const lookName = f.look ? (f.look.name || ({ Com: "la Chioma di Berenice", Sgr: "il Sagittario" })[f.look.id] || f.look.id) : "";
        body.innerHTML = `<div class="uni-fact">
            <div class="uni-kicker">${st.shift === 0 ? `${anniversary ? '<i class="bi bi-calendar-heart"></i> Oggi è l\'anniversario · ' : ""}${esc(today)}` : `Curiosità ${index + 1} di ${FACTS.length}`}</div>
            <h4 class="uni-fact-title">${esc(f.title)}</h4>
            <p class="uni-fact-text">${esc(f.text)}</p>
            <div class="uni-src"><i class="bi bi-journal-check"></i> Fonte: ${f.src.map(link).join(" · ")}</div>
            <div class="uni-actions">
                <button type="button" class="btn btn-sm btn-outline-light" data-act="prev" title="Quella prima"><i class="bi bi-chevron-left"></i></button>
                ${f.look ? `<button type="button" class="btn btn-sm btn-info" data-act="look"><i class="bi bi-crosshair me-1"></i>Trovala nel cielo: ${esc(lookName)}</button>` : ""}
                <button type="button" class="btn btn-sm btn-outline-light" data-act="next">Un'altra <i class="bi bi-chevron-right"></i></button>
                ${st.shift ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-act="today">Quella di oggi</button>` : ""}
            </div></div>
            <details class="uni-all"><summary>Tutte le curiosità (${FACTS.length})</summary>
                <div class="uni-all-list">${FACTS.map((x, i) => `<button type="button" data-fact="${i}" class="${i === index ? "on" : ""}">${esc(x.title)}</button>`).join("")}</div></details>
            <p class="uni-note">Ogni giorno una curiosità diversa, uguale per tutti: si può leggere ad alta voce a una veglia o attorno al fuoco.</p>`;
        body._fact = f;
    };

    const moonLine = () => {
        const t = goodSkyTime(), ph = A.moonPhase(t), il = Math.round(ph.illum * 100);
        const good = il < 35 ? "il cielo è abbastanza buio: bene per vedere tante stelle e la Via Lattea" : il < 75 ? "la Luna rischiara un po' il cielo: le stelle deboli si vedono meno" : "la Luna è quasi piena: si vedono solo le stelle più luminose (bello per guardare la Luna, meno per la Via Lattea)";
        return `${new Date(t).getHours() === 21 ? "Stasera alle 21" : "Adesso"} la Luna è illuminata al ${il}%: ${good}.`;
    };
    const renderVeglie = () => {
        body.innerHTML = `<p class="uni-lead">Tracce pronte per una veglia alle stelle: tempi, giochi, domande e cosa guardare. I numeri vengono da agenzie spaziali, osservatori e gruppi di ricerca: le fonti sono in fondo a ogni traccia.</p>
            <div class="uni-tip"><i class="bi bi-moon"></i> ${esc(moonLine())}</div>
            <div class="uni-tip"><i class="bi bi-flashlight"></i> Al buio: un posto conosciuto di giorno e sicuro, vestiti caldi anche d'estate, torce con luce rossa (o la luce rossa della mappa). Lasciate agli occhi 15–20 minuti per abituarsi al buio.</div>
            ${VEGLIE.map(v => `<details class="uni-veglia" data-v="${v.id}" ${st.open === v.id ? "open" : ""}>
                <summary><span class="uni-v-title">${esc(v.title)}</span><span class="uni-v-sub">${esc(v.tema)}</span><span class="uni-v-meta"><i class="bi bi-clock"></i> ${esc(v.durata)} · ${esc(v.perChi)}</span></summary>
                <div class="uni-v-body">
                    <p><b>Quando:</b> ${esc(v.quando)}</p>
                    <p><b>Materiale:</b> ${esc(v.materiale)}</p>
                    <ol class="uni-steps">${v.momenti.map(([t, min, txt]) => `<li><div class="uni-step-h"><b>${esc(t)}</b><span>${min} min</span></div><div>${esc(txt)}</div></li>`).join("")}</ol>
                    <h6>Domande per riflettere</h6>
                    <ul class="uni-q">${v.domande.map(q => `<li>${esc(q)}</li>`).join("")}</ul>
                    <h6>Cosa cercare nel cielo</h6>
                    <div class="uni-look">${v.look.map((l, i) => `<button type="button" class="btn btn-sm btn-outline-info" data-look="${v.id}:${i}"><i class="bi ${LOOK_ICON[l.kind] || "bi-star"} me-1"></i>${esc(l.name || l.id)}</button>`).join("")}</div>
                    <h6>Canzoni per la veglia</h6>
                    <div class="uni-songs" data-songs="${v.id}"><button type="button" class="btn btn-sm btn-outline-light" data-act="songs" data-v="${v.id}"><i class="bi bi-music-note-list me-1"></i>Cerca nel canzoniere</button></div>
                    <div class="uni-actions mt-3"><button type="button" class="btn btn-sm btn-light" data-act="vpdf" data-v="${v.id}"><i class="bi bi-file-earmark-pdf me-1"></i>Scarica la traccia (PDF)</button></div>
                    <div class="uni-src mt-3"><i class="bi bi-journal-check"></i> Fonti: ${v.src.map(link).join(" · ")}</div>
                </div></details>`).join("")}`;
        // nomi giusti per le costellazioni (sigla → nome)
        body.querySelectorAll("[data-look]").forEach(b => {
            const [vid, i] = b.dataset.look.split(":"), l = VEGLIE.find(v => v.id === vid).look[+i];
            if (l.kind === "costellazione") b.lastChild.textContent = ({ Com: "Chioma di Berenice", UMa: "Grande Carro (Orsa Maggiore)", Ori: "Orione", Peg: "Pegaso", Sgr: "Sagittario" })[l.id] || l.id;
        });
    };

    let preview = null;
    const renderCarta = () => {
        const d = new Date(st.chartT), p = currentSkyPlace();
        body.innerHTML = `<p class="uni-lead">Il cielo di una sera da stampare e portare all'aperto, oppure da salvare come immagine. È il cielo ${p.name ? `di <b>${esc(p.name)}</b>` : "di <b>dove sei</b>"} (si cambia nella mappa del cielo, toccando il titolo).</p>
            <div class="uni-form">
                <label>Giorno <input type="date" class="form-control form-control-sm" data-f="date" value="${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}"></label>
                <label>Ora <input type="time" class="form-control form-control-sm" data-f="time" value="${pad2(d.getHours())}:${pad2(d.getMinutes())}"></label>
                <label>Colori <select class="form-select form-select-sm" data-f="style" data-native>
                    <option value="print" ${st.style === "print" ? "selected" : ""}>Da stampare (sfondo bianco)</option>
                    <option value="dark" ${st.style === "dark" ? "selected" : ""}>Scura (come la mappa)</option></select></label>
            </div>
            <div class="uni-chart"><canvas class="uni-chart-cv" aria-label="Anteprima della carta del cielo"></canvas></div>
            <div class="uni-actions">
                <button type="button" class="btn btn-sm btn-light" data-act="cpdf"><i class="bi bi-file-earmark-pdf me-1"></i>Scarica PDF (A4)</button>
                <button type="button" class="btn btn-sm btn-outline-light" data-act="cpng"><i class="bi bi-image me-1"></i>Scarica immagine</button>
                <button type="button" class="btn btn-sm btn-outline-info" data-act="cmap"><i class="bi bi-stars me-1"></i>Apri nella mappa</button>
            </div>
            <p class="uni-note">Come si usa: tieni la carta sopra la testa con la N verso nord. Il centro è il punto sopra di te, il bordo è l'orizzonte; per guardare verso sud girala con la S in basso. Al buio leggila con una luce rossa.${p.name ? "" : " Sulla carta il posto è scritto solo in modo approssimato (al decimo di grado)."}</p>`;
        preview = body.querySelector(".uni-chart-cv");
        drawSkyChart(preview, { t: st.chartT, style: st.style, size: 900 });
    };
    const readChartForm = () => {
        const dv = body.querySelector("[data-f=date]").value, tv = body.querySelector("[data-f=time]").value || "21:00";
        const [Y, M, D] = dv.split("-").map(Number), [h, m] = tv.split(":").map(Number);
        if (Y && M && D) { const x = new Date(Y, M - 1, D, h || 0, m || 0, 0, 0); if (Number.isFinite(x.getTime())) st.chartT = x.getTime(); }
        st.style = body.querySelector("[data-f=style]").value;
    };

    const renderFonti = () => {
        const all = Object.values(SOURCES);
        body.innerHTML = `<p class="uni-lead">Le curiosità e le tracce delle veglie sono scritte per l'app con parole nostre, a partire da queste fonti: agenzie spaziali (NASA, ESA), osservatori (ESO, Chandra), collaborazioni scientifiche e riviste. I numeri sono quelli pubblicati da loro, controllati a dicembre 2026: se una scoperta nuova li cambia, si aggiornano.</p>
            <ol class="uni-fonti">${all.map(s => `<li>${link(s)}</li>`).join("")}</ol>
            <button type="button" class="btn btn-sm btn-outline-light" data-act="credits"><i class="bi bi-award me-1"></i>Crediti e fonti di tutta l'app</button>`;
    };

    const render = () => {
        root.querySelectorAll("[data-tab]").forEach(b => { b.classList.toggle("on", b.dataset.tab === st.tab); b.setAttribute("aria-selected", b.dataset.tab === st.tab); });
        ({ oggi: renderOggi, veglie: renderVeglie, carta: renderCarta, fonti: renderFonti })[st.tab]();
    };

    root.addEventListener("change", (e) => {
        if (e.target.closest("[data-f]")) { readChartForm(); drawSkyChart(preview, { t: st.chartT, style: st.style, size: 900 }); }
    });
    root.addEventListener("toggle", (e) => { const d = e.target.closest && e.target.closest(".uni-veglia"); if (d && d.open) st.open = d.dataset.v; }, true);
    root.addEventListener("click", (e) => {
        const tab = e.target.closest("[data-tab]");
        if (tab) { st.tab = tab.dataset.tab; render(); body.scrollIntoView({ block: "nearest" }); return; }
        const fb = e.target.closest("[data-fact]");
        if (fb) { const today = factOfDay().index; st.shift = +fb.dataset.fact - today; render(); return; }
        const lk = e.target.closest("[data-look]");
        if (lk) { const [vid, i] = lk.dataset.look.split(":"); showInSky(VEGLIE.find(v => v.id === vid).look[+i]); return; }
        const b = e.target.closest("[data-act]"); if (!b) return;
        const act = b.dataset.act;
        if (act === "prev" || act === "next") { st.shift += act === "next" ? 1 : -1; render(); }
        else if (act === "today") { st.shift = 0; render(); }
        else if (act === "look") { if (body._fact && body._fact.look) showInSky(body._fact.look); }
        else if (act === "songs") {
            const v = VEGLIE.find(x => x.id === b.dataset.v), box = body.querySelector(`[data-songs="${v.id}"]`);
            const list = window.songsWithWords ? window.songsWithWords(v.canzoni, 12) : [];
            box.innerHTML = list.length ? `<div class="uni-song-list">${list.map(s => `<button type="button" data-song="${esc(s.id)}"><b>${esc(s.title || "")}</b>${s.author ? ` <span>· ${esc(s.author)}</span>` : ""}</button>`).join("")}</div>
                <div class="uni-note">Canzoni del canzoniere che parlano di ${esc(v.canzoni.map(w => ({ stell: "stelle", ciel: "cielo", luce: "luce", nott: "notte", strad: "strada", cammin: "cammino" })[w] || w).join(", "))}.</div>`
                : `<div class="uni-note">Nel canzoniere non ho trovato canzoni che parlano di stelle o di cielo${window.songsWithWords ? "" : " (le canzoni non sono ancora caricate)"}.</div>`;
        }
        else if (act === "vpdf") {
            try { vegliaPdf(VEGLIE.find(x => x.id === b.dataset.v)); notify("Traccia della veglia scaricata.", "success"); }
            catch (err) { notify("Non riesco a fare il PDF: " + err.message, "danger"); }
        }
        else if (act === "cpdf" || act === "cpng") {
            readChartForm();
            downloadSkyChart({ t: st.chartT, style: st.style, format: act === "cpdf" ? "pdf" : "png" })
                .then(() => notify("Carta del cielo scaricata.", "success"))
                .catch(err => notify("Non riesco a fare la carta: " + err.message, "danger"));
        }
        else if (act === "cmap") { readChartForm(); showInSky(null, st.chartT); }
        else if (act === "credits") { if (window.openCredits) window.openCredits(); }
    });
    root.addEventListener("click", (e) => {
        const s = e.target.closest("[data-song]"); if (!s) return;
        me.close();
        setTimeout(() => window.openEditor && window.openEditor(s.dataset.song), 220);
    });
    render();
    if (st.scroll) requestAnimationFrame(() => { scroller().scrollTop = st.scroll; });
    return sheet;
}
export const _test = { goodSkyTime };
