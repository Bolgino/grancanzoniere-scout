// --- NOVITÀ: riquadro che compare dopo un aggiornamento ------------------------------------------------------
// Se su questo telefono (app installata o sito) l'ultima volta c'era una versione più vecchia, all'apertura
// compare un riquadro con le novità uscite da allora: chi è capo vede anche quelle per i capi, gli altri solo
// quelle che li riguardano. Su un telefono nuovo non compare (c'è la guida col punto di domanda).
//
// A OGNI AGGIORNAMENTO: alzare APP_VERSION (uguale a script.js?v= in index.html) e aggiungere in cima a NEWS
// le novità di quella versione. who: "tutti" | "capi" (solo admin) | "utenti" (solo chi non è admin).
// guide: argomento della guida da aprire con "Come si usa" (vedi guide.js).

import { openSheet } from "./ui.js";

export const APP_VERSION = 33;
const FIRST_TRACKED = 19;   // le novità sono scritte da questa versione in poi

const NEWS = [
    { v: 33, date: "31 dicembre 2026", items: [
        { who: "tutti", icon: "bi-lightbulb", title: "Curiosità più facili", text: "Le curiosità di \"Oggi scopri\" e le tracce delle veglie alle stelle sono riscritte con parole più semplici, adatte anche ai ragazzi del reparto. I numeri e le fonti restano gli stessi.", guide: "universo" },
    ] },
    { v: 32, date: "31 dicembre 2026", items: [
        { who: "tutti", icon: "bi-lightbulb", title: "Oggi scopri sull'universo", text: "Ogni giorno una curiosità sull'universo (materia oscura, galassie, buchi neri, da dove vengono gli atomi...) con la sua fonte: NASA, ESA e gli altri. Negli anniversari delle scoperte esce quella. È in \"Stasera in cielo\" e nel menu, Il cielo.", guide: "universo" },
        { who: "tutti", icon: "bi-fire", title: "Veglie alle stelle", text: "Cinque tracce pronte per una veglia: la luce che arriva dal passato, la materia oscura, siamo polvere di stelle, orientarsi con le stelle, il buio che manca. Con tempi, giochi, domande, cosa guardare nel cielo, canzoni del canzoniere e PDF da stampare.", guide: "universo" },
        { who: "tutti", icon: "bi-map", title: "Carta del cielo da scaricare", text: "Il cielo di una sera (giorno e ora a scelta) in PDF da stampare o come immagine. Anche dalla mappa del cielo e da \"Stasera in cielo\".", guide: "universo" },
        { who: "tutti", icon: "bi-rulers", title: "Quanto è lontana", text: "Nella mappa del cielo, toccando una stella famosa, un pianeta o una galassia vedi quanto è lontana e quando è partita la luce che vedi.", guide: "cielo" },
        { who: "tutti", icon: "bi-award", title: "Crediti e fonti", text: "Nel menu, Aiuto e app: da dove vengono i dati del cielo, i calcoli, le fonti delle curiosità e le librerie usate, con le licenze.", guide: "universo" },
    ] },
    { v: 31, date: "31 dicembre 2026", items: [
        { who: "tutti", icon: "bi-list", title: "Menu in ordine", text: "Il menu laterale ora è diviso per argomenti: Canzoni, Per suonare, Il cielo, Aiuto e app (e per i capi: Da sistemare, Canzoniere, Stampa e file).", guide: "cercare" },
        { who: "tutti", icon: "bi-stars", title: "Stelle cadenti ed eventi del cielo", text: "In \"Stasera in cielo\": gli sciami di stelle cadenti (con l'avviso sul tasto), la prossima Luna piena e nuova, i pianeti nel periodo migliore.", guide: "cielo" },
        { who: "tutti", icon: "bi-signpost-2", title: "Trova il Nord più facile", text: "Ora a ogni passo ti dice dove guardare nel cielo vero (direzione e altezza in pugni). Si apre anche dal menu.", guide: "cielo" },
    ] },
    { v: 30, date: "31 dicembre 2026", items: [
        { who: "tutti", icon: "bi-music-note-list", title: "Le canzoni che so suonare", text: "Nel menu: scegli gli accordi che sai fare e vedi le canzoni che puoi già suonare, anche col capotasto o cambiando tono, e il prossimo accordo da imparare.", guide: "so-suonare" },
        { who: "tutti", icon: "bi-moon", title: "Stasera in cielo", text: "Nella pagina iniziale (si apre toccandolo): la Luna, i pianeti che si vedono, il tramonto e una costellazione da cercare.", guide: "cielo" },
        { who: "tutti", icon: "bi-signpost-2", title: "Trova il Nord con le stelle", text: "Nella mappa del cielo una guida passo passo ti porta alla Stella Polare, dal Grande Carro o da Cassiopea.", guide: "cielo" },
        { who: "tutti", icon: "bi-moon-stars", title: "Luce rossa per la notte", text: "Nella mappa del cielo il bottone con la luna rende tutto rosso: non abbaglia e non fa perdere la vista al buio.", guide: "cielo" },
    ] },
    { v: 29, date: "30 dicembre 2026", items: [
        { who: "tutti", icon: "bi-geo-alt", title: "Il cielo di dove sei", text: "Se permetti la posizione al telefono, lo sfondo e la mappa del cielo mostrano il cielo proprio sopra di te, anche fuori Feltre. Si sceglie nella mappa del cielo; la posizione resta sul telefono.", guide: "cielo" },
    ] },
    { v: 28, date: "30 dicembre 2026", items: [
        { who: "tutti", icon: "bi-stars", title: "Il cielo vero sopra Feltre", text: "Lo sfondo ora è il cielo di Feltre in questo momento: le costellazioni giuste al posto giusto, con la Via Lattea, la Luna e i pianeti.", guide: "cielo" },
        { who: "tutti", icon: "bi-compass", title: "Mappa del cielo", text: "Nel menu: \"Mappa del cielo\". Ti guardi intorno col dito, il mirino ti dice che costellazione stai guardando, tocchi una stella per sapere cos'è. Con \"Punta il telefono\" segue il telefono alzato verso il cielo.", guide: "cielo" },
    ] },
    { v: 27, date: "30 dicembre 2026", items: [
        { who: "tutti", icon: "bi-stars", title: "Ultime aggiunte in un tasto", text: "Nella pagina iniziale le ultime aggiunte stanno chiuse: tocca il tasto per vederle. Sul tasto c'è quante sono nuove.", guide: "cercare" },
        { who: "capi", icon: "bi-circle-fill", title: "Pallini nuovi", text: "Accanto a ogni canzone: verde = nessuna segnalazione, giallo = senza accordi, rosso = segnalata. Sotto ogni sezione i conti.", guide: "segnalazioni" },
        { who: "tutti", icon: "bi-exclamation-triangle", title: "Avviso sulle canzoni segnalate", text: "Se qualcuno ha segnalato un errore in una canzone, aprendola vedi l'avviso col motivo finché i capi non la sistemano.", guide: "segnalare" },
        { who: "capi", icon: "bi-eye", title: "Solo accordi sopra", text: "Nell'editor il bottone \"Solo accordi sopra\" nasconde il testo con le [ ]: sistemi la canzone trascinando gli accordi, con Annulla.", guide: "modificare" },
        { who: "capi", icon: "bi-shield-check", title: "Backup: parte subito", text: "Appena il database lo permette il backup si fa da solo (aprendo l'app o Controllo canzoni), senza aspettare il giorno dopo. Se qualcosa non va, in Controllo canzoni c'è scritto l'errore.", guide: "controllo" },
    ] },
    { v: 26, date: "30 dicembre 2026", items: [
        { who: "tutti", icon: "bi-grip-vertical", title: "Scalette: trascina e duplica", text: "Tieni premuta la maniglia a sinistra di una canzone e trascinala per cambiare l'ordine. Con \"Duplica\" fai una copia di una scaletta per partire da una vecchia.", guide: "scalette" },
        { who: "tutti", icon: "bi-stars", title: "Ultime aggiunte", text: "Nella pagina iniziale ci sono le canzoni aggiunte da poco: quelle arrivate dall'ultima volta hanno \"Nuova\". Se un capo ne aggiunge una mentre l'app è aperta, ti avvisa.", guide: "cercare" },
        { who: "tutti", icon: "bi-keyboard", title: "Diagrammi per pianoforte", text: "Toccando un accordo, oltre a chitarra e ukulele c'è il pianoforte. Lo strumento si sceglie una volta e resta.", guide: "canzone" },
        { who: "capi", icon: "bi-shield-check", title: "Backup automatico ogni settimana", text: "Il canzoniere si salva da solo nel database ogni 7 giorni. In Controllo canzoni li trovi tutti: scarica, ripristina i testi o fanne uno subito.", guide: "controllo" },
    ] },
    { v: 25, date: "30 dicembre 2026", items: [
        { who: "tutti", icon: "bi-question-circle", title: "La guida col punto di domanda", text: "In alto c'è il punto di domanda: spiega come si usa tutto e si apre sulla pagina in cui sei.", guide: "" },
        { who: "capi", icon: "bi-question-circle", title: "Guida per i capi", text: "Nella guida c'è la parte per i capi: editor, bacchetta magica, proposte, segnalazioni, sezioni, etichette, controllo canzoni, ultime modifiche, centro stampe.", guide: "modificare" },
        { who: "tutti", icon: "bi-stars", title: "Questo riquadro", text: "Dopo ogni aggiornamento ti mostra le novità. Lo ritrovi nel menu: Novità.", guide: "" },
    ] },
    { v: 24, date: "21 dicembre 2026", items: [
        { who: "tutti", icon: "bi-arrow-repeat", title: "Canzoni sempre aggiornate", text: "Quando un capo corregge una canzone la vedi cambiare subito, anche in esibizione e in diretta, senza riaprire l'app.", guide: "canzone" },
        { who: "tutti", icon: "bi-people-fill", title: "Diretta: chi ti segue e passaggio del comando", text: "Chi guida vede quanti telefoni lo seguono e può passare il comando a un altro: chi segue tocca \"Prendi il comando\".", guide: "esibizione" },
        { who: "tutti", icon: "bi-printer", title: "PDF: canzoni non spezzate", text: "Nuova opzione (accesa): una canzone che non ci sta in fondo alla pagina parte dalla colonna o pagina dopo. E l'indice segna sempre la pagina giusta.", guide: "stampa" },
        { who: "tutti", icon: "bi-palette", title: "Nuovo stile delle pagine", text: "Schede, elenchi e bottoni hanno lo stesso blu notte delle finestre.", guide: "" },
        { who: "utenti", icon: "bi-music-note-list", title: "Proporre una canzone è più comodo", text: "Scrivendo [ ti propone gli accordi già usati nella canzone; nell'anteprima puoi trascinare un accordo sopra un'altra sillaba per spostarlo.", guide: "proporre" },
        { who: "capi", icon: "bi-music-note-list", title: "Editor: suggerimenti e accordi da trascinare", text: "Scrivendo [ compare la barra con gli accordi della canzone; trascina un accordo dell'anteprima su un'altra sillaba (anche su un'altra riga) per spostarlo nel testo. Sul computer Ctrl+Z annulla.", guide: "modificare" },
        { who: "capi", icon: "bi-people", title: "Due capi sulla stessa canzone", text: "Se un altro capo modifica la canzone che stai modificando non perdi niente: compare un avviso con \"Carica la nuova\".", guide: "modificare" },
        { who: "capi", icon: "bi-file-earmark-pdf", title: "PDF della canzone singola", text: "Le righe lunghe vanno a capo dentro il foglio, accordi compresi.", guide: "stampa" },
    ] },
    { v: 23, date: "21 dicembre 2026", items: [
        { who: "capi", icon: "bi-layout-split", title: "Testo e anteprima allineati", text: "Nell'editor ogni riga del testo sta accanto alla sua riga dell'anteprima, anche quando va a capo. Doppio tocco su un punto dell'anteprima: il cursore va lì nel testo; su un accordo lo seleziona.", guide: "modificare" },
        { who: "utenti", icon: "bi-layout-split", title: "Anteprima allineata quando proponi", text: "Quando proponi una canzone l'anteprima sta accanto al testo riga per riga; doppio tocco su un punto dell'anteprima e il cursore va lì.", guide: "proporre" },
    ] },
    { v: 22, date: "20 dicembre 2026", items: [
        { who: "tutti", icon: "bi-window-stack", title: "Menu e finestre nuovi", text: "Menu a tendina, finestre, campi e interruttori hanno tutti lo stesso stile. Gli interruttori accesi sono blu.", guide: "" },
        { who: "tutti", icon: "bi-broadcast", title: "Diretta senza ritardi", text: "Riaccendendo lo schermo, tornando all'app o quando torna internet, chi segue la diretta si rimette subito sulla canzone giusta.", guide: "esibizione" },
    ] },
    { v: 19, date: "20 dicembre 2026", items: [
        { who: "tutti", icon: "bi-sliders", title: "PDF nel tono giusto", text: "Prima di stampare compare l'elenco delle canzoni trasposte: per ognuna scegli con che accordi stamparla (di base come le hai trasposte).", guide: "stampa" },
        { who: "tutti", icon: "bi-list-ol", title: "Scalette in tempo reale", text: "Quando qualcuno cambia una scaletta, cambia subito su tutti i telefoni. Una canzone senza un tono suo nella scaletta prende quello salvato nella canzone.", guide: "scalette" },
        { who: "tutti", icon: "bi-file-earmark", title: "Una canzone per foglio", text: "Nuova opzione nei PDF: ogni canzone su una pagina nuova, oppure una dopo l'altra.", guide: "stampa" },
    ] },
];

