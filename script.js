import { initializeApp } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-app.js";
import { getFirestore, initializeFirestore, collection, getDocs, getDocsFromCache, doc, updateDoc as fsUpdateDoc, addDoc as fsAddDoc, deleteDoc as fsDeleteDoc, writeBatch as fsWriteBatch, deleteField, where, getDoc, setDoc, increment, arrayUnion, arrayRemove, enableMultiTabIndexedDbPersistence, disableNetwork, enableNetwork, onSnapshot, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, inMemoryPersistence } from "https://www.gstatic.com/firebasejs/9.22.0/firebase-auth.js";
import { extractChords, normalizeChord, transposeChord } from "./music-utils.js";
import { scanSongs, fixLyrics, describeChanges, isAutoFixable, ISSUES, suspiciousChords, analyzeKey, tidyChord, layoutLine, chordDisplay, lineWithoutChords, classifyBracket, isSameSong, parseChordLine, parseBracketChordLine } from "./song-doctor.js";
import { notify, appConfirm, appPrompt, openSheet, closeAllSheets } from "./ui.js";
import "./select-menu.js";   // menu a tendina tutti con lo stesso stile
import "./editor-sync.js";   // testo e anteprima affiancati: righe allineate, doppio tocco porta al testo
import "./chord-suggest.js"; // scrivendo [ propone gli accordi già usati nella canzone
import "./novita.js";        // dopo un aggiornamento: riquadro con le novità (per livello)
import { initBackup, maybeAutoBackup, listBackups, makeBackup, readBackup, backupState, BACKUP_RULES, BACKUP_DAYS, BACKUP_KEEP, backupDue, isDenied, errorText, pruneBackups, backupRunning } from "./backup-auto.js";
import "./guide.js";         // il punto di domanda: guida dell'app
import { chordInfo, guitarVoicings, ukuleleVoicings, chordDiagramSvg, capoOptions, pianoChordSvg } from "./chords.js";
import { TAG_GROUPS, TAG_LABEL, ALL_TAGS, suggestTags } from "./tags.js";
import { qrSvg } from "./qr.js";
import { detectPitch, noteInfo, nearestString, midiToFreq, centsBetween, TUNINGS, NOTE_NAMES } from "./tuner.js";

// --- 1. FUNZIONI DI UTILITÀ ---
function debounce(func, wait) {
    let timeout;
    return function(...args) {
        clearTimeout(timeout);
        timeout = setTimeout(() => func.apply(this, args), wait);
    };
}

// Evita che un titolo o un testo con "<...>" venga eseguito come HTML (es. proposte degli ospiti)
function escapeHtml(str) {
    return String(str ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
                            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
window.escapeHtml = escapeHtml;

// Testo da mettere dentro onclick="...('${...}')": prima l'escape per la stringa JS, poi per l'attributo HTML.
// Senza, una sezione con l'apostrofo (es. "Canti dell'alba") non si apriva.
function jsArg(str) {
    return escapeHtml(String(str ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r?\n/g, "\\n"));
}
window.jsArg = jsArg;

// Unico renderer del testo con accordi (editor, proposta, revisione): costruisce la stringa e la scrive una volta sola.
//   suspects: { likely, unusual } accordi fuori tonalità da sottolineare (solo admin)
//   marks:    true = evidenzia anche refusi e accordi non riconosciuti (solo admin)
//   withSource: true = ogni riga e ogni pezzo sanno dove stanno nel testo scritto (anteprima accanto al testo
//               da modificare: righe allineate e doppio tocco che porta al punto giusto, vedi editor-sync.js)
// Le annotazioni ([Rit.] [x2] [Chorus]) si scrivono in linea e restano visibili anche nascondendo gli accordi;
// due accordi troppo vicini ([Do][Sol]) vengono distanziati invece di sovrapporsi.
function lyricsToHtml(txt, transpose = 0, chordStyle = "", suspects = null, marks = false, withSource = false) {
    const likely = suspects && suspects.likely ? suspects.likely : (suspects instanceof Set ? suspects : null);
    const unusual = suspects && suspects.unusual ? suspects.unusual : null;
    const at = (seg) => withSource ? ` data-o="${seg.src}" data-e="${seg.end}"` : "";
    return (txt || "").split("\n").map((l, li) => {
        let line = layoutLine(l, transpose).map(seg => {
            if (seg.kind === "text") return (withSource ? `<span class="src-at" data-o="${seg.src}" hidden></span>` : "") + escapeHtml(seg.text);
            if (seg.kind === "pad") return `<span class="chord-pad">${seg.text}</span>`;
            if (seg.kind === "note") return `<span class="chord-note"${at(seg)}>${escapeHtml(seg.text)}</span>`;
            let cls = "", attr = chordStyle;
            const name = tidyChord(seg.raw);
            const why = suspects && suspects.why ? suspects.why.get(name) : null;
            const data = ` data-chord="${escapeHtml(name)}"`;
            if (likely && likely.has(name)) { cls = " chord-suspect"; attr = ` title="${escapeHtml(why || "Probabile errore: controlla")}"` + data; }
            else if (unusual && unusual.has(name)) { cls = " chord-unusual"; attr = ` title="${escapeHtml(why || "Accordo insolito per questa tonalità")}"` + data; }
            else if (marks && seg.cls.kind === "typo") { cls = " chord-typo"; attr = ` title="Scritto: ${escapeHtml(seg.raw.trim())} (la bacchetta lo corregge)"` + ` data-chord="${escapeHtml(seg.raw.trim())}" data-fix="${escapeHtml(seg.cls.suggestion)}"`; }
            else if (marks && seg.cls.kind === "unknown") { cls = " chord-unknown"; attr = ' title="Accordo non riconosciuto"' + ` data-chord="${escapeHtml(seg.raw.trim())}"`; }
            return `<span class="chord-span${cls}"${attr}${at(seg)}>${escapeHtml(seg.display)}</span>`;
        }).join("")
            .replace(/\*\*(.*?)\*\*/g, '<b>$1</b>')
            .replace(/__(.*?)__/g, '<i>$1</i>');
        return withSource ? `<div data-line="${li}">${line || '&nbsp;'}</div>` : `<div>${line || '&nbsp;'}</div>`;
    }).join("");
}

// Testo per LaTeX: caratteri speciali protetti, **grassetto** e __corsivo__ convertiti,
// accordi come \[accordo], annotazioni in corsivo. chordFn(contenuto) -> nome da stampare.
function latexEscape(t) {
    return String(t ?? "").replace(/\\/g, "\u0001").replace(/([&%$#_{}])/g, "\\$1")
        .replace(/~/g, "\\textasciitilde{}").replace(/\^/g, "\\textasciicircum{}").replace(/\u0001/g, "\\textbackslash{}");
}
function latexLine(line, chordFn) {
    const saved = [];
    let t = String(line ?? "").replace(/\[([^\[\]]*)\]/g, (w, inner) => {
        const k = classifyBracket(inner).kind;
        saved.push(k === "note" ? `\\textit{${latexEscape(inner.trim())}}` : k === "empty" ? "" : `\\[${chordFn(inner)}]`);
        return `\u0003${saved.length - 1}\u0004`;
    });
    t = t.replace(/\*\*(.*?)\*\*/g, "\u0005$1\u0006").replace(/__(.*?)__/g, "\u0007$1\u0008");
    t = latexEscape(t).replace(/\u0005/g, "\\textbf{").replace(/\u0007/g, "\\textit{").replace(/[\u0006\u0008]/g, "}");
    return t.replace(/\u0003(\d+)\u0004/g, (w, i) => saved[+i]);
}

// --- 2. DEFINIZIONE DELLA RICERCA ---
const debouncedGlobalSearch = debounce(() => {
    if (typeof window.performGlobalSearch === 'function') {
        window.performGlobalSearch();
    }
}, 300);

window.debouncedGlobalSearch = debouncedGlobalSearch;
window.extractChords = extractChords;

// --- CONFIGURAZIONE FIREBASE ---
const firebaseConfig = {
  apiKey: "AIzaSyD3Tew1Lp8nGe0vpwHyIlNGxsmLX6nZ7Qw",
  authDomain: "grancanzoniere-b74d2.firebaseapp.com",
  projectId: "grancanzoniere-b74d2",
  storageBucket: "grancanzoniere-b74d2.firebasestorage.app",
  messagingSenderId: "454613760216",
  appId: "1:454613760216:web:4dda3bdb5a400d1091ffad"
};

const app = initializeApp(firebaseConfig);
// Collegamento al database: se la rete del telefono blocca la connessione "in streaming" (succede con alcuni
// operatori e Wi-Fi) Firebase passa da solo a un'altra modalità, così scalette e diretta arrivano subito.
const db = (() => { try { return initializeFirestore(app, { experimentalAutoDetectLongPolling: true }); } catch (e) { return getFirestore(app); } })();
initBackup({ db, collection, doc, getDocs, getDoc, setDoc, deleteDoc, query, orderBy, limit });   // backup settimanale (backup-auto.js)
const auth = getAuth(app);

// --- REGISTRO DELLE MODIFICHE: tutte le scritture sul database passano da qui -----------------------------
// Prima di ogni modifica si tiene com'era (per canzoni, sezioni, scalette e proposte), così il registro
// mostra chi ha cambiato cosa e la modifica si può annullare entro 10 minuti. Le funzioni hanno lo stesso
// nome e lo stesso comportamento di quelle di Firebase: il resto dell'app non cambia.
const shadow = new Map();   // "songs/abc" -> dati come sono sul database
const LOGGED_COLS = ["songs", "sections", "setlists", "proposals"];
const deepCopy = (v) => { if (v === undefined) return undefined; try { return structuredClone(v); } catch (e) { return JSON.parse(JSON.stringify(v)); } };
const isPlainValue = (v) => v === null || typeof v !== "object" || Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype;
const sameValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function refPath(ref) { const p = ref.path || `${ref.col}/${ref.id}`; const i = p.lastIndexOf("/"); return { col: p.slice(0, i), id: p.slice(i + 1) }; }
const colPath = (c) => c.path || c.name;
function shadowFill(col, snap) { snap.forEach(d => shadow.set(`${col}/${d.id}`, deepCopy(d.data()))); }
const localList = (col) => ({ songs: allSongs, sections: allSections, setlists: allSetlists, proposals: allProposals })[col] || null;
function knownData(col, id) {
    const s = shadow.get(`${col}/${id}`);
    if (s) return s;
    const list = localList(col), o = list && list.find(x => x.id === id);
    if (!o) return null;
    const out = {};
    Object.keys(o).forEach(k => { if (k !== "id" && !k.startsWith("_")) out[k] = deepCopy(o[k]); });
    return out;
}
// Valori speciali (arrayUnion, deleteField...): dopo la scrittura prendo il valore che l'app ha nella sua lista
function resolvedData(col, id, data) {
    const out = {}, local = (localList(col) || []).find(x => x.id === id);
    Object.keys(data || {}).forEach(k => {
        const v = data[k];
        if (isPlainValue(v)) out[k] = deepCopy(v);
        else out[k] = local && local[k] !== undefined ? deepCopy(local[k]) : null;
    });
    return out;
}

async function updateDoc(ref, data) {
    const t0 = Date.now(), r = refPath(ref), before = deepCopy(knownData(r.col, r.id));
    const res = await fsUpdateDoc(ref, data);
    afterWrite(t0, [{ op: "update", ...r, data, before }]);
    return res;
}
async function addDoc(colRef, data) {
    const t0 = Date.now();
    const ref = await fsAddDoc(colRef, data);
    afterWrite(t0, [{ op: "create", col: colPath(colRef), id: ref.id, data, before: null }]);
    return ref;
}
async function deleteDoc(ref) {
    const t0 = Date.now(), r = refPath(ref), before = deepCopy(knownData(r.col, r.id));
    const res = await fsDeleteDoc(ref);
    afterWrite(t0, [{ op: "delete", ...r, data: null, before }]);
    return res;
}
function writeBatch(dbRef) {
    const b = fsWriteBatch(dbRef), ops = [];
    const rec = (op, ref, data) => { const r = refPath(ref); ops.push({ op, ...r, data, before: deepCopy(knownData(r.col, r.id)) }); };
    const api = {
        update(ref, data) { rec("update", ref, data); b.update(ref, data); return api; },
        set(ref, data, opts) { rec("set", ref, data); if (opts) b.set(ref, data, opts); else b.set(ref, data); return api; },
        delete(ref) { rec("delete", ref, null); b.delete(ref); return api; },
        async commit() { const t0 = Date.now(); const res = await b.commit(); afterWrite(t0, ops); return res; },
    };
    return api;
}

// Scritture fatte una dopo l'altra (entro 2 secondi) sono una sola azione: es. sezione + le sue canzoni
let lastLoggedEnd = 0, lastLoggedGroup = null;
function afterWrite(t0, ops) {
    const logged = ops.some(o => LOGGED_COLS.includes(o.col));
    let group = null;
    if (logged) {
        group = t0 - lastLoggedEnd < 2000 && lastLoggedGroup ? lastLoggedGroup : Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        lastLoggedEnd = Date.now(); lastLoggedGroup = group;
    }
    // dopo che il codice che ha scritto ha aggiornato le sue liste
    setTimeout(() => {
        try { if (logged) logChanges(group, ops.filter(o => LOGGED_COLS.includes(o.col))); } catch (e) { console.warn("Registro modifiche:", e); }
        ops.forEach(o => {
            const key = `${o.col}/${o.id}`;
            if (o.op === "delete") shadow.delete(key);
            else if (o.op === "create" || o.op === "set") shadow.set(key, resolvedData(o.col, o.id, o.data));
            else shadow.set(key, { ...(shadow.get(key) || {}), ...resolvedData(o.col, o.id, o.data) });
        });
    }, 0);
}

// --- VARIABILI GLOBALI ---
let isAdmin = false;
let isSuperAdmin = false;
let hasUnsavedChanges = false;
let allSongs=[], allSections=[], allProposals=[], allSetlists = [];
let currentCategory=null, currentSongId=null, currentTranspose=0, currentFontSize=16;
let editingSectionId=null, currentCoverUrl="", sectionOrder=[];
let favorites = JSON.parse(localStorage.getItem('scoutFavorites')) || [];
let currentSetlistId = null;
let autoScrollInterval = null;
let exportSectionOrder = [];
let isUserInteracting = false;
let exportSectionCovers = {};
let targetMergeSongId = null;
let mDuplicateWarning; // Variabile per il modale
let pendingMergeData = null;
let isFirstLoad = true;// Dove salviamo i dati in attesa di conferma
let persistenceOn = false; // canzoni salvate sul telefono per l'uso offline
const APP_START = performance.now();
// Attesa con frase del loader quando si cambia schermata. Prima era 300 ms a ogni click.
// 0 = schermate istantanee: le frasi compaiono comunque mentre si ricaricano i dati (loadData).
// Rimetti 300 per riavere la frase anche a ogni click.
const NAV_DELAY_MS = 0;
let currentRenderLimit = 30;
let currentRenderList = [];
// Loader phrases
const loaderPhrases = [
    "Osservo gli astri...", 
    "Accordo la chitarra...", 
    "Scaldo le corde vocali...",
    "Cerco il Nord...", 
    "Preparo il fuoco...", 
    "Consulto la mappa..." , 
    "Raccolgo la legna...", 
    "Cerco il capotasto...",
    "Monto la tenda...",
    "Allaccio gli scarponi...",
    "Ripasso gli accordi...",
    "Cerco il plettro...",
    "Srotolo il sacco a pelo...",
    "Ascolto il vento...",
    "Accendo la torcia...",
    "Scelgo la prossima canzone...",
    "Preparo il caffè sul fuoco...",
    "Esploro il sentiero...",
    "Pulisco il binocolo...",
    "Sistemo l'amaca...",
    "Aspetto l'alba...",
    "Ascolto i grilli...",
    "Aggiusto la bussola...",
    "Alimento la fiamma...",
    "Riempio la borraccia...",
    "Allineo i picchetti...",
    "Guardo il tramonto...",
    "Intaglio un legnetto...",
    "Annuso il profumo dei pini...",
    "Scrivo sul taccuino...",
    "Preparo la griglia...",
    "Inseguo le lucciole..."
];
let loaderInterval;
// --- FUNZIONE PER AGGIORNARE IL CONTATORE ---
window.updateTotalSongsCounter = () => {
    const countEl = document.getElementById("totalSongsCount");
    if (countEl) countEl.innerText = allSongs.length;
};
// Modals
let mLogin, mAddSong, mAddSection, mEditSection, mEditSongMeta, mConfirm, mExport, mSearchSetlist, mExportSetlist, mAddToSetlist, mCreateSetlist, mReviewProposal;

window.addEventListener('load', () => {
    startLoaderAnimation();
    manageDynamicBackgrounds();
    // il cielo vero sopra Feltre (cielo.js): prende il posto delle costellazioni disegnate a mano, che restano se non si carica
    setTimeout(() => import("./cielo.js").then(m => m.startSkyBackground()).catch(e => console.warn("Cielo non caricato:", e)), 200);
    
    // Inizializzazione Modali Bootstrap
    mLogin = new bootstrap.Modal(document.getElementById('loginModal'));
    mAddSong = new bootstrap.Modal(document.getElementById('addSongModal'));
    mAddSection = new bootstrap.Modal(document.getElementById('addSectionModal'));
    mEditSection = new bootstrap.Modal(document.getElementById('editSectionModal'));
    mEditSongMeta = new bootstrap.Modal(document.getElementById('editSongMetadataModal'));
    mConfirm = new bootstrap.Modal(document.getElementById('confirmationModal'));
    mExport = new bootstrap.Modal(document.getElementById('exportOptionsModal'));
    mSearchSetlist = new bootstrap.Modal(document.getElementById('searchForSetlistModal'));
    mExportSetlist = new bootstrap.Modal(document.getElementById('exportSetlistModal'));
    mAddToSetlist = new bootstrap.Modal(document.getElementById('addToSetlistModal'));
    mReviewProposal = new bootstrap.Modal(document.getElementById('reviewProposalModal'));
    mDuplicateWarning = new bootstrap.Modal(document.getElementById('duplicateWarningModal'));
    
    // NUOVO MODAL
    const createSetlistEl = document.getElementById('createSetlistModal');
    if(createSetlistEl) mCreateSetlist = new bootstrap.Modal(createSetlistEl);
});

// Variabile per evitare che l'inizializzazione riparta se richiamata più volte
let hasInitAnimStarted = false;

function startLoaderAnimation() {
    const textEl = document.getElementById('loaderText');
    if(!textEl) return;
    
    if (isFirstLoad) {
        // --- PRIMO AVVIO ---
        // SE l'animazione è già partita, FERMATI QUI. Non resettare il testo.
        if (hasInitAnimStarted) return;
        
        hasInitAnimStarted = true; // Segna che è partita
        
        // Reset e avvio scrittura
        if(loaderInterval) clearTimeout(loaderInterval);
        textEl.innerText = ""; 
        textEl.classList.add('typing-cursor'); 

        let phrase = "Inizializzazione...";
        let charIndex = 0;

        const typeEffect = () => {
            if (charIndex < phrase.length) {
                textEl.innerText += phrase[charIndex];
                charIndex++;
                // Velocità scrittura + pausa finale
                loaderInterval = setTimeout(typeEffect, 70); 
            }
        };
        typeEffect();

    } else {
        // --- CARICAMENTI SUCCESSIVI ---
        // Qui resettiamo sempre per mostrare una nuova frase random
        if(loaderInterval) clearTimeout(loaderInterval);
        
        const randomPhrase = loaderPhrases[Math.floor(Math.random() * loaderPhrases.length)];
        textEl.innerText = randomPhrase;
        textEl.classList.remove('typing-cursor'); 
    }
}
// AVVIO PERSISTENZA E DATI
// Canzoni salvate sul telefono (anche con l'app aperta in più schede)
enableMultiTabIndexedDbPersistence(db)
  .then(() => { persistenceOn = true; })
  .catch((err) => {
      console.warn("Persistenza offline non attiva:", err.code);
  })
  .finally(() => {
      setPersistence(auth, inMemoryPersistence)
        .then(() => console.log("Sessione In Memory"))
        .catch((error) => console.error("Errore auth:", error));

      onAuthStateChanged(auth, (user) => {
          
          // --- 1. NUOVA LOGICA PER I PERMESSI ---
          const adminEmails = ["marcobolge@gmail.com", "admin@gmail.com"];
          const superAdminEmails = ["marcobolge@gmail.com"]; 
          
          isAdmin = user && adminEmails.includes(user.email);
          isSuperAdmin = user && superAdminEmails.includes(user.email);
          
          document.body.classList.toggle('user-admin', isAdmin);
          document.body.classList.toggle('super-admin', isSuperAdmin);
          // novità dall'ultima volta (dopo che la pagina si è sistemata; per i capi anche le loro)
          setTimeout(() => { if (window.checkNews) window.checkNews(!!isAdmin); }, 1500);
          if (isAdmin) setTimeout(runAutoBackup, 6000);   // backup settimanale (se non è già stato provato)
          applyPreviewOnly();   // "Solo accordi sopra" vale solo per i capi
          // --------------------------------------
          
          const btnLogin = document.getElementById('btnLoginBtn');
          if(btnLogin) btnLogin.style.display = isAdmin ? 'none' : 'block'; 
          
          // --- 2. RESTO DELLA FUNZIONE ORIGINALE ---
          const btnAddTxt = document.getElementById('btnAddText');
          const btnSubmit = document.getElementById('btnSubmitSong');
          const infoProp = document.getElementById('proposalInfo');
          const propField = document.getElementById('proposerField');
          const prevCol = document.getElementById('previewContainerCol');
          const btnImportTxt = document.getElementById('importTxtBtn'); 

          if (isAdmin) {
              if(btnAddTxt) btnAddTxt.innerText = 'Aggiungi Canzone';
              if(btnSubmit) btnSubmit.innerText = 'Crea Subito';
              if(infoProp) infoProp.style.display = 'none';
              if(propField) propField.style.display = 'none';
              if(prevCol) prevCol.className = "col-md-7";
          } else {
              if(btnAddTxt) btnAddTxt.innerText = 'Proponi Canzone';
              if(btnSubmit) btnSubmit.innerText = 'Invia Proposta';
              if(infoProp) infoProp.style.display = 'block';
              if(propField) propField.style.display = 'block';
              if(prevCol) prevCol.className = "col-md-12";
          }

          // --- CONTROLLO VISIBILITÀ IMPORT TXT PER SUPERADMIN ---
          if (btnImportTxt) {
              if (isSuperAdmin) {
                  btnImportTxt.classList.remove('d-none');
                  btnImportTxt.classList.add('d-flex');
              } else {
                  btnImportTxt.classList.remove('d-flex');
                  btnImportTxt.classList.add('d-none');
              }
          }

          // Le proposte dopo le canzoni: al superadmin servono le canzoni già caricate per il conteggio
          loadData().then(() => { if (isAdmin) { proposalsReady = loadProposals(); loadReports(); } handleStartupLink(); watchSetlists(); watchReportFlags(); setTimeout(notifyNewSongsSinceLastVisit, 2500); setTimeout(runAutoBackup, 6000); });
      });
  });
window.loadData = loadData;
// --- CANZONI IN TEMPO REALE ------------------------------------------------------------------------------
// Le canzoni arrivano da un ascolto continuo invece che da una lettura sola: quando qualcuno corregge una
// canzone, su tutti i telefoni si aggiornano subito elenco, canzone aperta, esibizione/diretta e scalette.
// (Una sola lettura all'apertura come prima, poi solo le canzoni cambiate.)
let songsUnsub = null, songsFirst = null, lastSongsSnap = null;
function songsLive() {
    if (songsFirst) return songsFirst.then(() => lastSongsSnap);
    songsFirst = new Promise((resolve, reject) => {
        let done = false, waited = false;
        const finish = () => { if (!done && lastSongsSnap) { done = true; resolve(lastSongsSnap); } };
        setTimeout(() => { waited = true; finish(); }, 5000);
        try {
            songsUnsub = onSnapshot(collection(db, "songs"), { includeMetadataChanges: true }, (snap) => {
                const firstTime = !done;
                lastSongsSnap = snap;
                if (firstTime) {
                    // in linea aspetto i dati del server (la copia sul telefono può essere vecchia), al massimo 5 s
                    if (snap.metadata.fromCache && navigator.onLine && !waited) return;
                    return finish();
                }
                applySongChanges(snap.docChanges());
            }, (err) => {
                console.warn("Canzoni in tempo reale non disponibili:", err);
                if (!done) { done = true; songsFirst = null; songsUnsub = null; reject(err); }
            });
        } catch (e) { songsFirst = null; reject(e); }
    });
    return songsFirst;
}

// --- ULTIME AGGIUNTE -------------------------------------------------------------------------------------
// Nella home le canzoni entrate nel canzoniere negli ultimi 60 giorni; "Nuova" su quelle arrivate dopo l'ultima
// volta che hai aperto l'app (su un telefono nuovo: dopo 7 giorni fa). All'apertura un avviso con le nuove, e
// mentre l'app è aperta un avviso quando un capo ne aggiunge una.
const addedTime = (s) => Number(s.addedAt || s.createdAt) || 0;
const RECENT_DAYS = 60, RECENT_MAX = 6;
const sinceLastVisit = (() => {   // (localStorage diretto: qui lsGet non è ancora pronto)
    try { const v = JSON.parse(localStorage.getItem('lastVisitAt')); localStorage.setItem('lastVisitAt', JSON.stringify(Date.now())); return typeof v === "number" ? v : null; }
    catch (e) { return null; }
})();
const newSince = sinceLastVisit || (Date.now() - 7 * 86400000);
const isNewSong = (s) => addedTime(s) > newSince;
let recentExpanded = false, recentOpen = false;   // "Ultime aggiunte": chiuse finché non si tocca il tasto
function renderRecentSongs() {
    const box = document.getElementById("recentSection");
    if (!box) return;
    const from = Date.now() - RECENT_DAYS * 86400000;
    const list = allSongs.filter(s => addedTime(s) > from).sort((a, b) => addedTime(b) - addedTime(a));
    if (!list.length) { box.hidden = true; box.innerHTML = ""; return; }
    const shown = recentExpanded ? list : list.slice(0, RECENT_MAX);
    const nNew = list.filter(isNewSong).length;
    box.hidden = false;
    // chiuse finché non le apri (tasto): non ingombrano la pagina iniziale
    const toggle = `<button type="button" class="recent-toggle${recentOpen ? " open" : ""}" onclick="window.toggleRecentOpen()" aria-expanded="${recentOpen}">
        <i class="bi bi-stars"></i><span>Ultime aggiunte</span>
        ${nNew ? `<span class="new-badge">${nNew} ${nNew === 1 ? "nuova" : "nuove"}</span>` : `<span class="recent-count">${list.length}</span>`}
        <i class="bi bi-chevron-down recent-chev"></i></button>`;
    if (!recentOpen) { box.innerHTML = toggle; return; }
    box.innerHTML = `${toggle}
        <div class="list-group shadow-sm mt-2">${shown.map(s => `<button class="list-group-item list-group-item-action border-0 d-flex justify-content-between align-items-center gap-2" onclick="window.openEditor('${s.id}')">
            <div class="text-truncate"><strong>${escapeHtml(s.title)}</strong>${isNewSong(s) ? ' <span class="new-badge">Nuova</span>' : ""}
                <div class="small text-muted text-truncate">${escapeHtml([s.author, s.category].filter(Boolean).join(" · "))}</div></div>
            <small class="text-muted text-nowrap">${agoText(addedTime(s))}</small></button>`).join("")}</div>
        ${list.length > RECENT_MAX ? `<button type="button" class="recent-more" onclick="window.toggleRecentSongs()">${recentExpanded ? "Mostra meno" : `Mostra tutte (${list.length})`}</button>` : ""}`;
}
window.toggleRecentSongs = () => { recentExpanded = !recentExpanded; renderRecentSongs(); };
window.toggleRecentOpen = () => { recentOpen = !recentOpen; if (!recentOpen) recentExpanded = false; renderRecentSongs(); };
// avviso all'apertura: canzoni nuove dall'ultima volta
function notifyNewSongsSinceLastVisit() {
    if (!sinceLastVisit) return;
    const list = allSongs.filter(s => addedTime(s) > sinceLastVisit).sort((a, b) => addedTime(b) - addedTime(a));
    if (!list.length) return;
    const names = list.slice(0, 3).map(s => `«${s.title}»`).join(", ") + (list.length > 3 ? ` e altre ${list.length - 3}` : "");
    notify(list.length === 1 ? `Canzone nuova nel canzoniere: ${names}` : `${list.length} canzoni nuove dall'ultima volta: ${names}`, "info",
        { duration: 9000, actions: [{ label: list.length === 1 ? "Apri" : "Vedi", onClick: () => {
            if (list.length === 1) return window.openEditor(list[0].id);
            if (!document.getElementById("view-dashboard").classList.contains("active")) window.goHome();
            recentOpen = true; renderRecentSongs();
            setTimeout(() => { const b = document.getElementById("recentSection"); if (b) b.scrollIntoView({ behavior: "smooth", block: "start" }); }, 400);
        } }] });
}

function applySongChanges(changes) {
    if (!changes.length) return;
    const remote = new Set(), removed = new Set(), prevSaved = new Map();
    changes.forEach(ch => {
        const id = ch.doc.id, pending = ch.doc.metadata && ch.doc.metadata.hasPendingWrites;
        const i = allSongs.findIndex(x => x.id === id);
        if (ch.type === "removed") {
            if (i >= 0) allSongs.splice(i, 1);
            shadow.delete(`songs/${id}`);
            if (!pending) { removed.add(id); remote.add(id); }
            return;
        }
        const data = ch.doc.data();
        data.title = String(data.title ?? "");
        if (!pending) shadow.set(`songs/${id}`, deepCopy(data));   // per il registro delle modifiche
        if (data.title.startsWith("Info")) { if (i >= 0) allSongs.splice(i, 1); return; }
        if (i < 0) {
            allSongs.push({ id, ...data });
            // aggiunta adesso da un capo (non solo arrivata la copia dal server)
            if (!pending && Date.now() - addedTime(data) < 10 * 60000)
                notify(`Canzone nuova nel canzoniere: «${data.title}»`, "info", { duration: 8000, actions: [{ label: "Apri", onClick: () => window.openEditor(id) }] });
        }
        else {
            const old = allSongs[i];
            prevSaved.set(id, old.savedTranspose || 0);
            Object.keys(old).forEach(k => { if (k !== "id" && !(k in data)) delete old[k]; });
            Object.assign(old, data);
        }
        if (!pending) remote.add(id);    // le modifiche fatte da qui le ha già sistemate chi le ha fatte
    });
    if (remote.size) refreshSongViews(remote, removed, prevSaved);
}

function refreshSongViews(changed, removed, prevSaved = new Map()) {
    window.updateTotalSongsCounter();
    renderRecentSongs();
    const active = (id) => { const v = document.getElementById(id); return v && v.classList.contains("active"); };
    // elenco di una sezione: ridisegno tenendo la ricerca e quante canzoni erano mostrate
    if (active("view-list") && currentCategory) {
        const shown = currentRenderLimit;
        window.filterSectionList();
        while (currentRenderLimit < shown && currentRenderLimit < currentRenderList.length) window.loadMoreSongs();
    }
    // canzone aperta
    if (active("view-editor") && currentSongId && changed.has(currentSongId)) {
        const s = allSongs.find(x => x.id === currentSongId);
        if (!s || removed.has(currentSongId)) notify("Questa canzone è stata eliminata da un altro telefono.", "warning");
        else if (hasUnsavedChanges) {
            notify("Questa canzone è stata modificata da un altro telefono. Le tue modifiche non salvate sono ancora qui.", "warning",
                { actions: [{ label: "Carica la nuova", onClick: () => { hasUnsavedChanges = false; window.openEditor(s.id); } }] });
        } else {
            const ed = document.getElementById("lyricsEditor");
            // il tono segue quello salvato, se non l'avevi cambiato tu
            const followSaved = !prevSaved.has(s.id) || currentTranspose === prevSaved.get(s.id);
            document.getElementById("editorTitle").innerText = s.title;
            document.getElementById("editorAuthor").innerText = s.author || "";
            document.getElementById("editorMeta").innerText = [s.description, s.year ? `(${s.year})` : ""].filter(Boolean).join(" - ");
            try { renderEditorTags(s); renderEditorReports(s); } catch (e) { /* niente */ }
            if (ed && ed.value !== (s.lyrics || "")) ed.value = s.lyrics || "";
            if (followSaved) {
                currentTranspose = s.savedTranspose || 0;
                document.getElementById("toneDisplay").innerText = currentTranspose === 0 ? "0" : (currentTranspose > 0 ? "+" : "") + currentTranspose;
            }
            window.renderPreview();
            notify("Canzone aggiornata.", "info", { duration: 2000 });
        }
    }
    // esibizione / diretta: ridisegno la canzone in corso (e la "prossima") senza perdere il punto
    if (perform && perform.list.some(it => changed.has(it.id))) renderPerform(true);
    // scaletta aperta
    const sl = currentSetlistId && allSetlists.find(x => x.id === currentSetlistId);
    if (sl && active("view-setlists") && sl.songs.some(it => changed.has(itemId(it)))) refreshSetlistViews(new Set([sl.id]));
}

async function loadData() {
    const reloadStart = performance.now();
    // Ricaricamenti successivi (dopo un salvataggio, un login...): frase random mentre arrivano i dati
    if (!isFirstLoad) {
        const ov = document.getElementById("loadingOverlay");
        if (ov) { ov.style.display = "flex"; startLoaderAnimation(); }
    }
    try {
        // Le tre letture partono insieme invece che una dopo l'altra
        const readCol = (name) => navigator.onLine ? getDocs(collection(db, name))
            : getDocsFromCache(collection(db, name)).catch(() => getDocs(collection(db, name)));
        const [secSnap, songSnap, setlistSnap] = await Promise.all([
            readCol("sections"),
            songsLive().catch(() => readCol("songs")),   // canzoni: ascolto in tempo reale (vedi sotto)
            readCol("setlists")
        ]);
        allSections = [];
        shadowFill("sections", secSnap); shadowFill("songs", songSnap); shadowFill("setlists", setlistSnap);   // per il registro delle modifiche
        secSnap.forEach(d => { const data = d.data(); data.name = String(data.name ?? ""); allSections.push({id: d.id, ...data}); });

        allSongs = [];
        songSnap.forEach(d => {
            const data = d.data();
            data.title = String(data.title ?? ""); // un documento senza titolo prima bloccava tutto il caricamento
            if(!data.title.startsWith("Info")) allSongs.push({id: d.id, ...data})
        });
        
        allSetlists = [];
        setlistSnap.forEach(d => allSetlists.push({id: d.id, ...d.data()}));
        allSetlists.forEach(sl => { sl.name = String(sl.name ?? ""); if (!Array.isArray(sl.songs)) sl.songs = []; });
        allSetlists.sort((a,b) => a.name.localeCompare(b.name));

        window.updateTotalSongsCounter();
        setTimeout(refreshTagsUi, 50);   // proposte di etichette: dopo aver mostrato la pagina

        allSections.sort((a, b) => {
            // Se order non esiste, mettilo in fondo (9999)
            const orderA = (a.order !== undefined && a.order !== null) ? a.order : 9999;
            const orderB = (b.order !== undefined && b.order !== null) ? b.order : 9999;
        
            // Se l'ordine è diverso, usa quello
            if (orderA !== orderB) {
                return orderA - orderB;
            }
            // Altrimenti (se hanno lo stesso ordine o nessuno dei due lo ha), usa l'alfabetico
            return a.name.localeCompare(b.name);
        });
        sectionOrder = allSections.map(s => s.name); 

        // --- INIZIO MODIFICA: BLOCCO IF AGGIORNATO ---
        const viewSetlists = document.getElementById('view-setlists');
        const viewManage = document.getElementById('view-manage-sections');

        if (viewSetlists && viewSetlists.classList.contains('active')) {
            window.renderSetlistsList();
            if(currentSetlistId) window.renderActiveSetlistSongs();
        } 
        else if (viewManage && viewManage.classList.contains('active')) {
            // SEI IN GESTIONE SEZIONI: NON FARE NULLA (Resta qui)
            window.renderManageSections();
        } 
        else if (!currentCategory) {
            window.renderDashboard(); 
        } 
        else {
            window.openList(currentCategory); 
        }

    } catch(e) { 
            console.error("Errore caricamento:", e);
            window.showToast("Errore caricamento: " + e.message, 'danger');
        } finally {
            const loader = document.getElementById("loadingOverlay");
            if(loader) {
                // Il tempo torna a 2000ms per dare il tempo alla scritta di finire
                // Scompare appena l'animazione ha finito di scrivere
                // Prima: +1,5 s DOPO l'arrivo dei dati. Ora: l'animazione dura al massimo 1,3 s dall'apertura,
                // e se i dati arrivano più tardi non si aggiunge altra attesa
                let displayDuration = isFirstLoad ? Math.max(0, 1300 - (performance.now() - APP_START))
                                                  : Math.max(0, 300 - (performance.now() - reloadStart)); // la frase resta leggibile
                
                setTimeout(() => {
                    loader.style.display = "none";
                    if(loaderInterval) clearTimeout(loaderInterval);
                    isFirstLoad = false; // Importante: ora i prossimi caricamenti useranno le frasi random
                }, displayDuration);
            }
        }
    }

async function loadProposals() {
    if(!isAdmin) return;
    const snap = await getDocs(collection(db, "proposals"));
    shadowFill("proposals", snap);
    allProposals=[]; 
    snap.forEach(d=>allProposals.push({id:d.id, _isProposal: true, ...d.data()}));
    
    // Se è Superadmin, includi anche le canzoni già nel canzoniere che aspettano conferma
    if (isSuperAdmin) {
        const songsToReview = allSongs.filter(s => s.needsSuperAdminReview === true);
        songsToReview.forEach(s => allProposals.push({...s, _isSongReview: true}));
    }

    const b = document.querySelectorAll('#proposalsBadge');
    b.forEach(el => {
        if(allProposals.length>0){ el.innerText=allProposals.length; el.style.display='inline-block';}
        else{ el.style.display='none'; }
    });
}

window.renderDashboard = () => {
    // SE NON È IL PRIMO AVVIO: Mostra overlay e frase random (solo se NAV_DELAY_MS > 0)
    if (!isFirstLoad && NAV_DELAY_MS > 0) {
        document.getElementById("loadingOverlay").style.display = "flex";
        startLoaderAnimation(); 
    }

    // Se è il primo avvio, renderizziamo subito (tempo 0) sotto lo schermo nero.
    const waitTime = isFirstLoad ? 0 : NAV_DELAY_MS;

    setTimeout(() => {
        switchView('view-dashboard');
        document.getElementById('globalSearch').value="";
        
        const favC=document.getElementById("favoritesContainer");
        const favS=document.getElementById("favoritesSection");
        const favs=allSongs.filter(s=>favorites.includes(s.id));
        if(favs.length>0){
            favS.style.display='block';
            favC.innerHTML=favs.map(s=>`<button class="list-group-item list-group-item-action border-0 d-flex justify-content-between align-items-center" onclick="window.openEditor('${s.id}')"><div><i class="bi bi-star-fill text-warning me-2"></i> <strong>${escapeHtml(s.title)}</strong>${songTagsHtml(s)}</div><small class="text-muted">${escapeHtml(s.author || '')}</small></button>`).join('');
        } else favS.style.display='none';
        renderRecentSongs();

        const c = document.getElementById("categoriesContainer"); 
        
        if(allSections.length===0) {
            c.innerHTML=`<div class="text-center text-muted">Nessuna sezione presente.</div>`;
        } else {
            let htmlContent = ""; // <-- Prepariamo il testo
            
            allSections.forEach(sec => {
                const sectionSongs = allSongs.filter(s => s.category === sec.name);
                const count = sectionSongs.length;
                const bg = sec.coverUrl ? `background-image:url('${sec.coverUrl}')` : "";
                const ico = sec.coverUrl ? "" : `<i class="bi bi-music-note-beamed cat-icon"></i>`;
                
                let adminStatsHtml = "";
                
                if (isAdmin) {
                    // pallini: verde = a posto, giallo = senza accordi, rosso = segnalata (vedi songDot)
                    let countGreen = 0;  
                    let countYellow = 0; 
                    let countRed = 0;    
                    
                    sectionSongs.forEach(s => {
                        const st = songStatus(s);
                        if (st === "red") countRed++;
                        else if (st === "yellow") countYellow++;
                        else countGreen++;
                    });
                    
                    adminStatsHtml = `
                        <div class="mt-2 d-flex justify-content-center gap-3 small border-top border-secondary pt-2">
                            <span title="Nessuna segnalazione" class="text-white-50 d-flex align-items-center">
                                <span class="status-dot status-green m-0 me-1"></span>${countGreen}
                            </span>
                            <span title="Senza accordi" class="text-white-50 d-flex align-items-center">
                                <span class="status-dot status-yellow m-0 me-1"></span>${countYellow}
                            </span>
                            <span title="Segnalate" class="text-white-50 d-flex align-items-center">
                                <span class="status-dot status-red m-0 me-1"></span>${countRed}
                            </span>
                        </div>
                    `;
                }
                
                htmlContent += `
                <div class="col-md-4 col-sm-6">
                    <div class="category-card shadow-sm">
                        <div class="cat-cover" style="${bg}" onclick="window.openList('${jsArg(sec.name)}')">${ico}</div>
                        <div class="p-3 text-center" onclick="window.openList('${jsArg(sec.name)}')">
                            <h5 class="fw-bold mb-1 text-truncate">${escapeHtml(sec.name)}</h5>
                            <small class="text-muted">${count} canzoni</small>
                            ${adminStatsHtml}
                        </div>
                    </div>
                </div>`;
            });
            
            // Stampa a schermo tutto assieme
            c.innerHTML = htmlContent;
        }

        renderSearchFilters();
        if (filtersActive()) window.performGlobalSearch();

        // NASCONDI OVERLAY SOLO SE NON E' IL PRIMO AVVIO
        // (Al primo avvio ci pensa la funzione loadData dopo 3 secondi)
        if (!isFirstLoad) {
            document.getElementById("loadingOverlay").style.display = "none";
        }
    }, waitTime);
};
// --- RICERCA: titolo, autore e parole del testo (senza accenti né punteggiatura) ---
// Modalità: tutto / titolo / autore / testo. Ordine: titolo che inizia con la ricerca, titolo che la contiene,
// autore, poi testo (frase esatta prima delle parole sparse). Per il testo si vede la riga trovata.
let searchMode = (() => { try { return localStorage.getItem('searchMode') || 'all'; } catch (e) { return 'all'; } })();
const searchCache = new WeakMap();
function searchFields(s) {
    let c = searchCache.get(s);
    if (c && c.src === s.lyrics && c.t0 === s.title && c.a0 === s.author) return c;
    const lines = (s.lyrics || "").split("\n")
        .filter(l => !parseChordLine(l) && !parseBracketChordLine(l))           // le righe di soli accordi non sono testo
        .map(l => lineWithoutChords(l).replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
    const linesN = lines.map(robustNormalize);
    c = { src: s.lyrics, t0: s.title, a0: s.author, t: robustNormalize(s.title), a: robustNormalize(s.author || ""), lines, linesN, all: " " + linesN.join(" | ") + " " };
    searchCache.set(s, c);
    return c;
}
const ACCENTS = { a: "aàáâä", e: "eèéêë", i: "iìíîï", o: "oòóôö", u: "uùúûü", c: "cç", n: "nñ" };
// Evidenzia le parole cercate nel testo originale (accenti e apostrofi compresi)
function highlight(text, words) {
    const pats = words.filter(Boolean).map(w => [...w].map(ch => {
        const cls = ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return cls;
    }).join("[^\\p{L}\\p{N}\\s]*"));
    if (!pats.length) return escapeHtml(text);
    const re = new RegExp(pats.join("|"), "giu");
    let out = "", last = 0, m;
    while ((m = re.exec(text)) !== null) {
        if (!m[0]) { re.lastIndex++; continue; }
        out += escapeHtml(text.slice(last, m.index)) + "<mark>" + escapeHtml(m[0]) + "</mark>";
        last = m.index + m[0].length;
    }
    return out + escapeHtml(text.slice(last));
}
function matchSong(s, q, words, mode) {
    const f = searchFields(s);
    const all = (str) => words.every(w => str.includes(w));
    if (mode === 'all' || mode === 'title') {
        if (f.t.startsWith(q)) return { score: 100, where: 'title' };
        if (f.t.includes(q)) return { score: 90, where: 'title' };
        if (all(f.t)) return { score: 80, where: 'title' };
    }
    if (mode === 'all' || mode === 'author') {
        if (f.a && f.a.includes(q)) return { score: 70, where: 'author' };
        if (f.a && all(f.a)) return { score: 60, where: 'author' };
    }
    if (mode === 'all' && all(f.t + " " + f.a)) return { score: 55, where: 'title' };
    if (mode === 'all' || mode === 'lyrics') {
        let idx = f.linesN.findIndex(l => l.includes(q));
        if (idx >= 0) return { score: 40, where: 'lyrics', line: f.lines[idx] };
        if (all(f.all)) {
            idx = f.linesN.findIndex(l => l.includes(words[0]));
            return { score: 30, where: 'lyrics', line: idx >= 0 ? f.lines[idx] : "" };
        }
    }
    return null;
}
// Riga trovata accorciata attorno alla parola cercata
function snippetAround(line, word) {
    if (line.length <= 90) return line;
    const pos = Math.max(0, robustNormalize(line).indexOf(word));
    const start = Math.max(0, pos - 30);
    return (start > 0 ? "…" : "") + line.slice(start, start + 90) + (start + 90 < line.length ? "…" : "");
}
window.setSearchMode = (mode) => {
    searchMode = mode;
    try { localStorage.setItem('searchMode', mode); } catch (e) {}
    document.querySelectorAll('#searchModes button').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    const input = document.getElementById('globalSearch');
    if (input) {
        input.placeholder = { all: "Cerca titolo, autore o parole del testo...", title: "Cerca per titolo...", author: "Cerca per autore...", lyrics: "Cerca una frase del testo..." }[mode];
        if (input.value.trim()) window.performGlobalSearch();
    }
};
window.addEventListener('load', () => window.setSearchMode(searchMode));

window.performGlobalSearch = () => {
    // Ignora accenti e punteggiatura: "perche" trova "Perché"
    const q = robustNormalize(document.getElementById('globalSearch').value);
    if (!q && !filtersActive()) { window.renderDashboard(); return; }
    const words = q ? q.split(" ").filter(Boolean) : [];

    // Trova TUTTI i risultati, i migliori prima (solo tra le canzoni con le etichette scelte)
    const allRes = allSongs.filter(matchFilters).map(s => ({ s, m: q ? matchSong(s, q, words, searchMode) : { score: 0, where: 'tags' } })).filter(x => x.m)
        .sort((x, y) => y.m.score - x.m.score || x.s.title.localeCompare(y.s.title));
    document.getElementById("favoritesSection").style.display = 'none';

    // Taglia l'array per mostrare solo i primi 30 risultati (sfogliando per etichetta: tutte)
    const maxShown = q ? 30 : 400;
    const res = allRes.slice(0, maxShown);

    let htmlContent = (filtersActive() ? `<div class="col-12 filters-summary">${filtersSummary(allRes.length)}</div>` : "") + (res.length ? res.map(({ s, m }) => {
        let badgeHtml = "";
        
        // PALLINO (solo capi): verde = nessuna segnalazione, giallo = senza accordi, rosso = segnalata
        badgeHtml = songDot(s);

        // LOGICA BOLLINO TONALITÀ
        let transBadge = "";
        if (s.savedTranspose && s.savedTranspose !== 0) {
            const sign = s.savedTranspose > 0 ? "+" : "";
            transBadge = `<span class="badge bg-secondary bg-opacity-25 text-white border border-secondary ms-2" style="font-size: 0.75rem;">${sign}${s.savedTranspose}</span>`;
        }

        const titleHtml = m.where === 'title' ? highlight(s.title, words) : escapeHtml(s.title);
        const authorHtml = m.where === 'author' ? highlight(s.author || '', words) : escapeHtml(s.author || '');
        const snippet = m.where === 'lyrics' && m.line
            ? `<div class="search-snippet"><i class="bi bi-text-paragraph me-1"></i>${highlight(snippetAround(m.line, words[0]), words)}</div>` : "";

        return `<div class="col-12"><div class="card shadow-sm border-0" onclick="window.openEditor('${s.id}')" style="cursor:pointer">
            <div class="card-body d-flex justify-content-between align-items-center">
                <div class="search-hit" style="min-width:0">
                    <h6 class="fw-bold mb-0">${titleHtml} ${badgeHtml} ${transBadge}</h6>
                    <small>${authorHtml} <span class="badge bg-light text-dark ms-2">${escapeHtml(s.category)}</span></small>
                    ${songTagsHtml(s)}
                    ${snippet}
                </div>
                <i class="bi bi-chevron-right text-muted"></i>
            </div>
        </div></div>`;
    }).join('') : `<div class="text-center mt-4">Nessun risultato${q && searchMode !== 'all' ? ` cercando solo per ${({ title: "titolo", author: "autore", lyrics: "testo" })[searchMode]} — <a href="#" onclick="window.setSearchMode('all'); return false;">cerca ovunque</a>` : ""}${filtersActive() ? ` con questi filtri — <a href="#" onclick="window.clearTagFilters(); return false;">togli i filtri</a>` : ""}.</div>`);

    // Se ci sono più di 30 risultati, aggiungi un avviso alla fine della lista
    if (allRes.length > maxShown) {
        htmlContent += `
        <div class="col-12 text-center text-muted mt-3 mb-4 small">
            <i class="bi bi-info-circle me-1"></i> Trovate altre ${allRes.length - maxShown} canzoni. Continua a digitare per affinare la ricerca.
        </div>`;
    }

    document.getElementById("categoriesContainer").innerHTML = htmlContent;
};
window.openList = (cat) => {
    if (!isFirstLoad && NAV_DELAY_MS > 0) {
        document.getElementById("loadingOverlay").style.display = "flex";
        startLoaderAnimation();
    }
    
    const waitTime = isFirstLoad ? 0 : NAV_DELAY_MS;

    setTimeout(() => {
        currentSetlistId = null;
        currentCategory = cat; 
        switchView('view-list'); 
        
        const sectionSongs = allSongs.filter(s => s.category === cat);
        
        document.getElementById("listTitle").innerHTML = `
            ${escapeHtml(cat)} <span class="badge bg-primary rounded-pill ms-2" style="font-size: 0.5em; vertical-align: middle; opacity: 0.8;">
                ${sectionSongs.length}
            </span>`; 
            
        document.getElementById("sectionSearchBox").value = ""; 
        window.renderList(sectionSongs); 
        
        if (!isFirstLoad) {
            document.getElementById("loadingOverlay").style.display = "none";
        }
    }, waitTime);
};
window.filterSectionList = () => {
    const q = robustNormalize(document.getElementById("sectionSearchBox").value);
    window.renderList(allSongs.filter(s => s.category === currentCategory && robustNormalize(s.title + " " + (s.author || "")).includes(q)));
};

window.renderList = (songs, isAppending = false) => {
    const c = document.getElementById("songListContainer"); 
    
    // Se è il primo caricamento della lista (non stiamo premendo "Mostra altre")
    if (!isAppending) {
        currentRenderLimit = 30; // Resetta il limite a 30
        // Salva la lista ordinata nella variabile globale
        currentRenderList = [...songs].sort((a, b) => a.title.localeCompare(b.title));
        c.innerHTML = ""; // Svuota il contenitore
    }
    
    let htmlContent = ""; 
    
    // Prendiamo solo il blocco di canzoni da mostrare (es. da 0 a 30, o da 30 a 60)
    const songsToShow = currentRenderList.slice(
        isAppending ? currentRenderLimit - 30 : 0, 
        currentRenderLimit
    );
    
    songsToShow.forEach(s => {
        let badgeHtml = "";
        
        badgeHtml = songDot(s);   // solo capi: verde = nessuna segnalazione, giallo = senza accordi, rosso = segnalata

        let transBadge = "";
        if (s.savedTranspose && s.savedTranspose !== 0) {
            const sign = s.savedTranspose > 0 ? "+" : "";
            transBadge = `<span class="badge bg-secondary bg-opacity-25 text-white border border-secondary ms-2" style="font-size: 0.75rem;">${sign}${s.savedTranspose}</span>`;
        }

        htmlContent += `
            <button class="list-group-item list-group-item-action p-3 border-0 mb-1 rounded shadow-sm" onclick="window.openEditor('${s.id}')">
                <div class="d-flex w-100 justify-content-between align-items-center">
                    <div><h6 class="mb-1 fw-bold">${escapeHtml(s.title)} ${badgeHtml} ${transBadge}${isNewSong(s) ? ' <span class="new-badge">Nuova</span>' : ""}</h6>${songTagsHtml(s)}</div>
                    <small class="text-muted">${escapeHtml(s.author || '')}</small>
                </div>
            </button>`;
    });

    // Inseriamo l'HTML generato
    if (!isAppending) {
        c.innerHTML = htmlContent;
    } else {
        // Se stiamo aggiungendo, rimuoviamo il vecchio bottone e accodiamo le nuove canzoni
        const oldBtn = document.getElementById("loadMoreBtn");
        if (oldBtn) oldBtn.remove();
        c.insertAdjacentHTML('beforeend', htmlContent);
    }

    // Se ci sono ancora canzoni nascoste, creiamo il pulsante per caricare le successive
    if (currentRenderLimit < currentRenderList.length) {
        const remaining = currentRenderList.length - currentRenderLimit;
        c.insertAdjacentHTML('beforeend', `
            <button id="loadMoreBtn" class="btn btn-outline-secondary w-100 my-3 fw-bold rounded shadow-sm" onclick="window.loadMoreSongs()">
                <i class="bi bi-chevron-down me-2"></i> Mostra altre ${remaining > 30 ? 30 : remaining} canzoni...
            </button>
        `);
    }
};

// Nuova funzione richiamata dal bottone "Mostra altre"
window.loadMoreSongs = () => {
    currentRenderLimit += 30;
    window.renderList(currentRenderList, true);
};
window.openEditor = (id, opts) => {   // opts (facoltativo): { trans } per aprirla in un altro tono
    if (NAV_DELAY_MS > 0) document.getElementById("loadingOverlay").style.display = "flex";

    setTimeout(() => {
        currentSongId=id; 
        const s=allSongs.find(x=>x.id===id);
        if (!s) { document.getElementById("loadingOverlay").style.display = "none"; return showToast("Canzone non trovata", "warning"); }
        switchView('view-editor');
        window.scrollTo(0, 0);
        document.getElementById("editorTitle").innerText=s.title;
        document.getElementById("editorAuthor").innerText=s.author || ""; // prima: "undefined" se mancava l'autore
        
        let metaText = [];
        if(s.description) metaText.push(s.description);
        if(s.year) metaText.push(`(${s.year})`);
        document.getElementById("editorMeta").innerText = metaText.join(" - ");
        renderEditorTags(s);
        renderEditorReports(s);

        const editor = document.getElementById("lyricsEditor");
        editor.value = s.lyrics || "";
        hasUnsavedChanges = false; 
        editor.oninput = () => { hasUnsavedChanges = true; window.renderPreview(); };

        currentTranspose = opts && Number.isFinite(opts.trans) ? opts.trans : (s.savedTranspose || 0); 
        const sign = currentTranspose > 0 ? "+" : "";
        document.getElementById("toneDisplay").innerText = currentTranspose === 0 ? "0" : sign + currentTranspose;

        updateFavIcon(); 
        window.renderPreview();
        if (autoScrollInterval) window.toggleAutoScroll();

        // Se la canzone ha accordi/testo da sistemare, il bottone Auto-correggi diventa giallo
        const btnFix = document.getElementById("btnAutoFix");
        if (btnFix) {
            const needsFix = isAdmin && isAutoFixable(s, { typos: true, merge: true, fill: true });
            btnFix.classList.toggle("btn-warning", needsFix);
            btnFix.classList.toggle("btn-outline-dark", !needsFix);
        }

        document.getElementById("loadingOverlay").style.display = "none";
    }, NAV_DELAY_MS);
};

window.renderPreview = () => {
    const txt = document.getElementById("lyricsEditor").value;
    const div = document.getElementById("previewArea");
    div.style.fontSize = currentFontSize + 'px';
    const song = allSongs.find(x => x.id === currentSongId);
    const capo = capoFor(currentSongId, currentTranspose);
    div.innerHTML = (capo ? capoBannerHtml(capo) : "")
        + lyricsToHtml(txt, currentTranspose - capo, "", isAdmin ? suspiciousChords(txt, song && song.chordOk) : null, isAdmin, true);
    updateCapoUi(txt);
};

// Tocco su un accordo: diagramma per chitarra e ukulele; per l'admin anche il motivo della segnalazione
// (accanto al testo da modificare aspetta un attimo: se è un doppio tocco si va al punto del testo, vedi editor-sync.js)
let pendingChordSheet = null;
window.cancelPendingChordSheet = () => { clearTimeout(pendingChordSheet); pendingChordSheet = null; };
document.addEventListener("click", (e) => {
    const el = e.target.closest("#previewArea .chord-span, #performBody .chord-span, .snippet-chord");
    if (!el) return;
    const flagged = isAdmin && !!el.closest("#previewArea") && el.matches(".chord-suspect, .chord-unusual, .chord-typo, .chord-unknown");
    if (el.closest("[data-src-linked]")) {
        window.cancelPendingChordSheet();
        pendingChordSheet = setTimeout(() => { pendingChordSheet = null; openChordSheet(el, flagged); }, 350);
        return;
    }
    openChordSheet(el, flagged);
});

window.markChordOk = async (name, undo = false) => {
    const s = allSongs.find(x => x.id === currentSongId);
    if (!s || !isAdmin) return;
    try {
        await updateDoc(doc(db, "songs", s.id), { chordOk: undo ? arrayRemove(name) : arrayUnion(name) });
        const list = new Set(s.chordOk || []);
        if (undo) list.delete(name); else list.add(name);
        s.chordOk = [...list];
        window.renderPreview();
        if (!undo) notify(`${name} segnato come giusto in "${s.title}".`, "success", { actions: [{ label: "Annulla", primary: false, onClick: () => window.markChordOk(name, true) }] });
    } catch (err) {
        notify("Non sono riuscito a salvare: " + err.message, "danger");
    }
};

// --- MAIL AL SUPERADMIN -----------------------------------------------------------------------------------------------
// Proposte, segnalazioni e canzoni che un admin manda in conferma: parte una mail al superadmin tramite lo script Google
// (Apps Script, il codice è in apps-script/Notifiche.gs). Senza rete la mail aspetta sul telefono e parte appena torna.
const MAIL_HOOK = "https://script.google.com/macros/s/AKfycbw1TocZsi7wb_3zu7QZcIM9-71Cng6sM78n_UdhOJVVI3Fw6pkp5yyyaYP9JKPlpyX8/exec";
const MAIL_QUEUE = "pendingMails";
const appLink = (params) => `${location.origin}${location.pathname}?${params}`;
async function postMail(payload) {
    // "no-cors": la risposta non si legge, ma la richiesta arriva; fallisce solo senza rete
    await fetch(MAIL_HOOK, { method: "POST", mode: "no-cors", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(payload) });
}
function queueMail(payload) {
    const q = lsGet(MAIL_QUEUE, []);
    q.push(payload);
    lsSet(MAIL_QUEUE, q.slice(-20));
}
let mailFlushing = false;
async function flushMailQueue() {
    if (mailFlushing || !navigator.onLine) return;
    const q = lsGet(MAIL_QUEUE, []);
    if (!q.length) return;
    mailFlushing = true;
    try {
        while (q.length) {
            try { await postMail(q[0]); } catch (e) { break; }
            q.shift();
            lsSet(MAIL_QUEUE, q);
        }
    } finally { mailFlushing = false; }
}
window.addEventListener("online", () => setTimeout(flushMailQueue, 2000));
setTimeout(flushMailQueue, 8000);

// tipo: "proposta" | "segnalazione" | "revisione". I campi titolo/autore/categoria servono anche allo script vecchio.
function notifySuperadmin({ tipo, canzone = "", autoreCanzone = "", categoria = "", da = "", dettagli = "", link = "" }) {
    if (isSuperAdmin) return;   // quello che fa il superadmin non gli arriva per mail
    const head = { proposta: "", segnalazione: "Segnalazione: ", revisione: "Da confermare: " }[tipo] || "";
    const payload = {
        tipo, canzone, autoreCanzone, categoria, da, dettagli, link: link || appLink("apri=proposte"),
        quando: new Date().toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }),
        titolo: head + canzone, autore: da, // compatibilità con lo script di prima
    };
    if (!navigator.onLine) return queueMail(payload);
    postMail(payload).catch(() => queueMail(payload));
}

window.handleSongSubmission = async () => {
    // 1. RECUPERO DATI
    const t = document.getElementById("propTitle").value.trim() || document.getElementById("newSongTitle").value.trim();
    const a = document.getElementById("propAuthor").value.trim() || document.getElementById("newSongAuthor").value.trim(); 
    const c = document.getElementById("propCategory").value || document.getElementById("newSongCategorySelect").value; 
    const l = document.getElementById("propLyrics").value || document.getElementById("newSongLyrics").value; 
    const p = document.getElementById("propUser").value.trim() || document.getElementById("newSongProposer").value.trim();
    const d = document.getElementById("propDesc").value.trim() || document.getElementById("newSongDescription").value.trim();
    const y = document.getElementById("propYear").value || document.getElementById("newSongYear").value;

    if(!t) return showToast("Manca il Titolo!", 'warning');
    if(!isAdmin && !p) return showToast("Il tuo nome è obbligatorio", 'warning'); 

    // 2. CONTROLLO DUPLICATI ROBUSTO (Usa la nuova funzione robustNormalize)
    const normInputTitle = robustNormalize(t);
    // stesso titolo con un altro autore è un'altra canzone (es. due "Alleluia")
    const existingSong = allSongs.find(s => isSameSong(t, a, s.title, s.author));

    // Preparazione oggetto dati
    const songData = { 
        title: t, author: a, category: c, lyrics: l, description: d, year: y, 
        chords: window.extractChords(l), createdAt: Date.now(),
        needsSuperAdminReview: !isSuperAdmin
    };

    if (existingSong) {
        const dbHasLyrics = existingSong.lyrics && existingSong.lyrics.trim().length > 10;
        const inputHasLyrics = l && l.trim().length > 10;

        if (dbHasLyrics) {
            return showToast(`Esiste già "${existingSong.title}" ed è completa!`, 'danger');
        } 
        
        if (!inputHasLyrics) {
            return showToast(`"${existingSong.title}" esiste già e non stai aggiungendo testo!`, 'warning');
        }

        // --- CASO MERGE (Integrazione) ---
        if (isAdmin) {
            // Invece di confirm(), salviamo i dati e apriamo il modale
            pendingMergeData = {
                targetId: existingSong.id,
                newData: {
                    lyrics: l, 
                    chords: window.extractChords(l),
                    author: a || existingSong.author,
                    year: y || existingSong.year,
                    description: d || existingSong.description,
                    category: c,
                    needsSuperAdminReview: !isSuperAdmin
                }
            };

            // Riempiamo i testi del modale
            document.getElementById('dupSongTitle').innerText = t;
            document.getElementById('dupDbTitle').innerText = existingSong.title;
            document.getElementById('dupDbAuth').innerText = existingSong.author ? `(${existingSong.author})` : '';
            
            // Mostra il popup
            mDuplicateWarning.show();
            return; // STOP QUI, aspettiamo il click sul modale
        }
    }

    // --- SE NON E' DUPLICATO O SEI GUEST, PROCEDI NORMALE ---
    document.getElementById("loadingOverlay").style.display = "flex"; 

    try {
        if (isAdmin) {
            const r = await addDoc(collection(db,"songs"), {...songData, added:true, addedAt: Date.now()}); 
            allSongs.push({ id: r.id, ...songData, added: true });
            notifySuperadmin({ tipo: "revisione", canzone: t, autoreCanzone: a, categoria: c, da: (auth.currentUser && auth.currentUser.email) || "un admin",
                dettagli: "Nuova canzone aggiunta da un admin", link: appLink("canzone=" + encodeURIComponent(r.id)) });
            window.updateTotalSongsCounter();
            showToast("Canzone Creata!", 'success'); 
            mAddSong.hide();
            window.openEditor(r.id); 
        } else { 
            const propImportFromMail = propImport.from === "foto" ? "una foto" : propImport.from ? "un PDF" : "";
            if (propImport.from) {
                // "letta da foto/PDF" è solo un'informazione per l'admin: se il database non accetta il campo, si invia senza
                try { await addDoc(collection(db,"proposals"), {...songData, proposer: p, importedFrom: propImport.from}); }
                catch (err) { if (err && err.code === "permission-denied") await addDoc(collection(db,"proposals"), {...songData, proposer: p}); else throw err; }
                propImport = { from: null, undo: null, busy: false };
            } else {
                await addDoc(collection(db,"proposals"), {...songData, proposer: p}); 
            }
            // 2. INVIA LA MAIL AL SUPERADMIN (tramite lo script Google)
            notifySuperadmin({ tipo: "proposta", canzone: t, autoreCanzone: a, categoria: c, da: p,
                dettagli: [existingSong ? `Aggiunge il testo a "${existingSong.title}", già nel canzoniere` : "", propImportFromMail ? `Testo letto in automatico da ${propImportFromMail}: da controllare` : ""].filter(Boolean).join(". "),
                link: appLink("apri=proposte") });
            showToast("Proposta inviata!", 'success'); 
            mAddSong.hide();
            window.goHome();
        }
    } catch(e) { 
        console.error(e); 
        showToast("Errore: " + e.message, 'danger');
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
        // Niente loadData() qui: la canzone nuova è già stata aggiunta ad allSongs,
        // ricaricare tutto il canzoniere costava N letture e riportava alla lista mentre eri nell'editor
    }
};

// Funzione chiamata dal tasto "Sì, Unisci" del nuovo modale
window.executeMerge = async () => {
    if (!pendingMergeData) return;

    mDuplicateWarning.hide();
    document.getElementById("loadingOverlay").style.display = "flex";

    try {
        // Esegui l'aggiornamento su Firestore
        recordHistory(allSongs.find(x => x.id === pendingMergeData.targetId), "unione");
        await updateDoc(doc(db, "songs", pendingMergeData.targetId), pendingMergeData.newData);
        
        // Aggiorna array locale
        const loc = allSongs.find(x => x.id === pendingMergeData.targetId);
        if(loc) { 
            Object.assign(loc, pendingMergeData.newData);
        }
        
        showToast("Canzone integrata con successo!", 'success');
        if (pendingMergeData.newData.needsSuperAdminReview) {
            notifySuperadmin({ tipo: "revisione", canzone: (loc && loc.title) || document.getElementById("propTitle").value.trim(), autoreCanzone: pendingMergeData.newData.author || "",
                categoria: pendingMergeData.newData.category || "", da: (auth.currentUser && auth.currentUser.email) || "un admin",
                dettagli: "Testo aggiunto a una canzone che era già nel canzoniere", link: appLink("canzone=" + encodeURIComponent(pendingMergeData.targetId)) });
        }
        mAddSong.hide(); // Chiudi modale aggiunta se aperto
        window.openEditor(pendingMergeData.targetId); // Vai all'editor della canzone aggiornata

    } catch(e) {
        showToast("Errore merge: " + e.message, 'danger');
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
        pendingMergeData = null; // Reset
    }
};
window.openExportModal = () => {
    const list = document.getElementById("sectionOrderList"); list.innerHTML = "";
    sectionOrder = allSections.map(s=>s.name);
    sectionOrder.forEach((name, idx) => {
        list.innerHTML += `<div class="order-list-item"><span>${name}</span><div><button class="btn btn-sm btn-outline-secondary me-1" onclick="window.moveSection(${idx},-1)">⬆</button><button class="btn btn-sm btn-outline-secondary" onclick="window.moveSection(${idx},1)">⬇</button></div></div>`;
    });
    mExport.show();
};

/* ==========================================
   FUNZIONE PDF CORRETTA (DAL VECCHIO SCRIPT)
   ========================================== */
// script.js - Sostituisci la funzione esistente

// --- PRIMA DI STAMPARE: CANZONI TRASPOSTE ---------------------------------------------------------------
// Prima di ogni PDF (canzoniere completo, scaletta, canzone singola) compare l'elenco delle canzoni che non
// sono nel tono originale: per ognuna si sceglie con che accordi stamparla. Di base escono trasposte, come
// le hai messe. Se nessuna canzone è trasposta non chiede niente.
// Ritorna una Map id -> { trans, capo } oppure null se si annulla.
const toneRow = (s, trans, transLabel) => ({ id: s.id, title: s.title, author: s.author, lyrics: s.lyrics,
    trans: Number(trans) || 0, transLabel, saved: Number(s.savedTranspose) || 0, capo: capoFor(s.id, Number(trans) || 0) });
function askPrintTones(rows) {
    const result = new Map(rows.map(r => [r.id, { trans: r.trans, capo: 0 }]));
    const list = rows.filter(r => r.trans !== 0 || r.saved !== r.trans);
    if (!list.length) return Promise.resolve(result);
    const keyTxt = (r, t) => { const k = keyOf(r.lyrics, t); return k ? ` · ${nicerName(k)}` : ""; };
    const optionsOf = (r) => {
        const out = [];
        const add = (v, label) => { if (!out.some(o => o.v === v)) out.push({ v, label }); };
        add(`t:${r.trans}`, `${r.transLabel || "Tono"}: ${r.trans ? signed(r.trans) : "originale"}${keyTxt(r, r.trans)}`);
        if (r.saved && r.saved !== r.trans) add(`t:${r.saved}`, `Tono salvato nella canzone: ${signed(r.saved)}${keyTxt(r, r.saved)}`);
        if (r.trans) add("t:0", `Tono originale${keyTxt(r, 0)}`);
        if (r.capo) add(`c:${r.capo}`, `Accordi col capotasto al ${r.capo}° tasto (come su questo telefono)`);
        return out;
    };
    const rowsHtml = list.map((r, i) => `<div class="print-tone-row">
            <div class="print-tone-title">${escapeHtml(r.title || "")}${r.author ? ` <span>${escapeHtml(r.author)}</span>` : ""}</div>
            <select class="form-select form-select-sm bg-dark text-white border-secondary" data-i="${i}">
                ${optionsOf(r).map(o => `<option value="${o.v}">${escapeHtml(o.label)}</option>`).join("")}
            </select>
        </div>`).join("");
    return new Promise(resolve => {
        let done = false;
        const finish = (v) => { if (done) return; done = true; resolve(v); };
        const sheet = openSheet({ title: list.length === 1 ? "Canzone trasposta" : `Canzoni trasposte (${list.length})`, onClose: () => finish(null), html: `
            <p class="small mb-2">${list.length === 1 ? "Questa canzone non è nel tono originale." : "Queste canzoni non sono nel tono originale."}
                Scegli con che accordi stamparle: di base escono <b>trasposte, come le hai messe</b>.</p>
            ${list.length > 1 ? `<div class="d-flex flex-wrap gap-2 mb-2">
                <button type="button" class="btn btn-sm btn-outline-light" data-all="trans"><i class="bi bi-arrow-down-up"></i> Tutte trasposte</button>
                <button type="button" class="btn btn-sm btn-outline-light" data-all="orig"><i class="bi bi-arrow-counterclockwise"></i> Tutte nel tono originale</button>
            </div>` : ""}
            <div class="print-tone-list">${rowsHtml}</div>
            <div class="print-tone-actions">
                <button type="button" class="app-btn app-btn-ghost" data-act="cancel">Annulla</button>
                <button type="button" class="app-btn app-btn-primary" data-act="ok"><i class="bi bi-printer-fill me-1"></i> Crea PDF</button>
            </div>` });
        const selects = () => [...sheet.body.querySelectorAll("select[data-i]")];
        sheet.body.addEventListener("click", (ev) => {
            const all = ev.target.closest("[data-all]"), act = ev.target.closest("[data-act]");
            if (all) selects().forEach(sel => {
                const opts = [...sel.options].map(o => o.value);
                const pick = all.dataset.all === "orig" ? "t:0" : opts.find(v => v.startsWith("t:") && v !== "t:0");
                if (pick && opts.includes(pick)) sel.value = pick;
            });
            if (!act) return;
            if (act.dataset.act === "ok") {
                selects().forEach(sel => {
                    const r = list[+sel.dataset.i], [kind, n] = sel.value.split(":");
                    result.set(r.id, kind === "c" ? { trans: r.trans, capo: Number(n) || 0 } : { trans: Number(n) || 0, capo: 0 });
                });
                finish(result);
            } else finish(null);
            sheet.close();
        });
    });
}

// Altezza (mm) del testo di una canzone nel PDF completo e nella scaletta, senza stamparlo: stessi a capo
// della stampa. Serve per "Non spezzare le canzoni".
function pdfLyricsHeight(doc, lyrics, { showChords, trans, lineHeight, colWidth, lyricSize, chordSize }) {
    let h = 0;
    for (let l of (lyrics || "").split("\n")) {
        l = l.replace(/\*\*|__/g, '');
        const parts = l.split(/(\[.*?\])/);
        const hasChords = parts.some(p => p.startsWith("["));
        if (hasChords && showChords) {
            let lineX = 0, lastChordEnd = 0;
            parts.forEach(p => {
                if (p.startsWith("[")) {
                    const c = chordDisplay(p.replace(/[\[\]]/g, ''), trans);
                    doc.setFont(undefined, 'bold'); doc.setFontSize(chordSize);
                    if (lineX < lastChordEnd) lineX = lastChordEnd;
                    const w = doc.getTextWidth(c);
                    if (lineX + w > colWidth && lineX > 0) { h += lineHeight + 4; lineX = 0; lastChordEnd = 0; }
                    lastChordEnd = lineX + w + 1;
                } else {
                    doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize);
                    p.split(/(\s+)/).forEach(word => {
                        if (!word) return;
                        const w = doc.getTextWidth(word);
                        if (lineX + w > colWidth && lineX > 0) { if (word.trim() === "") return; h += lineHeight + 4; lineX = 0; lastChordEnd = 0; }
                        lineX += w;
                        if (lineX < lastChordEnd) lineX = lastChordEnd;
                    });
                }
            });
            h += lineHeight + 4;
        } else {
            doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize);
            h += doc.splitTextToSize(lineWithoutChords(l), colWidth).length * lineHeight;
        }
    }
    return h;
}

window.generateFullPDF = async () => {
    // --- LETTURA OPZIONI UI ---
    const showChords = document.getElementById("pdfShowChords").checked;
    const isTwoColumns = document.getElementById("pdfTwoColumns").checked;
    const includeToc = document.getElementById("pdfShowToc").checked;
    const includePageNumbers = document.getElementById("pdfShowPageNumbers").checked;
    const fontSizeMode = document.getElementById("pdfFontSize").value;
    const onePerPage = !!(document.getElementById("pdfOnePerPage") || {}).checked;
    const keepTogether = !!(document.getElementById("pdfKeepTogether") || {}).checked;

    // Canzoni trasposte: prima di stampare chiedo con che accordi (di base nel tono salvato)
    const printSections = ((typeof exportSectionOrder !== 'undefined' && exportSectionOrder.length > 0) ? exportSectionOrder : allSections).filter(sec => sec.included !== false);
    const printSongs = allSongs.filter(s => printSections.some(sec => sec.name === s.category));
    const tones = showChords ? await askPrintTones(printSongs.map(s => toneRow(s, s.savedTranspose, "Tono salvato"))) : new Map();
    if (!tones) return;

    // --- CONFIGURAZIONE FONT SIZE ---
    let titleSize = 12;
    let metaSize = 9;
    let lyricSize = 9;
    let chordSize = 9;
    let lineHeight = 5;

    if (fontSizeMode === 'small') {
        titleSize = 11; lyricSize = 8; chordSize = 8; lineHeight = 4;
    } else if (fontSizeMode === 'large') {
        titleSize = 14; lyricSize = 11; chordSize = 11; lineHeight = 6;
    } else {
        // Normal (Default)
        titleSize = 12; lyricSize = 10; chordSize = 10; lineHeight = 5;
    }

    if(document.getElementById("loadingOverlay")) document.getElementById("loadingOverlay").style.display="flex";
    
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ format: 'a4', orientation: 'portrait', unit: 'mm' });
    const PAGE_WIDTH = 210;
    const PAGE_HEIGHT = 297;
    const MARGIN_TOP = 20;
    const MARGIN_BOTTOM = 280;
    const SIDE_MARGIN = 15;
    const GUTTER = 10;

    // --- 1. COPERTINA GLOBALE ---
    const coverInput = document.getElementById("globalCoverInput").files[0];
    if (coverInput) {
        try {
            const coverBase64 = await fileToBase64(coverInput);
            doc.addImage(coverBase64, 'JPEG', 0, 0, PAGE_WIDTH, PAGE_HEIGHT);
        } catch(e) { console.error("Errore copertina", e); }
    } else {
        doc.setFillColor(0, 51, 102); 
        doc.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold"); doc.setFontSize(40);
        doc.text("CANZONIERE", PAGE_WIDTH/2, 120, {align: 'center'});
        doc.setFontSize(20);
        doc.text("SCOUT", PAGE_WIDTH/2, 135, {align: 'center'});
    }

    // --- 2. PREPARAZIONE DATI INDICE E FILTRO SEZIONI ---
    // Filtra solo le sezioni che hanno included == true (o undefined)
    const rawList = (typeof exportSectionOrder !== 'undefined' && exportSectionOrder.length > 0) 
                        ? exportSectionOrder 
                        : allSections;
    
    // Mantieni solo quelle incluse
    const finalSections = rawList.filter(s => s.included !== false);
    
    // Calcoliamo le pagine necessarie per l'indice solo se richiesto
    let tocData = []; 
    let tocPagesNeeded = 0;

    if (includeToc) {
        let totalTocItems = 0;
        for (const sec of finalSections) {
            const songs = allSongs.filter(s => s.category === sec.name);
            if (songs.length > 0) {
                totalTocItems++; // Titolo sezione
                totalTocItems += songs.length; // Canzoni
            }
        }
        tocPagesNeeded = Math.ceil(totalTocItems / 90); // Stima 90 righe per pagina
        for(let i=0; i < tocPagesNeeded; i++) doc.addPage(); 
    }

    // Parametri layout colonne
    const COL_WIDTH = isTwoColumns ? (PAGE_WIDTH - (SIDE_MARGIN * 2) - GUTTER) / 2 : (PAGE_WIDTH - (SIDE_MARGIN * 2));
    const COL_1_X = SIDE_MARGIN;
    const COL_2_X = isTwoColumns ? (SIDE_MARGIN + COL_WIDTH + GUTTER) : SIDE_MARGIN;

    let currentX = COL_1_X;
    let currentY = MARGIN_TOP;
    let currentCol = 1;
    let freshPage = true;   // pagina appena iniziata (per "una canzone per foglio")

    const checkLimit = (heightNeeded) => {
        if (currentY + heightNeeded > MARGIN_BOTTOM) {
            if (isTwoColumns && currentCol === 1) {
                currentCol = 2;
                currentX = COL_2_X;
                currentY = MARGIN_TOP;
            } else {
                doc.addPage();
                currentCol = 1;
                currentX = COL_1_X;
                currentY = MARGIN_TOP;
            }
            return true;
        }
        return false;
    };

    // --- 3. LOOP PRINCIPALE CONTENUTO ---
    doc.addPage();
    currentCol = 1; currentX = COL_1_X; currentY = MARGIN_TOP;

    for (const sec of finalSections) {
        const songs = allSongs.filter(s => s.category === sec.name).sort((a,b)=>a.title.localeCompare(b.title));
        if (songs.length === 0) continue;

        let sectionCoverImg = exportSectionCovers[sec.id];
        if (!sectionCoverImg && sec.coverUrl) {
            sectionCoverImg = sec.coverUrl;
        }

        if (includeToc) {
            tocData.push({ type: 'section', text: sec.name.toUpperCase(), page: doc.internal.getCurrentPageInfo().pageNumber });
        }

        // LOGICA INTESTAZIONE SEZIONE
        if (sectionCoverImg) {
            // CASO A: Immagine presente
            if (doc.internal.getCurrentPageInfo().pageNumber > 1) {
                doc.addPage(); 
            }
            try {
                doc.addImage(sectionCoverImg, 'JPEG', 0, 0, PAGE_WIDTH, PAGE_HEIGHT);
                doc.addPage();
                currentCol = 1; currentX = COL_1_X; currentY = MARGIN_TOP;
            } catch(e) { console.error("Errore img sezione", e); }
        } else {
            // CASO B: Nessuna immagine -> Genera Copertina Placeholder
            if (doc.internal.getCurrentPageInfo().pageNumber > 1) {
                doc.addPage();
            }
            doc.setFillColor(0, 51, 102); 
            doc.rect(0, 0, PAGE_WIDTH, PAGE_HEIGHT, 'F'); 
            doc.setTextColor(255, 255, 255); 
            doc.setFont("helvetica", "bold"); 
            doc.setFontSize(36);
            
            const splitTitle = doc.splitTextToSize(sec.name.toUpperCase(), PAGE_WIDTH - 40);
            const textHeight = splitTitle.length * 15; 
            doc.text(splitTitle, PAGE_WIDTH/2, (PAGE_HEIGHT/2) - (textHeight/4), {align: 'center'});

            doc.addPage();
            doc.setTextColor(0, 0, 0); 
            currentCol = 1; currentX = COL_1_X; currentY = MARGIN_TOP;
        }
        freshPage = true;

        // --- LOOP CANZONI ---
        // (Nota: questo ciclo deve essere DENTRO il ciclo delle sezioni)
        for (const s of songs) {
            
            // Tonalità scelta prima di stampare (di base quella salvata); col capotasto gli accordi da suonare
            const tone = tones.get(s.id) || { trans: s.savedTranspose || 0, capo: 0 };
            const songTrans = tone.trans - tone.capo;

            // Una canzone per foglio: ogni canzone parte da una pagina nuova
            if (onePerPage && !freshPage) { doc.addPage(); currentCol = 1; currentX = COL_1_X; currentY = MARGIN_TOP; }
            freshPage = false;

            // Non spezzare le canzoni: se non sta nello spazio rimasto ma sta intera in una colonna, parte da quella dopo
            if (keepTogether && !onePerPage && currentY > MARGIN_TOP + 0.5) {
                let authW = 0;
                if (s.author) { doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize); authW = doc.getTextWidth(s.year ? `${s.author} (${s.year})` : s.author); }
                doc.setFont("helvetica", "bold"); doc.setFontSize(titleSize);
                let h = doc.splitTextToSize(s.title.toUpperCase(), s.author ? (COL_WIDTH - authW - 3) : COL_WIDTH).length * (lineHeight + 0.5);
                if (tone.capo) h += lineHeight;
                if (s.description) { doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize - 1); h += doc.splitTextToSize(s.description, COL_WIDTH - 4).length * 3.5 + 6; }
                else h += 2;
                h += 4 + pdfLyricsHeight(doc, s.lyrics, { showChords, trans: songTrans, lineHeight, colWidth: COL_WIDTH, lyricSize, chordSize });
                if (h <= MARGIN_BOTTOM - MARGIN_TOP && currentY + h > MARGIN_BOTTOM) checkLimit(h);
            }

            checkLimit(25);

            // nell'indice la pagina dove la canzone comincia davvero (dopo l'eventuale salto di colonna o pagina)
            if (includeToc) {
                tocData.push({ type: 'song', text: s.title, subtext: s.author, page: doc.internal.getCurrentPageInfo().pageNumber });
            }

            // 1. Calcoliamo PRIMA quanto spazio occupa l'autore
            let authTxt = "";
            let authWidth = 0;
            if (s.author) {
                doc.setFont("helvetica", "italic"); 
                doc.setFontSize(metaSize);
                authTxt = s.year ? `${s.author} (${s.year})` : s.author;
                authWidth = doc.getTextWidth(authTxt);
            }

            // 2. Calcoliamo lo spazio effettivo rimasto per il titolo
            // Sottraiamo la larghezza autore + 3mm di spazio "cuscinetto"
            const maxTitleWidth = s.author ? (COL_WIDTH - authWidth - 3) : COL_WIDTH;

            // 3. Prepariamo e stampiamo il Titolo
            doc.setFont("helvetica", "bold"); 
            doc.setFontSize(titleSize); 
            doc.setTextColor(0, 51, 102);
            
            // Usiamo maxTitleWidth invece di COL_WIDTH per forzare l'a capo se serve
            const titleLines = doc.splitTextToSize(s.title.toUpperCase(), maxTitleWidth);
            doc.text(titleLines, currentX, currentY);

            // 4. Stampiamo l'Autore (Allineato all'ultima riga del titolo)
            if (authTxt) {
                doc.setFont("helvetica", "italic"); 
                doc.setFontSize(metaSize); 
                doc.setTextColor(100);
                
                // Calcoliamo la posizione Y dell'ultima riga del titolo
                // Così l'autore appare allineato in basso a destra rispetto al titolo
                const lineSpacing = lineHeight + 0.5;
                const lastLineY = currentY + ((titleLines.length - 1) * lineSpacing);
                
                doc.text(authTxt, currentX + COL_WIDTH, lastLineY, {align: 'right'}); 
            }

            // Aggiorniamo la Y per il prossimo elemento
            currentY += (titleLines.length * (lineHeight + 0.5));

            if (tone.capo) {
                doc.setFont("helvetica", "bold"); doc.setFontSize(metaSize); doc.setTextColor(220, 53, 69);
                doc.text(`Capotasto al ${tone.capo}° tasto`, currentX, currentY);
                currentY += lineHeight;
            }


            // Descrizione
            if (s.description) {
                doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize - 1); doc.setTextColor(50);
                const noteWidth = COL_WIDTH - 4; 
                const splitNotes = doc.splitTextToSize(s.description, noteWidth);
                const blockHeight = (splitNotes.length * 3.5) + 4; 
                checkLimit(blockHeight);
                doc.setFillColor(240, 240, 240);
                doc.rect(currentX, currentY, COL_WIDTH, blockHeight, 'F');
                doc.text(splitNotes, currentX + 2, currentY + 3.5);
                currentY += blockHeight + 2; 
            } else {
                currentY += 2; 
            }

            // Linea separatrice
            doc.setDrawColor(200); doc.setLineWidth(0.2);
            doc.line(currentX, currentY - 1, currentX + COL_WIDTH, currentY - 1);
            currentY += 4; 
            
            // Testo e Accordi
            doc.setFont("helvetica", "normal"); doc.setFontSize(lyricSize); doc.setTextColor(0);
            const lines = (s.lyrics || "").split("\n");
            
            for (let l of lines) {
                l = l.replace(/\*\*|__/g, ''); 
                const parts = l.split(/(\[.*?\])/);
                const hasChords = parts.some(p => p.startsWith("["));
                const heightNeeded = (hasChords && showChords) ? (lineHeight * 2) : lineHeight;
                
                checkLimit(heightNeeded);
                let lineX = currentX;
                
                if (hasChords && showChords) { 
                    let lastChordEnd = 0; 
                    parts.forEach(p => {
                        if (p.startsWith("[")) {
                            let c = p.replace(/[\[\]]/g,'');
                            c = chordDisplay(c, songTrans); // annotazioni ([Chorus], [x2]) non trasposte
                            doc.setFont(undefined, 'bold'); doc.setFontSize(chordSize); doc.setTextColor(220, 53, 69);
                            if (lineX < lastChordEnd) lineX = lastChordEnd; // [Do][Sol]: non sovrapporre i due accordi
                            
                            const chordWidth = doc.getTextWidth(c);
                            // Se l'accordo sfora il margine destro, va a capo
                            if (lineX + chordWidth > currentX + COL_WIDTH && lineX > currentX) {
                                currentY += (lineHeight + 4);
                                checkLimit(lineHeight + 4);
                                lineX = currentX;
                                lastChordEnd = 0;
                            }
                            
                            doc.text(c, lineX, currentY);
                            lastChordEnd = lineX + chordWidth + 1; 
                        } else {
                            doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize); doc.setTextColor(0);
                            
                            // Splitta il testo parola per parola
                            let words = p.split(/(\s+)/); 
                            words.forEach(word => {
                                if (!word) return;
                                let wordWidth = doc.getTextWidth(word);
                                
                                // Se la singola parola sfora il limite destro della colonna
                                if (lineX + wordWidth > currentX + COL_WIDTH && lineX > currentX) {
                                    if (word.trim() === "") return; 
                                    
                                    currentY += (lineHeight + 4);
                                    checkLimit(lineHeight + 4);
                                    lineX = currentX;
                                    lastChordEnd = 0;
                                }
                                
                                doc.text(word, lineX, currentY + 4);
                                lineX += wordWidth;
                                if (lineX < lastChordEnd) lineX = lastChordEnd;
                            });
                        }
                    });
                    currentY += (lineHeight + 4); 
                } else {
                    const cleanLine = lineWithoutChords(l); // tiene (Rit.) (x2), toglie gli accordi
                    doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize); doc.setTextColor(0);
                    const splitText = doc.splitTextToSize(cleanLine, COL_WIDTH);
                    doc.text(splitText, lineX, currentY);
                    currentY += (splitText.length * lineHeight);
                }
            }
            currentY += 6; // Spazio tra canzoni
        }
    } // <--- CHIUSURA CORRETTA DEL CICLO SEZIONI

    // --- 4. STAMPA INDICE (Solo se richiesto) ---
    if (includeToc && tocPagesNeeded > 0 && tocData.length > 0) {
        let tocPageIdx = 2; // Pagina 1 è copertina
        doc.setPage(tocPageIdx); 
        
        doc.setTextColor(0, 51, 102); doc.setFont("helvetica", "bold"); doc.setFontSize(22);
        doc.text("INDICE", PAGE_WIDTH/2, 20, {align: 'center'});
        
        let tocY = 40;
        let tocCol = 1; 
        const TOC_COL_WIDTH = 80;
        const TOC_COL_1_X = 20;
        const TOC_COL_2_X = 115;
        
        tocData.forEach(item => {
            if(tocY > 270) {
                 if(tocCol === 1) { tocCol = 2; tocY = 40; } else { 
                     tocPageIdx++;
                     if (tocPageIdx <= 1 + tocPagesNeeded) {
                         doc.setPage(tocPageIdx);
                     } else {
                         doc.insertPage(tocPageIdx); doc.setPage(tocPageIdx);
                     }
                     tocCol = 1; tocY = 40;
                 }
            }
            let tx = tocCol === 1 ? TOC_COL_1_X : TOC_COL_2_X;
            
            if (item.type === 'section') {
                tocY += 5;
                doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(0);
                doc.text(item.text, tx, tocY);
                tocY += 5;
            } else {
                doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(50);
                let title = item.text;
                if (title.length > 35) title = title.substring(0, 32) + "...";
                doc.text(title, tx, tocY);
                doc.text(String(item.page), tx + TOC_COL_WIDTH, tocY, {align:'right'});
                tocY += 5;
            }
        });
    }

    // --- 5. NUMERAZIONE PAGINE (Solo se richiesto) ---
    if (includePageNumbers) {
        const totalPages = doc.internal.getNumberOfPages();
        for (let i = 1; i <= totalPages; i++) {
            if (i === 1 && coverInput) continue; 
            doc.setPage(i);
            doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(150);
            doc.text(String(i), PAGE_WIDTH/2, 290, {align:'center'});
        }
    }

    doc.save("Canzoniere_Completo.pdf");
    if(document.getElementById("loadingOverlay")) document.getElementById("loadingOverlay").style.display="none"; 
    window.showToast("PDF Scaricato!", "success");
};
window.generateFullLatex = () => {
    if (!isAdmin) return;
    
    let l = `\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage[a5paper]{geometry}\n\\usepackage{songs}\n\\begin{document}\n\\title{Canzoniere}\\maketitle\\tableofcontents\\newpage\n`;
    
    sectionOrder.forEach(secName => {
        l += `\\section{${latexEscape(secName)}}\n`;
        
        allSongs.filter(s => s.category === secName)
                .sort((a, b) => a.title.localeCompare(b.title))
                .forEach(s => {
                    // RECUPERA TONALITÀ SALVATA
                    const tr = s.savedTranspose || 0;

                    l += `\\beginsong{${latexEscape(s.title)}}[by={${latexEscape(s.author || '')}}]\n\\beginverse\n`;
                    
                    (s.lyrics || "").split("\n").forEach(line => {
                        // Accordi trasposti, annotazioni in corsivo, & % # _ protetti, **grassetto** e __corsivo__
                        l += latexLine(line, (p1) => chordDisplay(p1, tr)) + "\n";
                    });
                    
                    l += `\\endverse\n\\endsong\n`;
                });
    });
    
    l += `\\end{document}`;
    
    const b = new Blob([l], { type: 'text/plain' });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(b);
    a.download = "Canzoniere.tex";
    a.click();
};
// UTILS & EXTRAS
const fileToBase64 = file => new Promise((resolve, reject) => { const r = new FileReader(); r.readAsDataURL(file); r.onload = () => resolve(r.result); r.onerror = error => reject(error); });

// Le copertine delle sezioni finiscono DENTRO il documento Firestore e vengono scaricate a ogni apertura
// dell'app (e un documento Firestore non può superare 1 MB: una foto del telefono non ci sta nemmeno).
// Le ridimensiono a max 1200 px: per l'export PDF in A5 sono ancora ~200 dpi.
// Le PNG restano PNG (trasparenza intatta), le foto diventano JPEG.
const compressImageToDataUrl = (fileOrDataUrl, maxSide = 1200, quality = 0.82) => new Promise((resolve, reject) => {
    const isPng = typeof fileOrDataUrl === "string" ? fileOrDataUrl.startsWith("data:image/png") : fileOrDataUrl.type === "image/png";
    const img = new Image();
    img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        resolve(isPng ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", quality));
    };
    img.onerror = reject;
    if (typeof fileOrDataUrl === "string") img.src = fileOrDataUrl;
    else fileToBase64(fileOrDataUrl).then(u => { img.src = u; }, reject);
});

window.openLoginModal=()=>mLogin.show();

function manageDynamicBackgrounds() {
    const bg = document.getElementById('dynamic-background');
    if (!bg) return;
    bg.style.display = 'block';

    const starsContainer = document.getElementById('night-stars-container');
    
    // Controlla la connessione internet all'avvio
    const isOnline = navigator.onLine; 

    // Applica le animazioni alle costellazioni principali SOLO se online
    if (isOnline) {
        document.querySelectorAll('.constellation-path, .c-star, .constellation-name').forEach(el => {
            el.classList.add('animated');
        });
    } else {
        // Se offline, mostra subito costellazioni senza animazioni CSS pesanti
        document.querySelectorAll('.constellation-path').forEach(el => {
            el.style.strokeDashoffset = '0';
        });
        document.querySelectorAll('.c-star, .constellation-name').forEach(el => {
            el.style.opacity = '1';
        });
    }

    // Genera centinaia di stelle realistiche (Via Lattea) solo se non sono già state create
    if (starsContainer && starsContainer.children.length === 0) {
        // Meno stelle se lo schermo è piccolo (telefono) per salvare la batteria e azzerare i lag
        const isMobile = window.innerWidth <= 768;
        const numStars = isMobile ? 60 : 350;
        
        for (let i = 0; i < numStars; i++) {
            const star = document.createElement('div');
            star.classList.add('real-star');
            
            // Se c'è internet, abilita il luccichio (twinkle)
            if (isOnline) {
                star.classList.add('real-star-animated');
                // Assegna una durata random per rendere il luccichio asincrono e naturale
                star.style.setProperty('--duration', (Math.random() * 3 + 2) + 's');
                star.style.animationDelay = (Math.random() * 5) + 's';
            }

            // Posizione casuale su tutto lo schermo
            star.style.left = Math.random() * 100 + 'vw';
            star.style.top = Math.random() * 100 + 'vh';

            // Dimensione casuale (le stelle reali variano molto in magnitudine)
            // Crea più stelle minuscole e poche stelle grandi
            const size = Math.random() > 0.9 ? (Math.random() * 1.5 + 1.5) : (Math.random() * 1 + 0.5);
            star.style.width = size + 'px';
            star.style.height = size + 'px';

            // Opacità casuale di base
            star.style.opacity = Math.random() * 0.8 + 0.2;
            
            // Leggera variazione di colore (azzurrognolo, bianco, giallino tenue)
            const colors = ['#ffffff', '#e6f0ff', '#fff4e6'];
            star.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];

            starsContainer.appendChild(star);
        }
    }
}
window.performLogin = async () => {
    if (document.activeElement) document.activeElement.blur();
    const emailField = document.getElementById('loginEmail');
    const passField = document.getElementById('loginPass');
    try {
        await signInWithEmailAndPassword(auth, emailField.value, passField.value);
        mLogin.hide();
        setTimeout(() => { if(document.getElementById('globalSearch')) document.getElementById('globalSearch').value=""; }, 500);
        emailField.value = ""; passField.value = "";
        showToast("Benvenuto!", 'success');
    } catch (e) { console.error(e); showToast("Errore login: controlla credenziali", 'danger'); }
};

window.logout=async()=>{await signOut(auth);window.location.reload();};
window.openAddSectionModal=()=>{document.getElementById("newSectionName").value="";mAddSection.show();};
window.createNewSection = async () => {
    const n = document.getElementById("newSectionName").value.trim();
    if (!n) return;
    await addDoc(collection(db, "sections"), { name: n, coverUrl: "" });
    mAddSection.hide(); showToast("Sezione creata"); loadData();
};
window.openSectionSettings=(id,name,url,e)=>{if(e)e.stopPropagation();const secObj=allSections.find(x=>x.id===id);if(url==null)url=secObj?secObj.coverUrl||"":"";if(secObj)name=secObj.name;editingSectionId=id;currentCategory=name;currentCoverUrl=url;document.getElementById("editSectionNameInput").value=name;document.getElementById("coverFileInput").value="";const img=document.getElementById("coverPreviewImg");img.src=url||"";img.style.display=url?'block':'none';mEditSection.show();};
window.previewCoverFile = () => {
    const fileInput = document.getElementById("coverFileInput");
    const f = fileInput.files[0];
    if (f) { const r = new FileReader(); r.onload = e => { const img = document.getElementById("coverPreviewImg"); img.src = e.target.result; img.style.display = 'block'; }; r.readAsDataURL(f); }
};
window.saveSectionSettings=async()=>{const n=document.getElementById("editSectionNameInput").value;const f=document.getElementById("coverFileInput").files[0];document.getElementById("loadingOverlay").style.display="flex";try{let u=currentCoverUrl;if(f)u=await compressImageToDataUrl(f);if(n!==currentCategory){const b=writeBatch(db);b.update(doc(db,"sections",editingSectionId),{name:n,coverUrl:u});allSongs.filter(s=>s.category===currentCategory).forEach(s=>b.update(doc(db,"songs",s.id),{category:n}));await b.commit();}else{await updateDoc(doc(db,"sections",editingSectionId),{coverUrl:u});}mEditSection.hide();showToast("Salvato");loadData();}catch(e){showToast(e.message,'danger');}finally{document.getElementById("loadingOverlay").style.display="none";}};
window.triggerDeleteSection = (id, name) => {
    if (!isSuperAdmin) return window.showToast("Non hai i permessi per eliminare.", "danger"); // NUOVA RIGA
    // 1. Controllo di sicurezza
    if (!id) return window.showToast("Errore: ID Sezione non valido", "danger");
    // ... resto del codice invariato

    // 2. Imposta le variabili
    editingSectionId = id;
    currentCategory = name;

    // 3. Rimuovi il focus dal pulsante
    if (document.activeElement) document.activeElement.blur();

    // 4. Avvia il modale di conferma
    window.confirmModal("Eliminare la sezione '" + name + "' e tutte le sue canzoni?", async () => {
        try {
            document.getElementById("loadingOverlay").style.display = "flex"; 
            
            // Cancella la sezione
            await deleteDoc(doc(db, "sections", editingSectionId));
            
            // Cancella le canzoni associate
            const b = writeBatch(db);
            const songsToDelete = allSongs.filter(s => s.category === currentCategory);
            songsToDelete.forEach(s => b.delete(doc(db, "songs", s.id)));
            await b.commit();

            // Reset interfaccia
            if(typeof mEditSection !== 'undefined') mEditSection.hide(); 
            currentCategory = null; 
            
            // MODIFICA QUI: Ricarica i dati ma NON tornare alla Home
            await loadData(); 
            // window.goHome(); <--- RIMOSSO
            window.renderManageSections(); // <--- AGGIUNTO: Ridisegna la lista gestione
            
            showToast("Sezione eliminata correttamente", "success");
        } catch(e) { 
            console.error(e);
            showToast("Errore eliminazione: " + e.message, 'danger'); 
        } finally { 
            document.getElementById("loadingOverlay").style.display = "none"; 
        }
    });
};
window.showAddModal=()=>{const s=document.getElementById("newSongCategorySelect");s.innerHTML="";allSections.forEach(sec=>s.innerHTML+=`<option value="${escapeHtml(sec.name)}">${escapeHtml(sec.name)}</option>`);document.getElementById("newSongTitle").value="";document.getElementById("newSongAuthor").value="";document.getElementById("newSongLyrics").value="";mAddSong.show();};
window.saveSong = async () => {
    const t = document.getElementById("lyricsEditor").value;
    const before = allSongs.find(x => x.id === currentSongId);
    if (before && (before.lyrics || "") !== t) recordHistory(before, "testo");
    try {
        // MODIFICA: Salviamo anche savedTranspose
        await updateDoc(doc(db,"songs",currentSongId), { 
            lyrics: t, 
            chords: window.extractChords(t),
            savedTranspose: currentTranspose // Salva la tonalità attuale (+2, -1, ecc)
        });
        
        // Aggiorniamo l'array locale
        const s = allSongs.find(x => x.id === currentSongId); 
        if(s) { 
            s.lyrics = t; 
            s.chords = window.extractChords(t); 
            s.savedTranspose = currentTranspose; // Aggiorna locale
        }
        
        hasUnsavedChanges = false; 
        showToast("Salvato con Tonalità " + (currentTranspose > 0 ? '+'+currentTranspose : currentTranspose), 'success');
        
        // Aggiorniamo la lista visuale per far apparire il bollino della tonalità se siamo tornati indietro
        if(currentCategory) window.renderList(allSongs.filter(song => song.category === currentCategory));
        
    } catch(e) { 
        showToast("Errore salvataggio: " + e.message, 'danger'); 
    }
};
window.deleteCurrentSong = () => {
    if (!isSuperAdmin) return window.showToast("Non hai i permessi per eliminare.", "danger");
    window.confirmModal('Eliminare definitivamente?', async () => {
        try {
            await deleteDoc(doc(db,"songs",currentSongId));
            allSongs = allSongs.filter(s => s.id !== currentSongId);
            
            window.updateTotalSongsCounter(); 

            if(favorites.includes(currentSongId)) { 
                favorites = favorites.filter(id => id !== currentSongId); 
                localStorage.setItem('scoutFavorites', JSON.stringify(favorites)); 
            }
            showToast("Canzone eliminata"); 
            window.goBackToList();
        } catch(e) { 
            showToast("Errore eliminazione: " + e.message, 'danger'); 
        }
    });
};

window.openSongMetadataModal = () => {
    const s = allSongs.find(x => x.id === currentSongId); if (!s) return;
    document.getElementById("editSongTitleInput").value = s.title || ""; document.getElementById("editSongAuthorInput").value = s.author || "";
    document.getElementById("editSongYearInput").value = s.year || ""; document.getElementById("editSongDescInput").value = s.description || "";
    const catSelect = document.getElementById("editSongCategorySelect"); catSelect.innerHTML = "";
    allSections.forEach(sec => { const opt = document.createElement("option"); opt.value = sec.name; opt.innerText = sec.name; if (sec.name === s.category) opt.selected = true; catSelect.appendChild(opt); });
    mEditSongMeta.show();
};
window.saveSongMetadata = async () => {
    const t = document.getElementById("editSongTitleInput").value; const a = document.getElementById("editSongAuthorInput").value;
    const y = document.getElementById("editSongYearInput").value; const d = document.getElementById("editSongDescInput").value;
    const newCategory = document.getElementById("editSongCategorySelect").value;
    if (!t) return showToast("Il titolo non può essere vuoto", "warning");
    if (checkTitleDuplicate(t, currentSongId, a)) return showToast(`Esiste già "${t}" dello stesso autore`, 'danger');
    document.getElementById("loadingOverlay").style.display = "flex";
    const before = allSongs.find(x => x.id === currentSongId);
    if (before && (before.title !== t || (before.author || "") !== a || (before.year || "") !== y || (before.description || "") !== d || before.category !== newCategory)) recordHistory(before, "dati");
    try {
        await updateDoc(doc(db, "songs", currentSongId), { title: t, author: a, year: y, description: d, category: newCategory });
        const s = allSongs.find(x => x.id === currentSongId); if(s) { s.title = t; s.author = a; s.year = y; s.description = d; s.category = newCategory; }
        mEditSongMeta.hide(); document.getElementById("editorTitle").innerText = t; document.getElementById("editorAuthor").innerText = a;
        let metaText = []; if(d) metaText.push(d); if(y) metaText.push(`(${y})`); document.getElementById("editorMeta").innerText = metaText.join(" - ");
        showToast("Dati aggiornati", "success");
    } catch (e) { showToast("Errore salvataggio: " + e.message, "danger"); } finally { document.getElementById("loadingOverlay").style.display = "none"; }
};
window.openProposalsView = () => {
    if (NAV_DELAY_MS > 0) document.getElementById("loadingOverlay").style.display = "flex";
    setTimeout(() => {
        window.switchView('view-proposals');
        const c = document.getElementById("proposalsContainer");
        c.innerHTML = "";
        if (allProposals.length === 0) c.innerHTML = "<div class='text-center mt-5 text-muted'>Nessuna proposta in attesa.</div>";
        
        allProposals.forEach(p => {
            let badge = "";
            let actions = "";
            let authorText = p.author || 'Sconosciuto';
            
            const importBadge = p.importedFrom
                ? `<span class="badge bg-secondary ms-1" title="Testo e accordi letti in automatico: controllali"><i class="bi ${p.importedFrom === "foto" ? "bi-camera" : "bi-file-earmark-pdf"} me-1"></i>da ${p.importedFrom === "foto" ? "foto" : "PDF"}</span>` : "";
            if (p._isSongReview) {
                // Layout per canzoni approvate dagli Admin (visto solo dal Superadmin)
                badge = `<span class="badge bg-info text-dark ms-2">Da confermare (Admin)</span>`;
                actions = `
                    <button class="btn btn-success btn-sm fw-bold" onclick="window.confirmAdminSong('${p.id}')" title="Conferma in via definitiva">
                        <i class="bi bi-check-lg"></i>
                    </button>
                    <button class="btn btn-outline-danger btn-sm" onclick="window.rejectAdminSong('${p.id}')" title="Rifiuta ed Elimina">
                        <i class="bi bi-trash"></i>
                    </button>
                `;
            } else {
                // Layout normale per proposte dei Guest
                actions = `
                    <button class="btn btn-warning btn-sm fw-bold" onclick="window.openProposalEditor('${p.id}')" title="Revisiona">
                        <i class="bi bi-pencil-square"></i> Revisiona
                    </button>
                    <button class="btn btn-outline-danger btn-sm" onclick="window.rejectProposal('${p.id}')" title="Rifiuta">
                        <i class="bi bi-trash"></i>
                    </button>
                `;
            }

            c.innerHTML += `
            <div class="card mb-3 shadow-sm border-secondary" style="background: #222;">
                <div class="card-body d-flex justify-content-between align-items-center">
                    <div class="overflow-hidden">
                        <h5 class="fw-bold mb-1 text-white">${escapeHtml(p.title)} ${badge}${importBadge}</h5>${songTagsHtml(p)}
                        <small class="text-muted d-block text-truncate">
                            ${escapeHtml(authorText)} &bull; ${escapeHtml(p.category)}
                        </small>
                        <small class="text-secondary fst-italic">Proposto da: ${escapeHtml(p.proposer || (p._isSongReview ? 'Admin' : 'Anonimo'))}</small>
                    </div>
                    <div class="d-flex gap-2 flex-shrink-0">
                        ${actions}
                    </div>
                </div>
            </div>`;
        });
        document.getElementById("loadingOverlay").style.display = "none";
    }, NAV_DELAY_MS);
};
window.acceptProposal=(id)=>window.confirmModal("Approvare?",async()=>{const p=allProposals.find(x=>x.id===id);await addDoc(collection(db,"songs"),{title:p.title,author:p.author,category:p.category,lyrics:p.lyrics,chords:window.extractChords(p.lyrics),addedAt:Date.now()});await deleteDoc(doc(db,"proposals",id));showToast("Approvata!",'success');await loadProposals();loadData();window.openProposalsView();});
window.rejectProposal=(id)=>window.confirmModal("Rifiutare?",async()=>{await deleteDoc(doc(db,"proposals",id));await loadProposals();window.openProposalsView();});
window.confirmAdminSong = async (id) => {
    document.getElementById("loadingOverlay").style.display = "flex";
    try {
        await updateDoc(doc(db, "songs", id), { needsSuperAdminReview: false });
        const s = allSongs.find(x => x.id === id);
        if (s) s.needsSuperAdminReview = false; // Aggiorna in memoria locale
        
        showToast("Canzone confermata definitivamente!", "success");
        await loadProposals();
        window.openProposalsView();
    } catch(e) {
        showToast("Errore: " + e.message, "danger");
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
    }
};

window.rejectAdminSong = (id) => {
    window.confirmModal("Vuoi eliminare questa canzone aggiunta da un admin?", async () => {
        document.getElementById("loadingOverlay").style.display = "flex";
        try {
            await deleteDoc(doc(db, "songs", id));
            allSongs = allSongs.filter(s => s.id !== id);
            window.updateTotalSongsCounter();
            
            showToast("Canzone eliminata!", "success");
            await loadProposals();
            window.openProposalsView();
        } catch(e) {
            showToast("Errore: " + e.message, "danger");
        } finally {
            document.getElementById("loadingOverlay").style.display = "none";
        }
    });
};

// Notifiche e conferme nello stile dell'app (ui.js) al posto dei toast di Bootstrap e di confirm() del browser
window.showToast = (m, t = 'info') => notify(m, t);
window.confirmModal = (m, c, opts = {}) => {
    const danger = opts.danger ?? /elimin|rifiut|cancell|sovrascriv/i.test(m);
    appConfirm(m, { title: opts.title || (danger ? "Attenzione" : "Conferma"), danger, okText: opts.okText || (danger ? "Sì, procedi" : "Conferma") })
        .then(ok => { if (ok) c(); });
};
window.notify = notify;
// --- GESTIONE CRONOLOGIA E TASTO INDIETRO ---
let isNavigatingBack = false;

// Imposta lo stato iniziale appena si carica la pagina
window.addEventListener('load', () => {
    history.replaceState({ view: 'view-dashboard' }, '', '#home');
});

// Ascolta il tasto indietro fisico del telefono
window.addEventListener('popstate', (event) => {
    // Tasto indietro in modalità esibizione: chiude solo quella
    if (perform && !(event.state && event.state.perform)) { window.closePerform(true); return; }
    closeAllSheets();
    // Tasto indietro del telefono dall'editor con modifiche non salvate: resto e chiedo
    const editorView = document.getElementById('view-editor');
    if (hasUnsavedChanges && editorView && editorView.classList.contains('active') && !(event.state && event.state.view === 'view-editor')) {
        history.pushState({ view: 'view-editor' }, '', '#view-editor');
        confirmLeaveEditor().then(ok => { if (ok) { hasUnsavedChanges = false; history.back(); } });
        return;
    }
    if (event.state && event.state.view) {
        isNavigatingBack = true; 
        
        // Pulizia variabili in base a dove stiamo tornando
        if (event.state.view === 'view-dashboard') {
            currentCategory = null;
            currentSongId = null;
        } else if (event.state.view === 'view-list') {
            currentSongId = null;
        }

        // Cambia la vista graficamente
        window.switchView(event.state.view);
        
        // Ricarica i dati necessari per la vista
        if (event.state.view === 'view-list' && currentCategory) {
            window.renderList(allSongs.filter(s => s.category === currentCategory));
        } else if (event.state.view === 'view-doctor') {
            refreshDoctor(); // dopo aver corretto una canzone la lista si aggiorna
        } else if (event.state.view === 'view-setlists') {
            if (currentSetlistId) {
                document.getElementById('activeSetlistDetail').style.display = 'block';
                document.getElementById('setlistsContainer').innerHTML = "";
                window.renderActiveSetlistSongs();
            } else {
                document.getElementById('activeSetlistDetail').style.display = 'none';
                window.renderSetlistsList();
            }
        }
    }
});

// Nuova funzione switchView che aggiorna la cronologia
window.switchView = (id) => {
    if (id !== 'view-editor' && autoScrollInterval) window.toggleAutoScroll();
    document.querySelectorAll('.view-screen').forEach(el => el.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    window.scrollTo(0, 0);
    
    // Se la chiamata non arriva dal tasto indietro, aggiungiamo una "pagina" alla cronologia
    if (!isNavigatingBack) {
        history.pushState({ view: id }, '', `#${id}`);
    }
    isNavigatingBack = false;
};

// Modifichiamo i tasti UI in modo che usino la cronologia del telefono
window.goHome = () => { 
    if (history.state && history.state.view !== 'view-dashboard') {
        history.back(); // Simula la pressione del tasto indietro
    } else {
        currentCategory = null; currentSongId = null; 
        const searchInput = document.getElementById('globalSearch'); 
        if(searchInput) searchInput.value = ""; 
        window.renderDashboard(); 
    }
};

const confirmLeaveEditor = () => appConfirm("Hai modifiche non salvate in questa canzone. Vuoi uscire senza salvare?",
    { title: "Modifiche non salvate", okText: "Esci senza salvare", cancelText: "Resta", danger: true });
window.goBackToList = () => { 
    if (hasUnsavedChanges) {
        confirmLeaveEditor().then(ok => { if (ok) { hasUnsavedChanges = false; history.back(); } });
        return;
    }
    history.back(); // Simula la pressione del tasto indietro del telefono
};
window.changeTone=(d)=>{currentTranspose+=d;document.getElementById("toneDisplay").innerText=currentTranspose>0?"+"+currentTranspose:String(currentTranspose);window.renderPreview();};
window.adjustFontSize=(d)=>{currentFontSize=Math.min(40,Math.max(8,currentFontSize+d));window.renderPreview();};
window.toggleChords=()=>document.getElementById('previewArea').classList.toggle('hide-chords');
// Mappa del cielo (cielo.js), dal menu
window.openSkyMap = (opts) => import("./cielo.js").then(m => m.openSkyMap(opts)).catch(e => notify("Non riesco ad aprire la mappa del cielo: " + e.message, "danger"));
// L'universo: curiosità del giorno, veglie alle stelle, carta del cielo da scaricare (universo.js); crediti e fonti (crediti.js)
window.openUniverse = (opts) => import("./universo.js").then(m => m.openUniverse(opts)).catch(e => notify("Non riesco ad aprire questa pagina: " + e.message, "danger"));
window.openCredits = () => import("./crediti.js").then(m => m.openCredits()).catch(e => notify("Non riesco ad aprire questa pagina: " + e.message, "danger"));
// Canzoni che contengono parole che cominciano così (es. ["stell", "ciel"]): prima quelle col titolo giusto, poi le più "a tema"
window.songsWithWords = (words, max = 12) => {
    const rx = new RegExp(`(^|[^a-zà-ÿ])(${words.join("|")})`, "gi");
    const count = (t) => (String(t || "").replace(/\[[^\]]*\]/g, "").match(rx) || []).length;
    return allSongs.map(s => ({ s, t: count(s.title), n: count(s.lyrics) })).filter(x => x.t || x.n)
        .sort((a, b) => b.t - a.t || b.n - a.n || String(a.s.title).localeCompare(String(b.s.title)))
        .slice(0, max).map(x => ({ id: x.s.id, title: x.s.title, author: x.s.author }));
};

// --- LE CANZONI CHE SO SUONARE (so-suonare.js), dal menu -----------------------------------------------------
// Scegli gli accordi che sai; si salvano sul telefono ("mieiAccordi"). Toccando una canzone si apre già pronta:
// col capotasto o nel tono giusto per gli accordi che sai.
window.openPlayable = async () => {
    let P;
    try { P = await import("./so-suonare.js"); } catch (e) { return notify("Non riesco ad aprire questa pagina: " + e.message, "danger"); }
    const prefs = lsGet("mieiAccordi", null) || { keys: [], similar: true, capo: true, tone: true };
    const save = () => lsSet("mieiAccordi", prefs);
    const songs = allSongs.filter(s => s.lyrics && s.lyrics.includes("["));
    const all = P.chordsInSongbook(songs);
    let showAll = false;
    const sheet = openSheet({ title: "Le canzoni che so suonare", wide: true, html: `<div class="play"></div>` });
    const root = sheet.body.querySelector(".play");
    const row = (x, how, btn) => `<button type="button" class="play-song" data-id="${x.s.id}" data-how="${how}">
        <div class="play-song-t"><b>${escapeHtml(x.s.title || "")}</b>${x.s.author ? `<span> · ${escapeHtml(x.s.author)}</span>` : ""}</div>
        <div class="play-song-c">${btn ? `<span class="play-tag">${btn}</span>` : ""}${x.shapes.map(k => `<span class="play-ch${x.missing === k ? " miss" : ""}">${escapeHtml(P.keyName(k))}</span>`).join("")}</div></button>`;
    const section = (title, list, how, tag) => {
        if (!list.length) return "";
        const max = 60;
        return `<h6 class="play-h">${title} <span>${list.length}</span></h6>${list.slice(0, max).map(x => row(x, how, tag && tag(x))).join("")}${list.length > max ? `<div class="small text-white-50 px-1">e altre ${list.length - max}...</div>` : ""}`;
    };
    const render = () => {
        const known = new Set(prefs.keys);
        const top = showAll ? all : all.slice(0, 24);
        const extra = prefs.keys.filter(k => !top.some(([t]) => t === k));
        const chips = [...top.map(([k, n]) => [k, n]), ...extra.map(k => [k, 0])].map(([k, n]) =>
            `<button type="button" class="play-chip${known.has(k) ? " on" : ""}" data-key="${k}" title="${n ? `in ${n} canzoni` : ""}">${escapeHtml(P.keyName(k))}</button>`).join("");
        const r = P.analyze(songs, prefs.keys, prefs);
        const total = r.now.length + r.capo.length + r.tone.length;
        const learn = r.learn.slice(0, 4).map(l => `<button type="button" class="play-learn" data-key="${l.key}"><b>${escapeHtml(P.keyName(l.key))}</b> +${l.n} ${l.n === 1 ? "canzone" : "canzoni"}</button>`).join("");
        root.innerHTML = `<p class="small text-white-50 mb-2">Tocca gli accordi che sai fare: ti mostro le canzoni che puoi già suonare.</p>
            <div class="play-chips">${chips}</div>
            <div class="d-flex flex-wrap gap-2 mt-2">
                <button type="button" class="btn btn-sm btn-outline-light" data-act="beginner"><i class="bi bi-mortarboard me-1"></i>I primi accordi</button>
                ${all.length > 24 ? `<button type="button" class="btn btn-sm btn-outline-light" data-act="all">${showAll ? "Meno accordi" : `Tutti gli accordi (${all.length})`}</button>` : ""}
                ${prefs.keys.length ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-act="clear">Togli tutti</button>` : ""}
            </div>
            <div class="play-opts">
                <label class="form-check form-switch"><input class="form-check-input" type="checkbox" data-opt="similar" ${prefs.similar ? "checked" : ""}><span class="form-check-label">Vanno bene gli accordi simili <span class="text-white-50">(La al posto di La7 o di Lasus4, Do al posto di Do/Si)</span></span></label>
                <label class="form-check form-switch"><input class="form-check-input" type="checkbox" data-opt="capo" ${prefs.capo ? "checked" : ""}><span class="form-check-label">Prova col capotasto <span class="text-white-50">(stessa tonalità per chi canta)</span></span></label>
                <label class="form-check form-switch"><input class="form-check-input" type="checkbox" data-opt="tone" ${prefs.tone ? "checked" : ""}><span class="form-check-label">Prova cambiando tono <span class="text-white-50">(si canta un po' più alto o più basso)</span></span></label>
            </div>
            ${!prefs.keys.length ? `<div class="play-empty">Scegli almeno un accordo, oppure tocca «I primi accordi».</div>` : `
            <div class="play-sum">Con ${prefs.keys.length} ${prefs.keys.length === 1 ? "accordo" : "accordi"} puoi suonare <b>${total}</b> ${total === 1 ? "canzone" : "canzoni"}.</div>
            ${learn ? `<div class="play-learnbox"><div class="small text-white-50 mb-1">Il prossimo accordo da imparare:</div>${learn}</div>` : ""}
            ${section("Puoi suonarle subito", r.now, "now")}
            ${section("Col capotasto", r.capo, "capo", x => `capotasto al ${x.capo}° tasto`)}
            ${section("Cambiando tono", r.tone, "tone", x => `tono ${x.tone > 0 ? "+" : ""}${x.tone}`)}
            ${section("Ti manca un accordo", r.almost, "almost", x => `manca ${P.keyName(x.missing)}`)}`}`;
        root._r = r;
    };
    root.addEventListener("click", (e) => {
        const chip = e.target.closest("[data-key]");
        if (chip) {
            const k = chip.dataset.key, i = prefs.keys.indexOf(k);
            if (i >= 0 && !chip.classList.contains("play-learn")) prefs.keys.splice(i, 1); else if (i < 0) prefs.keys.push(k);
            save(); render(); return;
        }
        const act = e.target.closest("[data-act]");
        if (act) {
            if (act.dataset.act === "beginner") prefs.keys = [...new Set([...prefs.keys, ...P.BEGINNER])];
            else if (act.dataset.act === "clear") prefs.keys = [];
            else if (act.dataset.act === "all") showAll = !showAll;
            save(); render(); return;
        }
        const song = e.target.closest(".play-song");
        if (song) {
            const id = song.dataset.id, how = song.dataset.how, r = root._r, s = allSongs.find(x => x.id === id);
            if (!s) return;
            const base = s.savedTranspose || 0;
            sheet.close();
            if (how === "capo") { const x = r.capo.find(y => y.s.id === id); setCapo(id, x.capo, base); window.openEditor(id); }
            else if (how === "tone") { const x = r.tone.find(y => y.s.id === id); setCapo(id, 0, base + x.tone); window.openEditor(id, { trans: base + x.tone }); }
            else { if (capoFor(id, base)) setCapo(id, 0, base); window.openEditor(id); }
        }
    });
    root.addEventListener("change", (e) => {
        const o = e.target.closest("[data-opt]"); if (!o) return;
        prefs[o.dataset.opt] = o.checked; save(); render();
    });
    render();
};
// --- SOLO ACCORDI SOPRA (capi, editor) -------------------------------------------------------------------
// Nasconde il testo con le [ ] e lascia l'anteprima larga: si sistemano le canzoni trascinando gli accordi
// (editor-sync.js). La scelta resta su questo telefono. Doppio tocco sull'anteprima: torna il testo con le [ ].
let previewOnly = (() => { try { return localStorage.getItem("editorPreviewOnly") === "1"; } catch (e) { return false; } })();
function updateChordUndo() {
    const b = document.getElementById("btnChordUndo");
    if (b) b.disabled = !(window.chordUndoCount && window.chordUndoCount("lyricsEditor"));
}
function applyPreviewOnly() {
    const on = previewOnly && !!isAdmin;   // solo per i capi (sullo stesso telefono può entrare anche chi non lo è)
    document.body.classList.toggle("editor-preview-only", on);
    const ta = document.getElementById("lyricsEditor");
    if (ta) { if (on) ta.dataset.dragHidden = "1"; else delete ta.dataset.dragHidden; }
    window.dispatchEvent(new Event("resize"));   // editor-sync.js ricontrolla testo e anteprima
    const b = document.getElementById("btnPreviewOnly");
    if (b) {
        b.classList.toggle("active", previewOnly);
        b.innerHTML = previewOnly ? '<i class="bi bi-code-square"></i> <span>Mostra le [ ]</span>' : '<i class="bi bi-eye"></i> <span>Solo accordi sopra</span>';
        b.title = previewOnly ? "Mostra di nuovo il testo con gli accordi tra [ ]" : "Mostra solo il testo con gli accordi sopra: trascina gli accordi per spostarli";
    }
    updateChordUndo();
}
window.togglePreviewOnly = () => {
    previewOnly = !previewOnly;
    try { localStorage.setItem("editorPreviewOnly", previewOnly ? "1" : "0"); } catch (e) { /* niente */ }
    applyPreviewOnly();
};
window.exitPreviewOnly = () => { if (previewOnly) window.togglePreviewOnly(); };
window.undoChordMoveBtn = () => { if (window.undoChordMove) window.undoChordMove("lyricsEditor"); updateChordUndo(); };
document.addEventListener("chordmoved", updateChordUndo);
document.getElementById("lyricsEditor")?.addEventListener("input", () => setTimeout(updateChordUndo, 0));
applyPreviewOnly();
window.toggleFavorite=()=>{if(favorites.includes(currentSongId))favorites=favorites.filter(id=>id!==currentSongId);else{favorites.push(currentSongId);showToast("Aggiunta ai preferiti",'success');}localStorage.setItem('scoutFavorites',JSON.stringify(favorites));updateFavIcon();};
function updateFavIcon(){document.getElementById('favIcon').className=favorites.includes(currentSongId)?"bi bi-star-fill":"bi bi-star";}
window.processTxtImport = () => {
    const fileInput = document.getElementById("txtImporter"); const file = fileInput.files[0]; if (!file) return;
    appConfirm(`Importare le canzoni da "${file.name}"?`, { title: "Importa da TXT", okText: "Importa" }).then(ok => {
    if (!ok) { fileInput.value = ""; return; }
    const reader = new FileReader();
    reader.onload = async (e) => {
        const text = e.target.result; const lines = text.split('\n'); document.getElementById("loadingOverlay").style.display = "flex";
        let batch = writeBatch(db); let operationCount = 0; let currentSectionName = "Generale"; const processedSections = new Set(allSections.map(s => s.name));
        try {
            for (let line of lines) {
                line = line.trim(); if (!line) continue;
                if (line.includes("SEZIONE:")) {
                    let secName = line.split("SEZIONE:")[1].replace(/=/g, '').trim(); secName = secName.charAt(0).toUpperCase() + secName.slice(1).toLowerCase(); currentSectionName = secName;
                    if (!processedSections.has(currentSectionName)) { batch.set(doc(collection(db, "sections")), { name: currentSectionName, coverUrl: "" }); processedSections.add(currentSectionName); operationCount++; }
                    continue;
                }
                const songMatch = line.match(/^(\d+)\.\s+(.*)/);
                if (songMatch) {
                    let rawContent = songMatch[2]; let title = rawContent; let author = "";
                    if (rawContent.includes("- Autore:")) { const split = rawContent.split("- Autore:"); title = split[0].trim(); author = split[1].trim(); }
                    batch.set(doc(collection(db, "songs")), { title: title, author: author, category: currentSectionName, lyrics: "", chords: [], added: true, year: "", description: "", addedAt: Date.now() }); operationCount++;
                }
                if (operationCount >= 450) { await batch.commit(); batch = writeBatch(db); operationCount = 0; } // un batch già inviato non si può riusare
            }
            if (operationCount > 0) await batch.commit(); showToast("Importazione completata!", "success"); loadData(); 
        } catch (error) { showToast("Errore import: " + error.message, "danger"); } finally { document.getElementById("loadingOverlay").style.display = "none"; fileInput.value = ""; }
    };
    reader.readAsText(file);
    });
};
const normalizeStr = (str) => str ? str.trim().toLowerCase() : "";
function checkTitleDuplicate(title, excludeId = null, author = "") { return allSongs.some(s => { if (excludeId && s.id === excludeId) return false; return isSameSong(title, author, s.title, s.author); }); }
window.openSetlistsView = () => { 
    if (NAV_DELAY_MS > 0) document.getElementById("loadingOverlay").style.display = "flex";
    setTimeout(() => {
        switchView('view-setlists'); 
        window.renderSetlistsList(); 
        document.getElementById('activeSetlistDetail').style.display = 'none'; 
        currentSetlistId = null; 
        document.getElementById("loadingOverlay").style.display = "none";
    }, NAV_DELAY_MS);
};
window.renderSetlistsList = () => {
    const c = document.getElementById("setlistsContainer"); c.innerHTML = "";
    if (allSetlists.length === 0) { c.innerHTML = `<div class="text-center text-muted p-3">Nessuna scaletta pubblica presente. Creane una!</div>`; return; }
    allSetlists.forEach(sl => { c.innerHTML += `<button class="list-group-item list-group-item-action d-flex justify-content-between align-items-center" onclick="window.openSetlistDetail('${sl.id}')"><div class="fw-bold"><i class="bi bi-folder2-open me-2 text-warning"></i>${escapeHtml(sl.name)}</div><span class="badge bg-secondary rounded-pill">${sl.songs.length}</span></button>`; });
};
// NUOVA FUNZIONE CREAZIONE SCALETTA (POPUP)
window.confirmCreateSetlist = async () => {
    const name = document.getElementById("newSetlistNameInput").value.trim();
    if (!name) return showToast("Inserisci un nome", "warning");
    
    mCreateSetlist.hide(); 
    document.getElementById("loadingOverlay").style.display = "flex";
    
    try { 
        const docRef = await addDoc(collection(db, "setlists"), { 
            name: name, 
            songs: [], 
            createdAt: Date.now() 
        });
        
        // --- SALVA PROPRIETÀ NEL BROWSER ---
        let mySetlists = JSON.parse(localStorage.getItem('mySetlists')) || [];
        mySetlists.push(docRef.id);
        localStorage.setItem('mySetlists', JSON.stringify(mySetlists));
        // -----------------------------------

        await loadData(); // Qui ricarichiamo per vedere la nuova scaletta
        showToast("Scaletta creata!", "success"); 
    } catch(e) { 
        showToast("Errore: " + e.message, 'danger'); 
    } finally { 
        document.getElementById("loadingOverlay").style.display = "none"; 
    }
};
window.openSetlistDetail = (id) => {
    if (!isFirstLoad && NAV_DELAY_MS > 0) {
        document.getElementById("loadingOverlay").style.display = "flex";
        startLoaderAnimation();
    }
    
    const waitTime = isFirstLoad ? 0 : NAV_DELAY_MS;

    setTimeout(() => {
        currentSetlistId = id;
        const sl = allSetlists.find(s => s.id === id);
        // Nota: se non trova la scaletta, nascondiamo comunque il loader per evitare blocchi
        if (!sl) { document.getElementById("loadingOverlay").style.display = "none"; return; }

        const mySetlists = JSON.parse(localStorage.getItem('mySetlists')) || [];
        const isOwner = mySetlists.includes(id);
        
        if (isOwner) { document.body.classList.add('is-owner'); } 
        else { document.body.classList.remove('is-owner'); }
        
        switchView('view-setlists'); 
        document.getElementById('setlistsContainer').innerHTML = "";
        document.getElementById('activeSetlistDetail').style.display = 'block';
        document.getElementById('activeSetlistTitle').innerText = sl.name;
        
        window.renderActiveSetlistSongs();
        
        if (!isFirstLoad) {
            document.getElementById("loadingOverlay").style.display = "none";
        }
    }, waitTime);
};
// --- TONALITÀ DELLE CANZONI NELLE SCALETTE ---------------------------------------------------------------
// Ogni canzone della scaletta ha la sua tonalità (trans). Se nella scaletta non è mai stata cambiata (0) vale
// quella salvata nella canzone: una canzone alzata di 2 semitoni e salvata così è a +2 anche nelle scalette
// (elenco, esibizione, diretta e PDF). transSet = tonalità scelta apposta nella scaletta (anche se è 0).
const itemId = (it) => (typeof it === "string" ? it : it && it.id);
function itemTrans(it, song) {
    const own = it && typeof it === "object" ? (Number(it.trans) || 0) : 0;
    if (own || (it && typeof it === "object" && it.transSet)) return own;
    const s = song || allSongs.find(x => x.id === itemId(it));
    return (s && Number(s.savedTranspose)) || 0;
}

window.renderActiveSetlistSongs = () => {
    const sl = allSetlists.find(s => s.id === currentSetlistId); 
    if(!sl) return; 
    const c = document.getElementById("setlistSongsContainer"); 
    c.innerHTML = "";
    
    if(sl.songs.length === 0) { 
        document.getElementById('emptySetlistMsg').style.display = 'block'; 
        return; 
    }
    document.getElementById('emptySetlistMsg').style.display = 'none';

    sl.songs.forEach((item, idx) => {
        const sId = typeof item === 'string' ? item : item.id; 
        const savedTrans = itemTrans(item); 
        const song = allSongs.find(s => s.id === sId); 
        if(!song) return; 
        
        let snippetHtml = generateSnippetHtml(song.lyrics, savedTrans);
        
        // NOTA: Aggiunta classe 'setlist-item-controls' al div dei bottoni
        c.innerHTML += `
        <div class="list-group-item p-3" id="setlist-item-${idx}" data-song="${escapeHtml(sId)}" data-idx="${idx}">
            <div class="d-flex justify-content-between align-items-start">
                <span class="sl-handle setlist-item-controls" title="Tieni premuto e trascina per spostare" aria-label="Sposta"><i class="bi bi-grip-vertical"></i></span>
                <div class="text-truncate" style="cursor:pointer; flex-grow: 1;" onclick="document.getElementById('preview-box-${idx}').classList.toggle('d-none')">
                    <strong class="text-primary">${idx + 1}. ${escapeHtml(song.title)}</strong>
                    <div class="small text-muted">${escapeHtml(song.author || '')} 
                        <span class="badge bg-light text-dark border ms-2" id="badge-trans-${idx}" data-val="${savedTrans}">Tono: ${savedTrans > 0 ? '+'+savedTrans : savedTrans}</span>
                    </div>
                    ${songTagsHtml(song)}
                </div>
                
                <div class="btn-group btn-group-sm ms-2 setlist-item-controls">
                    <button class="btn btn-outline-secondary" onclick="window.moveSetlistSong(${idx}, -1)">⬆</button>
                    <button class="btn btn-outline-secondary" onclick="window.moveSetlistSong(${idx}, 1)">⬇</button>
                    <button class="btn btn-outline-danger" onclick="window.removeFromSetlist(${idx})"><i class="bi bi-trash"></i></button>
                </div>
            </div>
            
            <div id="preview-box-${idx}" class="mt-2 p-3 bg-white rounded d-none border shadow-sm">
                <div id="snippet-content-${idx}" class="mb-3" style="font-family: monospace; line-height: 1.8; white-space: pre-wrap; font-size: 0.95rem;">${snippetHtml}</div>
                
                <div class="d-flex align-items-center justify-content-between bg-light p-2 rounded">
                    <div class="d-flex align-items-center gap-2 setlist-item-controls">
                        <span class="small fw-bold text-uppercase">Cambia:</span>
                        <button class="btn btn-sm btn-outline-primary fw-bold" style="width:30px" onclick="window.changeSetlistPreviewTone(${idx}, '${sId}', -1)">-</button>
                        <button class="btn btn-sm btn-outline-primary fw-bold" style="width:30px" onclick="window.changeSetlistPreviewTone(${idx}, '${sId}', 1)">+</button>
                        <button class="btn btn-sm btn-success ms-2" onclick="window.saveSetlistSongTone(${idx})"><i class="bi bi-check-lg"></i> Salva</button>
                    </div>
                    <button class="btn btn-sm btn-outline-dark ms-auto" onclick="window.openEditor('${sId}')">Canzone Completa</button>
                </div>
            </div>
        </div>`;
    });
};
window.changeSetlistPreviewTone = (idx, songId, delta) => { const badge = document.getElementById(`badge-trans-${idx}`); const snippetDiv = document.getElementById(`snippet-content-${idx}`); let currentVal = parseInt(badge.getAttribute('data-val')); let newVal = currentVal + delta; badge.setAttribute('data-val', newVal); badge.innerText = `Tono: ${newVal > 0 ? '+' + newVal : newVal}`; badge.classList.remove('bg-light', 'text-dark'); badge.classList.add('bg-warning', 'text-dark'); const song = allSongs.find(s => s.id === songId); if (song) snippetDiv.innerHTML = generateSnippetHtml(song.lyrics, newVal); };
window.saveSetlistSongTone = async (idx) => { const sl = allSetlists.find(s => s.id === currentSetlistId); if(!sl) return; const badge = document.getElementById(`badge-trans-${idx}`); const finalVal = parseInt(badge.getAttribute('data-val')); const newSongs = [...sl.songs]; let item = newSongs[idx]; if (typeof item === 'string') item = { id: item, trans: 0 }; else item = { ...item }; item.trans = finalVal; item.transSet = true; newSongs[idx] = item; try { await updateDoc(doc(db, "setlists", currentSetlistId), { songs: newSongs }); } catch (e) { return showToast("Errore salvataggio: " + e.message, "danger"); } sl.songs = newSongs; badge.classList.remove('bg-warning'); badge.classList.add('bg-light'); showToast("Tonalità salvata!", "success"); };
function generateSnippetHtml(lyrics, transposeVal) {
    if (!lyrics) return "...";
    
    // Prende le prime 4 righe
    const lines = lyrics.split('\n').slice(0, 4);
    
    return lines.map(line => {
        // Stessa impaginazione dell'editor: accordi distanziati, annotazioni non trasposte
        const formattedLine = layoutLine(line, transposeVal).map(seg => {
            if (seg.kind === "chord") return `<span class="snippet-chord">${escapeHtml(seg.display)}</span>`;
            if (seg.kind === "note") return `<span class="chord-note">${escapeHtml(seg.text)}</span>`;
            return escapeHtml(seg.text);
        }).join("");
        
        // Avvolgiamo la riga
        return `<div class="snippet-line">${formattedLine || '&nbsp;'}</div>`;
    }).join(''); 
}
window.deleteActiveSetlist = () => window.confirmModal("Eliminare questa scaletta?", async () => { try { await deleteDoc(doc(db, "setlists", currentSetlistId)); await loadData(); window.openSetlistsView(); showToast("Scaletta eliminata"); } catch(e) { showToast("Errore eliminazione", "danger"); } });
// --- SCALETTE IN TEMPO REALE ----------------------------------------------------------------------------
// Quando qualcuno cambia una scaletta (canzoni, ordine, tonalità, nome) o ne crea / elimina una, sugli altri
// telefoni cambia subito, senza ricaricare. La canzone in corso nella diretta ha il suo ascolto (watchLive).
let setlistsUnsub = null;
const setlistSig = (sl) => JSON.stringify([sl.name ?? "", sl.songs || []]);
function watchSetlists() {
    if (setlistsUnsub) return;
    try {
        setlistsUnsub = onSnapshot(collection(db, "setlists"), (snap) => {
            const seen = new Set(), changed = new Set();
            snap.forEach(d => {
                seen.add(d.id);
                if (d.metadata && d.metadata.hasPendingWrites) return;   // modifica fatta da qui: è già in pagina
                const data = d.data();
                shadow.set(`setlists/${d.id}`, deepCopy(data));          // per il registro delle modifiche
                const obj = { id: d.id, ...data };
                obj.name = String(obj.name ?? "");
                if (!Array.isArray(obj.songs)) obj.songs = [];
                const old = allSetlists.find(x => x.id === d.id);
                if (!old) { allSetlists.push(obj); changed.add(d.id); return; }
                const was = setlistSig(old);
                Object.keys(old).forEach(k => { if (k !== "id" && !k.startsWith("_") && !(k in obj)) delete old[k]; });
                Object.assign(old, obj);
                if (setlistSig(old) !== was) changed.add(d.id);
            });
            // eliminate da un altro telefono (solo con i dati del server: la copia sul telefono può essere incompleta)
            if (!snap.metadata.fromCache) {
                for (let i = allSetlists.length - 1; i >= 0; i--) {
                    const id = allSetlists[i].id;
                    if (!seen.has(id)) { allSetlists.splice(i, 1); shadow.delete(`setlists/${id}`); changed.add(id); }
                }
            }
            if (!changed.size) return;
            allSetlists.sort((a, b) => a.name.localeCompare(b.name));
            refreshSetlistViews(changed);
        }, (err) => console.warn("Scalette in tempo reale non disponibili:", err));
    } catch (e) { console.warn(e); }
}
function refreshSetlistViews(changed) {
    const view = document.getElementById("view-setlists");
    if (!view || !view.classList.contains("active")) return;
    const detail = document.getElementById("activeSetlistDetail");
    if (!currentSetlistId || !detail || detail.style.display !== "block") return window.renderSetlistsList();
    if (!changed.has(currentSetlistId)) return;
    const sl = allSetlists.find(s => s.id === currentSetlistId);
    if (!sl) {
        detail.style.display = "none";
        currentSetlistId = null;
        window.renderSetlistsList();
        return notify("Questa scaletta è stata eliminata da un altro telefono.", "warning", { duration: 4000 });
    }
    document.getElementById("activeSetlistTitle").innerText = sl.name;
    if (document.querySelector("#setlistSongsContainer .sl-dragging")) return;   // stai spostando una canzone: dopo
    // ridisegno tenendo aperte le anteprime aperte e i cambi di tono non ancora salvati
    const c = document.getElementById("setlistSongsContainer");
    const open = new Set(), pending = new Map();
    c.querySelectorAll("[data-song]").forEach(el => {
        const idx = el.id.replace("setlist-item-", "");
        const box = document.getElementById(`preview-box-${idx}`), badge = document.getElementById(`badge-trans-${idx}`);
        if (box && !box.classList.contains("d-none")) open.add(el.dataset.song);
        if (badge && badge.classList.contains("bg-warning")) pending.set(el.dataset.song, parseInt(badge.getAttribute("data-val")) || 0);
    });
    window.renderActiveSetlistSongs();
    c.querySelectorAll("[data-song]").forEach(el => {
        const idx = +el.id.replace("setlist-item-", ""), id = el.dataset.song;
        if (open.has(id)) { const box = document.getElementById(`preview-box-${idx}`); if (box) box.classList.remove("d-none"); }
        if (pending.has(id)) {
            const badge = document.getElementById(`badge-trans-${idx}`);
            if (badge) window.changeSetlistPreviewTone(idx, id, pending.get(id) - (parseInt(badge.getAttribute("data-val")) || 0));
        }
    });
}

async function updateSetlistSongs(setlistId, newSongsArray) { try { const localSl = allSetlists.find(s => s.id === setlistId); if(localSl) localSl.songs = newSongsArray; if(currentSetlistId === setlistId) window.renderActiveSetlistSongs(); await updateDoc(doc(db, "setlists", setlistId), { songs: newSongsArray }); } catch(e) { showToast("Errore sync", "danger"); await loadData(); } }
// --- SCALETTA: TRASCINARE LE CANZONI PER CAMBIARE L'ORDINE --------------------------------------------------
// Si prende la maniglia a sinistra (anche col dito) e si sposta la canzone dove si vuole; le frecce restano.
(() => {
    let drag = null;
    const container = () => document.getElementById("setlistSongsContainer");
    const items = () => [...container().querySelectorAll(":scope > .list-group-item[data-idx]")];
    document.addEventListener("pointerdown", (e) => {
        const h = e.target.closest && e.target.closest("#setlistSongsContainer .sl-handle");
        if (!h || e.button > 0) return;
        const item = h.closest(".list-group-item[data-idx]");
        if (!item) return;
        e.preventDefault();
        const r = item.getBoundingClientRect();
        drag = { item, id: e.pointerId, dy: e.clientY - r.top, start: items().map(x => +x.dataset.idx), moved: false };
        item.classList.add("sl-dragging");
        item.style.setProperty("content-visibility", "visible");
        try { h.setPointerCapture(e.pointerId); } catch (err) { /* niente */ }
    });
    document.addEventListener("pointermove", (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        e.preventDefault();
        drag.moved = true;
        const list = items(), it = drag.item;
        // dove va: prima della prima canzone il cui centro sta sotto il dito
        const before = list.find(x => x !== it && e.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
        const c = container();
        if (before) { if (it.nextElementSibling !== before) c.insertBefore(it, before); }
        else if (c.lastElementChild !== it) c.appendChild(it);
        const vh = window.innerHeight;
        if (e.clientY < 80) window.scrollBy(0, -14); else if (e.clientY > vh - 80) window.scrollBy(0, 14);
    }, { passive: false });
    const end = (e) => {
        if (!drag || (e && e.pointerId !== drag.id)) return;
        const d = drag; drag = null;
        d.item.classList.remove("sl-dragging");
        d.item.style.removeProperty("content-visibility");
        const order = items().map(x => +x.dataset.idx);
        const sl = allSetlists.find(x => x.id === currentSetlistId);
        if (!sl || !d.moved || order.join() === d.start.join()) return window.renderActiveSetlistSongs();
        const newSongs = order.map(i => sl.songs[i]).filter(Boolean);
        if (newSongs.length !== sl.songs.length) return window.renderActiveSetlistSongs();
        updateSetlistSongs(currentSetlistId, newSongs);
    };
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
})();

// --- SCALETTA: DUPLICARE --------------------------------------------------------------------------------
// Copia della scaletta aperta (stesse canzoni, stessi toni) da modificare senza toccare l'originale: diventa tua.
window.duplicateActiveSetlist = async () => {
    const sl = allSetlists.find(x => x.id === currentSetlistId);
    if (!sl) return;
    const name = await appPrompt("Come si chiama la copia?", `${sl.name} (copia)`, { title: "Duplica scaletta", okText: "Duplica" });
    if (!name || !name.trim()) return;
    document.getElementById("loadingOverlay").style.display = "flex";
    try {
        const songs = (sl.songs || []).map(it => (typeof it === "string" ? { id: it, trans: 0 } : { ...it }));
        const ref = await addDoc(collection(db, "setlists"), { name: name.trim(), songs, createdAt: Date.now() });
        const mine = JSON.parse(localStorage.getItem('mySetlists')) || [];
        mine.push(ref.id);
        localStorage.setItem('mySetlists', JSON.stringify(mine));
        await loadData();
        window.openSetlistDetail(ref.id);
        showToast("Scaletta duplicata: questa è la copia", "success");
    } catch (e) {
        showToast("Non sono riuscito a duplicare: " + e.message, "danger");
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
    }
};

window.moveSetlistSong = (idx, dir) => { const sl = allSetlists.find(s => s.id === currentSetlistId); if (!sl) return; if (idx + dir < 0 || idx + dir >= sl.songs.length) return; const newSongs = [...sl.songs]; const temp = newSongs[idx]; newSongs[idx] = newSongs[idx + dir]; newSongs[idx + dir] = temp; updateSetlistSongs(currentSetlistId, newSongs); };
window.removeFromSetlist = (idx) => { const sl = allSetlists.find(s => s.id === currentSetlistId); if (!sl) return; const newSongs = [...sl.songs]; newSongs.splice(idx, 1); updateSetlistSongs(currentSetlistId, newSongs); };
window.openAddToSetlistModal = () => { const c = document.getElementById('setlistSelectorContainer'); c.innerHTML = ""; if (allSetlists.length === 0) c.innerHTML = "<div class='small text-muted text-center'>Nessuna scaletta.</div>"; else allSetlists.forEach(sl => { c.innerHTML += `<button class="list-group-item list-group-item-action py-2" onclick="window.addSongToSetlistId('${sl.id}')">${escapeHtml(sl.name)}</button>`; }); mAddToSetlist.show(); };
window.createNewSetlistFromModal = async () => { const name = await appPrompt("Come la chiamiamo?", "", { title: "Nuova scaletta", okText: "Crea", placeholder: "Es. Fuoco di bivacco" }); if(name) { try { const docRef = await addDoc(collection(db, "setlists"), { name: name, songs: [], createdAt: Date.now() }); try { const mine = JSON.parse(localStorage.getItem('mySetlists')) || []; mine.push(docRef.id); localStorage.setItem('mySetlists', JSON.stringify(mine)); } catch (err) {} await loadData(); window.addSongToSetlistId(docRef.id); } catch(e) { showToast("Errore"); } } };
window.addSongToSetlistId = async (setId) => { const sl = allSetlists.find(s => s.id === setId); if (sl) { const isPresent = sl.songs.some(item => { const id = typeof item === 'string' ? item : item.id; return id === currentSongId; }); if (isPresent) { showToast("Già presente", 'warning'); return; } try { const opened = allSongs.find(x => x.id === currentSongId); const newSongEntry = { id: currentSongId, trans: currentTranspose || 0 }; if ((currentTranspose || 0) !== ((opened && opened.savedTranspose) || 0)) newSongEntry.transSet = true; await updateDoc(doc(db, "setlists", setId), { songs: arrayUnion(newSongEntry) }); if (!sl.songs.some(x => itemId(x) === currentSongId)) sl.songs.push(newSongEntry); showToast(`Aggiunta a "${sl.name}"`, 'success'); mAddToSetlist.hide(); } catch (e) { showToast("Errore", 'danger'); } } };
window.openSetlistExportModal = () => { document.getElementById('setlistCoverInputModal').value = ""; mExportSetlist.show(); };
window.confirmSetlistPDF = async () => {
    const sl = allSetlists.find(s => s.id === currentSetlistId);
    if(!sl || sl.songs.length === 0) return showToast("Scaletta vuota", "warning");

    // --- LETTURA OPZIONI ---
    const isTwoColumns = document.getElementById("setlistTwoColumns").checked;
    const showChords = document.getElementById("setlistShowChords").checked;
    const includeToc = document.getElementById("setlistShowToc").checked;
    const includePageNumbers = document.getElementById("setlistShowPageNumbers").checked;
    const fontSizeMode = document.getElementById("setlistFontSize").value;
    const onePerPage = !!(document.getElementById("setlistOnePerPage") || {}).checked;
    const keepTogether = !!(document.getElementById("setlistKeepTogether") || {}).checked;

    // Configurazione Font (Identica al PDF completo)
    let titleSize = 12, metaSize = 9, lyricSize = 9, chordSize = 9, lineHeight = 5;
    if (fontSizeMode === 'small') {
        titleSize = 11; lyricSize = 8; chordSize = 8; lineHeight = 4;
    } else if (fontSizeMode === 'large') {
        titleSize = 14; lyricSize = 11; chordSize = 11; lineHeight = 6;
    } else {
        titleSize = 12; lyricSize = 10; chordSize = 10; lineHeight = 5;
    }

    mExportSetlist.hide();
    // Canzoni trasposte: prima di stampare chiedo con che accordi (di base nel tono della scaletta)
    const tones = showChords ? await askPrintTones(sl.songs.map(it => {
        const s = allSongs.find(x => x.id === itemId(it));
        return s ? toneRow(s, itemTrans(it, s), "Tono della scaletta") : null;
    }).filter(Boolean)) : new Map();
    if (!tones) { mExportSetlist.show(); return; }
    document.getElementById("loadingOverlay").style.display = "flex";

    try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ format: 'a4', orientation: 'portrait', unit: 'mm' });

        const PAGE_WIDTH = 210;
        const PAGE_HEIGHT = 297;
        const MARGIN_TOP = 15;
        const MARGIN_BOTTOM = 280;
        const SIDE_MARGIN = 15;
        const GUTTER = 10;
        
        // Copertina
        const coverInput = document.getElementById('setlistCoverInputModal');
        let hasCover = false;
        if (coverInput && coverInput.files && coverInput.files[0]) {
            const coverBase64 = await fileToBase64(coverInput.files[0]);
            doc.addImage(coverBase64, 'JPEG', 0, 0, PAGE_WIDTH, PAGE_HEIGHT);
            doc.setFillColor(255, 255, 255); doc.rect(0, 100, PAGE_WIDTH, 25, 'F');
            doc.setFont("helvetica", "bold"); doc.setFontSize(26); doc.setTextColor(0, 51, 102);
            doc.text(sl.name.toUpperCase(), PAGE_WIDTH/2, 117, {align: 'center'});
            hasCover = true;
        }

        // Indice (Opzionale)
        let tocData = [];
        if (includeToc) {
            if(hasCover) doc.addPage();
            else if(!hasCover) { /* Se non c'è copertina, l'indice è la pag 1, o si aggiunge dopo */ }
            
            // Se c'è copertina siamo a pag 2. Se no, siamo a pag 1.
            // Riserviamo una pagina per l'indice
            if(!hasCover) {
                // Se non c'è copertina, creiamo una pagina di titolo + indice
                doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.setTextColor(0, 51, 102);
                doc.text(sl.name.toUpperCase(), PAGE_WIDTH/2, 20, {align: 'center'});
                // Spazio per indice
            } else {
                 doc.addPage(); // Pagina dedicata indice
            }
        } else {
             // NO INDICE
             if(hasCover) doc.addPage();
             else {
                // Pagina 1: Titolo in alto
                doc.setFont("helvetica", "bold"); doc.setFontSize(22); doc.setTextColor(0, 51, 102);
                doc.text(sl.name.toUpperCase(), PAGE_WIDTH/2, 20, {align: 'center'});
             }
        }

        // Setup Colonne
        const COL_WIDTH = isTwoColumns ? (PAGE_WIDTH - (SIDE_MARGIN * 2) - GUTTER) / 2 : (PAGE_WIDTH - (SIDE_MARGIN * 2));
        const COL_1_X = SIDE_MARGIN;
        const COL_2_X = isTwoColumns ? (SIDE_MARGIN + COL_WIDTH + GUTTER) : SIDE_MARGIN;

        let currentX = COL_1_X;
        let currentY = MARGIN_TOP;
        let pageOneStartY = MARGIN_TOP; // SALVIAMO LA Y INIZIALE DELLA PAGINA 1
        
        if (!hasCover && doc.internal.getNumberOfPages() === 1) { // pagina col nome della scaletta in alto (anche con l'indice)
            currentY = 35;
            pageOneStartY = 35; // Aggiorniamo se c'è il titolo
        }
        
        let currentCol = 1;
        let freshPage = true;   // pagina appena iniziata (per "una canzone per foglio")
        
        const checkLimit = (heightNeeded) => {
            if (currentY + heightNeeded > MARGIN_BOTTOM) {
                if (isTwoColumns && currentCol === 1) {
                    currentCol = 2;
                    currentX = COL_2_X;
                    // FIX: Controlliamo se siamo sulla pagina col titolo
                    const isTitlePage = (!hasCover && doc.internal.getNumberOfPages() === 1);
                    currentY = isTitlePage ? pageOneStartY : MARGIN_TOP;
                    // Fix: se siamo a pag 1 e c'è titolo, la colonna 2 deve partire dall'alto (MARGIN_TOP), non sotto il titolo
                } else {
                    doc.addPage();
                    currentCol = 1;
                    currentX = COL_1_X;
                    currentY = MARGIN_TOP;
                }
                return true;
            }
            return false;
        };

        // --- LOOP CANZONI ---
        for (const item of sl.songs) {
            const sId = typeof item === 'string' ? item : item.id;
            const s = allSongs.find(x => x.id === sId);
            if(!s) continue;
            // Tonalità scelta prima di stampare (di base quella della scaletta); col capotasto gli accordi da suonare
            const tone = tones.get(sId) || { trans: itemTrans(item, s), capo: 0 };
            const sTrans = tone.trans - tone.capo;

            // Una canzone per foglio: ogni canzone parte da una pagina nuova
            if (onePerPage && !freshPage) { doc.addPage(); currentCol = 1; currentX = COL_1_X; currentY = MARGIN_TOP; }
            freshPage = false;
            
            // Non spezzare le canzoni: se non sta nello spazio rimasto ma sta intera in una colonna, parte da quella dopo
            if (keepTogether && !onePerPage && currentY > MARGIN_TOP + 0.5) {
                doc.setFont("helvetica", "bold"); doc.setFontSize(titleSize);
                let h = doc.splitTextToSize((s.title || "").toUpperCase(), COL_WIDTH).length * lineHeight;
                if (tone.capo) h += lineHeight;
                h += 2;
                if (s.description) { doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize - 1); h += doc.splitTextToSize(s.description, COL_WIDTH - 4).length * 3.5 + 6; }
                else h += 2;
                h += 4 + pdfLyricsHeight(doc, s.lyrics, { showChords, trans: sTrans, lineHeight, colWidth: COL_WIDTH, lyricSize, chordSize });
                if (h <= MARGIN_BOTTOM - MARGIN_TOP && currentY + h > MARGIN_BOTTOM) checkLimit(h);
            }

            checkLimit(30);

            // nell'indice la pagina dove la canzone comincia davvero (dopo l'eventuale salto di colonna o pagina)
            if(includeToc) {
                tocData.push({ title: s.title, page: doc.internal.getCurrentPageInfo().pageNumber });
            }

            // Titolo
            doc.setFont("helvetica", "bold"); doc.setFontSize(titleSize); doc.setTextColor(0, 51, 102);
            const titleLines = doc.splitTextToSize((s.title || "").toUpperCase(), COL_WIDTH);
            doc.text(titleLines, currentX, currentY);
            currentY += (titleLines.length * (lineHeight));

            if (tone.capo) {
                doc.setFont("helvetica", "bold"); doc.setFontSize(metaSize); doc.setTextColor(220, 53, 69);
                doc.text(`Capotasto al ${tone.capo}° tasto`, currentX, currentY);
                currentY += lineHeight;
            }
            
            // Autore
            if(s.author) {
                doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize); doc.setTextColor(100);
                const authTxt = s.year ? `${s.author} (${s.year})` : s.author;
                doc.text(authTxt, currentX + COL_WIDTH, currentY, {align: 'right'});
            }
            currentY += 2;

            // Descrizione
            if (s.description) {
                doc.setFont("helvetica", "italic"); doc.setFontSize(metaSize - 1); doc.setTextColor(50);
                const noteWidth = COL_WIDTH - 4; 
                const splitNotes = doc.splitTextToSize(s.description, noteWidth);
                const blockHeight = (splitNotes.length * 3.5) + 4;
                checkLimit(blockHeight);
                doc.setFillColor(245, 245, 245);
                doc.rect(currentX, currentY, COL_WIDTH, blockHeight, 'F');
                doc.text(splitNotes, currentX + 2, currentY + 3.5);
                currentY += blockHeight + 2;
            } else {
                currentY += 2; 
            }
            
            // Linea
            doc.setDrawColor(200); doc.setLineWidth(0.2);
            doc.line(currentX, currentY, currentX + COL_WIDTH, currentY);
            currentY += 4;

            // Testo
            doc.setFont("helvetica", "normal"); doc.setFontSize(lyricSize); doc.setTextColor(0);
            const lines = (s.lyrics || "").split("\n");
            
            for (let l of lines) {
                l = l.replace(/\*\*|__/g, '');
                const parts = l.split(/(\[.*?\])/);
                const hasChords = parts.some(p => p.startsWith("["));
                const heightNeeded = (hasChords && showChords) ? (lineHeight * 2) : lineHeight;
                
                checkLimit(heightNeeded);
                
                let lineX = currentX;

               if (hasChords && showChords) { 
                let lastChordEnd = 0; 
                parts.forEach(p => {
                    if (p.startsWith("[")) {
                        let c = p.replace(/[\[\]]/g,'');
                        c = chordDisplay(c, sTrans); // <-- Qui usiamo sTrans (annotazioni non trasposte)
                        doc.setFont(undefined, 'bold'); doc.setFontSize(chordSize); doc.setTextColor(220, 53, 69);
                        if (lineX < lastChordEnd) lineX = lastChordEnd; // [Do][Sol]: non sovrapporre i due accordi
                        
                        const chordWidth = doc.getTextWidth(c);
                        if (lineX + chordWidth > currentX + COL_WIDTH && lineX > currentX) {
                            currentY += (lineHeight + 4);
                            checkLimit(lineHeight + 4);
                            lineX = currentX;
                            lastChordEnd = 0;
                        }
                        
                        doc.text(c, lineX, currentY);
                        lastChordEnd = lineX + chordWidth + 1; 
                    } else {
                        doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize); doc.setTextColor(0);
                        
                        let words = p.split(/(\s+)/); 
                        words.forEach(word => {
                            if (!word) return;
                            let wordWidth = doc.getTextWidth(word);
                            
                            if (lineX + wordWidth > currentX + COL_WIDTH && lineX > currentX) {
                                if (word.trim() === "") return; 
                                
                                currentY += (lineHeight + 4);
                                checkLimit(lineHeight + 4);
                                lineX = currentX;
                                lastChordEnd = 0;
                            }
                            
                            doc.text(word, lineX, currentY + 4);
                            lineX += wordWidth;
                            if (lineX < lastChordEnd) lineX = lastChordEnd;
                        });
                    }
                });
                currentY += (lineHeight + 4); 
            } else {
                    const cleanLine = lineWithoutChords(l); // tiene (Rit.) (x2), toglie gli accordi
                    doc.setFont(undefined, 'normal'); doc.setFontSize(lyricSize); doc.setTextColor(0);
                    const splitText = doc.splitTextToSize(cleanLine, COL_WIDTH);
                    doc.text(splitText, lineX, currentY);
                    currentY += (splitText.length * lineHeight);
                }
            }
            currentY += 8; 
        }

        // --- STAMPA INDICE SCALETTA (Se richiesto) ---
        if (includeToc && tocData.length > 0) {
            // Torna indietro alla pagina dell'indice (Pagina 2 se c'è cover, Pagina 1 se no ma abbiamo fatto spazio?)
            // Per semplicità, in setlist, l'indice lo mettiamo alla fine o in una pagina nuova se richiesto specificamente,
            // Ma per farlo bene, usiamo insertPage(1) o (2).
            
            const indexPageNum = hasCover ? 2 : 1;
            doc.insertPage(indexPageNum);
            doc.setPage(indexPageNum);

            doc.setTextColor(0, 51, 102); doc.setFont("helvetica", "bold"); doc.setFontSize(22);
            doc.text("INDICE SCALETTA", PAGE_WIDTH/2, 20, {align: 'center'});
            
            let tocY = 40;
            doc.setFontSize(11);
            
            tocData.forEach(t => {
                if(tocY > 270) { doc.addPage(); tocY=20; }
                doc.setTextColor(0); doc.setFont("helvetica", "bold");
                doc.text(t.title, 20, tocY);
                // I numeri di pagina sono shiftati di +1 perché abbiamo inserito la pagina indice
                doc.setTextColor(100); doc.setFont("helvetica", "normal");
                // Attenzione: i numeri pagina salvati nel loop erano Pre-Insert. Quindi +1.
                doc.text(String(t.page + 1), 190, tocY, {align: 'right'});
                doc.setDrawColor(230); doc.line(20, tocY+2, 190, tocY+2);
                tocY += 8;
            });
        }

        // --- NUMERI PAGINA ---
        if (includePageNumbers) {
            const totalPages = doc.internal.getNumberOfPages();
            for (let i = 1; i <= totalPages; i++) {
                if (i === 1 && hasCover) continue;
                doc.setPage(i);
                doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(150);
                doc.text(String(i), PAGE_WIDTH/2, 290, {align:'center'});
            }
        }
        
        doc.save(`Scaletta_${sl.name.replace(/\s+/g, '_')}.pdf`);
    } catch (e) {
        console.error(e);
        showToast("Errore PDF: " + e.message, "danger");
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
    }
};
window.openSearchForSetlistModal = () => { document.getElementById("searchSetlistInput").value = ""; window.performSetlistSearch(); mSearchSetlist.show(); };
window.performSetlistSearch = () => {
    const q = robustNormalize(document.getElementById("searchSetlistInput").value);
    const c = document.getElementById("searchSetlistResults");
    
    let allRes;
    
    // Se è vuoto, prendi tutto ordinato. Altrimenti filtra per ricerca.
    if (q.trim() === "") {
        allRes = [...allSongs].sort((a,b) => a.title.localeCompare(b.title));
    } else {
        allRes = allSongs.filter(s => robustNormalize(s.title + " " + (s.author || "")).includes(q));
    }
    
    if (allRes.length === 0) { 
        c.innerHTML = "<div class='text-center text-muted p-2'>Nessun risultato</div>"; 
        return; 
    }
    
    // TAGLIAMO I RISULTATI A 30 (Mantiene il popup fluido e istantaneo)
    const res = allRes.slice(0, 30);
    
    const sl = allSetlists.find(x => x.id === currentSetlistId);
    
    // COSTRUIAMO LA STRINGA IN MEMORIA, NIENTE innerHTML NEL CICLO
    let htmlContent = "";
    
    res.forEach(s => {
        const isPresent = sl && sl.songs.some(item => (typeof item === 'string' ? item : item.id) === s.id);
        const btnClass = isPresent ? "btn-secondary disabled" : "btn-outline-primary";
        const icon = isPresent ? '<i class="bi bi-check2"></i>' : '<i class="bi bi-plus-lg"></i>';
        const action = isPresent ? "" : `onclick="window.addSongFromSearch('${s.id}')"`;
        
        htmlContent += `
        <div class="list-group-item list-group-item-action d-flex justify-content-between align-items-center">
            <div class="text-truncate" style="max-width: 80%;">
                <div class="fw-bold text-truncate">${escapeHtml(s.title)}</div>
                <small class="text-muted text-truncate">${escapeHtml(s.author || '')}</small>
                ${songTagsHtml(s)}
            </div>
            <button class="btn btn-sm ${btnClass} rounded-circle" ${action} style="width: 32px; height: 32px; padding: 0;">${icon}</button>
        </div>`;
    });
    
    // Mostriamo un piccolo avviso alla fine della lista se ci sono canzoni tagliate fuori
    if (allRes.length > 30) {
        htmlContent += `
        <div class="text-center text-muted mt-2 small p-2">
            Altre ${allRes.length - 30} canzoni nascoste. Digita per cercare.
        </div>`;
    }
    
    // STAMPIAMO A SCHERMO UNA SOLA VOLTA!
    c.innerHTML = htmlContent;
};
window.addSongFromSearch = (songId) => { const sl = allSetlists.find(s => s.id === currentSetlistId); if(sl) { const isPresent = sl.songs.some(item => (typeof item === 'string' ? item : item.id) === songId); if(isPresent) return showToast("Già in scaletta", "info"); const newSongs = [...sl.songs, { id: songId, trans: 0 }]; updateSetlistSongs(currentSetlistId, newSongs); showToast("Aggiunta!", "success"); window.performSetlistSearch(); } };
window.insertFormatting = (tag) => { const textarea = document.getElementById("lyricsEditor"); const start = textarea.selectionStart; const end = textarea.selectionEnd; textarea.value = textarea.value.substring(0, start) + tag + textarea.value.substring(start, end) + tag + textarea.value.substring(end); textarea.selectionStart = start + tag.length; textarea.selectionEnd = end + tag.length; textarea.focus(); window.renderPreview(); };
// SCORRIMENTO AUTOMATICO con 10 velocità (pixel al secondo). Prima: 1 pixel ogni 40 ms (25 px/s) fisso.
// La velocità scelta resta salvata (anche per ogni canzone); lo schermo non si spegne mentre scorre.
const SCROLL_SPEEDS = [8, 12, 17, 24, 32, 42, 55, 72, 95, 125];
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
let scrollLevel = lsGet('scrollLevel', 6);
let scrollPaused = false, scrollAcc = 0, scrollLastTs = 0, wakeLock = null;

const setInteractingTrue = () => { isUserInteracting = true; };
const setInteractingFalse = () => { isUserInteracting = false; scrollLastTs = 0; };

function updateAutoScrollUi() {
    const bar = document.getElementById('autoScrollBar');
    const btn = document.getElementById('btnAutoScroll');
    const on = !!autoScrollInterval;
    if (bar) {
        bar.hidden = !on;
        bar.classList.toggle('paused', scrollPaused);
        document.getElementById('scrollSpeedLabel').textContent = scrollLevel;
        document.getElementById('scrollSpeedDots').innerHTML = SCROLL_SPEEDS.map((_, i) => i < scrollLevel ? '<b>•</b>' : '•').join('');
        document.getElementById('autoScrollPauseIcon').className = 'bi ' + (scrollPaused ? 'bi-play-fill' : 'bi-pause-fill');
    }
    if (btn) {
        btn.classList.toggle('btn-success', on);
        btn.classList.toggle('btn-outline-success', !on);
        btn.innerHTML = on ? '<i class="bi bi-pause-fill"></i>' : '<i class="bi bi-mouse3"></i>';
    }
}

async function keepScreenOn(on) {
    try {
        if (on && 'wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
        if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && autoScrollInterval) keepScreenOn(true); });

// Cosa scorre: la pagina, oppure il contenitore della modalità esibizione quando è aperta
let scrollContainer = null;
const scrollBox = () => scrollContainer || document.scrollingElement || document.documentElement;
// Bootstrap mette "scroll-behavior: smooth" su tutta la pagina: ogni piccolo spostamento partiva come
// animazione e quella dopo la interrompeva, quindi il testo andava a scatti (2px, 0, 2px, 0...) e tremava.
// Durante lo scorrimento automatico lo tolgo e sposto la pagina in modo continuo (anche frazioni di pixel).
let scrollPosF = null, savedScrollBehavior = null;
function setInstantScroll(on) {
    const el = document.documentElement;
    if (on && savedScrollBehavior === null) { savedScrollBehavior = el.style.scrollBehavior; el.style.scrollBehavior = "auto"; }
    if (!on && savedScrollBehavior !== null) { el.style.scrollBehavior = savedScrollBehavior; savedScrollBehavior = null; }
    if (scrollContainer) scrollContainer.style.scrollBehavior = "auto";
}

function autoScrollFrame(ts) {
    if (!autoScrollInterval) return;
    autoScrollInterval.raf = requestAnimationFrame(autoScrollFrame);
    if (scrollPaused || isUserInteracting) { scrollLastTs = 0; scrollPosF = null; return; }   // pausa mentre tocchi lo schermo
    if (!scrollLastTs) { scrollLastTs = ts; return; }
    const dt = Math.min(0.1, (ts - scrollLastTs) / 1000);
    scrollLastTs = ts;
    const box = scrollBox();
    const cur = box.scrollTop;
    // se la pagina è stata spostata a mano riparto da dove si trova adesso
    if (scrollPosF === null || Math.abs(cur - scrollPosF) > 3) scrollPosF = cur;
    if (cur + box.clientHeight >= box.scrollHeight - 2) {   // fine canzone
        autoScrollInternal(false);
        if (window.onAutoScrollEnd) window.onAutoScrollEnd(); else notify("Fine della canzone", "info", { duration: 2000 });
        return;
    }
    scrollPosF += SCROLL_SPEEDS[scrollLevel - 1] * dt;
    box.scrollTop = scrollPosF;
}

window.toggleAutoScroll = () => {
    if (autoScrollInterval) { 
        // --- STOP ---
        cancelAnimationFrame(autoScrollInterval.raf);
        autoScrollInterval = null;
        setInstantScroll(false);
        isUserInteracting = false;
        window.removeEventListener('mousedown', setInteractingTrue);
        window.removeEventListener('mouseup', setInteractingFalse);
        window.removeEventListener('touchstart', setInteractingTrue);
        window.removeEventListener('touchend', setInteractingFalse);
        keepScreenOn(false);
    } else {
        // --- START: velocità salvata per questa canzone, altrimenti l'ultima usata ---
        const perSong = lsGet('scrollLevels', {});
        const sid = scrollSongId();
        if (sid && perSong[sid]) scrollLevel = perSong[sid];
        isUserInteracting = false; scrollPaused = false; scrollAcc = 0; scrollLastTs = 0;
        window.addEventListener('mousedown', setInteractingTrue);
        window.addEventListener('mouseup', setInteractingFalse);
        window.addEventListener('touchstart', setInteractingTrue, {passive: true});
        window.addEventListener('touchend', setInteractingFalse);
        scrollPosF = null;
        setInstantScroll(true);
        autoScrollInterval = { raf: requestAnimationFrame(autoScrollFrame) };
        keepScreenOn(true);
    }
    updateAutoScrollUi();
    if (perform && !autoInternal) perform.auto = !!autoScrollInterval;
    updatePerformScrollBtn();
};

window.changeScrollSpeed = (delta) => {
    scrollLevel = Math.min(SCROLL_SPEEDS.length, Math.max(1, scrollLevel + delta));
    lsSet('scrollLevel', scrollLevel);
    const sid = scrollSongId();
    if (sid) { const perSong = lsGet('scrollLevels', {}); perSong[sid] = scrollLevel; lsSet('scrollLevels', perSong); }
    updateAutoScrollUi();
};

window.toggleAutoScrollPause = () => { scrollPaused = !scrollPaused; scrollLastTs = 0; updateAutoScrollUi(); };

window.handleSetlistBack = () => { const detail = document.getElementById('activeSetlistDetail'); if (detail.style.display === 'block') { detail.style.display = 'none'; currentSetlistId = null; window.renderSetlistsList(); } else { window.goHome(); } };
// --- FIX EXPORT MANCANTI ---
window.generateFullTxtList = () => {
    let text = "LISTA CANZONI - GRAN CANZONIERE\n\n";
    const sorted = [...allSongs].sort((a,b) => a.title.localeCompare(b.title));
    sorted.forEach(s => {
        text += `${s.title} (${s.author || 'Sconosciuto'}) - Cat: ${s.category}\n`;
    });
    const blob = new Blob([text], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "Lista_Canzoni.txt";
    a.click();
};

window.exportSinglePDF = async () => {
    if(!isAdmin) return;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ format: 'a4', orientation: 'portrait', unit: 'mm' }); 
    const s = allSongs.find(x => x.id === currentSongId);
    const showChords = !document.getElementById('previewArea').classList.contains('hide-chords');
    // Canzone trasposta: prima di stampare chiedo con che accordi (di base come la vedi ora)
    const tones = showChords && s ? await askPrintTones([toneRow({ ...s, lyrics: document.getElementById("lyricsEditor").value }, currentTranspose, "Come la vedi ora")]) : new Map();
    if (!tones) return;
    const tone = (s && tones.get(s.id)) || { trans: currentTranspose, capo: 0 };
    doc.setTextColor(0, 51, 102); 
    doc.setFont("helvetica", "bold"); doc.setFontSize(22);
    doc.text(s.title, 20, 30);
    
    doc.setTextColor(100); 
    doc.setFont("helvetica", "italic"); doc.setFontSize(12);
    let info = s.author || "";
    if (s.year) info += ` (${s.year})`;
    doc.text(info, 20, 40);
    if (tone.capo) {
        doc.setFont("helvetica", "bold"); doc.setTextColor(220, 53, 69);
        doc.text(`Capotasto al ${tone.capo}° tasto`, 190, 40, { align: 'right' });
    }

    if(s.description) {
        doc.setFont("helvetica", "italic"); 
        doc.setFontSize(10); 
        doc.setTextColor(50);

        const maxW = 170; 
        const lines = doc.splitTextToSize(s.description, maxW - 4); 
        const blockH = (lines.length * 5) + 6; 
        
        doc.setFillColor(245, 245, 245);
        doc.rect(20, 45, maxW, blockH, 'F');
        
        doc.text(lines, 22, 50);
        
        doc.setDrawColor(200);
        doc.line(20, 45 + blockH + 5, 190, 45 + blockH + 5);
        
        var startY = 45 + blockH + 15; 
    } else {
        doc.setDrawColor(200);
        doc.line(20, 50, 190, 50);
        var startY = 60;
    }

    const txt = document.getElementById("lyricsEditor").value;
    let currentY = startY; 
    const MARGIN = 20;

    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(0);

    const lines = txt.split("\n");
    
    for (let l of lines) {
        if (currentY > 270) { doc.addPage(); currentY = 20; }
        l = l.replace(/\*\*|__/g, ''); 
        
        const parts = l.split(/(\[.*?\])/);
        const hasChords = parts.some(p => p.startsWith("["));
        let lineX = MARGIN;

        // le righe lunghe vanno a capo dentro il foglio (prima uscivano a destra), accordi compresi
        const RIGHT = 190;
        const newRow = (h) => { currentY += h; if (currentY > 270) { doc.addPage(); currentY = 20; } lineX = MARGIN; };
        if (hasChords && showChords) {
            let lastChordEnd = 0; 
            parts.forEach(p => {
                if(p.startsWith("[")) {
                    let c = chordDisplay(p.replace(/[\[\]]/g,''), tone.trans - tone.capo);
                    doc.setTextColor(220, 53, 69); doc.setFont(undefined, 'bold');
                    if (lineX < lastChordEnd) lineX = lastChordEnd; // [Do][Sol]: non sovrapporre i due accordi
                    const chordWidth = doc.getTextWidth(c);
                    if (lineX + chordWidth > RIGHT && lineX > MARGIN) { newRow(10); lastChordEnd = 0; }
                    doc.text(c, lineX, currentY);
                    lastChordEnd = lineX + chordWidth + 1.5; 
                } else {
                    doc.setTextColor(0); doc.setFont(undefined, 'normal');
                    p.split(/(\s+)/).forEach(word => {
                        if (!word) return;
                        const w = doc.getTextWidth(word);
                        if (lineX + w > RIGHT && lineX > MARGIN) {
                            if (word.trim() === "") return;
                            newRow(10); lastChordEnd = 0;
                        }
                        doc.text(word, lineX, currentY + 5);
                        lineX += w;
                        if (lineX < lastChordEnd) lineX = lastChordEnd;
                    });
                }
            });
            currentY += 10; 
        } else {
            doc.setTextColor(0); doc.setFont(undefined, 'normal');
            const rows = doc.splitTextToSize(lineWithoutChords(l), RIGHT - MARGIN); // prima, con gli accordi nascosti, stampava "[Do]testo"
            rows.forEach((row, k) => { if (k) newRow(7); doc.text(row, MARGIN, currentY); });
            currentY += 7;
        }
    }
    doc.save(`${s.title}.pdf`);
};
window.exportSingleLatex = () => {
    // 1. Controllo sicurezza
    const s = allSongs.find(x => x.id === currentSongId);
    if (!s) return showToast("Nessuna canzone aperta.", "warning");

    // 2. Prendi il testo dall'editor (così esporti anche modifiche non salvate)
    const rawLyrics = document.getElementById("lyricsEditor").value;

    // 3. Costruzione documento LaTeX
    let l = `\\documentclass{article}
\\usepackage[utf8]{inputenc}
\\usepackage[a4paper, margin=2cm]{geometry}
\\usepackage{songs}
\\noversenumbers
\\begin{document}
\\begin{songs}{}
`;

    // Metadati (Autore e Anno se presenti)
    let meta = [];
    if(s.author) meta.push(`by={${latexEscape(s.author)}}`);
    if(s.year) meta.push(`sr={${latexEscape(s.year)}}`);
    const metaStr = meta.length > 0 ? `[${meta.join(',')}]` : "";

    // Inizio Canzone
    l += `\\beginsong{${latexEscape(s.title)}}${metaStr}\n`;
    l += `\\beginverse\n`;

    // Processamento righe
    const lines = rawLyrics.split("\n");
    lines.forEach(line => {
        // A. Accordi: [Do] -> \[C] (il pacchetto songs lavora meglio con accordi in Inglese)
        //    Annotazioni ([Rit.], [x2]) in corsivo, refusi sicuri corretti
        // B. Formattazione: **grassetto** e __corsivo__; & % # _ protetti (prima rompevano il file)
        const processed = latexLine(line, (p1) => {
            const k = classifyBracket(p1);
            return normalizeChord(k.kind === "typo" ? k.suggestion : p1);
        });

        l += processed + "\n";
    });

    // Chiusura
    l += `\\endverse\n`;
    l += `\\endsong\n`;
    l += `\\end{songs}\n\\end{document}`;

    // 4. Download File
    try {
        const blob = new Blob([l], {type: 'text/plain'});
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        // Pulisce il nome del file da caratteri strani
        const safeName = s.title.replace(/[^a-z0-9]/gi, '_').toLowerCase();
        a.download = `${safeName}.tex`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        showToast("File LaTeX scaricato!", "success");
    } catch(e) {
        console.error(e);
        showToast("Errore download LaTeX", "danger");
    }
};

// Apre la vista e FORZA IL CARICAMENTO DATI
window.openManageSectionsView = async () => {
    switchView('view-manage-sections');
    // Mostra caricamento mentre recupera i dati freschi
    const container = document.getElementById("manageSectionsContainer");
    container.innerHTML = '<div class="text-center text-muted mt-5">Caricamento...</div>';
    
    await window.loadData(); // Recupera le sezioni dal DB
    window.renderManageSections();
};

window.renderManageSections = () => {
    const c = document.getElementById("manageSectionsContainer");
    c.innerHTML = "";
    
    // Ordina
    const sortedSections = [...allSections].sort((a, b) => {
        const orderA = (a.order !== undefined && a.order !== null) ? a.order : 9999;
        const orderB = (b.order !== undefined && b.order !== null) ? b.order : 9999;
        return orderA - orderB;
    });

    if (sortedSections.length === 0) {
        c.innerHTML = `<div class="text-center text-white py-5">Nessuna sezione trovata.</div>`;
        return;
    }

    sortedSections.forEach((sec, index) => {
        const bg = sec.coverUrl ? `background-image:url('${sec.coverUrl}')` : "";
        const songCount = allSongs.filter(s => s.category === sec.name).length;
        const isFirst = index === 0;
        const isLast = index === sortedSections.length - 1;
        
        // CORREZIONE QUI SOTTO: Escape del nome per evitare errori con gli apostrofi
        const safeName = jsArg(sec.name); 

        c.innerHTML += `
        <div class="card bg-dark border-secondary shadow-sm p-2 mb-2" style="border: 1px solid #444;">
            <div class="d-flex align-items-center gap-3">
                
                <div class="d-flex flex-column justify-content-center">
                    <button class="btn btn-sm btn-link text-white p-0 mb-1 ${isFirst ? 'disabled opacity-25' : ''}" 
                        onclick="window.moveSection('${sec.id}', -1)" style="line-height:1">
                        <i class="bi bi-caret-up-fill fs-5"></i>
                    </button>
                    <button class="btn btn-sm btn-link text-white p-0 ${isLast ? 'disabled opacity-25' : ''}" 
                        onclick="window.moveSection('${sec.id}', 1)" style="line-height:1">
                        <i class="bi bi-caret-down-fill fs-5"></i>
                    </button>
                </div>

                <div style="width: 60px; height: 60px; background-color: #333; background-size: cover; background-position: center; border-radius: 6px; ${bg}" 
                     class="d-flex align-items-center justify-content-center flex-shrink-0 border border-secondary">
                    ${sec.coverUrl ? '' : '<i class="bi bi-image text-white-50"></i>'}
                </div>

                <div class="flex-grow-1 overflow-hidden">
                    <h5 class="fw-bold mb-0 text-white text-truncate">${escapeHtml(sec.name)}</h5>
                    <small class="text-white-50" style="font-size: 0.85rem;">${songCount} canzoni</small>
                </div>

                <div class="d-flex gap-2">
                    <button class="btn btn-outline-light btn-sm" title="Modifica" onclick="window.openSectionSettings('${sec.id}','${safeName}',null, event)">
                        <i class="bi bi-pencil"></i>
                    </button>
                    ${isSuperAdmin ? `
                    <button class="btn btn-outline-danger btn-sm" title="Elimina" onclick="window.triggerDeleteSection('${sec.id}', '${safeName}')">
                        <i class="bi bi-trash"></i>
                    </button>` : ''}
                </div>
            </div>
        </div>`;
    });
};
window.moveSection = async (sectionId, direction) => {
    // 1. Ordina l'array locale ESATTAMENTE come lo vede l'utente a video
    allSections.sort((a, b) => {
        const orderA = (a.order !== undefined && a.order !== null) ? a.order : 9999;
        const orderB = (b.order !== undefined && b.order !== null) ? b.order : 9999;
        if (orderA !== orderB) return orderA - orderB;
        return a.name.localeCompare(b.name);
    });

    // 2. Trova l'indice
    const idx = allSections.findIndex(s => s.id === sectionId);
    if (idx === -1) return;

    // 3. Calcola il nuovo indice
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= allSections.length) return;

    // 4. Scambio
    const itemToMove = allSections[idx];
    const itemTarget = allSections[newIdx];
    allSections[idx] = itemTarget;
    allSections[newIdx] = itemToMove;

    // 5. Normalizzazione numeri
    allSections.forEach((sec, i) => {
        sec.order = i;
    });
    sectionOrder = allSections.map(s => s.name);

    // 6. Aggiornamento UI (CORRETTO QUI)
    if (document.getElementById('view-export') && document.getElementById('view-export').classList.contains('active')) {
        window.openExportView(); // <--- ORA E' CORRETTO
    } else {
        window.renderManageSections(); 
    }

    // 7. Salvataggio DB
    try {
        const batch = writeBatch(db);
        allSections.forEach(s => {
            const ref = doc(db, "sections", s.id);
            batch.update(ref, { order: s.order });
        });
        await batch.commit();
        console.log("Ordine ri-normalizzato e salvato.");
    } catch(e) {
        console.error("Errore salvataggio ordine:", e);
        showToast("Errore salvataggio ordine (controlla connessione)", "danger");
    }
};
// Funzione Creazione (invariata ma reinserita per sicurezza)
window.createNewSection = async () => {
    const n = document.getElementById("newSectionName").value.trim();
    const fileInput = document.getElementById("newSectionCoverInput");
    
    if (!n) return showToast("Manca il nome", "warning");

    if(document.getElementById("loadingOverlay")) document.getElementById("loadingOverlay").style.display = "flex";
    
    try {
        let coverUrl = "";
        if (fileInput.files.length > 0) {
            coverUrl = await compressImageToDataUrl(fileInput.files[0]);
        }

        // Calcola ordine (in fondo alla lista)
        const maxOrder = allSections.reduce((max, s) => Math.max(max, s.order || 0), 0);

        await addDoc(collection(db, "sections"), { 
            name: n, 
            coverUrl: coverUrl,
            order: maxOrder + 1
        });
        
        const modalEl = document.getElementById('addSectionModal');
        const modal = bootstrap.Modal.getInstance(modalEl);
        if(modal) modal.hide();

        showToast("Sezione creata!", "success");
        await window.loadData();
        window.renderManageSections();
    } catch (e) {
        console.error(e);
        showToast("Errore: " + e.message, "danger");
    } finally {
        if(document.getElementById("loadingOverlay")) document.getElementById("loadingOverlay").style.display = "none";
    }
};
window.openExportView = () => {
    if (NAV_DELAY_MS > 0) document.getElementById("loadingOverlay").style.display = "flex";
    setTimeout(() => {
        switchView('view-export');
        
        exportSectionCovers = {}; 
        document.getElementById("globalCoverInput").value = "";
        document.getElementById("exportPreviewImg").style.display = "none";
        document.getElementById("exportPreviewPlaceholder").style.display = "block";

        exportSectionOrder = [...allSections].map(s => ({...s, included: true})).sort((a, b) => {
            const orderA = (a.order !== undefined && a.order !== null) ? a.order : 9999;
            const orderB = (b.order !== undefined && b.order !== null) ? b.order : 9999;
            if (orderA !== orderB) return orderA - orderB;
            return a.name.localeCompare(b.name);
        });

        window.renderExportList();
        document.getElementById("loadingOverlay").style.display = "none";
    }, NAV_DELAY_MS);
};
window.createNewSetlistPrompt = () => {
    // Pulisce l'input
    const inp = document.getElementById("newSetlistNameInput");
    if(inp) inp.value = "";
    
    // Apre il modale (se inizializzato correttamente)
    if (mCreateSetlist) {
        mCreateSetlist.show();
    } else {
        // Fallback di sicurezza se il modale non è stato caricato per errori precedenti
        const el = document.getElementById('createSetlistModal');
        if(el) {
            mCreateSetlist = new bootstrap.Modal(el);
            mCreateSetlist.show();
        } else {
            console.error("Modale createSetlistModal non trovato nell'HTML");
        }
    }
};

// --- NUOVE FUNZIONI PER LA TAB PROPONI ---

// Proposta da foto o PDF: il file viene letto sul telefono (importer.js, caricato solo quando serve).
// Gli accordi scritti sopra il testo finiscono tra [ ] sulla sillaba giusta, poi la stessa sistemazione
// della bacchetta. La proposta arriva all'admin come sempre, segnata "da foto" / "da PDF".
let propImport = { from: null, undo: null, busy: false };
function setImportStatus(kind, html = "", progress = null) {
    const box = document.getElementById("propImportStatus");
    if (!box) return;
    if (!kind) { box.className = "import-status d-none"; box.innerHTML = ""; return; }
    box.className = `import-status import-${kind}`;
    const icon = kind === "busy" ? '<span class="spinner-border spinner-border-sm flex-shrink-0"></span>'
        : `<i class="bi ${kind === "ok" ? "bi-check-circle-fill" : "bi-exclamation-triangle-fill"} flex-shrink-0"></i>`;
    const bar = kind !== "busy" ? "" : progress == null
        ? '<div class="progress import-progress"><div class="progress-bar progress-bar-striped progress-bar-animated" style="width:100%"></div></div>'
        : `<div class="progress import-progress"><div class="progress-bar" style="width:${Math.round(progress * 100)}%"></div></div>`;
    box.innerHTML = `<div class="import-row">${icon}<div class="import-msg">${html}</div></div>${bar}`;
}
window.importSongFile = async (input) => {
    const files = [...(input.files || [])];
    input.value = "";   // così si può scegliere di nuovo lo stesso file
    if (!files.length || propImport.busy) return;
    const usable = files.filter(f => /^image\//.test(f.type) || f.type === "application/pdf" || /\.(pdf|jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name || ""));
    if (!usable.length) return showToast("Scegli una foto o un PDF", "warning");
    if (usable.some(f => f.size > 30 * 1024 * 1024)) return showToast("File troppo grande (massimo 30 MB)", "warning");

    const ta = document.getElementById("propLyrics");
    const titleEl = document.getElementById("propTitle");
    const authorEl = document.getElementById("propAuthor"), descEl = document.getElementById("propDesc");
    const before = { text: ta.value, title: titleEl.value, author: authorEl.value, desc: descEl.value };
    let append = false;
    if (before.text.trim()) {
        // chiudere la finestra = aggiungere in fondo (non si perde niente)
        append = !(await appConfirm("Nel testo c'è già qualcosa. Lo sostituisco con quello letto dal file o lo aggiungo in fondo (per esempio la seconda pagina)?",
            { title: "Testo già scritto", okText: "Sostituisci", cancelText: "Aggiungi in fondo", icon: "bi-file-earmark-text" }));
    }
    propImport.busy = true;
    setImportStatus("busy", "Preparo…");
    try {
        const { importSongFiles, stitchSongs } = await import("./importer.js?v=2");
        const res = await importSongFiles(usable, (msg, p) => setImportStatus("busy", escapeHtml(msg), p));
        if (!res.text.trim() || (res.lines < 2 && !res.chords)) {
            setImportStatus("err", "Non ho trovato il testo di una canzone. Con una foto: foglio dritto, ben illuminato e a fuoco, inquadrato da vicino (una colonna alla volta).");
            return;
        }
        const fixed = fixLyrics(res.text, { typos: true, merge: true, fill: true });
        // in fondo a un testo che ha già un altro titolo: il titolo letto resta come riga, così non si perde
        const sameTitle = (a, b) => robustNormalize(a || "") === robustNormalize(b || "");
        const head = append && res.title && !sameTitle(res.title, titleEl.value) ? res.title + "\n\n" : "";
        // in fondo: se il file nuovo ripete le ultime righe (screenshot fatti scorrendo la pagina) le tengo una volta sola
        ta.value = append ? stitchSongs([before.text, head + fixed.text]) : fixed.text;
        // autore e capotasto letti dalla pagina (es. Ultimate Guitar), solo se i campi sono vuoti
        if (res.author && !authorEl.value.trim()) authorEl.value = res.author;
        if (res.notes && res.notes.length && !descEl.value.trim()) descEl.value = res.notes.join(" · ");
        // titolo: se è vuoto, o se l'aveva messo la lettura precedente e il testo viene sostituito
        const autoTitle = !titleEl.value.trim() || (!append && titleEl.value === propImport.autoTitle);
        if (res.title && autoTitle) { titleEl.value = res.title; propImport.autoTitle = res.title; }
        propImport.from = append && propImport.from && propImport.from !== res.method ? propImport.from : res.method;
        propImport.undo = before;
        window.renderProposePreview();
        const what = usable.length > 1 ? "dai file" : res.method === "pdf" ? "dal PDF" : res.method === "scansione" ? "dal PDF (scansione)" : "dalla foto";
        const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
        let msg = `Letto ${what}: ${n(res.lines, "riga", "righe")}, ${n(res.chords, "accordo", "accordi")}. <b>Controlla parole e accordi nell'anteprima</b> prima di inviare.`;
        if (!res.chords) msg += " Non ho trovato accordi: se ci sono, devono essere scritti sopra il testo.";
        if (fixed.changes.filled.length) msg += " Accordi copiati anche nelle strofe che non li avevano.";
        if (res.truncated) msg += " Ho letto solo le prime 6 pagine.";
        msg += ' <button type="button" class="btn btn-link btn-sm p-0 align-baseline import-undo" onclick="window.undoSongImport()">Annulla</button>';
        setImportStatus("ok", msg);
    } catch (e) {
        console.error(e);
        setImportStatus("err", "Non sono riuscito a leggere il file: " + escapeHtml((e && e.message) || String(e)));
    } finally {
        propImport.busy = false;
    }
};
window.undoSongImport = () => {
    if (!propImport.undo) return;
    document.getElementById("propLyrics").value = propImport.undo.text;
    document.getElementById("propTitle").value = propImport.undo.title;
    document.getElementById("propAuthor").value = propImport.undo.author || "";
    document.getElementById("propDesc").value = propImport.undo.desc || "";
    propImport = { from: null, undo: null, busy: false };
    window.renderProposePreview();
    setImportStatus(null);
};

window.openProposeView = () => {
    // 1. Resetta i campi (come prima)
    document.getElementById("propTitle").value = "";
    document.getElementById("propAuthor").value = "";
    document.getElementById("propLyrics").value = "";
    document.getElementById("propYear").value = "";
    document.getElementById("propDesc").value = "";
    document.getElementById("propUser").value = ""; 
    document.getElementById("propPreviewArea").innerHTML = "";
    if (!propImport.busy) { propImport = { from: null, undo: null, busy: false }; setImportStatus(null); }

    // *** 2. NUOVO BLOCCO: CAMBIO INTERFACCIA SE ADMIN ***
    const titleEl = document.querySelector('#view-propose h4');
    // Selezioniamo il bottone in modo sicuro tramite il suo evento onclick
    const btnEl = document.querySelector('#view-propose button[onclick="window.handleSongSubmission()"]');

    if (isAdmin) {
        // MODALITÀ CAPO: Aggiunta diretta
        titleEl.innerHTML = '<i class="bi bi-plus-circle-fill text-warning me-2"></i>Nuova Canzone';
        btnEl.innerHTML = 'Crea Subito <i class="bi bi-check-lg ms-1"></i>';
        btnEl.className = "btn btn-warning btn-sm fw-bold shadow"; // Stile Giallo
    } else {
        // MODALITÀ GUEST: Proposta
        titleEl.innerText = 'Nuova Proposta';
        btnEl.innerHTML = 'Invia <i class="bi bi-send-fill ms-1"></i>';
        btnEl.className = "btn btn-primary btn-sm fw-bold"; // Stile Blu
    }
    // ****************************************************

    // 3. Popola le sezioni (come prima)
    const sel = document.getElementById("propCategory");
    sel.innerHTML = "";
    allSections.forEach(sec => {
        sel.innerHTML += `<option value="${escapeHtml(sec.name)}">${escapeHtml(sec.name)}</option>`;
    });

    // 4. Mostra la vista
    window.switchView('view-propose');
};
window.renderProposePreview = () => {
    const txt = document.getElementById("propLyrics").value;
    const div = document.getElementById("propPreviewArea");
    // Usa la stessa logica di rendering dell'editor principale
    div.innerHTML = lyricsToHtml(txt, 0, "", null, false, true);
};
// Variabile temporanea per sapere quale ID stiamo modificando
let currentReviewId = null;

// 1. APRE L'EDITOR DI REVISIONE
window.openProposalEditor = (id) => {
    currentReviewId = id;
    targetMergeSongId = null; // Reset

    const p = allProposals.find(x => x.id === id);
    if (!p) return;

    // Popola i campi
    document.getElementById("reviewTitle").value = p.title || "";
    document.getElementById("reviewAuthor").value = p.author || "";
    document.getElementById("reviewYear").value = p.year || "";
    document.getElementById("reviewDesc").value = p.description || "";
    document.getElementById("reviewProposer").value = p.proposer || "";
    document.getElementById("reviewLyrics").value = p.lyrics || "";

    // Popola select categorie
    const sel = document.getElementById("reviewCategory");
    sel.innerHTML = "";
    allSections.forEach(sec => {
        const opt = document.createElement("option");
        opt.value = sec.name; opt.innerText = sec.name;
        if (sec.name === p.category) opt.selected = true;
        sel.appendChild(opt);
    });

    // --- CONTROLLO DUPLICATO PER ADMIN ---
    // Cerca canzone esistente con stesso titolo e stesso autore (autori diversi = canzoni diverse)
    const duplicate = allSongs.find(s => isSameSong(p.title, p.author, s.title, s.author));
    
    // Gestione visuale dell'avviso (Creiamo/Aggiorniamo un div di alert nel modale)
    let alertBox = document.getElementById("proposalMergeAlert");
    if (!alertBox) {
        // Se non esiste nel HTML, crealo al volo sopra i campi
        alertBox = document.createElement("div");
        alertBox.id = "proposalMergeAlert";
        alertBox.className = "alert alert-warning mb-3 small shadow-sm border-warning";
        alertBox.style.display = "none";
        // Lo inseriamo all'inizio della colonna di sinistra del modale
        const modalBodyLeft = document.querySelector("#reviewProposalModal .col-lg-6");
        if(modalBodyLeft) modalBodyLeft.prepend(alertBox);
    }

    if (duplicate) {
        targetMergeSongId = duplicate.id; // Salviamo l'ID da sovrascrivere
        alertBox.innerHTML = `
            <i class="bi bi-exclamation-triangle-fill me-2"></i>
            <strong>ATTENZIONE:</strong> Esiste già una canzone chiamata <u>${escapeHtml(duplicate.title)}</u> nella sezione <b>${escapeHtml(duplicate.category)}</b>.<br>
            Se clicchi "Salva e Approva", il testo di questa proposta <strong>SOVRASCRIVERÀ</strong> quello della canzone esistente.
        `;
        alertBox.style.display = "block";
        alertBox.classList.remove('alert-success');
        alertBox.classList.add('alert-warning');
    } else {
        alertBox.style.display = "none";
    }
    // -------------------------------------

    window.renderReviewPreview();
    mReviewProposal.show();
};

// 2. RENDERIZZA L'ANTEPRIMA NEL MODALE (Simile all'editor principale)
window.renderReviewPreview = () => {
    const txt = document.getElementById("reviewLyrics").value;
    const div = document.getElementById("reviewPreviewArea");
    // Stessa logica dell'editor, accordi evidenziati in rosa
    div.innerHTML = lyricsToHtml(txt, 0, ' style="color: #ff85c0; font-weight:bold;"', suspiciousChords(txt), true, true);
};

// 3. SALVA E APPROVA (Crea canzone e cancella proposta)
window.saveAndApproveProposal = async () => {
    if (!currentReviewId) return;

    const t = document.getElementById("reviewTitle").value.trim();
    if (!t) return showToast("Titolo obbligatorio", "warning");

    const finalData = {
        title: t,
        author: document.getElementById("reviewAuthor").value.trim(),
        category: document.getElementById("reviewCategory").value,
        year: document.getElementById("reviewYear").value,
        description: document.getElementById("reviewDesc").value.trim(),
        lyrics: document.getElementById("reviewLyrics").value,
        chords: window.extractChords(document.getElementById("reviewLyrics").value),
        added: true,
        createdAt: Date.now(),
        needsSuperAdminReview: !isSuperAdmin
    };

    document.getElementById("loadingOverlay").style.display = "flex";
    mReviewProposal.hide();

    try {
        // --- LOGICA DI MERGE ---
        if (targetMergeSongId) {
            // SE C'ERA UN DUPLICATO RILEVATO: AGGIORNA QUELLO ESISTENTE
            recordHistory(allSongs.find(x => x.id === targetMergeSongId), "proposta approvata");
            await updateDoc(doc(db, "songs", targetMergeSongId), finalData);
            
            // Aggiorna array locale
            const localS = allSongs.find(x => x.id === targetMergeSongId);
            if(localS) Object.assign(localS, finalData); // Aggiorna l'oggetto in memoria
            
            showToast("Proposta unita alla canzone esistente!", "success");
        } else {
            // SE NON C'ERA DUPLICATO: CREA NUOVA
            finalData.addedAt = Date.now();   // quando è entrata nel canzoniere (per "Ultime aggiunte")
            const r = await addDoc(collection(db, "songs"), finalData);
            allSongs.push({ id: r.id, ...finalData });
            window.updateTotalSongsCounter();
            showToast("Nuova canzone creata!", "success");
        }

        if (finalData.needsSuperAdminReview) {
            const approvedId = targetMergeSongId || (allSongs.find(x => x.createdAt === finalData.createdAt && x.title === finalData.title) || {}).id;
            notifySuperadmin({ tipo: "revisione", canzone: finalData.title, autoreCanzone: finalData.author, categoria: finalData.category,
                da: (auth.currentUser && auth.currentUser.email) || "un admin", dettagli: "Proposta approvata da un admin",
                link: approvedId ? appLink("canzone=" + encodeURIComponent(approvedId)) : appLink("apri=proposte") });
        }

        // In entrambi i casi, cancella la proposta perché è stata processata
        await deleteDoc(doc(db, "proposals", currentReviewId));
        allProposals = allProposals.filter(p => p.id !== currentReviewId);
        
        window.openProposalsView();
        
    } catch (e) {
        console.error(e);
        showToast("Errore approvazione: " + e.message, "danger");
        mReviewProposal.show();
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
    }
};

// Renderizza la lista nella tab Export (senza toccare il DB)
window.renderExportList = () => {
    const list = document.getElementById("sectionOrderListExport"); 
    if(!list) return;
    
    list.innerHTML = "";
    
    exportSectionOrder.forEach((sec, idx) => {
        const hasDbCover = sec.coverUrl ? '<i class="bi bi-image text-success" title="Presente nel DB"></i>' : '<i class="bi bi-image text-muted" title="Nessuna"></i>';
        // Gestione stato incluso/escluso
        const isIncluded = sec.included !== false; // Default true
        const opacityClass = isIncluded ? "" : "opacity-50";
        const checkedAttr = isIncluded ? "checked" : "";
        
        list.innerHTML += `
        <div class="list-group-item bg-dark border-secondary text-white d-flex align-items-center justify-content-between p-2 mb-1 rounded ${opacityClass}" 
             onmouseenter="window.hoverSectionPreview('${sec.id}', '${jsArg(sec.name)}')">
            
            <div class="d-flex align-items-center gap-2 flex-grow-1" style="min-width:0;">
                <div class="form-check form-switch me-1">
                    <input class="form-check-input" type="checkbox" ${checkedAttr} onchange="window.toggleExportSection(${idx})">
                </div>

                <div class="d-flex flex-column">
                    <button class="btn btn-sm btn-link text-white py-0" onclick="window.moveExportSection(${idx}, -1)"><i class="bi bi-caret-up-fill"></i></button>
                    <button class="btn btn-sm btn-link text-white py-0" onclick="window.moveExportSection(${idx}, 1)"><i class="bi bi-caret-down-fill"></i></button>
                </div>
                
                <div class="text-truncate">
                    <div class="fw-bold small">${escapeHtml(sec.name)}</div>
                    <div class="d-flex align-items-center gap-1">
                        <small>${hasDbCover}</small>
                        <label class="btn btn-outline-secondary btn-xs py-0 px-1 border-0" style="font-size: 0.7rem;">
                            <i class="bi bi-upload"></i> Cambia
                            <input type="file" hidden accept="image/*" 
                                   data-sec-id="${sec.id}"
                                   onchange="window.updateExportPreview('section_custom', this, '${jsArg(sec.name)}')">
                        </label>
                    </div>
                </div>
            </div>
        </div>`;
    });
};

// Sposta elementi SOLO nell'array locale exportSectionOrder
window.moveExportSection = (index, direction) => {
    const newIndex = index + direction;

    // Controlli limiti array
    if (newIndex < 0 || newIndex >= exportSectionOrder.length) return;

    // Scambio elementi nell'array locale
    const temp = exportSectionOrder[index];
    exportSectionOrder[index] = exportSectionOrder[newIndex];
    exportSectionOrder[newIndex] = temp;

    // Ridisegna solo la lista visuale
    window.renderExportList();
};
// Aggiorna l'anteprima a sinistra quando si carica un file o si passa sopra una sezione
window.updateExportPreview = async (type, inputOrUrl, labelText) => {
    const img = document.getElementById("exportPreviewImg");
    const ph = document.getElementById("exportPreviewPlaceholder");
    const lbl = document.getElementById("exportPreviewLabel");
    
    let src = "";

    if (type === 'global') {
        // Copertina generale da input file
        if (inputOrUrl.files && inputOrUrl.files[0]) {
            src = await fileToBase64(inputOrUrl.files[0]);
            lbl.innerText = "Copertina Generale (Personalizzata)";
        } else {
            lbl.innerText = "Copertina Generale (Default)";
            ph.style.display = "block"; img.style.display = "none";
            return;
        }
    } else if (type === 'section_custom') {
        // Copertina sezione caricata al momento
        if (inputOrUrl.files && inputOrUrl.files[0]) {
            src = await fileToBase64(inputOrUrl.files[0]);
            // Salva nella variabile temporanea
            const sectionId = inputOrUrl.getAttribute('data-sec-id');
            exportSectionCovers[sectionId] = src;
            lbl.innerText = "Copertina Sezione: " + labelText + " (Nuova)";
        }
    } else if (type === 'section_db') {
        // Copertina sezione dal DB (al mouseover)
        src = inputOrUrl; // Qui inputOrUrl è l'URL base64
        lbl.innerText = "Copertina Sezione: " + labelText + " (App)";
    }

    if (src) {
        img.src = src;
        img.style.display = "block";
        ph.style.display = "none";
    } else {
        img.style.display = "none";
        ph.style.display = "block";
    }
};

// Funzione helper per gestire il mouseover sulla lista
window.hoverSectionPreview = (secId, secName) => {
    // Se c'è una custom caricata ora, mostra quella
    if (exportSectionCovers[secId]) {
        const img = document.getElementById("exportPreviewImg");
        img.src = exportSectionCovers[secId];
        img.style.display = "block";
        document.getElementById("exportPreviewPlaceholder").style.display = "none";
        document.getElementById("exportPreviewLabel").innerText = secName + " (Custom)";
    } 
    // Altrimenti se c'è quella del DB, mostra quella
    else {
        const sec = allSections.find(s => s.id === secId);
        if (sec && sec.coverUrl) {
            window.updateExportPreview('section_db', sec.coverUrl, secName);
        } else {
            // Nessuna copertina
            document.getElementById("exportPreviewImg").style.display = "none";
            document.getElementById("exportPreviewPlaceholder").style.display = "block";
            document.getElementById("exportPreviewLabel").innerText = secName + " (Nessuna)";
        }
    }
};

window.generateExcelList = () => {
    // 1. Ordina alfabeticamente
    const sorted = [...allSongs].sort((a,b) => a.title.localeCompare(b.title));
    
    // 2. Crea intestazione CSV (Usa ; come separatore per Excel Italiano)
    // \ufeff è il BOM per dire a Excel che è UTF-8 (corregge accenti)
    let csvContent = "\ufeffTitolo;Autore;Anno;Sezione\n";
    
    sorted.forEach(s => {
        // Pulisci i campi da eventuali punti e virgola che romperebbero il CSV
        const safeTitle = String(s.title ?? "").replace(/;/g, ",");
        const safeAuthor = String(s.author ?? "").replace(/;/g, ",");
        const safeYear = String(s.year ?? "").replace(/;/g, "");
        const safeCategory = String(s.category ?? "").replace(/;/g, ",");
        
        csvContent += `${safeTitle};${safeAuthor};${safeYear};${safeCategory}\n`;
    });

    // 3. Download
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "Inventario_Canzoniere.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.showToast("File Excel scaricato!", "success");
};

// AGGIUNGI QUESTA NUOVA FUNZIONE HELPER
window.toggleExportSection = (index) => {
    if (exportSectionOrder[index]) {
        exportSectionOrder[index].included = !exportSectionOrder[index].included;
        // Non serve riordinare, solo aggiornare la vista per lo stato checkbox/opacity
        window.renderExportList(); 
    }
};
// script.js - Aggiungi in fondo

/* ============================================================
   GESTIONE ANTEPRIMA DINAMICA EXPORT CON ETICHETTA AGGIORNATA
   ============================================================ */

window.showFormatPreview = (type) => {
    const container = document.getElementById("formatPreviewContainer");
    const img = document.getElementById("exportPreviewImg");
    const ph = document.getElementById("exportPreviewPlaceholder");
    const headerTitle = document.getElementById("previewHeaderTitle");
    const label = document.getElementById("exportPreviewLabel"); // <--- Elemento testo in basso
    
    // 1. Nascondi le copertine attuali
    if (img) img.style.display = "none";
    if (ph) ph.style.display = "none";
    
    // 2. Mostra il contenitore anteprima formati
    if (container) {
        container.classList.remove("d-none");
        container.classList.add("d-flex");
    }

    // 3. Aggiorna l'intestazione e l'etichetta in basso
    let labelText = "";
    let headerText = "Anteprima " + type.toUpperCase();

    switch(type) {
        case 'pdf':
            labelText = "Anteprima Documento PDF (A5)";
            break;
        case 'excel':
            labelText = "Anteprima Foglio Excel (.csv)";
            break;
        case 'txt':
            labelText = "Anteprima File di Testo (.txt)";
            break;
        case 'latex':
            labelText = "Anteprima Sorgente LaTeX (.tex)";
            break;
        default:
            labelText = "Anteprima Formato";
    }

    if (headerTitle) headerTitle.innerText = headerText;
    if (label) label.innerText = labelText; // <--- Qui aggiorniamo la scritta sotto

    let html = "";

    // --- ANTEPRIMA PDF (Reattiva alle impostazioni) ---
    if (type === 'pdf') {
        const isTwoCols = document.getElementById("pdfTwoColumns").checked;
        const showChords = document.getElementById("pdfShowChords").checked;

        // Simulazione stili
        const chordStyle = showChords ? 'color:#dc3545; font-weight:bold;' : 'display:none;';
        const colClass = isTwoCols ? 'col-6 border-end' : 'col-12';
        
        // Contenuto finto di una canzone
        const songContent = `
            <div class="mb-1 fw-bold text-primary" style="font-size:7px;">ALBACHIARA</div>
            <div class="mb-2 fst-italic text-muted" style="font-size:5px;">Vasco (1979)</div>
            <div style="font-size:5px; line-height:1.4;">
                <div><span style="${chordStyle}">[Do]</span> Respiri piano per non far rumore</div>
                <div><span style="${chordStyle}">[Sol]</span> Ti addormenti di sera</div>
                <div><span style="${chordStyle}">[Lam]</span> Ti risvegli col sole</div>
                <div class="mt-1"><span style="${chordStyle}">[Fa]</span> Sei chiara come un'alba</div>
                <div><span style="${chordStyle}">[Do]</span> Sei fresca come l'aria</div>
            </div>
        `;

        html = `
        <div class="bg-white text-dark shadow-sm position-relative overflow-hidden" style="width: 200px; height: 280px; font-size: 5px; border-radius: 2px;">
            <div class="position-absolute top-0 start-0 w-100 border-bottom d-flex justify-content-between px-2 py-1 bg-light" style="font-size:4px;">
                <span>Canzoniere Scout</span>
                <span>Pag. 12</span>
            </div>
            
            <div class="row g-0 p-3 mt-2 h-100">
                <div class="${colClass} p-1">
                    ${songContent}
                    <div class="mt-3">
                        <div class="mb-1 fw-bold text-primary" style="font-size:7px;">AZZURRO</div>
                        <div class="mb-1 fst-italic text-muted" style="font-size:5px;">Celentano</div>
                        <div style="font-size:5px;">Cerco l'estate tutto l'anno...</div>
                    </div>
                </div>
                ${isTwoCols ? `
                <div class="col-6 p-1 ps-2">
                    <div class="mb-1 fw-bold text-primary" style="font-size:7px;">CERTE NOTTI</div>
                    <div style="font-size:5px;">
                        <div><span style="${chordStyle}">[Mi]</span> Certe notti la macchina...</div>
                        <div><span style="${chordStyle}">[La]</span> è calda...</div>
                    </div>
                </div>` : ''}
            </div>
            
            <div class="position-absolute bottom-0 end-0 bg-danger text-white px-2 py-1 fw-bold" style="font-size:8px; border-top-left-radius:4px;">
                PDF ${isTwoCols ? '2 Col' : '1 Col'}
            </div>
        </div>`;
    } 
    
    // --- ANTEPRIMA EXCEL ---
    else if (type === 'excel') {
        html = `
        <div class="bg-white text-dark shadow-sm overflow-hidden border" style="width: 220px; height: 150px; font-size: 6px; border-radius: 4px;">
            <div class="bg-success text-white p-1 fw-bold d-flex align-items-center"><i class="bi bi-file-spreadsheet me-1"></i> Excel Export</div>
            <div class="d-flex bg-light border-bottom fw-bold" style="color:#000;">
                <div class="border-end px-1 w-25">A</div>
                <div class="border-end px-1 w-25">B</div>
                <div class="border-end px-1 w-25">C</div>
                <div class="px-1 w-25">D</div>
            </div>
            <div class="d-flex border-bottom" style="background:#e8f5e9;">
                <div class="border-end px-1 w-25 fw-bold">Titolo</div>
                <div class="border-end px-1 w-25 fw-bold">Autore</div>
                <div class="border-end px-1 w-25 fw-bold">Anno</div>
                <div class="px-1 w-25 fw-bold">Sezione</div>
            </div>
            <div class="d-flex border-bottom">
                <div class="border-end px-1 w-25">Albachiara</div>
                <div class="border-end px-1 w-25">Vasco</div>
                <div class="border-end px-1 w-25">1979</div>
                <div class="px-1 w-25">Fuoco</div>
            </div>
            <div class="d-flex border-bottom">
                <div class="border-end px-1 w-25">Azzurro</div>
                <div class="border-end px-1 w-25">Celentano</div>
                <div class="border-end px-1 w-25">1968</div>
                <div class="px-1 w-25">Vari</div>
            </div>
        </div>`;
    }
    
    // --- ANTEPRIMA TXT ---
    else if (type === 'txt') {
        html = `
        <div class="bg-dark text-white shadow-sm p-2 border border-secondary font-monospace" style="width: 200px; height: 160px; font-size: 6px; border-radius: 4px;">
            <div class="border-bottom border-secondary pb-1 mb-1 text-muted">Lista_Canzoni.txt</div>
            LISTA CANZONI - GRAN CANZONIERE<br><br>
            1. Albachiara (Vasco)<br>
            &nbsp;&nbsp;&nbsp;- Cat: Fuoco<br><br>
            2. Azzurro (Celentano)<br>
            &nbsp;&nbsp;&nbsp;- Cat: Vari<br><br>
            3. Certe Notti (Ligabue)<br>
            &nbsp;&nbsp;&nbsp;- Cat: Strada
        </div>`;
    }
    
    // --- ANTEPRIMA LATEX ---
    else if (type === 'latex') {
        html = `
        <div class="bg-dark text-warning p-2 shadow-sm border border-secondary font-monospace" style="width: 200px; height: 160px; font-size: 5px; border-radius: 4px; overflow:hidden;">
            <div class="text-white-50 border-bottom border-secondary pb-1 mb-1">Source Code (.tex)</div>
            <span class="text-info">\\documentclass</span>{article}<br>
            <span class="text-info">\\usepackage</span>{songs}<br>
            <span class="text-info">\\begin</span>{document}<br><br>
            <span class="text-secondary">% Inizio Canzoniere</span><br>
            <span class="text-info">\\section</span>{Fuoco di Bivacco}<br><br>
            <span class="text-info">\\beginsong</span>{Albachiara}[by={Vasco}]<br>
            <span class="text-info">\\beginverse</span><br>
            \\[C] Respire piano...<br>
            <span class="text-info">\\endverse</span><br>
            <span class="text-info">\\endsong</span>
        </div>`;
    }

    container.innerHTML = html;
};
window.resetFormatPreview = () => {
    /*const container = document.getElementById("formatPreviewContainer");
    const img = document.getElementById("exportPreviewImg");
    const ph = document.getElementById("exportPreviewPlaceholder");
    const headerTitle = document.getElementById("previewHeaderTitle");
    const label = document.getElementById("exportPreviewLabel");

    // 1. Nascondi il contenitore dei formati
    if(container) {
        container.classList.add("d-none");
        container.classList.remove("d-flex");
        container.innerHTML = "";
    }

    // 2. Ripristina il titolo
    if(headerTitle) headerTitle.innerText = "Anteprima Copertina";

    // 3. Logica intelligente per ripristinare l'immagine giusta
    // Se c'è un'immagine caricata nel tag img (che non sia vuota o l'url della pagina), mostrala
    if (img && img.src && img.src !== window.location.href && img.style.backgroundImage !== 'none' && img.getAttribute('src') !== "") {
        img.style.display = "block";
        if(ph) ph.style.display = "none";
    } else {
        // Altrimenti mostra il placeholder generico
        if(img) img.style.display = "none";
        if(ph) ph.style.display = "block";
    }
*/};

// --- PATCH GESTIONE ANTEPRIMA ---
// Sovrascriviamo updateExportPreview per gestire la visibilità del nuovo contenitore formati
const _originalUpdateExportPreview = window.updateExportPreview;

window.updateExportPreview = async (type, inputOrUrl, labelText) => {
    // 1. Chiama la logica originale per caricare l'immagine della copertina
    await _originalUpdateExportPreview(type, inputOrUrl, labelText);
    
    // 2. FORZA la chiusura dell'anteprima formati (PDF/Excel)
    // Questo serve perché se l'anteprima era rimasta bloccata su "PDF",
    // ora che stiamo toccando le copertine dobbiamo nasconderla.
    const container = document.getElementById("formatPreviewContainer");
    const title = document.getElementById("previewHeaderTitle");
    const img = document.getElementById("exportPreviewImg");
    const ph = document.getElementById("exportPreviewPlaceholder");
    
    if(container) {
        container.classList.add("d-none");
        container.classList.remove("d-flex");
    }
    
    // Ripristina il titolo corretto
    if(title) {
        // Se c'è un'immagine caricata
        if (img && img.style.display !== 'none') {
            title.innerText = "Copertina Selezionata";
        } else {
            title.innerText = "Anteprima Copertina";
        }
    }
};
const robustNormalize = (str) => {
    if (!str) return "";
    return str.toLowerCase()
              .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Toglie accenti
              .replace(/[^a-z0-9\s]/g, "") // Toglie punteggiatura speciale
              .replace(/\s+/g, " ") // Riduce spazi multipli a uno solo
              .trim();
};

// =====================================================================
// CONTROLLO CANZONI (solo admin): trova e corregge testi/accordi sbagliati
// Lavora su allSongs già in memoria, quindi la scansione non costa letture Firestore.
// =====================================================================
let doctorReport = null;
let doctorFilter = "typo";
const DOCTOR_MAX_ROWS = 200;

function refreshDoctor() {
    doctorReport = scanSongs(allSongs);
    renderSongDoctor();
}

window.openSongDoctorView = () => {
    if (!isAdmin) return;
    window.switchView('view-doctor');
    doctorReport = scanSongs(allSongs);
    if (!doctorReport[doctorFilter] || doctorReport[doctorFilter].length === 0) {
        const first = Object.keys(ISSUES).find(k => doctorReport[k].length > 0);
        if (first) doctorFilter = first;
    }
    renderSongDoctor();
    renderBackupBox();
};

// --- BACKUP AUTOMATICI (in Controllo canzoni) ----------------------------------------------------------
let backupList = [], boxAutoTried = false;
async function renderBackupBox() {
    const box = document.getElementById("doctorBackups");
    if (!box) return;
    const head = `<div class="backup-head"><i class="bi bi-shield-check"></i><div><b>Backup automatici</b>
        <div class="small text-white-50">Ogni ${BACKUP_DAYS} giorni, quando un capo apre l'app, il canzoniere si salva da solo nel database. Si tengono gli ultimi ${BACKUP_KEEP}.</div></div>
        <button type="button" class="btn btn-sm btn-outline-light ms-auto" onclick="window.backupNow()"><i class="bi bi-cloud-arrow-up me-1"></i>Fai adesso</button></div>`;
    const rulesBox = `<div class="backup-rules"><p class="mb-2">Il database non permette ancora di salvare i backup. Nella console di Firebase, in <b>Firestore → Regole</b>, aggiungi dentro <code>match /databases/{database}/documents</code>:</p>
        <pre class="rules-snippet">${escapeHtml(BACKUP_RULES)}</pre><button type="button" class="btn btn-sm btn-outline-light" onclick="window.copyBackupRules()"><i class="bi bi-clipboard me-1"></i>Copia la regola</button></div>`;
    box.innerHTML = `<div class="backup-box">${head}<div class="backup-rows small text-white-50">Carico...</div></div>`;
    try {
        backupList = await listBackups();
        // il database ora lo permette e l'ultimo è vecchio (o non c'è): lo faccio subito, senza aspettare la prossima apertura
        if (isAdmin && backupDue(backupList[0]) && allSongs.length && !backupRunning() && !boxAutoTried) {
            boxAutoTried = true;
            box.querySelector(".backup-rows").innerHTML = `<div class="small text-white-50"><span class="spinner-border spinner-border-sm me-2"></span>Faccio il backup...</div>`;
            const b = await maybeAutoBackup(() => allSongs, () => allSections);
            if (b) notify(`Backup del canzoniere fatto (${b.count} canzoni).`, "success");
            return renderBackupBox();
        }
        const rows = backupList.map(b => `<div class="backup-row">
            <div><b>${escapeHtml(fmtDate(b.at))}</b><div class="small text-white-50">${b.count} canzoni · ${b.auto ? "automatico" : "fatto a mano"}</div></div>
            <div class="d-flex gap-1 ms-auto">
                <button type="button" class="btn btn-sm btn-outline-light" onclick="window.downloadAutoBackup('${b.id}')" title="Scarica il file"><i class="bi bi-download"></i></button>
                <button type="button" class="btn btn-sm btn-outline-warning" onclick="window.restoreAutoBackup('${b.id}')" title="Rimetti i testi di questo backup"><i class="bi bi-arrow-counterclockwise"></i></button>
            </div></div>`).join("");
        const err = backupState.error && !rows ? `<div class="small text-danger mt-1">Ultimo tentativo non riuscito: ${escapeHtml(backupState.error)}</div>` : "";
        box.querySelector(".backup-rows").outerHTML = `<div class="backup-rows">${rows || '<div class="small text-white-50">Nessun backup ancora: tocca "Fai adesso".</div>'}${err}</div>`;
    } catch (e) {
        box.querySelector(".backup-rows").outerHTML = isDenied(e) ? rulesBox : `<div class="backup-rows small text-danger">Non riesco a leggere i backup: ${escapeHtml(errorText(e))}</div>`;
    }
}
window.copyBackupRules = () => copyText(BACKUP_RULES).then(() => notify("Regola copiata: incollala nelle regole di Firestore", "success"));
window.backupNow = async () => {
    if (!isAdmin) return;
    document.getElementById("loadingOverlay").style.display = "flex";
    try {
        const b = await makeBackup(allSongs, allSections, false);
        backupState.error = "";
        notify(`Backup fatto: ${b.count} canzoni.`, "success");
        pruneBackups().catch(() => {});
    } catch (e) {
        backupState.error = errorText(e);
        if (isDenied(e)) notify("Il database non permette ancora di salvare i backup: controlla la regola in Firebase (Firestore → Regole) e che sia pubblicata.", "warning", { duration: 9000 });
        else notify("Backup non riuscito: " + errorText(e), "danger", { duration: 9000 });
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
        renderBackupBox();
    }
};
window.downloadAutoBackup = async (id) => {
    const b = backupList.find(x => x.id === id);
    if (!b) return;
    try {
        const data = await readBackup(b);
        const stamp = new Date(b.at).toISOString().slice(0, 16).replace(/[:T]/g, "-");
        downloadJson(data.songs, `backup-canzoniere-${stamp}.json`);   // stesso formato di "Backup" (si può usare con "Ripristina")
        showToast(`Backup di ${data.songs.length} canzoni scaricato`, "success");
    } catch (e) { showToast("Non riesco a leggere il backup: " + e.message, "danger"); }
};
window.restoreAutoBackup = async (id) => {
    const b = backupList.find(x => x.id === id);
    if (!b) return;
    let data;
    try { data = await readBackup(b); } catch (e) { return showToast("Non riesco a leggere il backup: " + e.message, "danger"); }
    const changed = data.songs.filter(x => { const s = allSongs.find(y => y.id === x.id); return s && (s.lyrics || "") !== x.lyrics; });
    if (!changed.length) return showToast("I testi sono già uguali a quelli del backup", "info");
    window.confirmModal(`Rimettere il testo del ${fmtDate(b.at)} in ${changed.length} ${changed.length === 1 ? "canzone" : "canzoni"}? Le versioni di adesso restano nella cronologia di ogni canzone.`, async () => {
        document.getElementById("loadingOverlay").style.display = "flex";
        try {
            await writeLyricsInChunks(changed.map(x => ({ id: x.id, lyrics: x.lyrics })));
            showToast(`${changed.length} canzoni ripristinate`, "success");
        } catch (e) { showToast("Errore ripristino: " + e.message, "danger"); }
        finally { document.getElementById("loadingOverlay").style.display = "none"; refreshDoctor(); }
    });
};
// all'apertura, per i capi: backup se l'ultimo ha più di una settimana
let autoBackupTried = false;
function runAutoBackup() {
    if (!isAdmin || autoBackupTried || navigator.onLine === false || !allSongs.length) return;
    autoBackupTried = true;
    maybeAutoBackup(() => allSongs, () => allSections).then(b => {
        if (b) notify(`Backup settimanale del canzoniere fatto (${b.count} canzoni). Lo trovi in Controllo canzoni.`, "success", { duration: 5000 });
    });
}

window.setDoctorFilter = (code) => { doctorFilter = code; renderSongDoctor(); };

function renderSongDoctor() {
    const chips = document.getElementById("doctorChips");
    const list = document.getElementById("doctorList");
    if (!chips || !list || !doctorReport) return;

    chips.innerHTML = Object.entries(ISSUES).map(([code, info]) => {
        const n = doctorReport[code].length;
        const cls = code === doctorFilter ? "btn-warning" : (n ? "btn-outline-light" : "btn-outline-secondary");
        return `<button class="btn btn-sm ${cls}" onclick="window.setDoctorFilter('${code}')">${escapeHtml(info.label)} <span class="badge bg-dark ms-1">${n}</span></button>`;
    }).join("");

    if (!ISSUES[doctorFilter]) doctorFilter = Object.keys(ISSUES)[0];
    const info = ISSUES[doctorFilter];
    const items = doctorReport[doctorFilter].slice().sort((a, b) => (a.song.title || "").localeCompare(b.song.title || ""));
    let html = `<div class="small text-white-50 mb-2">${escapeHtml(info.hint)}</div>`;

    if (info.fixable && items.length) {
        const n = items.filter(x => isAutoFixable(x.song, info.opts)).length;
        html += `<button class="btn btn-success btn-sm fw-bold mb-3" onclick="window.batchAutoFix('${doctorFilter}')">
                    <i class="bi bi-magic me-1"></i> Correggi automaticamente tutte (${n})
                 </button>`;
    }

    if (!items.length) {
        html += `<div class="text-center text-muted mt-4">Nessuna canzone in questa categoria.</div>`;
    } else {
        html += items.slice(0, DOCTOR_MAX_ROWS).map(({ song, detail }) => `
            <button class="list-group-item list-group-item-action p-3 border-0 mb-1 rounded" onclick="window.openEditor('${song.id}')">
                <div class="d-flex justify-content-between align-items-center gap-2">
                    <div class="text-truncate"><strong>${escapeHtml(song.title)}</strong>
                        <small class="text-muted ms-1">${escapeHtml(song.category || "")}</small>${songTagsHtml(song)}</div>
                    <small class="text-warning text-nowrap">${escapeHtml(detail)}</small>
                </div>
            </button>`).join("");
        if (items.length > DOCTOR_MAX_ROWS) {
            html += `<div class="text-center text-muted small my-3">Mostrate le prime ${DOCTOR_MAX_ROWS} di ${items.length}.</div>`;
        }
    }
    list.innerHTML = html;
    renderDoctorCovers();
}

// Peso delle copertine delle sezioni (scaricate a ogni apertura dell'app)
const HEAVY_COVER = 400000; // caratteri base64, circa 300 KB
const coversAlreadyCompressed = new Set(); // per non ricomprimere la stessa foto (perderebbe qualità a ogni giro)
const heavyCovers = () => allSections.filter(s => (s.coverUrl || "").startsWith("data:") && s.coverUrl.length > HEAVY_COVER && !coversAlreadyCompressed.has(s.id));
function renderDoctorCovers() {
    const box = document.getElementById("doctorCovers");
    if (!box) return;
    const total = allSections.reduce((t, s) => t + (s.coverUrl || "").length, 0);
    const heavy = heavyCovers();
    const kb = Math.round(total * 0.75 / 1024);
    box.innerHTML = `<i class="bi bi-image me-1"></i> Copertine sezioni: <strong>${kb} KB</strong> scaricati a ogni apertura` +
        (heavy.length ? ` <button class="btn btn-sm btn-outline-warning ms-2" onclick="window.compressSectionCovers()">Comprimi ${heavy.length === 1 ? "1 copertina pesante" : heavy.length + " copertine pesanti"}</button>` : ` <span class="text-success ms-1">ok</span>`);
}

window.compressSectionCovers = () => {
    const heavy = heavyCovers();
    if (!heavy.length) return;
    window.confirmModal(`Ridimensionare ${heavy.length} copertine (max 1200 px)? Si vedranno uguali, anche nell'export PDF, ma l'app si aprirà più in fretta.`, async () => {
        document.getElementById("loadingOverlay").style.display = "flex";
        try {
            for (const sec of heavy) {
                const small = await compressImageToDataUrl(sec.coverUrl);
                coversAlreadyCompressed.add(sec.id);
                if (small.length < sec.coverUrl.length * 0.9) {
                    await updateDoc(doc(db, "sections", sec.id), { coverUrl: small });
                    sec.coverUrl = small;
                }
            }
            showToast("Copertine compresse", "success");
        } catch (e) {
            showToast("Errore compressione: " + e.message, "danger");
        } finally {
            document.getElementById("loadingOverlay").style.display = "none";
            renderDoctorCovers();
        }
    });
};

// Bottone "Auto-correggi" nell'editor: corregge il testo aperto, NON salva (controlli l'anteprima e premi Salva)
window.autoFixCurrentSong = () => {
    const ta = document.getElementById("lyricsEditor");
    // la bacchetta dell'editor mette anche gli accordi scritti sopra il testo dentro la riga, sulla sillaba giusta,
    // e dà gli accordi a ogni strofa e ritornello che non li ha, copiandoli da una strofa (o ritornello) della
    // canzone con la stessa musica
    const { text, changes } = fixLyrics(ta.value, { typos: true, merge: true, fill: true });
    if (text === ta.value) {
        if (changes.review.length) return showToast("Da controllare a mano: riga " + changes.review.map(r => r.line).join(", "), "warning");
        if (changes.unfilled.length) return showToast(describeChanges(changes).replace(/^./, c => c.toUpperCase()), "info");
        return showToast("Niente da correggere in questa canzone", "info");
    }

    ta.focus();
    ta.select();
    // insertText mantiene Ctrl+Z per annullare; se il browser non lo supporta sostituisco il valore
    let ok = false;
    try { ok = document.execCommand("insertText", false, text); } catch (e) { ok = false; }
    if (!ok || ta.value !== text) ta.value = text;

    hasUnsavedChanges = true;
    window.renderPreview();
    showToast(describeChanges(changes) + ". Controlla l'anteprima e premi Salva.", "success");
};

function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Backup completo: tutte le canzoni (testo, accordi e dati) in un file. Si ripristina con "Ripristina".
window.downloadFullBackup = () => {
    if (!isAdmin) return;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    downloadJson(allSongs.map(s => ({ id: s.id, title: s.title, author: s.author || "", category: s.category || "",
        year: s.year || "", description: s.description || "", savedTranspose: s.savedTranspose || 0, lyrics: s.lyrics || "" })),
        `backup-canzoniere-${stamp}.json`);
    showToast(`Backup di ${allSongs.length} canzoni scaricato`, "success");
};

// Scrive su Firestore a blocchi da 400 (il limite di un batch è 500)
async function writeLyricsInChunks(updates) {
    for (let i = 0; i < updates.length; i += 400) {
        const chunk = updates.slice(i, i + 400);
        recordHistoryBatch(chunk.map(u => allSongs.find(x => x.id === u.id)).filter((s, k) => s && (s.lyrics || "") !== chunk[k].lyrics), "correzione automatica");
        const b = writeBatch(db);
        chunk.forEach(u => b.update(doc(db, "songs", u.id), { lyrics: u.lyrics, chords: extractChords(u.lyrics) }));
        await b.commit();
        chunk.forEach(u => {
            const s = allSongs.find(x => x.id === u.id);
            if (s) { s.lyrics = u.lyrics; s.chords = extractChords(u.lyrics); }
        });
    }
}

window.batchAutoFix = (code) => {
    const opts = (ISSUES[code] && ISSUES[code].opts) || {};
    const targets = doctorReport[code].map(x => x.song).filter(s => isAutoFixable(s, opts));
    if (!targets.length) return showToast("Niente da correggere in automatico", "info");

    window.confirmModal(`Correggere automaticamente ${targets.length} canzoni? Prima viene scaricato un file di backup con i testi originali.`, async () => {
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
        downloadJson(targets.map(s => ({ id: s.id, title: s.title, lyrics: s.lyrics || "" })), `backup-testi-${stamp}.json`);

        document.getElementById("loadingOverlay").style.display = "flex";
        try {
            await writeLyricsInChunks(targets.map(s => ({ id: s.id, lyrics: fixLyrics(s.lyrics, opts).text })));
            showToast(`${targets.length === 1 ? "1 canzone corretta" : targets.length + " canzoni corrette"}. Il backup è nei download.`, "success");
        } catch (e) {
            showToast("Errore durante la correzione: " + e.message, "danger");
        } finally {
            document.getElementById("loadingOverlay").style.display = "none";
            refreshDoctor();
        }
    });
};

// Ripristino da un file di backup scaricato prima di una correzione automatica
window.restoreLyricsBackup = (input) => {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
        input.value = "";
        let data;
        try { data = JSON.parse(reader.result); } catch (e) { return showToast("File di backup non valido", "danger"); }
        const valid = Array.isArray(data)
            ? data.filter(x => x && typeof x.id === "string" && typeof x.lyrics === "string" && allSongs.some(s => s.id === x.id))
            : [];
        if (!valid.length) return showToast("Nessuna canzone del backup trovata nel canzoniere", "warning");

        window.confirmModal(`Ripristinare il testo originale di ${valid.length} canzoni?`, async () => {
            document.getElementById("loadingOverlay").style.display = "flex";
            try {
                await writeLyricsInChunks(valid.map(x => ({ id: x.id, lyrics: x.lyrics })));
                showToast(`${valid.length} canzoni ripristinate`, "success");
            } catch (e) {
                showToast("Errore ripristino: " + e.message, "danger");
            } finally {
                document.getElementById("loadingOverlay").style.display = "none";
                refreshDoctor();
            }
        });
    };
    reader.readAsText(file);
};

// =====================================================================================================
// NOVITÀ: diagrammi degli accordi, capotasto consigliato, modalità esibizione, scaletta condivisa
// (link, QR e diretta), etichette per momento e branca, cronologia delle modifiche, uso offline
// =====================================================================================================

const chordText = (el) => (el.textContent || "").replace(/[()\s]/g, "");
const fmtDate = (ms) => { try { return new Date(ms).toLocaleString("it-IT", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) { return String(ms); } };
const signed = (n) => (n > 0 ? "+" + n : String(n));

// --- DIAGRAMMI DEGLI ACCORDI -------------------------------------------------------------------------
let chordInstrument = lsGet('chordInstrument', 'guitar');

function chordFiguresHtml(name) {
    // pianoforte: la tastiera con i tasti dell'accordo
    if (chordInstrument === 'piano') {
        const inf = chordInfo(name);
        return inf ? `<figure class="chord-fig piano-fig">${pianoChordSvg(inf)}</figure>` : `<div class="text-muted small py-3">Non riconosco questo accordo.</div>`;
    }
    const uke = chordInstrument === 'uke';
    const list = uke ? ukuleleVoicings(name) : guitarVoicings(name);
    if (!list.length) return `<div class="text-muted small py-3">Non ho una diteggiatura per questo accordo.</div>`;
    return list.map(v => {
        const extra = v.barre ? `barrè al ${v.barre.fret}° tasto` : "";
        const cap = [v.label, extra && !/barr/.test(v.label || "") ? extra : ""].filter(Boolean).join(" · ");
        return `<figure class="chord-fig">${chordDiagramSvg(v, uke ? 4 : 6)}<figcaption>${escapeHtml(cap)}</figcaption></figure>`;
    }).join("");
}

function capoOfElement(el) {
    if (el.closest("#performBody") && perform) { const it = perform.list[perform.index]; return capoFor(it.id, it.trans || 0); }
    if (el.closest("#previewArea")) return capoFor(currentSongId, currentTranspose);
    return 0;
}

function openChordSheet(el, flagged) {
    const shown = chordText(el);
    const info = chordInfo(shown);
    let flagHtml = "", flagName = el.dataset.chord || shown;
    if (flagged) {
        if (el.classList.contains("chord-typo")) {
            flagHtml = `<div class="chord-flag warn"><i class="bi bi-pencil-square"></i><div>Nel testo c'è scritto <b>${escapeHtml(flagName)}</b>: quasi certamente è <b>${escapeHtml(el.dataset.fix || shown)}</b>. L'anteprima lo mostra già corretto; la bacchetta lo corregge nel testo.
                <div class="mt-2"><button class="app-btn app-btn-primary btn-sm" data-act="fix">Correggi con la bacchetta</button></div></div></div>`;
        } else if (el.classList.contains("chord-unknown")) {
            flagHtml = `<div class="chord-flag bad"><i class="bi bi-question-octagon"></i><div><b>${escapeHtml(flagName)}</b> non è un accordo né un'annotazione che riconosco: correggilo a mano nel testo.</div></div>`;
        } else {
            const likely = el.classList.contains("chord-suspect");
            flagHtml = `<div class="chord-flag ${likely ? "bad" : "warn"}"><i class="bi ${likely ? "bi-exclamation-triangle" : "bi-info-circle"}"></i><div>${escapeHtml(el.title || "Accordo fuori tonalità")}
                <div class="mt-2"><button class="app-btn app-btn-ghost btn-sm" data-act="ok">È giusto, non segnalarlo più</button></div></div></div>`;
        }
    }
    if (!info && !flagHtml) return;
    const capo = capoOfElement(el);
    const reportSong = el.closest("#performBody") && perform ? perform.list[perform.index].id : el.closest("#previewArea") ? currentSongId : null;
    // col capotasto le forme sono "spostate": al pianoforte serve l'accordo che suona davvero
    const sounding = capo ? nicerName(transposeChord(normalizeChord(shown), capo)) : shown;
    const body = () => {
        if (!info) return "";
        const piano = chordInstrument === 'piano';
        const ni = piano && capo ? (chordInfo(sounding) || info) : info;
        return `
        <div class="chord-sheet-notes">Note: <b>${ni.notes.map(escapeHtml).join(" · ")}</b>${ni.slash ? ` <span class="text-muted">· basso ${escapeHtml(ni.bassName)}</span>` : ""}</div>
        <div class="chord-tabs" role="tablist">
            <button data-inst="guitar" class="${chordInstrument === 'guitar' ? 'active' : ''}"><i class="bi bi-music-note"></i> Chitarra</button>
            <button data-inst="uke" class="${chordInstrument === 'uke' ? 'active' : ''}"><i class="bi bi-music-note-beamed"></i> Ukulele</button>
            <button data-inst="piano" class="${piano ? 'active' : ''}"><i class="bi bi-keyboard"></i> Pianoforte</button>
        </div>
        <div class="chord-figs">${chordFiguresHtml(piano ? sounding : shown)}</div>
        ${capo && !piano ? `<div class="chord-sheet-capo"><i class="bi bi-sliders2-vertical"></i> Con il capotasto al ${capo}° tasto questa forma suona come <b>${escapeHtml(sounding)}</b>.</div>` : ""}
        ${capo && piano ? `<div class="chord-sheet-capo"><i class="bi bi-sliders2-vertical"></i> Sulla chitarra c'è il capotasto al ${capo}° tasto: al pianoforte si suona <b>${escapeHtml(sounding)}</b>.</div>` : ""}
        <div class="chord-legend">${piano ? "In rosa i tasti da premere" + (ni.slash ? " · in arancione il basso (la nota più bassa)" : "") + " · lo strumento scelto resta per le prossime volte" : "● dito sulla corda · ○ corda a vuoto · × corda da non suonare"}</div>
        ${!isAdmin && reportSong ? `<button type="button" class="chord-report" data-act="report"><i class="bi bi-flag me-1"></i>Questo accordo è sbagliato? Segnalalo</button>` : ""}`;
    };
    const sheet = openSheet({ title: shown || flagName, html: flagHtml + `<div class="chord-sheet-main">${body()}</div>` });
    sheet.body.addEventListener("click", (ev) => {
        const tab = ev.target.closest("[data-inst]");
        if (tab) {
            chordInstrument = tab.dataset.inst;
            lsSet('chordInstrument', chordInstrument);
            sheet.body.querySelector(".chord-sheet-main").innerHTML = body();
            return;
        }
        const act = ev.target.closest("[data-act]");
        if (!act) return;
        sheet.close();
        if (act.dataset.act === "ok") window.markChordOk(flagName);
        if (act.dataset.act === "fix") window.autoFixCurrentSong();
        if (act.dataset.act === "report") window.openReportSheet({ songId: reportSong, type: "accordi", note: `L'accordo ${shown} (come lo vedo io): ` });
    });
}

// --- CAPOTASTO --------------------------------------------------------------------------------------
// La scelta resta su questo telefono, canzone per canzone (ognuno ha la sua chitarra).
// Si salva il capotasto insieme alla tonalità in cui è stato scelto: se poi la canzone viene alzata o abbassata
// (col +/- o nella scaletta) il capotasto si sposta di altrettanti tasti e le forme da suonare restano le stesse.
const capoMap = () => lsGet('capoBySong', {});
function capoFor(id, trans) {
    const v = id ? capoMap()[id] : null;
    if (v === null || v === undefined) return 0;
    const c = typeof v === "number" ? v : v.c, t0 = typeof v === "number" ? (trans || 0) : (v.t || 0);
    if (!c) return 0;
    let d = (((trans ?? t0) - t0) % 12 + 12) % 12;
    if (d > 6) d -= 12;
    const k = c + d;
    return k >= 1 && k <= 9 ? k : 0;   // fuori dal manico: niente capotasto
}
const capoChosen = (id) => !!id && Object.prototype.hasOwnProperty.call(capoMap(), id);
function setCapo(id, n, trans) { if (!id) return; const m = capoMap(); m[id] = { c: n, t: trans || 0 }; lsSet('capoBySong', m); }
// Re# -> Mib, Sol# -> Lab, La# -> Sib (come si scrivono di solito)
const nicerName = (c) => String(c).replace(/(^|\/)(Re|Sol|La)#/g, (w, pre, n) => pre + ({ Re: "Mib", Sol: "Lab", La: "Sib" })[n]);

// Accordi della canzone come si vedono (già trasposti) e quante volte compaiono
function chordCounts(lyrics, transpose) {
    const counts = {};
    String(lyrics || "").split("\n").forEach(l => layoutLine(l, transpose).forEach(seg => {
        if (seg.kind !== "chord") return;
        const c = String(seg.display || "").replace(/[()\s]/g, "");
        if (c) counts[c] = (counts[c] || 0) + 1;
    }));
    return counts;
}

function capoBannerHtml(capo) {
    return `<div class="capo-banner"><i class="bi bi-sliders2-vertical"></i><span>Capotasto al <b>${capo}° tasto</b>: gli accordi sono le forme da suonare.</span><button type="button" onclick="window.openCapoSheet()">cambia</button></div>`;
}

let capoCache = { key: null, opts: null };
function capoOptionsFor(txt, transpose) {
    const key = transpose + "|" + txt;
    if (capoCache.key !== key) capoCache = { key, opts: capoOptions(chordCounts(txt, transpose)) };
    return capoCache.opts;
}

function updateCapoUi(txt) {
    const btn = document.getElementById("btnCapo"), label = document.getElementById("capoLabel");
    if (!btn || !label) return;
    const opts = capoOptionsFor(txt, currentTranspose);
    btn.hidden = !opts;
    if (!opts) return;
    const capo = capoFor(currentSongId, currentTranspose);
    const sug = !capoChosen(currentSongId) && opts.suggested ? opts.suggested : null;
    label.textContent = capo ? `Capo ${capo}` : sug ? `Capo ${sug.capo}?` : "Capo";
    btn.classList.toggle("capo-hint", !!sug);
    btn.classList.toggle("capo-on", !!capo);
    btn.title = capo ? `Capotasto al ${capo}° tasto` : sug ? `Consiglio: capotasto ${sug.capo} (accordi: ${sug.shapes.slice(0, 5).join(" ")})` : "Capotasto";
}

window.openCapoSheet = () => {
    const txt = document.getElementById("lyricsEditor").value;
    const opts = capoOptionsFor(txt, currentTranspose);
    if (!opts) return notify("Questa canzone non ha accordi.", "info");
    const capo = capoFor(currentSongId, currentTranspose);
    const best = opts.suggested ? opts.suggested.capo : 0;
    const rows = opts.options.map(o => {
        const badges = (o.capo === best ? `<span class="capo-badge best">${o.capo ? "consigliato" : "già il più facile"}</span>` : "")
            + (o.capo === capo ? `<span class="capo-badge now">in uso</span>` : "");
        return `<button type="button" class="capo-row ${o.capo === capo ? "active" : ""}" data-capo="${o.capo}">
            <div class="capo-row-head"><b>${o.capo ? `Capotasto ${o.capo}` : "Senza capotasto"}</b>${badges}
                <span class="capo-diff ${o.barre ? "hard" : "easy"}">${o.barre ? `${o.barre} con barrè` : "senza barrè"}</span></div>
            <div class="capo-shapes">${o.shapes.slice(0, 10).map(c => `<span>${escapeHtml(c)}</span>`).join("")}</div>
        </button>`;
    }).join("");
    const intro = opts.suggested
        ? `Con il <b>capotasto al ${opts.suggested.capo}° tasto</b> la canzone resta nella stessa tonalità ma suoni accordi più facili${opts.suggested.barre < opts.current.barre ? " (meno barrè)" : ""}.`
        : `Gli accordi sono già tra i più facili: il capotasto non serve.`;
    const sheet = openSheet({ title: "Capotasto", html: `<p class="small mb-2">${intro}</p>
        <p class="small text-muted">Tocca una riga: l'anteprima mostra gli accordi da suonare con quel capotasto. La scelta resta salvata su questo telefono.</p>
        <div class="capo-list">${rows}</div>` });
    sheet.body.addEventListener("click", (ev) => {
        const row = ev.target.closest("[data-capo]");
        if (!row) return;
        const n = +row.dataset.capo;
        setCapo(currentSongId, n, currentTranspose);
        sheet.close();
        window.renderPreview();
        notify(n ? `Capotasto al ${n}° tasto: ora vedi gli accordi da suonare.` : "Senza capotasto", "success", { duration: 2500 });
    });
};

// --- MODALITÀ ESIBIZIONE ------------------------------------------------------------------------------
// Schermo intero, testo grande, scorri verso sinistra per la canzone dopo (verso destra per quella prima),
// ogni canzone nella tonalità salvata nella scaletta. Se lo scorrimento automatico era acceso riparte da solo.
let perform = null;          // { list:[{id, trans, lyrics?}], index, setlistId, lead, follow, auto, unsub, live }
let autoInternal = false;    // stop/avvio fatti dall'app (fine canzone, cambio canzone): non contano come scelta
let performWake = null;
let performFontSize = lsGet('performFont', 22);
let performHideChords = lsGet('performHideChords', false);
const deviceId = (() => { let id = lsGet('deviceId', null); if (!id) { id = Math.random().toString(36).slice(2, 10); lsSet('deviceId', id); } return id; })();

const scrollSongId = () => (perform ? perform.list[perform.index].id : currentSongId);
function autoScrollInternal(on) {
    if (!!autoScrollInterval === on) return;
    autoInternal = true;
    try { window.toggleAutoScroll(); } finally { autoInternal = false; }
}
function updatePerformScrollBtn() {
    const b = document.getElementById("performScrollBtn");
    if (!b) return;
    b.classList.toggle("on", !!autoScrollInterval);
    b.innerHTML = autoScrollInterval ? '<i class="bi bi-pause-fill"></i>' : '<i class="bi bi-mouse3"></i>';
}

function keyOf(lyrics, trans) {
    try {
        const a = analyzeKey(lyrics || "");
        if (!a || a.fit < 0.6) return "";
        return transposeChord(normalizeChord(a.key), trans || 0);
    } catch (e) { return ""; }
}
const toPerformList = (songs) => (songs || []).map(it => ({ id: itemId(it), trans: itemTrans(it) }))
    .filter(it => allSongs.some(s => s.id === it.id));

async function performKeepAwake(on) {
    try {
        if (on && 'wakeLock' in navigator && !performWake) { performWake = await navigator.wakeLock.request('screen'); performWake.addEventListener('release', () => { performWake = null; }); }
        if (!on && performWake) { await performWake.release(); performWake = null; }
    } catch (e) { performWake = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && perform) performKeepAwake(true); });

function requestFs() {
    try { const el = document.documentElement; const p = el.requestFullscreen && el.requestFullscreen({ navigationUI: "hide" }); if (p && p.catch) p.catch(() => {}); } catch (e) {}
}
function exitFs() {
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch (e) {}
}

function renderPerform(keepScroll = false) {
    if (!perform) return;
    const it = perform.list[perform.index];
    const s = allSongs.find(x => x.id === it.id) || { title: "Canzone non trovata", author: "", lyrics: "" };
    const lyrics = it.lyrics ?? s.lyrics ?? "";
    const trans = it.trans || 0, capo = capoFor(it.id, trans);
    const next = perform.list[perform.index + 1], prev = perform.list[perform.index - 1];
    const songOf = (x) => x ? allSongs.find(y => y.id === x.id) : null;
    const nextSong = songOf(next), prevSong = songOf(prev);
    const nextKey = next && nextSong ? keyOf(nextSong.lyrics, next.trans) : "";

    const body = document.getElementById("performBody");
    const ratio = keepScroll && body.scrollHeight ? body.scrollTop / body.scrollHeight : 0;
    body.style.fontSize = performFontSize + "px";
    body.innerHTML = `<div class="perform-lyrics${performHideChords ? " hide-chords" : ""}">${lyricsToHtml(lyrics, trans - capo)}</div>
        <div class="perform-end">${next ? `<button type="button" onclick="window.performGo(1)">Prossima: <b>${escapeHtml(nextSong ? nextSong.title : "")}</b>${nextKey ? ` · ${escapeHtml(nextKey)}` : ""} <i class="bi bi-chevron-right"></i></button>`
            : perform.list.length > 1 ? "Fine della scaletta" : ""}</div>`;
    body.scrollTop = keepScroll ? ratio * body.scrollHeight : 0;

    const key = keyOf(lyrics, trans);
    document.getElementById("performTitle").textContent = s.title;
    document.getElementById("performSub").textContent = [
        s.author,
        key ? `Tonalità ${key}${trans ? ` (${signed(trans)})` : ""}` : trans ? `Tono ${signed(trans)}` : "",
        capo ? `Capo ${capo}` : "",
        songTagLabels(s).join(", "),
    ].filter(Boolean).join(" · ");
    const prevEl = document.getElementById("performPrev"), nextEl = document.getElementById("performNext");
    prevEl.textContent = prevSong ? prevSong.title : "";
    nextEl.textContent = nextSong ? nextSong.title + (nextKey ? ` · ${nextKey}` : "") : "";
    prevEl.parentElement.disabled = !prev;
    nextEl.parentElement.disabled = !next;
    document.getElementById("performPos").textContent = perform.list.length > 1 ? `${perform.index + 1} / ${perform.list.length}` : "";
    updateLiveUi();
    updatePerformScrollBtn();
    if (!keepScroll) schedulePlayCount();   // statistiche: conta la canzone se resta aperta 30 secondi
}

function openPerform(list, index = 0, opts = {}) {
    if (!list.length) return notify("La scaletta è vuota.", "info");
    const wasScrolling = !!autoScrollInterval;
    if (wasScrolling) autoScrollInternal(false);
    closeAllSheets();
    perform = { list, index: Math.max(0, Math.min(index, list.length - 1)), setlistId: opts.setlistId || null,
                lead: false, follow: !!opts.follow, auto: wasScrolling, unsub: null, live: null, lastLiveAt: null, timer: null };
    document.getElementById("performView").hidden = false;
    document.body.classList.add("performing");
    scrollContainer = document.getElementById("performBody");
    window.onAutoScrollEnd = performAutoScrollEnd;
    renderPerform();
    history.pushState({ ...(history.state || {}), perform: true }, "", "#esibizione");
    if (!opts.noFullscreen) requestFs();
    performKeepAwake(true);
    if (perform.setlistId) watchLive();
    if (perform.auto) restartAutoScrollSoon(600);
}

window.openPerformSetlist = () => {
    const sl = allSetlists.find(s => s.id === currentSetlistId);
    if (!sl) return;
    openPerform(toPerformList(sl.songs), 0, { setlistId: sl.id });
};
window.openPerformSong = () => {
    if (!currentSongId) return;
    openPerform([{ id: currentSongId, trans: currentTranspose, lyrics: document.getElementById("lyricsEditor").value }], 0);
};

window.closePerform = (fromPop = false) => {
    if (!perform) return;
    if (!fromPop && history.state && history.state.perform) { history.back(); return; }   // il popstate richiama closePerform(true)
    clearTimeout(perform.timer);
    clearTimeout(playTimer);
    if (autoScrollInterval) autoScrollInternal(false);
    if (perform.lead) pushLive(false);
    markFollowing(false);
    if (perform.unsub) try { perform.unsub(); } catch (e) {}
    perform = null;
    scrollContainer = null;
    window.onAutoScrollEnd = null;
    closeAllSheets();
    document.getElementById("performView").hidden = true;
    document.body.classList.remove("performing");
    exitFs();
    performKeepAwake(false);
    updateAutoScrollUi();
};

function restartAutoScrollSoon(ms = 1200) {
    if (!perform) return;
    clearTimeout(perform.timer);
    perform.timer = setTimeout(() => { if (perform && perform.auto && !autoScrollInterval) autoScrollInternal(true); }, ms);
}

function performShow(i, dir = 0, fromLive = false) {
    if (!perform || i < 0 || i >= perform.list.length) return;
    if (autoScrollInterval) autoScrollInternal(false);
    perform.index = i;
    renderPerform();
    const body = document.getElementById("performBody");
    body.classList.remove("slide-next", "slide-prev");
    if (dir) { void body.offsetWidth; body.classList.add(dir > 0 ? "slide-next" : "slide-prev"); }
    if (perform.lead && !fromLive) pushLive(true);
    if (perform.auto) restartAutoScrollSoon();
}
window.performGo = (d) => { if (perform) performShow(perform.index + d, d); };

function performAutoScrollEnd() {
    if (!perform) return notify("Fine della canzone", "info", { duration: 2000 });
    const next = perform.list[perform.index + 1];
    const s = next ? allSongs.find(x => x.id === next.id) : null;
    if (s) notify(`Fine. Prossima: ${s.title}`, "info", { duration: 4000, actions: [{ label: "Vai", onClick: () => window.performGo(1) }] });
    else notify(perform.list.length > 1 ? "Fine della scaletta" : "Fine della canzone", "info", { duration: 2500 });
}

window.performFont = (d) => {
    performFontSize = Math.min(48, Math.max(14, performFontSize + d));
    lsSet('performFont', performFontSize);
    renderPerform(true);
};
window.performToggleChords = () => {
    performHideChords = !performHideChords;
    lsSet('performHideChords', performHideChords);
    renderPerform(true);
};

// Scorri col dito: verso sinistra = canzone dopo, verso destra = canzone prima
(() => {
    let x0 = null, y0 = 0, t0 = 0;
    document.addEventListener("touchstart", (e) => {
        if (!perform || !e.target.closest("#performBody") || e.touches.length !== 1) { x0 = null; return; }
        x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
    }, { passive: true });
    document.addEventListener("touchend", (e) => {
        if (!perform || x0 === null) return;
        const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
        x0 = null;
        if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy) && Date.now() - t0 < 900) window.performGo(dx < 0 ? 1 : -1);
    });
})();

// Tastiera e pedaliere bluetooth: frecce destra/sinistra cambiano canzone, Pagina giù / spazio scorrono
// (in fondo alla canzone passano alla successiva), Esc chiude
document.addEventListener("keydown", (e) => {
    if (!perform || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (document.querySelector(".app-sheet-overlay, .app-dialog-overlay")) return;
    if (/input|textarea|select/i.test((e.target && e.target.tagName) || "")) return;
    const body = document.getElementById("performBody");
    if (e.key === "ArrowRight") { e.preventDefault(); window.performGo(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); window.performGo(-1); }
    else if (e.key === "PageDown" || e.key === "ArrowDown" || e.key === " ") {
        e.preventDefault();
        if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) window.performGo(1);
        else body.scrollBy({ top: body.clientHeight * 0.8, behavior: "smooth" });
    } else if (e.key === "PageUp" || e.key === "ArrowUp") { e.preventDefault(); body.scrollBy({ top: -body.clientHeight * 0.8, behavior: "smooth" }); }
    else if (e.key === "Escape") { e.preventDefault(); window.closePerform(); }
});

// --- DIRETTA: chi guida cambia canzone, sui telefoni di chi segue cambia da sola -----------------------
function pushLive(on = true) {
    if (!perform || !perform.setlistId) return;
    const it = perform.list[perform.index];
    const live = { on, index: perform.index, songId: it ? it.id : null, at: Date.now(), by: deviceId };
    // inizio della diretta: chi segue da prima non conta (resta uguale passando il comando)
    live.since = (perform.live && perform.live.on && perform.live.since) || live.at;
    if (on && perform.handoffAt && Date.now() - perform.handoffAt < HANDOFF_MS) live.handoff = perform.handoffAt;
    perform.live = live;
    updateDoc(doc(db, "setlists", perform.setlistId), { live }).catch(err => notify("Diretta non inviata: " + err.message, "warning"));
}

// Riaccendendo lo schermo, tornando all'app o quando torna internet, il collegamento al database può restare
// "appeso" anche decine di secondi prima che Firebase se ne accorga: intanto la diretta resta ferma sulla
// canzone vecchia. Lo rifaccio subito, così chi segue salta alla canzone giusta appena guarda il telefono.
let dbHiddenAt = 0, dbReconnecting = false;
async function reconnectDb() {
    if (dbReconnecting || navigator.onLine === false) return;
    dbReconnecting = true;
    try { await disableNetwork(db); } catch (e) { console.warn("Riconnessione:", e); }
    try { await enableNetwork(db); } catch (e) { console.warn("Riconnessione:", e); }
    dbReconnecting = false;
}
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { dbHiddenAt = Date.now(); return; }
    if (dbHiddenAt && Date.now() - dbHiddenAt > 2000) reconnectDb();
    dbHiddenAt = 0;
});
window.addEventListener("online", () => reconnectDb());

const liveActive = (l) => !!(l && l.on && Date.now() - (l.at || 0) < 6 * 3600 * 1000);

function jumpToLive(l) {
    if (!perform || !l) return;
    let idx = l.songId ? perform.list.findIndex(x => x.id === l.songId) : -1;
    if (idx < 0) idx = l.index;
    if (idx >= 0 && idx < perform.list.length && idx !== perform.index) performShow(idx, idx > perform.index ? 1 : -1, true);
}

function watchLive() {
    if (!perform || !perform.setlistId || perform.unsub) return;
    const id = perform.setlistId;
    try {
        perform.unsub = onSnapshot(doc(db, "setlists", id), (snap) => {
            if (!perform || perform.setlistId !== id) return;
            const data = snap.data ? snap.data() : null;
            if (!data) return;
            // scaletta modificata da un altro telefono: aggiorno l'elenco restando sulla stessa canzone
            if (Array.isArray(data.songs)) {
                const sl = allSetlists.find(x => x.id === id);
                if (sl) sl.songs = data.songs;
                const list = toPerformList(data.songs);
                const same = (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id && (x.trans || 0) === (b[i].trans || 0));
                if (list.length && !same(list, perform.list)) {
                    const curId = perform.list[perform.index].id;
                    perform.list = list;
                    const k = list.findIndex(x => x.id === curId);
                    perform.index = k >= 0 ? k : Math.min(perform.index, list.length - 1);
                    renderPerform(true);
                }
            }
            const l = data.live || null;
            perform.seenMap = data.liveSeen || {};
            // un altro telefono ha preso il comando di questa diretta (stesso inizio): chi guidava ora lo segue
            if (perform.lead && liveActive(l) && l.by !== deviceId && perform.live && l.since === perform.live.since) {
                perform.lead = false;
                perform.follow = true;
                perform.handoffAt = 0;
                perform.lastLiveAt = null;
                closeAllSheets();
                notify("Ora guida un altro telefono: lo segui tu.", "info", { duration: 4000 });
            }
            if (!perform.lead) perform.live = l;
            // chi guida offre il comando: chi segue può prenderlo
            if (!perform.lead && liveActive(l) && l.by !== deviceId && l.handoff && Date.now() - l.handoff < HANDOFF_MS && l.handoff !== perform.seenHandoff) {
                perform.seenHandoff = l.handoff;
                notify("Chi guida passa il comando della diretta.", "info",
                    { duration: 15000, actions: [{ label: "Prendi il comando", onClick: () => window.takeLiveLead() }] });
            }
            if (perform.follow && liveActive(l) && l.by !== deviceId && l.at !== perform.lastLiveAt) {
                perform.lastLiveAt = l.at;
                jumpToLive(l);
            }
            updateLiveUi();
        }, (err) => console.warn("Diretta non disponibile:", err));
    } catch (e) { console.warn(e); }
}

function updateLiveUi() {
    const b = document.getElementById("performLiveBtn");
    if (!b) return;
    b.hidden = !perform || !perform.setlistId;
    if (!perform) return;
    const other = !perform.lead && liveActive(perform.live) && perform.live.by !== deviceId;
    b.className = "perform-btn live-btn" + (perform.lead ? " leading" : perform.follow ? " following" : other ? " available" : "");
    const n = perform.lead ? followersCount() : 0;
    b.innerHTML = perform.lead ? `<i class="bi bi-broadcast"></i><span>In diretta${n ? ` · <i class="bi bi-people-fill"></i> ${n}` : ""}</span>`
        : perform.follow ? `<i class="bi bi-people-fill"></i><span>${other ? "Segui" : "In attesa"}</span>`
        : other ? '<i class="bi bi-broadcast"></i><span>Segui</span>' : '<i class="bi bi-broadcast"></i>';
    markFollowing(!!(perform.follow && !perform.lead));
    b.title = perform.lead ? `Stai guidando${n ? ` (ti ${n === 1 ? "segue 1 telefono" : `seguono ${n} telefoni`})` : ""}: tocca per passare il comando o finire`
        : perform.follow ? "Segui chi guida: tocca per scorrere da solo"
        : other ? "Qualcuno sta guidando questa scaletta: tocca per seguirlo" : "Guida dal vivo: gli altri vedono la canzone che scegli tu";
}

window.togglePerformLive = () => {
    if (!perform || !perform.setlistId) return;
    if (perform.follow) {
        perform.follow = false;
        notify("Non segui più: scorri tu le canzoni.", "info", { duration: 2500 });
        return updateLiveUi();
    }
    if (!perform.lead && liveActive(perform.live) && perform.live.by !== deviceId) {
        perform.follow = true;
        perform.lastLiveAt = perform.live.at;
        jumpToLive(perform.live);
        notify("Segui la diretta: la canzone cambia quando la cambia chi guida.", "success", { duration: 3000 });
        return updateLiveUi();
    }
    if (perform.lead) return openLiveLeadSheet();
    perform.lead = true;
    perform.handoffAt = 0;
    pushLive(true);
    if (perform.lead) notify("Sei in diretta: chi apre il link «dal vivo» della scaletta vede la canzone che scegli tu.", "success",
        { duration: 7000, actions: [{ label: "Mostra il QR", onClick: () => window.openShareSetlist(true) }] });
    updateLiveUi();
};

// --- DIRETTA: CHI SEGUE E PASSAGGIO DEL COMANDO -------------------------------------------------------------
// Chi segue si segna nella scaletta (liveSeen.<telefono> = ora) quando comincia a seguire e si toglie quando
// smette: due scritture a persona, niente segnale continuo (costerebbe letture a tutti).
const HANDOFF_MS = 2 * 60 * 1000;     // il comando offerto resta disponibile 2 minuti
const seenKey = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
function markFollowing(on) {
    if (!perform || !perform.setlistId || !!perform.seen === on) return;
    perform.seen = on;
    updateDoc(doc(db, "setlists", perform.setlistId), { [`liveSeen.${seenKey(deviceId)}`]: on ? Date.now() : deleteField() }).catch(() => {});
}
function followersCount() {
    if (!perform || !perform.live) return 0;
    const since = perform.live.since || 0, me = seenKey(deviceId);
    return Object.entries(perform.seenMap || {}).filter(([k, t]) => k !== me && typeof t === "number" && t >= since).length;
}
// pagina chiusa / riaperta: chi segue si toglie e si rimette
window.addEventListener("pagehide", () => markFollowing(false));
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && perform && perform.follow && !perform.lead) markFollowing(true); });

function openLiveLeadSheet() {
    const draw = () => {
        const n = followersCount(), offered = perform && perform.handoffAt && Date.now() - perform.handoffAt < HANDOFF_MS;
        return `<div class="live-lead-count"><i class="bi bi-people-fill"></i> ${n === 0 ? "Per ora non ti segue nessuno" : n === 1 ? "Ti segue <b>1</b> telefono" : `Ti seguono <b>${n}</b> telefoni`}</div>
            ${offered ? `<p class="small mb-2">Hai offerto il comando: il primo che tocca <b>Prendi il comando</b> guida la diretta, tu lo segui.</p>
                <button type="button" class="app-btn app-btn-ghost w-100 mb-2" data-act="keep"><i class="bi bi-x-lg me-1"></i>Annulla: tengo io il comando</button>`
            : `<button type="button" class="app-btn app-btn-primary w-100 mb-2" data-act="handoff" ${n ? "" : "disabled"}><i class="bi bi-arrow-left-right me-1"></i>Passa il comando a chi ti segue</button>`}
            <button type="button" class="app-btn app-btn-ghost w-100" data-act="end"><i class="bi bi-stop-circle me-1"></i>Finisci la diretta</button>`;
    };
    const sheet = openSheet({ title: "Diretta", html: `<div class="live-lead">${draw()}</div>` });
    const box = sheet.body.querySelector(".live-lead");
    const timer = setInterval(() => { if (!perform || !perform.lead) { clearInterval(timer); return sheet.close(); } box.innerHTML = draw(); }, 1500);
    sheet.body.addEventListener("click", (ev) => {
        const a = ev.target.closest("[data-act]");
        if (!a || !perform) return;
        if (a.dataset.act === "end") {
            clearInterval(timer); sheet.close();
            perform.lead = false; perform.handoffAt = 0;
            pushLive(false);
            notify("Diretta finita", "info", { duration: 2000 });
            return updateLiveUi();
        }
        if (a.dataset.act === "handoff") {
            perform.handoffAt = Date.now();
            pushLive(true);
            notify("Comando offerto: aspetto che qualcuno lo prenda.", "info", { duration: 3000 });
        }
        if (a.dataset.act === "keep") { perform.handoffAt = 0; pushLive(true); }
        box.innerHTML = draw();
    });
}

window.takeLiveLead = () => {
    if (!perform || !perform.setlistId) return;
    const l = perform.live;
    if (perform.lead) return;
    if (!liveActive(l) || !l.handoff || Date.now() - l.handoff >= HANDOFF_MS) return notify("Il comando non è più disponibile.", "warning");
    perform.follow = false;
    perform.lead = true;
    perform.handoffAt = 0;
    markFollowing(false);
    pushLive(true);
    notify("Ora guidi tu la diretta: gli altri vedono la canzone che scegli tu.", "success", { duration: 4000 });
    updateLiveUi();
};

// --- CONDIVIDI LA SCALETTA (link e QR code) -------------------------------------------------------------
async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    try {
        const ta = document.createElement("textarea");
        ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        return ok;
    } catch (e) { return false; }
}

window.openShareSetlist = (live = false) => {
    const sl = allSetlists.find(s => s.id === ((perform && perform.setlistId) || currentSetlistId));
    if (!sl) return;
    const link = (v) => `${location.origin}${location.pathname}?scaletta=${encodeURIComponent(sl.id)}${v ? "&vivo=1" : ""}`;
    const sheet = openSheet({ title: `Condividi «${sl.name}»`, html: `
        <button type="button" class="share-qr" data-act="zoom" title="Tocca per ingrandire"></button>
        <label class="share-live"><input type="checkbox" class="share-live-check" ${live ? "checked" : ""}>
            <span><b>Dal vivo</b>: sul telefono di chi apre il link la canzone cambia quando la cambi tu in modalità esibizione (tasto <i class="bi bi-broadcast"></i>).</span></label>
        <input class="share-link" readonly>
        <div class="d-flex gap-2 mt-2">
            <button type="button" class="app-btn app-btn-primary flex-fill" data-act="copy"><i class="bi bi-clipboard me-1"></i>Copia link</button>
            ${navigator.share ? `<button type="button" class="app-btn app-btn-ghost flex-fill" data-act="share"><i class="bi bi-share me-1"></i>Invia</button>` : ""}
        </div>
        <p class="small text-muted mt-3 mb-0">Gli altri inquadrano il QR con la fotocamera e vedono la scaletta con le tonalità salvate. Serve la rete a chi lo apre la prima volta.</p>` });
    const draw = () => {
        const l = link(sheet.body.querySelector(".share-live-check").checked);
        sheet.body.querySelector(".share-link").value = l;
        sheet.body.querySelector(".share-qr").innerHTML = qrSvg(l, 240);
    };
    draw();
    sheet.body.addEventListener("change", draw);
    sheet.body.addEventListener("click", async (ev) => {
        const act = ev.target.closest("[data-act]");
        if (!act) return;
        const l = sheet.body.querySelector(".share-link").value;
        if (act.dataset.act === "zoom") act.classList.toggle("big");
        if (act.dataset.act === "copy") { const ok = await copyText(l); notify(ok ? "Link copiato" : "Non riesco a copiare: tieni premuto sul link", ok ? "success" : "warning", { duration: 2500 }); }
        if (act.dataset.act === "share") { try { await navigator.share({ title: sl.name, text: `Scaletta «${sl.name}»`, url: l }); } catch (e) {} }
    });
};

// Link aperto da un QR: ?scaletta=ID (&vivo=1 per seguire la diretta)
// Link delle mail al superadmin: ?apri=proposte, ?apri=segnalazioni, ?canzone=ID
const startupParams = new URLSearchParams(location.search);
let startupHandled = false;
let proposalsReady = Promise.resolve();
let startupLoginHinted = false;
function handleStartupLink() {
    if (startupHandled) return;
    if (document.readyState !== "complete") { window.addEventListener("load", () => setTimeout(handleStartupLink, 0), { once: true }); return; }
    startupHandled = true;
    const apri = startupParams.get("apri"), songLink = startupParams.get("canzone");
    if (apri && !isAdmin) {
        // non ancora entrato come admin: il link resta valido e si apre appena entra
        if (!startupLoginHinted) notify("Per vedere proposte e segnalazioni accedi come admin.", "info", { duration: 6000 });
        startupLoginHinted = true; startupHandled = false;
        return;
    }
    if (apri || songLink) {
        try { history.replaceState(history.state, "", location.pathname + (location.hash || "#home")); } catch (e) {}
        if (songLink) {
            if (!allSongs.some(s => s.id === songLink)) return notify("Canzone non trovata: forse è stata eliminata o unita a un'altra.", "warning");
            return window.openEditor(songLink);
        }
        if (apri === "segnalazioni") return window.openReportsView();
        proposalsReady.catch(() => {}).then(() => window.openProposalsView());
        return;
    }
    const id = startupParams.get("scaletta");
    if (!id) return;
    try { history.replaceState(history.state, "", location.pathname + (location.hash || "#home")); } catch (e) {}
    const sl = allSetlists.find(s => s.id === id);
    if (!sl) return notify("Scaletta non trovata: forse è stata eliminata.", "warning");
    window.openSetlistDetail(id);
    if (startupParams.get("vivo") === "1") {
        setTimeout(() => {
            openPerform(toPerformList(sl.songs), 0, { setlistId: id, follow: true, noFullscreen: true });
            notify("Segui la scaletta dal vivo: la canzone cambia da sola. Tocca «Segui» in alto per scorrere da solo.", "info", { duration: 5000 });
        }, 60);
    }
}

// --- ETICHETTE (momento e branca) ----------------------------------------------------------------------
let activeTags = new Set();
let filtersOpen = false;

// Etichette sotto il nome della canzone negli elenchi, colorate per gruppo (Messa / momento / branca)
const TAG_GROUP_OF = Object.fromEntries(TAG_GROUPS.flatMap(g => g.tags.map(([k]) => [k, g.id])));
const songTagLabels = (s) => (s && Array.isArray(s.tags) ? s.tags : []).filter(t => TAG_LABEL[t]).map(t => TAG_LABEL[t]);
function songTagsHtml(s) {
    const tags = (s && Array.isArray(s.tags) ? s.tags : []).filter(t => TAG_LABEL[t]);
    if (!tags.length) return "";
    return `<div class="song-tags">${tags.map(t => `<span class="song-tag tg-${TAG_GROUP_OF[t]}">${escapeHtml(TAG_LABEL[t])}</span>`).join("")}</div>`;
}
const tagLabel = (t) => TAG_LABEL[t] || t;
// Le proposte si calcolano una volta per canzone (finché non cambiano titolo, autore, sezione o testo)
const tagSuggCache = new WeakMap();
function cachedSuggestions(s) {
    const c = tagSuggCache.get(s);
    if (c && c.t === s.title && c.a === s.author && c.c === s.category && c.l === s.lyrics) return c.v;
    const v = suggestTags(s);
    tagSuggCache.set(s, { t: s.title, a: s.author, c: s.category, l: s.lyrics, v });
    return v;
}
const pendingTagSuggestions = (s) => {
    const cur = new Set(s.tags || []), no = new Set(s.tagsNo || []);
    return cachedSuggestions(s).filter(x => !cur.has(x.tag) && !no.has(x.tag));
};

function matchTags(s) {
    if (!activeTags.size) return true;
    const tags = new Set(s.tags || []);
    // stesso gruppo: basta una (Ingresso O Comunione); gruppi diversi: tutte (Comunione E E/G)
    return TAG_GROUPS.every(g => {
        const want = g.tags.map(([k]) => k).filter(k => activeTags.has(k));
        return !want.length || want.some(k => tags.has(k));
    });
}

function renderSearchFilters() {
    const box = document.getElementById("searchFilters");
    updateFavBadge();
    if (!box) return;
    const counts = {};
    allSongs.forEach(s => (s.tags || []).forEach(t => { counts[t] = (counts[t] || 0) + 1; }));
    const hasTags = Object.keys(counts).length > 0 || activeTags.size > 0;
    const favN = favoriteSongs().length;
    if (!hasTags && !favN && !favFilter) { box.innerHTML = ""; return; }
    let html = `<div class="filters-row">
        ${favN || favFilter ? `<button type="button" class="tag-chip fav ${favFilter ? "on" : ""}" data-act="fav" title="Solo i miei preferiti (salvati su questo telefono)"><i class="bi bi-star${favFilter ? "-fill" : ""}"></i> Preferiti <small>${favN}</small></button>` : ""}
        ${hasTags ? `<button type="button" class="filters-toggle ${filtersOpen ? "open" : ""}" data-act="toggle"><i class="bi bi-funnel${activeTags.size ? "-fill" : ""} me-1"></i>Momento e branca <i class="bi bi-chevron-${filtersOpen ? "up" : "down"}"></i></button>` : ""}
        ${[...activeTags].map(t => `<button type="button" class="tag-chip on" data-tag="${escapeHtml(t)}">${escapeHtml(tagLabel(t))} <i class="bi bi-x"></i></button>`).join("")}
        ${filtersActive() ? `<button type="button" class="filters-clear" data-act="clear">togli filtri</button>` : ""}</div>`;
    if (filtersOpen && hasTags) {
        html += `<div class="filters-panel">` + TAG_GROUPS.map(g => {
            const tags = g.tags.filter(([k]) => counts[k] || activeTags.has(k));
            if (!tags.length) return "";
            return `<div class="filters-group"><span class="filters-label">${escapeHtml(g.label)}</span>${tags.map(([k, l]) =>
                `<button type="button" class="tag-chip ${activeTags.has(k) ? "on" : ""}" data-tag="${k}">${escapeHtml(l)} <small>${counts[k] || 0}</small></button>`).join("")}</div>`;
        }).join("") + `<div class="filters-hint">Nello stesso gruppo basta un'etichetta (Ingresso o Comunione); tra gruppi diversi servono tutte (Comunione e E/G).</div></div>`;
    }
    box.innerHTML = html;
}
function updateFavBadge() {
    const n = favoriteSongs().length;
    const b = document.getElementById("favCountBadge");
    if (b) { b.textContent = n; b.style.display = n ? "inline-block" : "none"; }
}
window.clearTagFilters = () => { activeTags.clear(); favFilter = false; renderSearchFilters(); window.performGlobalSearch(); };
document.addEventListener("click", (e) => {
    if (!e.target.closest("#searchFilters")) return;
    const act = e.target.closest("[data-act]"), chip = e.target.closest("[data-tag]");
    if (act && act.dataset.act === "toggle") { filtersOpen = !filtersOpen; return renderSearchFilters(); }
    if (act && act.dataset.act === "fav") favFilter = !favFilter;
    else if (act && act.dataset.act === "clear") { activeTags.clear(); favFilter = false; }
    else if (chip) { const t = chip.dataset.tag; if (activeTags.has(t)) activeTags.delete(t); else activeTags.add(t); }
    else return;
    renderSearchFilters();
    window.performGlobalSearch();
});

function renderEditorTags(s) {
    const box = document.getElementById("editorTags");
    if (!box) return;
    const tags = (s && s.tags) || [];
    const pend = isAdmin && s ? pendingTagSuggestions(s) : [];
    box.innerHTML = tags.map(t => `<button type="button" class="tag-chip small on" data-filter-tag="${escapeHtml(t)}" title="Cerca le canzoni con questa etichetta">${escapeHtml(tagLabel(t))}</button>`).join("")
        + (isAdmin ? `<button type="button" class="tag-chip small add" onclick="window.openSongTagsSheet()"><i class="bi bi-tag"></i> ${tags.length ? "Modifica" : "Etichette"}${pend.length ? ` <span class="tag-dot">${pend.length}</span>` : ""}</button>` : "");
}
document.addEventListener("click", (e) => {
    const chip = e.target.closest("#editorTags [data-filter-tag]");
    if (!chip) return;
    const go = () => { hasUnsavedChanges = false; activeTags = new Set([chip.dataset.filterTag]); favFilter = false; filtersOpen = false; window.renderDashboard(); };
    if (hasUnsavedChanges) confirmLeaveEditor().then(ok => { if (ok) go(); }); else go();
});

// Salva le etichette di una canzone (subito sullo schermo, poi sul database)
async function saveSongTags(s, tags, extra = {}) {
    const before = { tags: s.tags, tagsNo: s.tagsNo };
    const data = { tags: ALL_TAGS.filter(t => tags.includes(t)), ...extra };
    Object.assign(s, data);
    refreshTagsUi();
    try { await updateDoc(doc(db, "songs", s.id), data); return true; }
    catch (err) { Object.assign(s, before); refreshTagsUi(); notify("Etichette non salvate: " + err.message, "danger"); return false; }
}

window.openSongTagsSheet = (id = currentSongId) => {
    const s = allSongs.find(x => x.id === id);
    if (!s || !isAdmin) return;
    const sel = new Set(s.tags || []);
    const sugg = new Map(cachedSuggestions(s).map(x => [x.tag, x]));
    const draw = () => TAG_GROUPS.map(g => `<div class="tags-group"><div class="tags-group-label">${escapeHtml(g.label)}</div>${g.tags.map(([k, l]) => {
        const sg = sugg.get(k), proposed = sg && !sel.has(k);
        return `<button type="button" class="tag-chip ${sel.has(k) ? "on" : ""} ${proposed ? "suggested" : ""}" data-tag="${k}"${sg ? ` title="${escapeHtml("Proposta: " + sg.why)}"` : ""}>${escapeHtml(l)}${proposed ? ' <i class="bi bi-stars"></i>' : ""}</button>`;
    }).join("")}</div>`).join("");
    const why = [...sugg.values()].map(x => `<li><b>${escapeHtml(tagLabel(x.tag))}</b>${x.sure ? "" : " (probabile)"} — ${escapeHtml(x.why)}</li>`).join("");
    const sheet = openSheet({ title: `Etichette · ${s.title}`, html: `
        <p class="small text-muted mb-2">Tocca per aggiungere o togliere. <i class="bi bi-stars"></i> = proposta automatica.</p>
        <div class="tags-editor">${draw()}</div>
        ${why ? `<details class="tags-why"><summary>Perché queste proposte</summary><ul>${why}</ul></details>` : ""}
        <div class="d-flex gap-2 mt-3">
            ${sugg.size ? `<button type="button" class="app-btn app-btn-ghost" data-act="sugg"><i class="bi bi-stars me-1"></i>Aggiungi le proposte</button>` : ""}
            <button type="button" class="app-btn app-btn-primary ms-auto" data-act="save">Salva</button>
        </div>` });
    sheet.body.addEventListener("click", async (ev) => {
        const chip = ev.target.closest("[data-tag]"), act = ev.target.closest("[data-act]");
        if (chip) { const t = chip.dataset.tag; if (sel.has(t)) sel.delete(t); else sel.add(t); }
        else if (act && act.dataset.act === "sugg") sugg.forEach((_, t) => sel.add(t));
        else if (act && act.dataset.act === "save") {
            // le proposte lasciate fuori non vengono più riproposte
            const no = new Set(s.tagsNo || []);
            sugg.forEach((_, t) => { if (!sel.has(t)) no.add(t); else no.delete(t); });
            if (await saveSongTags(s, [...sel], { tagsNo: [...no] })) { sheet.close(); notify("Etichette salvate", "success", { duration: 2000 }); }
            return;
        } else return;
        sheet.body.querySelector(".tags-editor").innerHTML = draw();
    });
};

function refreshTagsUi() {
    if (isAdmin) {
        const n = allSongs.filter(s => pendingTagSuggestions(s).length).length;
        const badge = document.getElementById("tagsBadge");
        if (badge) { badge.textContent = n; badge.style.display = n ? "inline-block" : "none"; }
    }
    const view = document.querySelector(".view-screen.active");
    if (view && view.id === "view-tags") renderTagsView();
    if (view && view.id === "view-editor") renderEditorTags(allSongs.find(x => x.id === currentSongId));
    if (view && view.id === "view-dashboard") renderSearchFilters();
}

// Pagina admin "Etichette canzoni": proposte automatiche da accettare in blocco o una per una
let tagsFilter = "pending", tagsLimit = 40;
window.openTagsView = () => {
    if (!isAdmin) return;
    switchView("view-tags");
    tagsLimit = 40;
    document.getElementById("tagsToolbar").innerHTML = `
        <div class="tags-summary" id="tagsSummary"></div>
        <div class="tags-filterbar">
            <div class="search-modes m-0" id="tagsFilterBtns">
                <button data-f="pending">Con proposte</button><button data-f="none">Senza etichette</button><button data-f="all">Tutte</button>
            </div>
            <input type="search" id="tagsSearch" class="form-control form-control-sm" placeholder="Cerca titolo, autore o sezione...">
        </div>`;
    document.getElementById("tagsSearch").oninput = debounce(() => { tagsLimit = 40; renderTagsView(); }, 200);
    renderTagsView();
};

function renderTagsView() {
    const pend = new Map(allSongs.map(s => [s.id, pendingTagSuggestions(s)]));
    const sure = allSongs.map(s => ({ s, add: pend.get(s.id).filter(x => x.sure) })).filter(x => x.add.length);
    const sureN = sure.reduce((n, x) => n + x.add.length, 0);
    const allN = allSongs.reduce((n, s) => n + pend.get(s.id).length, 0);
    const withPend = allSongs.filter(s => pend.get(s.id).length).length;
    const untagged = allSongs.filter(s => !(s.tags || []).length).length;
    const summary = document.getElementById("tagsSummary");
    if (summary) summary.innerHTML = `
        <div class="small mb-2"><b>${withPend}</b> canzoni con proposte · <b>${untagged}</b> senza etichette · ${allSongs.length} in tutto.
            Le proposte <span class="tag-chip small suggested sure">sicure</span> vengono da sezione, titolo o autore; le <span class="tag-chip small suggested">probabili</span> dalle parole del testo.</div>
        <div class="d-flex flex-wrap gap-2">
            <button class="btn btn-success btn-sm fw-bold" onclick="window.acceptTagSuggestions(true)" ${sureN ? "" : "disabled"}><i class="bi bi-check2-all me-1"></i>Accetta le ${sureN} proposte sicure (${sure.length} canzoni)</button>
            <button class="btn btn-outline-light btn-sm" onclick="window.acceptTagSuggestions(false)" ${allN > sureN ? "" : "disabled"}>Accetta anche le probabili (${allN})</button>
        </div>`;
    document.querySelectorAll("#tagsFilterBtns button").forEach(b => b.classList.toggle("active", b.dataset.f === tagsFilter));
    const q = robustNormalize((document.getElementById("tagsSearch") || {}).value || "");
    const list = allSongs.filter(s => tagsFilter === "all" || (tagsFilter === "pending" ? pend.get(s.id).length : !(s.tags || []).length))
        .filter(s => !q || robustNormalize(`${s.title} ${s.author || ""} ${s.category || ""}`).includes(q))
        .sort((a, b) => a.title.localeCompare(b.title));
    const box = document.getElementById("tagsList");
    if (!list.length) { box.innerHTML = `<div class="text-center text-muted mt-4">${tagsFilter === "pending" ? "Nessuna proposta da controllare." : "Nessuna canzone."}</div>`; return; }
    box.innerHTML = list.slice(0, tagsLimit).map(s => {
        const p = pend.get(s.id);
        return `<div class="tags-card" data-id="${s.id}">
            <div class="d-flex justify-content-between align-items-start gap-2">
                <div style="min-width:0"><b>${escapeHtml(s.title)}</b> <small class="text-muted">${escapeHtml(s.author || "")}</small>
                    <span class="badge bg-light text-dark ms-1">${escapeHtml(s.category || "")}</span></div>
                <button class="btn btn-sm btn-outline-secondary py-0" data-act="edit" title="Tutte le etichette"><i class="bi bi-pencil"></i></button>
            </div>
            <div class="tags-row">${(s.tags || []).map(t => `<button type="button" class="tag-chip small on" data-remove="${t}" title="Togli">${escapeHtml(tagLabel(t))} <i class="bi bi-x"></i></button>`).join("") || `<span class="text-muted small">nessuna etichetta</span>`}</div>
            ${p.length ? `<div class="tags-row">${p.map(x => `<span class="tag-sugg"><button type="button" class="tag-chip small suggested ${x.sure ? "sure" : ""}" data-add="${x.tag}" title="${escapeHtml(x.why)}"><i class="bi bi-plus"></i> ${escapeHtml(tagLabel(x.tag))}</button><button type="button" class="tag-no" data-no="${x.tag}" title="Non è giusta: non proporla più"><i class="bi bi-x"></i></button></span>`).join("")}
                <button type="button" class="btn btn-sm btn-success py-0 ms-auto" data-act="accept">Accetta</button><button type="button" class="btn btn-sm btn-outline-secondary py-0" data-act="reject">Scarta</button></div>
                <div class="tags-reasons">${p.map(x => `${escapeHtml(tagLabel(x.tag))}: ${escapeHtml(x.why)}`).join(" · ")}</div>` : ""}
        </div>`;
    }).join("") + (list.length > tagsLimit ? `<button class="btn btn-outline-secondary w-100 my-2" data-act="more">Mostra altre ${Math.min(40, list.length - tagsLimit)}...</button>` : "");
}

document.addEventListener("click", (e) => {
    const fb = e.target.closest("#tagsFilterBtns [data-f]");
    if (fb) { tagsFilter = fb.dataset.f; tagsLimit = 40; return renderTagsView(); }
    if (!e.target.closest("#tagsList")) return;
    if (e.target.closest("[data-act='more']")) { tagsLimit += 40; return renderTagsView(); }
    const card = e.target.closest(".tags-card");
    const s = card && allSongs.find(x => x.id === card.dataset.id);
    if (!s) return;
    const el = e.target.closest("[data-add], [data-remove], [data-no], [data-act]");
    if (!el) return;
    const tags = new Set(s.tags || []), no = new Set(s.tagsNo || []);
    const p = pendingTagSuggestions(s);
    if (el.dataset.add) tags.add(el.dataset.add);
    else if (el.dataset.remove) { tags.delete(el.dataset.remove); no.add(el.dataset.remove); }
    else if (el.dataset.no) no.add(el.dataset.no);
    else if (el.dataset.act === "accept") p.forEach(x => tags.add(x.tag));
    else if (el.dataset.act === "reject") p.forEach(x => no.add(x.tag));
    else if (el.dataset.act === "edit") return window.openSongTagsSheet(s.id);
    saveSongTags(s, [...tags], { tagsNo: [...no] });
});

async function writeTagsInChunks(updates) {
    for (let i = 0; i < updates.length; i += 400) {
        const chunk = updates.slice(i, i + 400);
        const b = writeBatch(db);
        chunk.forEach(u => b.update(doc(db, "songs", u.id), { tags: u.tags }));
        await b.commit();
        chunk.forEach(u => { const s = allSongs.find(x => x.id === u.id); if (s) s.tags = u.tags; });
    }
}

window.acceptTagSuggestions = async (onlySure) => {
    const changes = allSongs.map(s => ({ s, add: pendingTagSuggestions(s).filter(x => !onlySure || x.sure).map(x => x.tag) })).filter(x => x.add.length);
    if (!changes.length) return;
    const n = changes.reduce((t, x) => t + x.add.length, 0);
    const ok = await appConfirm(onlySure
        ? `Aggiungo ${n} etichette a ${changes.length} canzoni. Sono quelle sicure: vengono dalla sezione, dal titolo o dall'autore (es. sezione «Bans» → Bans). Potrai sempre toglierle.`
        : `Aggiungo tutte le ${n} etichette proposte a ${changes.length} canzoni, anche quelle dedotte dalle parole del testo (meno sicure). Potrai sempre toglierle.`,
        { title: onlySure ? "Accetta proposte sicure" : "Accetta tutte le proposte", okText: "Accetta" });
    if (!ok) return;
    const before = changes.map(({ s }) => ({ id: s.id, tags: [...(s.tags || [])] }));
    document.getElementById("loadingOverlay").style.display = "flex";
    try {
        await writeTagsInChunks(changes.map(({ s, add }) => ({ id: s.id, tags: ALL_TAGS.filter(t => (s.tags || []).includes(t) || add.includes(t)) })));
        notify(`Etichette aggiunte a ${changes.length} canzoni`, "success", { duration: 8000, actions: [{ label: "Annulla", primary: false,
            onClick: () => writeTagsInChunks(before).then(() => { refreshTagsUi(); notify("Annullato", "info", { duration: 2000 }); }).catch(err => notify("Errore: " + err.message, "danger")) }] });
    } catch (err) {
        notify("Errore salvataggio etichette: " + err.message, "danger");
    } finally {
        document.getElementById("loadingOverlay").style.display = "none";
        refreshTagsUi();
    }
};

// --- CRONOLOGIA DELLE MODIFICHE -------------------------------------------------------------------------
// Prima di ogni modifica la versione precedente viene copiata in songs/{id}/history.
// Non blocca mai il salvataggio: se il database non lo permette avvisa l'admin una volta sola.
let historyWarned = false;
const HISTORY_RULES = `match /songs/{songId}/history/{versionId} {\n  allow read, create: if request.auth != null;\n}`;
function historySnapshot(s, reason) {
    return { title: s.title || "", author: s.author || "", category: s.category || "", lyrics: s.lyrics || "",
             year: s.year || "", description: s.description || "", savedTranspose: s.savedTranspose || 0,
             savedAt: Date.now(), by: (auth.currentUser && auth.currentUser.email) || (isAdmin ? "admin" : "ospite"), reason: reason || "" };
}
function historyError(err) {
    console.warn("Cronologia non salvata:", err);
    if (historyWarned || !isAdmin) return;
    historyWarned = true;
    if (err && /permission/i.test(`${err.code || ""} ${err.message || ""}`))
        notify("La modifica è salvata, ma la cronologia no: nelle regole di Firestore manca il permesso per songs/{id}/history.", "warning", { duration: 12000,
            actions: [{ label: "Copia la regola", onClick: () => copyText(HISTORY_RULES).then(() => notify("Regola copiata: incollala nelle regole di Firestore", "success")) }] });
}
function recordHistory(s, reason) {
    if (!s || !s.id) return;
    try { addDoc(collection(db, "songs", s.id, "history"), historySnapshot(s, reason)).catch(historyError); } catch (e) { historyError(e); }
}
function recordHistoryBatch(songs, reason) {
    if (!songs.length) return;
    try {
        const b = writeBatch(db);
        songs.forEach(s => b.set(doc(collection(db, "songs", s.id, "history")), historySnapshot(s, reason)));
        b.commit().catch(historyError);
    } catch (e) { historyError(e); }
}

// Differenze riga per riga (sottosequenza comune più lunga)
function diffLines(a, b) {
    const A = String(a || "").split("\n"), B = String(b || "").split("\n");
    if (A.length * B.length > 600000) return [...A.map(l => ["-", l]), ...B.map(l => ["+", l])];
    const n = A.length, m = B.length;
    const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
        if (A[i] === B[j]) { out.push([" ", A[i]]); i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", A[i++]]);
        else out.push(["+", B[j++]]);
    }
    while (i < n) out.push(["-", A[i++]]);
    while (j < m) out.push(["+", B[j++]]);
    return out;
}
function diffHtml(ops) {
    const keep = ops.map((o, k) => o[0] !== " " || ops.slice(Math.max(0, k - 1), k + 2).some(x => x[0] !== " "));
    let html = "", skipped = 0;
    ops.forEach((o, k) => {
        if (!keep[k]) { skipped++; return; }
        if (skipped) { html += `<div class="diff-skip">… ${skipped} righe uguali …</div>`; skipped = 0; }
        html += `<div class="diff-line ${o[0] === "-" ? "old" : o[0] === "+" ? "new" : ""}"><span>${o[0] === "-" ? "−" : o[0] === "+" ? "+" : " "}</span>${escapeHtml(o[1]) || "&nbsp;"}</div>`;
    });
    if (skipped) html += `<div class="diff-skip">… ${skipped} righe uguali …</div>`;
    return html;
}

window.openHistory = async () => {
    const s = allSongs.find(x => x.id === currentSongId);
    if (!s || !isAdmin) return;
    const sheet = openSheet({ title: `Cronologia · ${s.title}`, wide: true,
        html: `<div class="text-center text-muted py-4"><span class="spinner-border spinner-border-sm me-2"></span>Carico le versioni...</div>` });
    const versions = [];
    try {
        const snap = await getDocs(query(collection(db, "songs", s.id, "history"), orderBy("savedAt", "desc"), limit(30)));
        snap.forEach(d => versions.push({ id: d.id, ...d.data() }));
    } catch (err) {
        const perm = /permission/i.test(`${err.code || ""} ${err.message || ""}`);
        sheet.body.innerHTML = perm
            ? `<p>Il database non permette ancora di leggere la cronologia. Nella console di Firebase, in <b>Firestore → Regole</b>, aggiungi dentro <code>match /databases/{database}/documents</code>:</p><pre class="rules-snippet">${escapeHtml(HISTORY_RULES)}</pre><button class="app-btn app-btn-primary" data-act="copyrules">Copia la regola</button>`
            : `<p class="text-danger">Non riesco a leggere la cronologia: ${escapeHtml(err.message)}</p>`;
        sheet.body.addEventListener("click", (ev) => { if (ev.target.closest("[data-act='copyrules']")) copyText(HISTORY_RULES).then(() => notify("Regola copiata", "success")); });
        return;
    }
    if (!versions.length) {
        sheet.body.innerHTML = `<p class="mb-0">Nessuna versione precedente salvata. Da ora, ogni volta che qualcuno modifica questa canzone, la versione di prima resta qui e si può ripristinare.</p>`;
        return;
    }
    const REASONS = { testo: "testo", dati: "titolo/autore/sezione", unione: "unione", "proposta approvata": "proposta approvata", "correzione automatica": "correzione automatica", "prima del ripristino": "prima di un ripristino" };
    sheet.body.innerHTML = `<p class="small text-muted">Versioni precedenti, le più recenti prima. Tocca una versione per vedere cosa cambia rispetto a adesso:
        <span class="diff-line old d-inline-block px-1">com'era</span> <span class="diff-line new d-inline-block px-1">com'è adesso</span></p>` +
        versions.map((v, k) => {
            const ops = diffLines(v.lyrics, s.lyrics);
            const minus = ops.filter(o => o[0] === "-").length, plus = ops.filter(o => o[0] === "+").length;
            const meta = [["title", "titolo"], ["author", "autore"], ["category", "sezione"]].filter(([f]) => (v[f] || "") !== (s[f] || "")).map(([, l]) => l);
            const sum = (minus || plus ? `<span class="text-danger">−${minus}</span> <span class="text-success">+${plus}</span> righe` : "testo uguale") + (meta.length ? ` · ${meta.join(", ")}` : "");
            return `<div class="hist-item" data-k="${k}">
                <button type="button" class="hist-head" data-act="open"><div><b>${escapeHtml(fmtDate(v.savedAt))}</b> <small class="text-muted">${escapeHtml(v.by || "")}${v.reason ? " · " + escapeHtml(REASONS[v.reason] || v.reason) : ""}</small></div><small>${sum}</small></button>
                <div class="hist-body" hidden></div></div>`;
        }).join("");
    sheet.body.addEventListener("click", async (ev) => {
        const item = ev.target.closest(".hist-item");
        if (!item) return;
        const v = versions[+item.dataset.k];
        const act = ev.target.closest("[data-act]");
        if (act && act.dataset.act === "open") {
            const body = item.querySelector(".hist-body");
            if (body.hidden && !body.innerHTML) {
                const meta = [["title", "Titolo"], ["author", "Autore"], ["category", "Sezione"]].filter(([f]) => (v[f] || "") !== (s[f] || ""))
                    .map(([f, l]) => `<div class="small">${l}: <span class="diff-line old d-inline-block px-1">${escapeHtml(v[f] || "—")}</span> → <span class="diff-line new d-inline-block px-1">${escapeHtml(s[f] || "—")}</span></div>`).join("");
                const ops = diffLines(v.lyrics, s.lyrics);
                body.innerHTML = meta + (ops.some(o => o[0] !== " ") ? `<div class="diff-box">${diffHtml(ops)}</div>` : `<div class="small text-muted my-2">Il testo è uguale a quello di adesso.</div>`)
                    + `<button type="button" class="app-btn app-btn-primary mt-2" data-act="restore"><i class="bi bi-arrow-counterclockwise me-1"></i>Ripristina questa versione</button>`;
            }
            body.hidden = !body.hidden;
        }
        if (act && act.dataset.act === "restore") {
            if (await restoreVersion(s, v)) sheet.close();
        }
    });
};

async function restoreVersion(s, v) {
    if (hasUnsavedChanges && currentSongId === s.id) {
        const go = await appConfirm("Hai modifiche non salvate nell'editor: ripristinando una versione le perdi. Continuo?", { title: "Modifiche non salvate", danger: true, okText: "Continua" });
        if (!go) return false;
    }
    const ok = await appConfirm(`Ripristino la versione del ${fmtDate(v.savedAt)}? Quella di adesso resta nella cronologia, quindi puoi sempre tornare indietro.`,
        { title: "Ripristina versione", okText: "Ripristina", icon: "bi-arrow-counterclockwise" });
    if (!ok) return false;
    const lyrics = v.lyrics || "";
    const data = { lyrics, chords: extractChords(lyrics), title: v.title || s.title, author: v.author || "",
                   category: allSections.some(x => x.name === v.category) ? v.category : s.category, year: v.year || "", description: v.description || "" };
    recordHistory(s, "prima del ripristino");
    try {
        await updateDoc(doc(db, "songs", s.id), data);
    } catch (err) { notify("Ripristino non riuscito: " + err.message, "danger"); return false; }
    Object.assign(s, data);
    if (currentSongId === s.id) {
        document.getElementById("editorTitle").innerText = s.title;
        document.getElementById("editorAuthor").innerText = s.author || "";
        document.getElementById("editorMeta").innerText = [s.description, s.year ? `(${s.year})` : ""].filter(Boolean).join(" - ");
        document.getElementById("lyricsEditor").value = lyrics;
        hasUnsavedChanges = false;
        renderEditorTags(s);
        window.renderPreview();
    }
    notify("Versione ripristinata", "success");
    return true;
}

// --- USO OFFLINE ------------------------------------------------------------------------------------------
function updateOnlineUi() {
    const off = !navigator.onLine;
    const b = document.getElementById("offlineBadge");
    if (b) b.hidden = !off;
    document.body.classList.toggle("is-offline", off);
    const ready = document.getElementById("offlineReadyBadge");
    if (ready) ready.hidden = !lsGet('offlineReadyAt', 0);
}
window.addEventListener("offline", () => { updateOnlineUi(); notify("Sei offline: usi le canzoni salvate sul telefono.", "warning", { duration: 4000 }); });
window.addEventListener("online", () => { updateOnlineUi(); notify("Di nuovo online", "success", { duration: 2500 }); });
updateOnlineUi();

// Domanda al service worker (la parte dell'app che salva i file sul telefono)
async function swRequest(msg, timeout = 4000) {
    if (!("serviceWorker" in navigator)) return null;
    let reg = null;
    try { reg = await navigator.serviceWorker.getRegistration(); } catch (e) {}
    const target = navigator.serviceWorker.controller || (reg && reg.active);
    if (!target) return null;   // nessun service worker (anteprima, navigazione anonima...): niente attese
    return new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), timeout);
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); };
        try { target.postMessage(msg, [ch.port2]); } catch (e) { clearTimeout(t); resolve(null); }
    });
}

window.openOfflineSheet = async () => {
    const sheet = openSheet({ title: "Uso offline", html: `<div class="offline-sheet"><div class="text-center text-muted py-3"><span class="spinner-border spinner-border-sm"></span></div></div>` });
    const draw = (st, busy = false) => {
        const online = navigator.onLine, readyAt = lsGet('offlineReadyAt', 0);
        const libsOk = st && st.libs === st.libsTotal;
        const row = (ok, icon, title, text) => `<div class="offline-row ${ok === true ? "ok" : ok === false ? "ko" : ""}"><i class="bi ${icon}"></i><div><b>${title}</b><div class="small">${text}</div></div></div>`;
        sheet.body.querySelector(".offline-sheet").innerHTML =
            row(online, online ? "bi-wifi" : "bi-wifi-off", online ? "Sei online" : "Sei offline", online ? "Puoi scaricare tutto adesso." : "Stai usando quello che è salvato sul telefono.")
            + row(persistenceOn, "bi-music-note-list", `${allSongs.length} canzoni sul telefono`, persistenceOn
                ? "Si salvano da sole ogni volta che apri l'app con la rete (anche sezioni e scalette)."
                : "Questo browser non le salva (succede in navigazione anonima): senza rete non le vedresti.")
            + row(st ? libsOk : null, "bi-phone", "App e librerie", st ? (libsOk ? "Salvate: l'app si apre anche senza rete." : `Salvate ${st.libs} su ${st.libsTotal}: premi «Scarica tutto» con la rete.`)
                : "Non verificabile: apri l'app dal sito (non in anteprima) o aggiungila alla schermata Home.")
            + `<p class="small text-muted mt-3">${readyAt ? `Ultimo download completo: ${escapeHtml(fmtDate(readyAt))}.` : "Non hai ancora fatto il download completo."}
               Prima di un campo senza rete premilo una volta, con la rete: salva le canzoni aggiornate, l'app, le icone e le copertine.</p>
               <button type="button" class="app-btn app-btn-primary w-100" data-act="download" ${!online || busy ? "disabled" : ""}>
               ${busy ? '<span class="spinner-border spinner-border-sm me-2"></span>Scarico...' : '<i class="bi bi-cloud-arrow-down me-1"></i>Scarica tutto per l\'uso offline'}</button>`;
    };
    draw(await swRequest({ type: "status" }, 2500));
    sheet.body.addEventListener("click", async (ev) => {
        if (!ev.target.closest("[data-act='download']")) return;
        draw(null, true);
        const res = await downloadAllOffline();
        draw(await swRequest({ type: "status" }, 2500));
        if (res.ok) notify(`Pronto per l'uso offline: ${allSongs.length} canzoni${res.files ? ` e ${res.files} file dell'app` : ""}.`, "success");
        else notify(res.error || "Download non completo: riprova con una connessione migliore.", "warning");
    });
};

async function downloadAllOffline() {
    if (!navigator.onLine) return { ok: false, error: "Sei offline: serve la rete per scaricare." };
    try {
        // 1. canzoni, sezioni e scalette aggiornate (finiscono nella copia sul telefono)
        await Promise.all(["songs", "sections", "setlists"].map(n => getDocs(collection(db, n))));
    } catch (err) { return { ok: false, error: "Canzoni non scaricate: " + err.message }; }
    // 2. file dell'app, librerie, icone e copertine con un indirizzo web
    const hosts = /cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|www\.gstatic\.com|fonts\.(gstatic|googleapis)\.com/;
    const urls = new Set();
    try { performance.getEntriesByType("resource").forEach(e => { if (hosts.test(e.name)) urls.add(e.name); }); } catch (e) {}
    allSections.forEach(s => { if (/^https?:/.test(s.coverUrl || "")) urls.add(s.coverUrl); });
    const res = await swRequest({ type: "precache", urls: [...urls] }, 60000);
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    lsSet('offlineReadyAt', Date.now());
    updateOnlineUi();
    return { ok: true, files: res ? res.ok : 0 };
}

// =====================================================================================================
// PREFERITI (filtro e pulsante) E SEGNALAZIONI DI ERRORI SULLE CANZONI
// =====================================================================================================

// --- PREFERITI: ognuno ha i suoi, salvati su questo telefono -----------------------------------------
let favFilter = false;
const favoriteSongs = () => allSongs.filter(s => favorites.includes(s.id));
const filtersActive = () => favFilter || activeTags.size > 0;
const matchFilters = (s) => (!favFilter || favorites.includes(s.id)) && matchTags(s);
function filtersSummary(n) {
    if (favFilter && !favorites.length) return `Non hai ancora preferiti: apri una canzone e tocca la <i class="bi bi-star"></i> accanto al titolo.`;
    const parts = [];
    if (favFilter) parts.push(`tra i tuoi <b>preferiti</b>`);
    if (activeTags.size) parts.push(`con: ${[...activeTags].map(t => `<b>${escapeHtml(tagLabel(t))}</b>`).join(", ")}`);
    return `${n} canzoni ${parts.join(" ")}`;
}
function updateFavUi() {
    updateFavBadge();
    const view = document.querySelector(".view-screen.active");
    if (view && view.id === "view-dashboard") renderSearchFilters();
}
window.openFavorites = () => {
    const go = () => {
        hasUnsavedChanges = false;
        favFilter = true; activeTags.clear(); filtersOpen = false;
        window.renderDashboard();
    };
    const editor = document.getElementById("view-editor");
    if (hasUnsavedChanges && editor && editor.classList.contains("active")) confirmLeaveEditor().then(ok => { if (ok) go(); });
    else go();
};
// la stella nell'editor aggiorna anche il conteggio e il filtro
const toggleFavoriteBase = window.toggleFavorite;
window.toggleFavorite = () => { toggleFavoriteBase(); updateFavUi(); };

// --- SEGNALA UN ERRORE ------------------------------------------------------------------------------
// Chiunque può segnalare cosa non va in una canzone; i capi vedono le segnalazioni in "Segnalazioni"
// e, aprendo la canzone, anche sopra il testo.
const REPORT_TYPES = [
    ["accordi", "Accordi sbagliati", "bi-music-note"],
    ["posizione", "Accordi nel punto sbagliato del testo", "bi-arrow-left-right"],
    ["accordi-mancanti", "Mancano gli accordi", "bi-music-note-list"],
    ["testo", "Testo sbagliato o incompleto", "bi-fonts"],
    ["tonalita", "Tonalità sbagliata o scomoda", "bi-sliders"],
    ["dati", "Titolo, autore o sezione sbagliati", "bi-card-heading"],
    ["doppia", "Canzone doppia", "bi-files"],
    ["altro", "Altro", "bi-three-dots"],
];
const REPORT_LABEL = Object.fromEntries(REPORT_TYPES.map(([k, l]) => [k, l]));
const REPORTS_RULES = `match /reports/{reportId} {\n  allow create: if request.resource.data.note is string\n                && request.resource.data.note.size() <= 1000;\n  allow read, delete: if isAdmin();\n}`;
let allReports = [], reportsBlocked = false;
const reportsFor = (id) => allReports.filter(r => r.songId === id);
const isPermissionError = (err) => /permission/i.test(`${(err && err.code) || ""} ${(err && err.message) || ""}`);

// --- SEGNALAZIONI VISTE DA TUTTI (pallino rosso e avviso nella canzone) -----------------------------------
// Le segnalazioni vere le leggono solo i capi (regole di Firestore). Per far sapere a tutti quali canzoni sono
// segnalate e perché, c'è un riassunto in stats/_segnalazioni (stats si legge e si scrive da tutti):
// { songs: { idCanzone: { chiave: { type, note, at } } } }. Chi segnala aggiunge la sua riga, il capo la toglie
// quando la segna risolta; ogni volta che un capo carica le segnalazioni il riassunto si rimette in pari.
const flagsRef = () => doc(db, "stats", "_segnalazioni");
let reportFlags = {}, reportsLoadedAt = 0;
const flagList = (id) => Object.entries(reportFlags[id] || {}).map(([key, f]) => ({ key, ...f })).sort((a, b) => (b.at || 0) - (a.at || 0));
// segnalazioni aperte di una canzone: per i capi quelle vere, per gli altri il riassunto
const openReportsOf = (id) => isAdmin && reportsLoadedAt && !reportsBlocked ? reportsFor(id) : flagList(id);
function songStatus(s) {
    if (openReportsOf(s.id).length) return "red";
    if (!(s.lyrics && s.lyrics.includes("["))) return "yellow";
    return "green";
}
function songDot(s) {
    if (!isAdmin) return "";   // i pallini li vedono solo i capi (gli altri vedono l'avviso dentro la canzone)
    const st = songStatus(s), n = st === "red" ? openReportsOf(s.id).length : 0;
    const title = st === "red" ? (n === 1 ? "1 segnalazione" : `${n} segnalazioni`) : st === "yellow" ? "Senza accordi" : "Nessuna segnalazione";
    return `<span class="status-dot status-${st}" title="${title}"></span>`;
}
let flagsWatch = null;
function watchReportFlags() {
    if (flagsWatch) return;
    flagsWatch = onSnapshot(flagsRef(), (snap) => {
        const d = snap.exists() ? snap.data() : null;
        reportFlags = (d && d.songs) || {};
        refreshFlagViews();
    }, (err) => { console.warn("Riassunto segnalazioni non letto:", err); flagsWatch = null; });
}
function refreshFlagViews() {
    const active = (id) => { const v = document.getElementById(id); return v && v.classList.contains("active"); };
    if (active("view-list") && currentCategory) {
        const shown = currentRenderLimit, y = window.scrollY;
        window.filterSectionList();
        while (currentRenderLimit < shown && currentRenderLimit < currentRenderList.length) window.loadMoreSongs();
        window.scrollTo(0, y);
    }
    if (active("view-editor") && currentSongId) renderEditorReports(allSongs.find(x => x.id === currentSongId));
    if (active("view-dashboard") && isAdmin && typeof window.renderDashboard === "function") window.renderDashboard();
}
// (solo capi) rimette il riassunto uguale alle segnalazioni vere
async function syncReportFlags() {
    if (!isAdmin || reportsBlocked || !reportsLoadedAt) return;
    const want = {};
    allReports.forEach(r => { if (r.songId) (want[r.songId] ||= {})[r.flag || r.id] = { type: r.type || "", note: String(r.note || "").slice(0, 300), at: r.at || 0 }; });
    const patch = {}; let n = 0;
    const put = (id, key, v) => { (patch[id] ||= {})[key] = v; n++; };
    Object.entries(want).forEach(([id, m]) => Object.entries(m).forEach(([k, v]) => { if (!(reportFlags[id] && reportFlags[id][k])) put(id, k, v); }));
    // tolgo quelle risolte (non quelle arrivate dopo che ho caricato le segnalazioni)
    Object.entries(reportFlags).forEach(([id, m]) => Object.entries(m || {}).forEach(([k, f]) => {
        if (!(want[id] && want[id][k]) && (f && f.at || 0) < reportsLoadedAt - 10 * 60000) put(id, k, deleteField());
    }));
    if (!n) return;
    try { await setDoc(flagsRef(), { songs: patch }, { merge: true }); } catch (e) { console.warn("Riassunto segnalazioni non aggiornato:", e); }
}

// Canzone e tonalità che la persona sta guardando adesso (editor o modalità esibizione)
function reportContext(songId) {
    if (perform && (!songId || songId === perform.list[perform.index].id)) {
        const it = perform.list[perform.index];
        return { songId: it.id, trans: it.trans || 0, capo: capoFor(it.id, it.trans || 0) };
    }
    const id = songId || currentSongId;
    return { songId: id, trans: id === currentSongId ? currentTranspose : 0, capo: id === currentSongId ? capoFor(id, currentTranspose) : 0 };
}

window.openReportSheet = (prefill = {}) => {
    const ctxR = reportContext(prefill.songId);
    const s = allSongs.find(x => x.id === ctxR.songId);
    if (!s) return;
    let type = prefill.type || "";
    const sheet = openSheet({ title: "Segnala un errore", html: `
        <p class="small mb-2">Cosa non va in <b>${escapeHtml(s.title)}</b>${s.author ? ` <span class="text-muted">(${escapeHtml(s.author)})</span>` : ""}? La segnalazione arriva ai capi, che la sistemano.</p>
        <div class="report-types">${REPORT_TYPES.map(([k, l, ic]) => `<button type="button" class="report-type ${k === type ? "on" : ""}" data-type="${k}"><i class="bi ${ic}"></i>${escapeHtml(l)}</button>`).join("")}</div>
        <label class="small text-muted mt-3 mb-1 d-block">Dove e cosa? (facoltativo, ma aiuta molto)</label>
        <textarea class="report-note" maxlength="1000" rows="3" placeholder="Es. nel ritornello il secondo accordo è Rem, non Re"></textarea>
        <input class="report-name mt-2" maxlength="60" placeholder="Il tuo nome (facoltativo)">
        ${ctxR.trans || ctxR.capo ? `<div class="small text-muted mt-2"><i class="bi bi-info-circle"></i> Insieme alla segnalazione invio anche come la stai vedendo${ctxR.trans ? ` (tono ${signed(ctxR.trans)})` : ""}${ctxR.capo ? ` (capotasto ${ctxR.capo})` : ""}, così i capi capiscono di quali accordi parli.</div>` : ""}
        <button type="button" class="app-btn app-btn-primary w-100 mt-3" data-act="send" ${type ? "" : "disabled"}><i class="bi bi-send me-1"></i>Invia segnalazione</button>` });
    const note = sheet.body.querySelector(".report-note"), name = sheet.body.querySelector(".report-name"), send = sheet.body.querySelector("[data-act=send]");
    note.value = prefill.note || "";
    name.value = lsGet('reportName', "");
    sheet.body.addEventListener("click", async (ev) => {
        const t = ev.target.closest("[data-type]");
        if (t) {
            type = t.dataset.type;
            sheet.body.querySelectorAll(".report-type").forEach(b => b.classList.toggle("on", b === t));
            send.disabled = false;
            return;
        }
        if (!ev.target.closest("[data-act=send]") || !type || send.disabled) return;
        const data = { songId: s.id, title: s.title || "", author: s.author || "", category: s.category || "", type,
                       note: note.value.trim().slice(0, 1000), name: name.value.trim().slice(0, 60),
                       trans: ctxR.trans || 0, capo: ctxR.capo || 0, at: Date.now(), device: deviceId };
        data.flag = "r" + data.at + Math.floor(Math.random() * 10000);   // la sua riga nel riassunto per tutti
        lsSet('reportName', data.name);
        const sending = addDoc(collection(db, "reports"), data);
        setDoc(flagsRef(), { songs: { [s.id]: { [data.flag]: { type, note: data.note.slice(0, 300), at: data.at } } } }, { merge: true })
            .catch(e => console.warn("Riassunto segnalazioni non aggiornato:", e));
        notifySuperadmin({ tipo: "segnalazione", canzone: data.title, autoreCanzone: data.author, categoria: data.category, da: data.name || "anonimo",
            dettagli: [REPORT_LABEL[type] || type, data.note, data.trans ? `la vedeva con il tono ${signed(data.trans)}` : "", data.capo ? `capotasto ${data.capo}` : ""].filter(Boolean).join(" · "),
            link: appLink("canzone=" + encodeURIComponent(s.id)) });
        if (!navigator.onLine) {   // senza rete resta sul telefono e parte da sola appena torna la connessione
            sheet.close();
            notify("Segnalazione salvata: parte da sola appena torni online.", "info");
            sending.catch(reportSendError);
            return;
        }
        send.disabled = true;
        send.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Invio...';
        try {
            const ref = await sending;
            sheet.close();
            notify("Grazie! Segnalazione inviata ai capi.", "success");
            if (isAdmin) { allReports.unshift({ id: ref.id, ...data }); refreshReportsUi(); }
        } catch (err) {
            send.disabled = false;
            send.innerHTML = '<i class="bi bi-send me-1"></i>Invia segnalazione';
            reportSendError(err);
        }
    });
};
function reportSendError(err) {
    console.warn("Segnalazione non inviata:", err);
    if (isPermissionError(err)) {
        notify(isAdmin ? "Segnalazione non inviata: nelle regole di Firestore manca il permesso per «reports»." : "Segnalazione non inviata: il canzoniere non accetta ancora segnalazioni. Avvisa un capo.", "warning",
            isAdmin ? { duration: 12000, actions: [{ label: "Copia la regola", onClick: () => copyText(REPORTS_RULES).then(() => notify("Regola copiata: incollala nelle regole di Firestore", "success")) }] } : {});
    } else notify("Segnalazione non inviata: " + ((err && err.message) || "errore"), "danger");
}

// --- SEGNALAZIONI (capi) ------------------------------------------------------------------------------
async function loadReports() {
    if (!isAdmin) return;
    try {
        const t0 = Date.now();
        const snap = await getDocs(collection(db, "reports"));
        allReports = [];
        snap.forEach(d => allReports.push({ id: d.id, ...d.data() }));
        allReports.sort((a, b) => (b.at || 0) - (a.at || 0));
        reportsBlocked = false;
        reportsLoadedAt = t0;
        setTimeout(syncReportFlags, 1500);   // pallini e avvisi per tutti
    } catch (err) {
        allReports = [];
        reportsBlocked = isPermissionError(err);
        if (!reportsBlocked) console.warn("Segnalazioni non caricate:", err);
    }
    refreshReportsUi();
}
window.loadReports = loadReports;

function refreshReportsUi() {
    const b = document.getElementById("reportsBadge");
    if (b) { b.textContent = allReports.length; b.style.display = allReports.length ? "inline-block" : "none"; }
    const view = document.querySelector(".view-screen.active");
    if (view && view.id === "view-reports") renderReportsView();
    if (view && view.id === "view-editor") renderEditorReports(allSongs.find(x => x.id === currentSongId));
    if (view && (view.id === "view-list" || view.id === "view-dashboard")) refreshFlagViews();   // pallini
}

function reportMeta(r) {
    return [r.name ? `da ${escapeHtml(r.name)}` : "anonima", escapeHtml(fmtDate(r.at)),
            r.trans ? `vista con tono ${signed(r.trans)}` : "", r.capo ? `capotasto ${r.capo}` : ""].filter(Boolean).join(" · ");
}

window.openReportsView = () => {
    if (!isAdmin) return;
    switchView("view-reports");
    renderReportsView();
    loadReports();
};

function renderReportsView() {
    const box = document.getElementById("reportsList");
    if (!box) return;
    if (reportsBlocked) {
        box.innerHTML = `<div class="tags-summary"><p class="mb-2">Il database non permette ancora le segnalazioni. Nella console di Firebase, in <b>Firestore → Regole</b>, aggiungi dentro <code>match /databases/{database}/documents</code>:</p>
            <pre class="rules-snippet">${escapeHtml(REPORTS_RULES)}</pre><button class="app-btn app-btn-primary" data-act="copyrules">Copia la regola</button></div>`;
        return;
    }
    if (!allReports.length) { box.innerHTML = `<div class="text-center text-muted mt-5"><i class="bi bi-emoji-smile fs-3 d-block mb-2"></i>Nessuna segnalazione da controllare.</div>`; return; }
    box.innerHTML = `<div class="small text-muted mb-1">${allReports.length} segnalazioni, le più recenti prima. Quando hai sistemato la canzone premi «Risolta».</div>` +
        allReports.map(r => {
            const s = allSongs.find(x => x.id === r.songId);
            return `<div class="report-card" data-id="${escapeHtml(r.id)}">
                <div class="d-flex justify-content-between align-items-start gap-2">
                    <div style="min-width:0"><b>${escapeHtml(s ? s.title : r.title)}</b> <small class="text-muted">${escapeHtml(s ? s.author || "" : r.author || "")}</small>${s ? "" : ` <span class="badge bg-secondary">canzone eliminata</span>`}</div>
                    <span class="report-badge">${escapeHtml(REPORT_LABEL[r.type] || r.type || "Errore")}</span>
                </div>
                ${r.note ? `<div class="report-note-text">${escapeHtml(r.note)}</div>` : ""}
                <div class="report-meta">${reportMeta(r)}</div>
                <div class="d-flex gap-2 mt-2">
                    ${s ? `<button class="btn btn-sm btn-outline-light" data-act="open"><i class="bi bi-pencil me-1"></i>Apri la canzone</button>` : ""}
                    <button class="btn btn-sm btn-success ms-auto" data-act="done"><i class="bi bi-check2 me-1"></i>Risolta</button>
                </div>
            </div>`;
        }).join("");
}

// Banner nell'editor (solo capi): le segnalazioni di questa canzone, mentre la sistemi
function renderEditorReports(s) {
    const box = document.getElementById("editorReports");
    if (!box) return;
    if (!isAdmin) {   // chi non è capo: avviso che la canzone è stata segnalata e perché
        const fl = s ? flagList(s.id) : [];
        box.innerHTML = fl.length ? `<div class="song-warning"><i class="bi bi-exclamation-triangle-fill"></i><div>
            <b>Attenzione: questa canzone ha ricevuto ${fl.length === 1 ? "una segnalazione" : `${fl.length} segnalazioni`}</b>
            ${fl.map(r => `<div class="song-warning-item">per <b>${escapeHtml(REPORT_LABEL[r.type] || r.type || "un errore")}</b>${r.note ? `: «${escapeHtml(r.note)}»` : ""}</div>`).join("")}
            <div class="small opacity-75 mt-1">I capi la stanno controllando: intanto potrebbe avere degli errori.</div></div></div>` : "";
        return;
    }
    const list = isAdmin && s ? reportsFor(s.id) : [];
    if (!list.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="editor-reports"><div class="d-flex align-items-center gap-2 mb-1"><i class="bi bi-flag-fill"></i><b>${list.length === 1 ? "1 segnalazione" : `${list.length} segnalazioni`}</b>
            ${list.length > 1 ? `<button class="btn btn-sm btn-outline-success py-0 ms-auto" data-report-done="all">Tutte risolte</button>` : ""}</div>
        ${list.map(r => `<div class="editor-report"><div><b>${escapeHtml(REPORT_LABEL[r.type] || r.type)}</b>${r.note ? ` — ${escapeHtml(r.note)}` : ""}<div class="report-meta">${reportMeta(r)}</div></div>
            <button class="btn btn-sm btn-success py-0" data-report-done="${escapeHtml(r.id)}" title="Risolta"><i class="bi bi-check2"></i></button></div>`).join("")}</div>`;
}

async function resolveReports(ids) {
    const gone = allReports.filter(r => ids.includes(r.id));
    if (!gone.length) return;
    allReports = allReports.filter(r => !ids.includes(r.id));
    refreshReportsUi();
    try {
        await Promise.all(gone.map(r => deleteDoc(doc(db, "reports", r.id))));
        // via dal riassunto per tutti (pallino rosso e avviso nella canzone)
        const off = {};
        gone.forEach(r => { if (r.songId) (off[r.songId] ||= {})[r.flag || r.id] = deleteField(); });
        if (Object.keys(off).length) setDoc(flagsRef(), { songs: off }, { merge: true }).catch(e => console.warn("Riassunto segnalazioni non aggiornato:", e));
        notify(gone.length === 1 ? "Segnalazione risolta" : `${gone.length} segnalazioni risolte`, "success", { duration: 5000, actions: [{ label: "Annulla", primary: false, onClick: async () => {
            try {
                for (const r of gone) { const { id, ...data } = r; const ref = await addDoc(collection(db, "reports"), data); allReports.push({ id: ref.id, ...data }); }
                allReports.sort((a, b) => (b.at || 0) - (a.at || 0));
                refreshReportsUi();
                syncReportFlags();
            } catch (err) { notify("Non riesco ad annullare: " + err.message, "danger"); }
        } }] });
    } catch (err) {
        allReports = allReports.concat(gone).sort((a, b) => (b.at || 0) - (a.at || 0));
        refreshReportsUi();
        notify("Non riesco a segnarla come risolta: " + err.message, "danger");
    }
}

document.addEventListener("click", (e) => {
    const done = e.target.closest("#editorReports [data-report-done]");
    if (done) {
        const id = done.dataset.reportDone;
        return resolveReports(id === "all" ? reportsFor(currentSongId).map(r => r.id) : [id]);
    }
    if (!e.target.closest("#reportsList")) return;
    if (e.target.closest("[data-act='copyrules']")) return copyText(REPORTS_RULES).then(() => notify("Regola copiata", "success"));
    const card = e.target.closest(".report-card"), act = e.target.closest("[data-act]");
    if (!card || !act) return;
    const r = allReports.find(x => x.id === card.dataset.id);
    if (!r) return;
    if (act.dataset.act === "open") window.openEditor(r.songId);
    if (act.dataset.act === "done") resolveReports([r.id]);
});

// Dopo aver salvato una canzone segnalata: chiede se il problema è risolto
const saveSongBase = window.saveSong;
window.saveSong = async () => {
    await saveSongBase();
    const list = isAdmin && !hasUnsavedChanges ? reportsFor(currentSongId) : [];
    if (list.length) notify(list.length === 1 ? `Hai sistemato la segnalazione («${REPORT_LABEL[list[0].type] || list[0].type}»)?` : `Hai sistemato le ${list.length} segnalazioni di questa canzone?`, "info",
        { duration: 10000, actions: [{ label: list.length === 1 ? "Sì, risolta" : "Sì, tutte risolte", onClick: () => resolveReports(list.map(r => r.id)) }] });
};

// =====================================================================================================
// REGISTRO DELLE MODIFICHE E ANNULLA (entro 10 minuti)
// =====================================================================================================
const UNDO_MS = 10 * 60 * 1000;
const LOG_RULES = `match /changelog/{entryId} {\n  allow create: if true;\n  allow read, update, delete: if isAdmin();\n}`;
// Il registro è solo per i capi: mostra le modifiche di tutti (da qualsiasi telefono), aggiornato in diretta
let serverLog = [], logBlocked = false, logFilter = "all", logTimer = null, logWarned = false, logUnsub = null;
const whoAmI = () => (auth.currentUser && auth.currentUser.email) || (isAdmin ? "capo" : "ospite");
const shortWho = (by) => !by ? "?" : by === "ospite" ? "ospite" : String(by).split("@")[0];
const titleOf = (it) => it.title || "";

try { localStorage.removeItem('myChanges'); } catch (e) {}   // prima il registro si teneva anche sul telefono

// --- Cosa è cambiato, in parole ---
function describeItem(it) {
    const t = titleOf(it), q = t ? ` «${t}»` : "";
    const keys = Object.keys(it.after || {}).concat(it.missing || []);
    if (it.col === "songs") {
        if (it.op === "create") return `Canzone aggiunta:${q}`;
        if (it.op === "delete") return `Canzone eliminata:${q}`;
        if (keys.includes("lyrics")) return `Testo modificato:${q}`;
        if (keys.includes("category") && it.after && it.before) return `Canzone spostata in «${it.after.category}»:${q}`;
        if (keys.some(k => ["title", "author", "year", "description"].includes(k))) return `Dati modificati:${q}`;
        if (keys.includes("tags") || keys.includes("tagsNo")) return `Etichette:${q}`;
        if (keys.includes("chordOk")) return `Accordo segnato come giusto:${q}`;
        if (keys.includes("savedTranspose")) return `Tonalità salvata:${q}`;
        if (keys.includes("needsSuperAdminReview")) return `Canzone confermata:${q}`;
        return `Canzone modificata:${q}`;
    }
    if (it.col === "sections") {
        if (it.op === "create") return `Sezione creata:${q}`;
        if (it.op === "delete") return `Sezione eliminata:${q}`;
        if (keys.includes("name")) return `Sezione rinominata: «${(it.before || {}).name || "?"}» → «${(it.after || {}).name || "?"}»`;
        if (keys.includes("coverUrl")) return `Copertina cambiata:${q}`;
        if (keys.includes("order")) return `Ordine delle sezioni`;
        return `Sezione modificata:${q}`;
    }
    if (it.col === "setlists") {
        if (it.op === "create") return `Scaletta creata:${q}`;
        if (it.op === "delete") return `Scaletta eliminata:${q}`;
        if (keys.includes("name")) return `Scaletta rinominata:${q}`;
        if (keys.includes("songs")) {
            const a = ((it.before || {}).songs || []).length, b = ((it.after || {}).songs || []).length;
            return `${b > a ? "Canzone aggiunta alla scaletta" : b < a ? "Canzone tolta dalla scaletta" : "Ordine o tonalità della scaletta"}:${q}`;
        }
        return `Scaletta modificata:${q}`;
    }
    if (it.col === "proposals") return it.op === "delete" ? `Proposta tolta (approvata o rifiutata):${q}` : `Proposta:${q}`;
    return `Modifica in ${it.col}`;
}
function describeItems(items) {
    if (items.length === 1) return describeItem(items[0]);
    // più scritture sullo stesso documento (es. scaletta creata e subito la canzone aggiunta)
    if (items.every(i => i.col === items[0].col && i.id === items[0].id)) {
        return describeItem(items.find(i => i.op === "create") || items.find(i => i.op === "delete") || items[items.length - 1]);
    }
    const sections = items.filter(i => i.col === "sections"), songs = items.filter(i => i.col === "songs");
    const sec = sections.find(i => i.op === "delete" || (i.after && "name" in i.after));
    if (sec) return `${describeItem(sec)} (con ${songs.length} canzoni)`;
    if (sections.length === items.length && sections.every(i => i.after && "order" in i.after)) return "Ordine delle sezioni";
    const same = items.every(i => i.col === items[0].col && describeItem(i).split(":")[0] === describeItem(items[0]).split(":")[0]);
    if (same && items[0].col === "songs") {
        const what = describeItem(items[0]).split(":")[0];
        return { "Canzone aggiunta": `Aggiunte ${items.length} canzoni`, "Canzone eliminata": `Eliminate ${items.length} canzoni`,
                 "Testo modificato": `Testo corretto in ${items.length} canzoni`, "Etichette": `Etichette in ${items.length} canzoni` }[what] || `${what} (${items.length} canzoni)`;
    }
    return `${describeItem(items[0])} e altre ${items.length - 1} modifiche`;
}

// --- Scrive la voce nel registro (sul database e sul telefono) ---
function logChanges(group, ops) {
    const items = [];
    ops.forEach(o => {
        if (o.col === "setlists" && o.op === "update" && Object.keys(o.data || {}).every(k => k === "live" || k.startsWith("liveSeen"))) return;   // diretta: non è una modifica
        if (o.col === "proposals" && o.op === "create") return;                                                     // proposte degli ospiti: hanno la loro pagina
        const op = o.op === "set" ? (o.before ? "replace" : "create") : o.op;
        const after = o.data ? resolvedData(o.col, o.id, o.data) : null;
        const it = { op, col: o.col, id: o.id, title: String((o.before && (o.before.title || o.before.name)) || (after && (after.title || after.name)) || "") };
        if (op === "update") {
            it.before = {}; it.after = {}; it.missing = [];
            Object.keys(after).forEach(k => {
                const was = o.before ? o.before[k] : undefined;
                if (sameValue(was, after[k])) return;
                if (was === undefined) it.missing.push(k); else it.before[k] = was;
                it.after[k] = after[k];
            });
            if (!Object.keys(it.after).length) return;    // niente di cambiato
            if (!o.before) it.noUndo = true;
        } else if (op === "create") {
            it.after = { title: it.title };
        } else {
            it.before = o.before;
            if (!o.before) it.noUndo = true;
        }
        items.push(it);
    });
    if (!items.length) return;
    // voci divise in parti se sono tante (es. correzione automatica su 300 canzoni)
    const parts = [];
    let cur = [], size = 0;
    items.forEach(it => {
        let s = JSON.stringify(it).length;
        if (s > 700000) { delete it.after; s = JSON.stringify(it).length; }
        if (s > 700000) { delete it.before; it.noUndo = true; s = JSON.stringify(it).length; }
        if (cur.length && (cur.length >= 100 || size + s > 700000)) { parts.push(cur); cur = []; size = 0; }
        cur.push(it); size += s;
    });
    if (cur.length) parts.push(cur);
    const at = Date.now(), by = whoAmI(), label = describeItems(items);
    parts.forEach((partItems, i) => {
        const entry = { at, by, device: deviceId, group, label, part: i, parts: parts.length, items: partItems };
        fsAddDoc(collection(db, "changelog"), entry).then(ref => {
            if (isAdmin && !serverLog.some(e => e.id === ref.id)) { serverLog.unshift({ id: ref.id, ...entry }); if (activeViewId() === "view-log") renderLog(); }
        }).catch(err => {
            console.warn("Registro non salvato:", err);
            if (isAdmin && !logWarned && isPermissionError(err)) {
                logWarned = true;
                notify("La modifica è salvata, ma il registro delle modifiche no: nelle regole di Firestore manca «changelog».", "warning",
                    { duration: 12000, actions: [{ label: "Copia la regola", onClick: () => copyText(LOG_RULES).then(() => notify("Regola copiata", "success")) }] });
            }
        });
    });
}
const activeViewId = () => { const v = document.querySelector(".view-screen.active"); return v ? v.id : ""; };

// --- Gruppi (un'azione = una o più scritture) ---
function logGroups(entries) {
    const map = new Map();
    entries.forEach(e => {
        const g = map.get(e.group) || { group: e.group, entries: [], at: 0, first: Infinity, by: e.by };
        g.entries.push(e); g.at = Math.max(g.at, e.at); g.first = Math.min(g.first, e.at);
        map.set(e.group, g);
    });
    return [...map.values()].map(g => {
        g.entries.sort((a, b) => a.at - b.at || (a.part || 0) - (b.part || 0));
        g.items = g.entries.flatMap(e => e.items || []);
        const labels = [...new Set(g.entries.map(e => e.label))];
        g.label = g.items.length ? describeItems(g.items) : labels[0] + (labels.length > 1 ? ` e altre ${labels.length - 1} modifiche` : "");
        g.labels = labels;
        g.undone = g.entries.some(e => e.undoneAt);
        g.undoneBy = (g.entries.find(e => e.undoneAt) || {}).undoneBy;
        g.undoneAt = (g.entries.find(e => e.undoneAt) || {}).undoneAt;
        g.canUndo = !g.undone && Date.now() - g.at < UNDO_MS && g.items.length > 0 && !g.items.some(i => i.noUndo) && !g.entries.some(e => e.tooBig);
        g.cols = [...new Set(g.items.map(i => i.col))];
        return g;
    }).sort((a, b) => b.at - a.at);
}

// --- Annulla: rimette com'era prima ---
async function undoGroup(g) {
    if (!g.canUndo) return notify("Questa modifica non si può più annullare (sono passati più di 10 minuti).", "info");
    const items = g.items;
    // nel frattempo qualcuno ha cambiato di nuovo le stesse cose?
    const changedAgain = items.filter(it => {
        const now = knownData(it.col, it.id);
        if (it.op === "update") return !now || Object.keys(it.after || {}).some(k => !sameValue(now[k], it.after[k]));
        if (it.op === "create") return !now;
        return !!now;
    });
    const msg = changedAgain.length
        ? `Dopo questa modifica ${changedAgain.length === 1 ? `«${titleOf(changedAgain[0]) || "un elemento"}» è stato cambiato di nuovo` : `${changedAgain.length} elementi sono stati cambiati di nuovo`}: annullando tornano comunque com'erano prima. Continuo?`
        : `Annullo «${g.label}»? Tutto torna com'era prima di questa modifica.`;
    const ok = await appConfirm(msg, { title: "Annulla modifica", okText: "Annulla la modifica", cancelText: "Lascia così", danger: changedAgain.length > 0, icon: "bi-arrow-counterclockwise" });
    if (!ok) return;
    const rev = items.slice().reverse().filter(it => !(it.op === "update" && !knownData(it.col, it.id)));   // documento sparito: niente da rimettere
    try {
        for (let i = 0; i < rev.length; i += 400) {
            const b = fsWriteBatch(db);
            rev.slice(i, i + 400).forEach(it => {
                const ref = doc(db, it.col, it.id);
                if (it.op === "update") {
                    const data = deepCopy(it.before || {});
                    (it.missing || []).forEach(k => { data[k] = deleteField(); });
                    b.update(ref, data);
                } else if (it.op === "create") b.delete(ref);
                else b.set(ref, deepCopy(it.before));
            });
            await b.commit();
        }
    } catch (err) {
        return notify("Non sono riuscito ad annullare: " + err.message, "danger");
    }
    rev.forEach(applyUndoLocally);
    const mark = { undoneAt: Date.now(), undoneBy: whoAmI() };
    g.entries.forEach(e => {
        Object.assign(e, mark);
        if (e.id) fsUpdateDoc(doc(db, "changelog", e.id), mark).catch(err => console.warn("Registro:", err));
    });
    serverLog.forEach(e => { if (e.group === g.group) Object.assign(e, mark); });
    afterUndoRefresh(rev);
    notify(`Annullato: ${g.label}`, "success");
}

function applyUndoLocally(it) {
    const key = `${it.col}/${it.id}`, list = localList(it.col);
    const idx = list ? list.findIndex(x => x.id === it.id) : -1;
    if (it.op === "update") {
        const next = { ...(shadow.get(key) || {}), ...deepCopy(it.before || {}) };
        (it.missing || []).forEach(k => delete next[k]);
        shadow.set(key, next);
        if (idx >= 0) { Object.assign(list[idx], deepCopy(it.before || {})); (it.missing || []).forEach(k => delete list[idx][k]); }
    } else if (it.op === "create") {
        shadow.delete(key);
        if (idx >= 0) list.splice(idx, 1);
    } else {
        shadow.set(key, deepCopy(it.before));
        const obj = { id: it.id, ...deepCopy(it.before) };
        if (it.col === "songs") obj.title = String(obj.title ?? "");
        if (it.col === "sections" || it.col === "setlists") obj.name = String(obj.name ?? "");
        if (it.col === "setlists" && !Array.isArray(obj.songs)) obj.songs = [];
        if (it.col === "proposals") obj._isProposal = true;
        if (!list) return;
        if (idx >= 0) list[idx] = obj;
        else if (!(it.col === "songs" && obj.title.startsWith("Info"))) list.push(obj);
    }
}

function afterUndoRefresh(items) {
    const cols = new Set(items.map(i => i.col));
    if (cols.has("sections")) {
        allSections.sort((a, b) => {
            const oa = a.order ?? 9999, ob = b.order ?? 9999;
            return oa !== ob ? oa - ob : a.name.localeCompare(b.name);
        });
        sectionOrder = allSections.map(s => s.name);
    }
    if (cols.has("setlists")) allSetlists.sort((a, b) => a.name.localeCompare(b.name));
    if (cols.has("proposals") && isAdmin) loadProposals();
    window.updateTotalSongsCounter();
    refreshTagsUi();
    // canzone aperta nell'editor: la aggiorno (altrimenti un "Salva" rimetterebbe la versione annullata)
    if (currentSongId && items.some(i => i.col === "songs" && i.id === currentSongId)) {
        const s = allSongs.find(x => x.id === currentSongId);
        if (s) {
            document.getElementById("editorTitle").innerText = s.title;
            document.getElementById("editorAuthor").innerText = s.author || "";
            document.getElementById("editorMeta").innerText = [s.description, s.year ? `(${s.year})` : ""].filter(Boolean).join(" - ");
            document.getElementById("lyricsEditor").value = s.lyrics || "";
            hasUnsavedChanges = false;
            renderEditorTags(s);
            window.renderPreview();
        }
    }
    if (activeViewId() === "view-log") renderLog();
}

// --- Pagina "Ultime modifiche" ---
window.openChangeLog = () => {
    if (!isAdmin) return;
    switchView("view-log");
    renderLog();
    stopWatchingLog();
    watchServerLog();
    clearInterval(logTimer);
    logTimer = setInterval(() => {
        if (activeViewId() === "view-log") renderLog();          // aggiorna i minuti rimasti per annullare
        else { clearInterval(logTimer); stopWatchingLog(); }
    }, 20000);
};

// In diretta: una modifica fatta da un altro telefono compare subito
function watchServerLog() {
    if (logUnsub) return;
    let first = true;
    try {
        logUnsub = onSnapshot(query(collection(db, "changelog"), orderBy("at", "desc"), limit(250)), (snap) => {
            serverLog = [];
            snap.forEach(d => serverLog.push({ id: d.id, ...d.data() }));
            logBlocked = false;
            if (first) { first = false; cleanOldLog(); }
            if (activeViewId() === "view-log") renderLog();
        }, (err) => {
            logBlocked = isPermissionError(err);
            if (!logBlocked) console.warn("Registro non caricato:", err);
            stopWatchingLog();
            if (activeViewId() === "view-log") renderLog();
        });
    } catch (e) { console.warn(e); }
}
function stopWatchingLog() { if (logUnsub) { try { logUnsub(); } catch (e) {} logUnsub = null; } }
// uscendo dalla pagina smetto di ascoltare (meno letture sul database)
const switchViewBeforeLog = window.switchView;
window.switchView = (id) => { if (id !== "view-log") stopWatchingLog(); return switchViewBeforeLog(id); };

// le voci più vecchie di 60 giorni si cancellano da sole (una volta per apertura, poche alla volta)
async function cleanOldLog() {
    try {
        const cutoff = Date.now() - 60 * 24 * 3600 * 1000;
        const snap = await getDocs(query(collection(db, "changelog"), where("at", "<", cutoff), limit(100)));
        if (!snap.docs.length) return;
        const b = fsWriteBatch(db);
        snap.docs.forEach(d => b.delete(doc(db, "changelog", d.id)));
        await b.commit();
    } catch (e) { /* non importante */ }
}

const LOG_ICON = { songs: "bi-music-note-beamed", sections: "bi-grid-3x3-gap", setlists: "bi-list-check", proposals: "bi-inbox" };
function relTime(ms) {
    const d = Date.now() - ms;
    if (d < 60000) return "adesso";
    if (d < 3600000) return `${Math.floor(d / 60000)} min fa`;
    const t = new Date(ms), today = new Date();
    const hm = t.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
    if (t.toDateString() === today.toDateString()) return `oggi alle ${hm}`;
    const y = new Date(Date.now() - 86400000);
    if (t.toDateString() === y.toDateString()) return `ieri alle ${hm}`;
    return fmtDate(ms);
}

function renderLog() {
    const box = document.getElementById("logList");
    if (!box) return;
    if (!isAdmin) { box.innerHTML = ""; return; }
    if (logBlocked) {
        box.innerHTML = `<div class="tags-summary"><p class="mb-2">Per vedere tutte le modifiche (fatte da qualsiasi telefono) serve una regola in <b>Firestore → Regole</b>, dentro <code>match /databases/{database}/documents</code>:</p><pre class="rules-snippet">${escapeHtml(LOG_RULES)}</pre><button class="app-btn app-btn-primary btn-sm" data-act="copyrules">Copia la regola</button></div>`;
        return;
    }
    const groups = logGroups(serverLog.filter((e, k, all) => all.findIndex(x => x.id === e.id) === k));
    const filtered = groups.filter(g => logFilter === "all" || g.cols.includes(logFilter));
    const filters = [["all", "Tutte"], ["songs", "Canzoni"], ["sections", "Sezioni"], ["setlists", "Scalette"], ["proposals", "Proposte"]];
    let html = `<div class="small text-muted mb-2">Tutte le modifiche al canzoniere fatte da chiunque e da qualsiasi telefono (anche le scalette degli ospiti), le più recenti prima, aggiornate in diretta. Ogni modifica si può annullare entro <b>10 minuti</b>; per le versioni più vecchie di una canzone c'è la cronologia (🕘 nell'editor).</div>`;
    html += `<div class="search-modes m-0 mb-2 justify-content-start" id="logFilters">${filters.map(([k, l]) => `<button data-f="${k}" class="${logFilter === k ? "active" : ""}">${l}</button>`).join("")}</div>`;
    if (!filtered.length) html += `<div class="text-center text-muted mt-5"><i class="bi bi-clock-history fs-3 d-block mb-2"></i>Nessuna modifica${logFilter !== "all" ? " di questo tipo" : ""}.</div>`;
    html += filtered.slice(0, 150).map(g => {
        const left = Math.max(0, Math.ceil((UNDO_MS - (Date.now() - g.at)) / 60000));
        const action = g.undone ? `<span class="log-state undone"><i class="bi bi-arrow-counterclockwise"></i> annullata${g.undoneBy ? ` da ${escapeHtml(shortWho(g.undoneBy))}` : ""}</span>`
            : g.canUndo ? `<button class="btn btn-sm btn-outline-warning log-undo" data-undo="${escapeHtml(g.group)}"><i class="bi bi-arrow-counterclockwise me-1"></i>Annulla <small>${left} min</small></button>`
            : `<span class="log-state expired">${Date.now() - g.at >= UNDO_MS ? "oltre 10 min" : "non annullabile"}</span>`;
        const lyricItem = g.items.find(i => i.op === "update" && i.before && "lyrics" in i.before && i.after && "lyrics" in i.after);
        const details = g.labels.length > 1 || g.items.length > 1
            ? `<details class="log-details" data-key="${escapeHtml(g.group)}"><summary>${g.items.length} elementi</summary><ul>${g.items.slice(0, 40).map(i => `<li>${escapeHtml(describeItem(i))}</li>`).join("")}${g.items.length > 40 ? `<li>… e altri ${g.items.length - 40}</li>` : ""}</ul></details>`
            : lyricItem ? `<details class="log-details" data-key="${escapeHtml(g.group)}" data-diff="${escapeHtml(g.group)}"><summary>Cosa è cambiato</summary><div class="diff-box"></div></details>` : "";
        return `<div class="log-item ${g.undone ? "is-undone" : ""}">
            <i class="bi ${LOG_ICON[g.cols[0]] || "bi-pencil"} log-icon"></i>
            <div class="log-body"><div class="log-label">${escapeHtml(g.label)}</div>
                <div class="log-meta">${escapeHtml(shortWho(g.by))} · ${escapeHtml(relTime(g.at))}</div>${details}</div>
            <div class="log-action">${action}</div>
        </div>`;
    }).join("");
    const openKeys = [...box.querySelectorAll("details[open]")].map(d => d.dataset.key);
    box.innerHTML = html;
    box.querySelectorAll("details").forEach(d => { if (openKeys.includes(d.dataset.key)) { d.open = true; fillDiff(d, groups); } });
    box._groups = groups;
}
function fillDiff(det, groups) {
    if (!det.dataset.diff) return;
    const g = groups.find(x => x.group === det.dataset.diff);
    const it = g && g.items.find(i => i.op === "update" && i.before && "lyrics" in i.before);
    const box = det.querySelector(".diff-box");
    if (it && box && !box.innerHTML) box.innerHTML = diffHtml(diffLines(it.before.lyrics, it.after.lyrics));
}

document.addEventListener("click", (e) => {
    if (!e.target.closest("#logList")) return;
    const f = e.target.closest("#logFilters [data-f]");
    if (f) { logFilter = f.dataset.f; return renderLog(); }
    if (e.target.closest("[data-act='copyrules']")) return copyText(LOG_RULES).then(() => notify("Regola copiata", "success"));
    const u = e.target.closest("[data-undo]");
    if (u) {
        const g = (document.getElementById("logList")._groups || []).find(x => x.group === u.dataset.undo);
        if (g) undoGroup(g);
    }
});
document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d && d.matches && d.matches("#logList details[data-diff]") && d.open) fillDiff(d, document.getElementById("logList")._groups || []);
}, true);

// =====================================================================================================
// ACCORDATORE (microfono del telefono) E STATISTICHE (canzoni più suonate / non suonate da tanto)
// =====================================================================================================

// --- ACCORDATORE ------------------------------------------------------------------------------------
let tuner = null;
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

window.openTuner = () => {
    closeAllSheets();
    const sheet = openSheet({ title: "Accordatore", onClose: stopTuner, html: `
        <div class="tuner">
            <div class="chord-tabs tuner-modes">
                <button data-mode="guitar">Chitarra</button><button data-mode="uke">Ukulele</button><button data-mode="chromatic">Cromatico</button>
            </div>
            <div class="tuner-display">
                <div class="tuner-note">–</div>
                <div class="tuner-sub">Avvio il microfono…</div>
                <div class="tuner-meter">
                    <div class="tuner-scale">${[-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50].map(c => `<span style="left:${50 + c}%" class="${c === 0 ? "zero" : ""}"></span>`).join("")}</div>
                    <div class="tuner-zone"></div>
                    <div class="tuner-needle"></div>
                </div>
                <div class="tuner-cents">&nbsp;</div>
                <div class="tuner-hint">&nbsp;</div>
            </div>
            <div class="tuner-strings"></div>
            <div class="tuner-foot">
                <span class="tuner-freq">&nbsp;</span>
                <span class="tuner-a4">La = <button type="button" data-a4="-1" aria-label="Più basso">−</button> <b class="tuner-a4-val"></b> Hz <button type="button" data-a4="1" aria-label="Più alto">+</button></span>
            </div>
            <p class="small text-muted mt-2 mb-0">Pizzica una corda alla volta vicino al telefono. Tocca una corda qui sopra per sentire la nota giusta.</p>
        </div>` });
    tuner = { sheet, mode: lsGet('tunerMode', 'guitar'), a4: lsGet('tunerA4', 440), hist: [], last: 0, lastTs: 0, muteUntil: 0, done: new Set() };
    drawTunerControls();
    sheet.body.addEventListener("click", (ev) => {
        if (!tuner) return;
        const m = ev.target.closest("[data-mode]"), a = ev.target.closest("[data-a4]"), st = ev.target.closest("[data-string]");
        if (m) { tuner.mode = m.dataset.mode; lsSet('tunerMode', tuner.mode); tuner.hist = []; tuner.done.clear(); drawTunerControls(); showTuner(null); }
        if (a) { tuner.a4 = Math.min(450, Math.max(430, tuner.a4 + +a.dataset.a4)); lsSet('tunerA4', tuner.a4); drawTunerControls(); }
        if (st) playReference(+st.dataset.string);
    });
    startTunerMic();
};

function drawTunerControls() {
    const body = tuner.sheet.body;
    body.querySelectorAll(".tuner-modes [data-mode]").forEach(b => b.classList.toggle("active", b.dataset.mode === tuner.mode));
    body.querySelector(".tuner-a4-val").textContent = tuner.a4;
    const t = TUNINGS[tuner.mode];
    body.querySelector(".tuner-strings").innerHTML = t ? t.strings.map(([midi, label], i) =>
        `<button type="button" class="tuner-string ${tuner.done.has(i) ? "done" : ""}" data-string="${midi}" data-i="${i}" title="Senti la nota"><b>${NOTE_NAMES[midi % 12]}</b><small>${label}</small></button>`).join("") : "";
}

async function startTunerMic() {
    const sub = () => tuner && tuner.sheet.body.querySelector(".tuner-sub");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { if (sub()) sub().textContent = "Questo browser non può usare il microfono."; return; }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        if (!tuner) { stream.getTracks().forEach(t => t.stop()); return; }
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = tuner.ctx || new AC();
        if (ctx.state === "suspended") await ctx.resume().catch(() => {});
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        ctx.createMediaStreamSource(stream).connect(analyser);
        Object.assign(tuner, { ctx, stream, analyser, buf: new Float32Array(analyser.fftSize) });
        try { if ('wakeLock' in navigator) tuner.wake = await navigator.wakeLock.request('screen'); } catch (e) {}
        showTuner(null);
        tuner.raf = requestAnimationFrame(tunerLoop);
    } catch (err) {
        if (sub()) sub().textContent = err && err.name === "NotAllowedError"
            ? "Serve il permesso per il microfono: consentilo nelle impostazioni del browser e riapri l'accordatore."
            : "Microfono non disponibile" + (err && err.message ? ": " + err.message : "");
    }
}

function tunerLoop(ts) {
    if (!tuner || !tuner.analyser) return;
    tuner.raf = requestAnimationFrame(tunerLoop);
    if (ts - tuner.lastTs < 45) return;          // circa 20 letture al secondo bastano
    tuner.lastTs = ts;
    if (Date.now() < tuner.muteUntil) return;    // sta suonando la nota di riferimento
    tuner.analyser.getFloatTimeDomainData(tuner.buf);
    const r = detectPitch(tuner.buf, tuner.ctx.sampleRate);
    if (!r) { if (tuner.last && Date.now() - tuner.last > 1500) { tuner.last = 0; tuner.hist = []; showTuner(null); } return; }
    // media mobile (mediana) delle ultime letture; se cambia nota riparto da capo
    if (tuner.hist.length && Math.abs(centsBetween(r.freq, median(tuner.hist))) > 60) tuner.hist = [];
    tuner.hist.push(r.freq);
    if (tuner.hist.length > 5) tuner.hist.shift();
    tuner.last = Date.now();
    showTuner(median(tuner.hist));
}

function showTuner(freq) {
    if (!tuner) return;
    const body = tuner.sheet.body, $ = (s) => body.querySelector(s);
    const display = $(".tuner-display");
    body.querySelectorAll(".tuner-string").forEach(b => b.classList.remove("active"));
    if (!freq) {
        display.className = "tuner-display idle";
        $(".tuner-note").textContent = "–";
        $(".tuner-sub").textContent = tuner.analyser ? "Pizzica una corda" : $(".tuner-sub").textContent;
        $(".tuner-needle").style.transform = "translateX(-50%) rotate(0deg)";
        $(".tuner-cents").innerHTML = "&nbsp;"; $(".tuner-hint").innerHTML = "&nbsp;"; $(".tuner-freq").innerHTML = "&nbsp;";
        return;
    }
    let name, sub, cents, idx = -1;
    const near = tuner.mode !== "chromatic" ? nearestString(freq, tuner.mode, tuner.a4) : null;
    if (near && Math.abs(near.cents) <= 350) {
        name = near.name; sub = `${near.label} corda`; cents = near.cents; idx = near.index;
    } else {
        const ni = noteInfo(freq, tuner.a4);
        name = ni.name; cents = ni.cents;
        sub = near ? "nessuna corda vicina: è questa nota" : `ottava ${ni.octave}`;
    }
    const abs = Math.abs(cents);
    const state = abs <= 5 ? "ok" : abs <= 20 ? "near" : "far";
    display.className = "tuner-display " + state;
    $(".tuner-note").textContent = name;
    $(".tuner-sub").textContent = sub;
    $(".tuner-needle").style.transform = `translateX(-50%) rotate(${Math.max(-50, Math.min(50, cents)) * 0.9}deg)`;
    const rc = Math.round(cents);
    $(".tuner-cents").textContent = `${rc > 0 ? "+" : rc < 0 ? "−" : ""}${Math.abs(rc)} cent`;
    $(".tuner-hint").textContent = state === "ok" ? "Intonata ✓"
        : cents < 0 ? (abs > 100 ? "Molto bassa: tendi la corda" : "Un po' bassa: tendi la corda")
        : (abs > 100 ? "Molto alta: allenta la corda" : "Un po' alta: allenta la corda");
    $(".tuner-freq").textContent = `${freq.toFixed(1).replace(".", ",")} Hz`;
    if (idx >= 0) {
        const btn = body.querySelector(`.tuner-string[data-i="${idx}"]`);
        if (btn) { btn.classList.add("active"); if (state === "ok") { tuner.done.add(idx); btn.classList.add("done"); } }
    }
}

// Nota di riferimento (per accordare a orecchio)
function playReference(midi) {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        const ctx = tuner.ctx || (tuner.ctx = new AC());
        if (ctx.state === "suspended") ctx.resume();
        const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "triangle";
        o.frequency.value = midiToFreq(midi, tuner.a4);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
        o.connect(g).connect(ctx.destination);
        o.start(t); o.stop(t + 2.3);
        tuner.muteUntil = Date.now() + 2300;   // il microfono sentirebbe la nota del telefono
        tuner.hist = [];
    } catch (e) { console.warn(e); }
}

function stopTuner() {
    if (!tuner) return;
    cancelAnimationFrame(tuner.raf);
    try { if (tuner.stream) tuner.stream.getTracks().forEach(t => t.stop()); } catch (e) {}
    try { if (tuner.ctx) tuner.ctx.close(); } catch (e) {}
    try { if (tuner.wake) tuner.wake.release(); } catch (e) {}
    tuner = null;
}

// --- STATISTICHE ------------------------------------------------------------------------------------
// Una canzone conta come "suonata" se resta aperta almeno 30 secondi in modalità esibizione.
// Una volta per serata: se un altro telefono l'ha già contata nelle ultime 2 ore non si conta di nuovo
// (e chi segue la diretta non conta), così 10 telefoni al fuoco non fanno 10 volte.
const PLAY_AFTER_MS = 30000, SAME_EVENING_MS = 2 * 3600 * 1000;
const STATS_RULES = `match /stats/{songId} {\n  allow read: if true;\n  allow create, update: if true;\n  allow delete: if isAdmin();\n}`;
let playTimer = null, allStats = null, statsBlocked = false, statsPeriod = "all", statsSection = "";

function schedulePlayCount() {
    clearTimeout(playTimer);
    if (!perform || perform.follow) return;
    const id = perform.list[perform.index].id;
    playTimer = setTimeout(() => { if (perform && !perform.follow && perform.list[perform.index].id === id) countPlay(id); }, PLAY_AFTER_MS);
}

async function countPlay(id) {
    perform.counted = perform.counted || new Set();
    if (perform.counted.has(id)) return;
    perform.counted.add(id);
    const ref = doc(db, "stats", id);
    try {
        let last = 0;
        try { const snap = await getDoc(ref); if (snap.exists()) last = snap.data().last || 0; } catch (e) { /* offline: conto lo stesso */ }
        if (Date.now() - last < SAME_EVENING_MS) return;
        const now = Date.now(), year = new Date().getFullYear();
        if (allStats) {   // aggiorno subito anche la pagina delle statistiche
            const s = allStats.get(id) || {};
            allStats.set(id, { ...s, count: (s.count || 0) + 1, last: now, [`y${year}`]: (s[`y${year}`] || 0) + 1 });
        }
        await setDoc(ref, { count: increment(1), last: now, [`y${year}`]: increment(1) }, { merge: true });
    } catch (err) { console.warn("Statistiche non salvate:", err); }
}

window.openStats = async () => {
    switchView("view-stats");
    renderStats();
    await loadStats();
    renderStats();
};

async function loadStats() {
    try {
        const snap = await getDocs(collection(db, "stats"));
        allStats = new Map();
        snap.forEach(d => allStats.set(d.id, d.data()));
        statsBlocked = false;
    } catch (err) {
        statsBlocked = isPermissionError(err);
        if (!statsBlocked) console.warn("Statistiche non caricate:", err);
        if (!allStats) allStats = new Map();
    }
}

function agoText(ms) {
    const d = Math.floor((Date.now() - ms) / 86400000);
    if (d <= 0) return "oggi";
    if (d === 1) return "ieri";
    if (d < 14) return `${d} giorni fa`;
    if (d < 60) return `${Math.round(d / 7)} settimane fa`;
    if (d < 365) return `${Math.round(d / 30)} mesi fa`;
    return "più di un anno fa";
}

function renderStats() {
    const box = document.getElementById("statsBody");
    if (!box) return;
    if (!allStats) { box.innerHTML = `<div class="text-center text-muted py-5"><span class="spinner-border spinner-border-sm me-2"></span>Carico le statistiche…</div>`; return; }
    if (statsBlocked) {
        box.innerHTML = isAdmin
            ? `<div class="tags-summary"><p class="mb-2">Per le statistiche serve una regola in <b>Firestore → Regole</b> (dentro <code>match /databases/{database}/documents</code>):</p><pre class="rules-snippet">${escapeHtml(STATS_RULES)}</pre><button class="app-btn app-btn-primary btn-sm" data-act="copyrules">Copia la regola</button></div>`
            : `<div class="text-center text-muted mt-5">Le statistiche non sono ancora attive: chiedi a un capo.</div>`;
        return;
    }
    const year = new Date().getFullYear(), key = statsPeriod === "year" ? `y${year}` : "count";
    const rows = allSongs.filter(s => !statsSection || s.category === statsSection).map(s => {
        const st = allStats.get(s.id) || {};
        return { s, n: st[key] || 0, last: st.last || 0 };
    });
    const played = rows.filter(r => r.n > 0).sort((a, b) => b.n - a.n || b.last - a.last);
    const total = played.reduce((t, r) => t + r.n, 0);
    const forgotten = rows.filter(r => r.last && Date.now() - r.last > 90 * 86400000).sort((a, b) => a.last - b.last);
    const never = rows.filter(r => !r.last).sort((a, b) => a.s.title.localeCompare(b.s.title));
    const max = played.length ? played[0].n : 1;
    const item = (r, extra) => `<button type="button" class="stats-row" data-open="${r.s.id}">
        <div class="stats-title"><b>${escapeHtml(r.s.title)}</b> <small class="text-muted">${escapeHtml(r.s.author || "")}</small>${songTagsHtml(r.s)}</div>${extra}</button>`;
    const sections = allSections.map(s => `<option value="${escapeHtml(s.name)}" ${s.name === statsSection ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("");
    box.innerHTML = `
        <div class="stats-filters">
            <div class="search-modes m-0" id="statsPeriod"><button data-p="all" class="${statsPeriod === "all" ? "active" : ""}">Sempre</button><button data-p="year" class="${statsPeriod === "year" ? "active" : ""}">Quest'anno</button></div>
            <select class="form-select form-select-sm" id="statsSection"><option value="">Tutte le sezioni</option>${sections}</select>
        </div>
        <div class="stats-tiles">
            <div><b>${total}</b><span>volte suonate</span></div>
            <div><b>${played.length}</b><span>canzoni diverse</span></div>
            <div><b>${never.length}</b><span>mai suonate</span></div>
        </div>
        <p class="small text-muted">Conta le canzoni rimaste aperte almeno 30 secondi in modalità esibizione, una volta per serata anche se le aprite in tanti.</p>
        <h6 class="stats-h"><i class="bi bi-trophy-fill text-warning me-1"></i> Le più suonate</h6>
        ${played.length ? played.slice(0, 15).map(r => item(r, `<div class="stats-bar"><span style="width:${Math.max(6, Math.round(100 * r.n / max))}%"></span></div><div class="stats-num">${r.n}× <small>${agoText(r.last)}</small></div>`)).join("")
            : `<div class="text-muted small mb-3">Ancora niente: le canzoni si contano quando le usate in modalità esibizione.</div>`}
        <h6 class="stats-h"><i class="bi bi-hourglass-split text-info me-1"></i> Non le suonate da più di 3 mesi</h6>
        ${forgotten.length ? forgotten.slice(0, 15).map(r => item(r, `<div class="stats-num">${agoText(r.last)}</div>`)).join("") : `<div class="text-muted small mb-3">Nessuna.</div>`}
        <h6 class="stats-h"><i class="bi bi-stars text-success me-1"></i> Mai suonate (${never.length})</h6>
        <p class="small text-muted mb-1">Idee per variare: mettetene qualcuna nella prossima scaletta.</p>
        ${never.slice(0, 20).map(r => item(r, "")).join("")}
        ${never.length > 20 ? `<details class="log-details"><summary>Altre ${never.length - 20}</summary>${never.slice(20).map(r => item(r, "")).join("")}</details>` : ""}`;
}

document.addEventListener("click", (e) => {
    if (!e.target.closest("#statsBody")) return;
    const p = e.target.closest("#statsPeriod [data-p]");
    if (p) { statsPeriod = p.dataset.p; return renderStats(); }
    if (e.target.closest("[data-act='copyrules']")) return copyText(STATS_RULES).then(() => notify("Regola copiata", "success"));
    const r = e.target.closest("[data-open]");
    if (r) window.openEditor(r.dataset.open);
});
document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "statsSection") { statsSection = e.target.value; renderStats(); }
});
