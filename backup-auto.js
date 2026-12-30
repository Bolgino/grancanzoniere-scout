// --- BACKUP AUTOMATICO OGNI SETTIMANA ------------------------------------------------------------------
// Quando un capo apre l'app e l'ultimo backup ha più di 7 giorni, il canzoniere (tutte le canzoni con testo,
// accordi, tono, etichette + le sezioni) si salva da solo nel database, compresso. Si tengono gli ultimi 8.
// In "Controllo canzoni" c'è l'elenco: scarica, ripristina i testi, fai un backup adesso.
// Dati: backups/{id} = { at, count, sections, parts, gz, size, auto }   backupParts/{id}_{k} = { backup, k, data }
// Se le regole di Firestore non lo permettono, in "Controllo canzoni" compare la regola da aggiungere.

export const BACKUP_DAYS = 7, BACKUP_KEEP = 8;
const PART = 700000;   // caratteri per documento (Firestore: max 1 MB a documento)
export const BACKUP_RULES = `match /backups/{id} {
  allow read, write: if request.auth != null;
}
match /backupParts/{id} {
  allow read, write: if request.auth != null;
}`;

let fs = null;        // { db, collection, doc, getDocs, getDoc, setDoc, deleteDoc, query, orderBy, limit }
let running = false;
export const backupState = { denied: false, last: null, error: "" };

export function initBackup(api) { fs = api; }

const isDenied = (e) => /permission|insufficient/i.test(`${(e && e.code) || ""} ${(e && e.message) || ""}`);

async function gzip(text) {
    if (typeof CompressionStream === "undefined") return null;
    const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(bin);
}
async function gunzip(b64) {
    const bin = atob(b64), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
}

export function backupPayload(songs, sections) {
    return {
        version: 1, at: Date.now(),
        songs: songs.map(s => ({ id: s.id, title: s.title || "", author: s.author || "", category: s.category || "",
            year: s.year || "", description: s.description || "", savedTranspose: s.savedTranspose || 0,
            tags: s.tags || [], lyrics: s.lyrics || "" })),
        sections: (sections || []).map(x => ({ id: x.id, name: x.name, order: x.order ?? null })),
    };
}

// Elenco dei backup (dal più nuovo)
export async function listBackups() {
    const snap = await fs.getDocs(fs.query(fs.collection(fs.db, "backups"), fs.orderBy("at", "desc")));
    const out = [];
    snap.forEach(d => out.push({ id: d.id, ...d.data() }));
    backupState.last = out[0] || null;
    return out;
}

// Salva un backup adesso
export async function makeBackup(songs, sections, auto = false) {
    const payload = backupPayload(songs, sections);
    const json = JSON.stringify(payload);
    let data = null, gz = false;
    try { data = await gzip(json); gz = !!data; } catch (e) { data = null; }
    if (!data) data = json;
    const id = `b${payload.at}`;
    const parts = Math.max(1, Math.ceil(data.length / PART));
    for (let k = 0; k < parts; k++)
        await fs.setDoc(fs.doc(fs.db, "backupParts", `${id}_${k}`), { backup: id, k, data: data.slice(k * PART, (k + 1) * PART) });
    const meta = { at: payload.at, count: payload.songs.length, sections: payload.sections.length, parts, gz, size: json.length, auto };
    await fs.setDoc(fs.doc(fs.db, "backups", id), meta);   // per ultimo: se si interrompe prima, il backup "non esiste"
    backupState.last = { id, ...meta };
    backupState.denied = false;
    return { id, ...meta };
}

// Contenuto di un backup
export async function readBackup(b) {
    let data = "";
    for (let k = 0; k < (b.parts || 1); k++) {
        const d = await fs.getDoc(fs.doc(fs.db, "backupParts", `${b.id}_${k}`));
        if (!d.exists()) throw new Error("backup incompleto");
        data += d.data().data || "";
    }
    return JSON.parse(b.gz ? await gunzip(data) : data);
}

export async function deleteBackup(b) {
    await fs.deleteDoc(fs.doc(fs.db, "backups", b.id));
    for (let k = 0; k < (b.parts || 1); k++) { try { await fs.deleteDoc(fs.doc(fs.db, "backupParts", `${b.id}_${k}`)); } catch (e) { /* niente */ } }
}

// All'apertura (solo per i capi): se l'ultimo ha più di 7 giorni ne fa uno nuovo e tiene gli ultimi 8
export async function maybeAutoBackup(getSongs, getSections) {
    if (!fs || running) return null;
    try {   // se il database aveva rifiutato, riprovo al massimo una volta al giorno
        const t = Number(localStorage.getItem("backupDeniedAt") || 0);
        if (t && Date.now() - t < 86400000) { backupState.denied = true; return null; }
    } catch (e) { /* niente */ }
    running = true;
    try {
        const snap = await fs.getDocs(fs.query(fs.collection(fs.db, "backups"), fs.orderBy("at", "desc"), fs.limit(1)));
        let last = null;
        snap.forEach(d => { if (!last) last = { id: d.id, ...d.data() }; });
        backupState.last = last;
        if (last && Date.now() - last.at < BACKUP_DAYS * 86400000) return null;
        const songs = getSongs();
        if (!songs.length) return null;
        const made = await makeBackup(songs, getSections(), true);
        const all = await listBackups();
        for (const old of all.slice(BACKUP_KEEP)) { try { await deleteBackup(old); } catch (e) { /* niente */ } }
        try { localStorage.removeItem("backupDeniedAt"); } catch (e) { /* niente */ }
        return made;
    } catch (e) {
        if (isDenied(e)) {
            backupState.denied = true;
            try { localStorage.setItem("backupDeniedAt", String(Date.now())); } catch (err) { /* niente */ }
        } else backupState.error = (e && e.message) || String(e);
        console.warn("Backup automatico non fatto:", e);
        return null;
    } finally { running = false; }
}