// telefono già usato prima di questa versione? (lo guardo prima che l'app scriva qualcosa)
const usedBefore = (() => { try { return localStorage.length > 0; } catch (e) { return false; } })();
const getNum = (k) => { try { const v = parseInt(localStorage.getItem(k), 10); return isNaN(v) ? null : v; } catch (e) { return null; } };
const setNum = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* niente */ } };
const forRole = (it, admin) => it.who === "tutti" || (admin ? it.who === "capi" : it.who === "utenti");

function itemsSince(seenAll, seenCapi, admin) {
    return NEWS.map(g => ({ ...g, items: g.items.filter(it => {
        if (!forRole(it, admin)) return false;
        return it.who === "capi" ? g.v > seenCapi : g.v > seenAll;
    }) })).filter(g => g.items.length);
}

let open = null;

function showNews(groups, admin, { all = false, onDone = null } = {}) {
    if (open) { try { open.close(); } catch (e) { /* niente */ } }
    // versioni uscite lo stesso giorno: un solo gruppo
    groups = groups.reduce((acc, g) => {
        const last = acc[acc.length - 1];
        if (last && last.date === g.date) last.items = last.items.concat(g.items); else acc.push({ ...g, items: [...g.items] });
        return acc;
    }, []);
    const item = (it) => `<div class="news-item">
            <i class="bi ${it.icon} news-icon"></i>
            <div><div class="news-title">${it.title}${it.who === "capi" ? ' <span class="g-badge">capi</span>' : ""}</div>
            <div class="news-text">${it.text}</div>
            ${it.guide ? `<button type="button" class="news-how" data-guide="${it.guide}">Come si usa <i class="bi bi-arrow-right"></i></button>` : ""}</div>
        </div>`;
    const html = `<div class="news">
        <p class="news-intro">${all ? "Le novità degli ultimi aggiornamenti." : "Il canzoniere si è aggiornato. Ecco cosa c'è di nuovo dall'ultima volta:"}</p>
        ${groups.map((g, i) => `<details class="news-group"${i === 0 ? " open" : ""}><summary>${g.date}</summary>${g.items.map(item).join("")}</details>`).join("")}
        <div class="news-actions">
            <button type="button" class="app-btn app-btn-ghost" data-act="guide"><i class="bi bi-question-circle me-1"></i>Apri la guida</button>
            <button type="button" class="app-btn app-btn-primary" data-act="ok">Ho capito</button>
        </div>
    </div>`;
    open = openSheet({ title: "Novità", html, onClose: () => { open = null; if (onDone) onDone(); } });
    open.body.addEventListener("click", (e) => {
        const how = e.target.closest("[data-guide]"), act = e.target.closest("[data-act]");
        if (how || (act && act.dataset.act === "guide")) {
            const topic = how ? how.dataset.guide : "";
            open.close();
            setTimeout(() => window.openGuide && window.openGuide(topic || undefined), 50);
        } else if (act && act.dataset.act === "ok") open.close();
    });
}

// All'apertura (e dopo l'accesso come capo): novità non ancora viste da questo telefono
export function checkNews(admin) {
    let seenAll = getNum("newsSeen");
    if (seenAll === null) {
        if (!usedBefore) { setNum("newsSeen", APP_VERSION); setNum("newsSeenCapi", APP_VERSION); return; }   // telefono nuovo
        seenAll = FIRST_TRACKED - 1;
    }
    let seenCapi = getNum("newsSeenCapi");
    if (seenCapi === null) seenCapi = usedBefore ? Math.min(seenAll, FIRST_TRACKED - 1) : APP_VERSION;
    const groups = itemsSince(seenAll, seenCapi, admin);
    const done = () => { setNum("newsSeen", APP_VERSION); if (admin) setNum("newsSeenCapi", APP_VERSION); };
    if (!groups.length) return done();
    // non sopra un'esibizione o un'altra finestra aperta: riprovo alla prossima apertura
    const pv = document.getElementById("performView");
    if ((pv && !pv.hidden) || document.querySelector(".app-sheet-overlay, .modal.show")) return;
    showNews(groups, admin, { onDone: done });
}

// Dal menu: tutte le novità (per il tuo livello)
export function openNews() {
    const admin = document.body.classList.contains("user-admin");
    const groups = NEWS.map(g => ({ ...g, items: g.items.filter(it => forRole(it, admin)) })).filter(g => g.items.length);
    showNews(groups, admin, { all: true, onDone: () => { setNum("newsSeen", APP_VERSION); if (admin) setNum("newsSeenCapi", APP_VERSION); } });
}

window.checkNews = checkNews;
window.openNews = openNews;
