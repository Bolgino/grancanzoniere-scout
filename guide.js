// --- GUIDA DELL'APP (il punto di domanda in alto) ---------------------------------------------------------
// Spiega come si usa tutto, con i bottoni disegnati come nell'app. Si apre sull'argomento della pagina in cui
// sei (nell'editor spiega l'editor, nelle scalette le scalette...). Chi è capo vede anche la parte "Per i capi".
// Per aggiungere un argomento: un elemento in TOPICS (views = pagine in cui aprirlo per primo).

import { openSheet } from "./ui.js";

const k = (icon, text = "") => `<span class="g-key">${icon ? `<i class="bi ${icon}"></i>` : ""}${text ? `<span>${text}</span>` : ""}</span>`;
const chord = (c) => `<span class="g-chord">${c}</span>`;

const TOPICS = [
    // ---------------------------------------------------------------- PER TUTTI
    {
        id: "cercare", icon: "bi-search", title: "Cercare una canzone", views: ["view-dashboard", "view-list"],
        body: `<ul>
            <li>Nella pagina iniziale scrivi nella barra ${k("bi-search")} un pezzo di <b>titolo, autore o testo</b>: i risultati arrivano mentre scrivi.</li>
            <li>${k("", "Tutto")} ${k("bi-music-note-beamed", "Titolo")} ${k("bi-person", "Autore")} ${k("bi-text-paragraph", "Testo")} scelgono dove cercare.</li>
            <li>${k("bi-funnel", "Momento e branca")} filtra per etichetta (Messa, fuoco, strada, L/C, E/G, R/S...); ${k("bi-star-fill")} mostra solo i tuoi preferiti.</li>
            <li>Oppure tocca una <b>sezione</b> e cerca dentro con <i>Filtra in questa sezione</i>.</li>
            <li>In alto ${k("bi-music-note-beamed", "123")} è il numero di canzoni del canzoniere.</li>
            <li>${k("bi-stars", "Ultime aggiunte")} (pagina iniziale): tocca il tasto per vedere le canzoni messe da poco, ritoccalo per chiuderle. Sul tasto c'è quante sono nuove: quelle arrivate dall'ultima volta che hai aperto l'app hanno ${k("", "Nuova")}, anche nell'elenco. Se un capo aggiunge una canzone mentre l'app è aperta compare un avviso con ${k("", "Apri")}.</li>
        </ul>`,
    },
    {
        id: "canzone", icon: "bi-music-note-beamed", title: "Guardare e suonare una canzone", views: ["view-editor"],
        body: `<ul>
            <li>${k("", "b")} e ${k("", "#")} abbassano e alzano gli accordi di un semitono (solo su questo telefono).</li>
            <li>${k("bi-sliders2-vertical", "Capo")} imposta il <b>capotasto</b>: gli accordi diventano quelli da suonare con il capotasto. Vale solo su questo telefono.</li>
            <li>Tocca un accordo per vedere il <b>diagramma</b>: in alto scegli ${k("", "Chitarra")} ${k("", "Ukulele")} ${k("bi-keyboard", "Pianoforte")}. Lo strumento resta scelto per tutti gli accordi, anche le volte dopo. Al pianoforte vedi i tasti da premere (in arancione il basso); se c'è il capotasto ti mostra l'accordo che suona davvero.</li>
            <li>${k("", "A-")} ${k("", "A+")} cambiano la grandezza del testo; ${k("bi-music-note-beamed")} nasconde o mostra gli accordi.</li>
            <li>${k("bi-mouse3")} fa scorrere il testo da solo (più lento / più veloce / pausa).</li>
            <li>${k("bi-arrows-fullscreen")} apre l'<b>esibizione</b> a schermo intero.</li>
            <li>${k("bi-star")} preferiti, ${k("bi-plus-square-fill")} aggiungi a una scaletta, ${k("bi-flag")} segnala un errore.</li>
        </ul>`,
    },
    {
        id: "scalette", icon: "bi-list-ol", title: "Le scalette", views: ["view-setlists"],
        body: `<ul>
            <li>Menu ${k("bi-list")} → <b>Scalette</b> → ${k("bi-plus", "Nuova")}.</li>
            <li>Aggiungi canzoni con ${k("bi-search", "Aggiungi Canzone")} oppure, da una canzone aperta, con ${k("bi-plus-square-fill")}: entra nel tono in cui la stai guardando.</li>
            <li>Per cambiare l'ordine <b>tieni premuta la maniglia</b> ${k("bi-grip-vertical")} a sinistra della canzone e trascinala su o giù. Le frecce ${k("bi-arrow-up")} ${k("bi-arrow-down")} ci sono ancora; ${k("bi-trash")} toglie la canzone.</li>
            <li>${k("bi-files", "Duplica")} fa una copia della scaletta (stesse canzoni, stessi toni) col nome che vuoi: comodo per partire da una vecchia.</li>
            <li><b>Tono di ogni canzone</b>: tocca il nome della canzone, cambia con ${k("", "b")} / ${k("", "#")} e salva. Se non lo scegli vale il tono salvato nella canzone.</li>
            <li>${k("bi-play-circle-fill", "Esibizione")} per suonarle in fila, ${k("bi-qr-code", "Condividi")} per mandarla con un link o un QR, ${k("bi-printer", "PDF")} per stamparla.</li>
            <li>Le scalette si aggiornano da sole su tutti i telefoni appena qualcuno le cambia.</li>
        </ul>`,
    },
    {
        id: "esibizione", icon: "bi-broadcast", title: "Esibizione e diretta", views: ["perform"],
        body: `<ul>
            <li>Scorri col dito verso sinistra (o le frecce in basso) per la canzone dopo; in basso vedi <i>Prossima: ...</i>.</li>
            <li>Con una tastiera o una <b>pedaliera bluetooth</b>: frecce ← → cambiano canzone, Pagina giù o spazio scorrono il testo.</li>
            <li>In alto: ${k("", "A-")} ${k("", "A+")} grandezza, ${k("bi-music-note-beamed")} accordi sì/no, ${k("bi-mouse3")} scorrimento automatico.</li>
            <li><b>Diretta</b> (da una scaletta): tocca ${k("bi-broadcast", "Diretta")}. Tu guidi: chi apre la stessa scaletta in esibizione e tocca ${k("bi-broadcast", "Segui")} vede cambiare la canzone quando la cambi tu.</li>
            <li>Per far seguire qualcuno subito: nella scaletta ${k("bi-qr-code", "Condividi")} → link della diretta.</li>
            <li>Chi guida vede sul tasto quanti lo seguono (${k("bi-broadcast", "In diretta · 3")}). Toccandolo: <b>Passa il comando</b> (chi segue vede <i>Prendi il comando</i>: il primo che lo tocca guida) oppure <b>Finisci la diretta</b>.</li>
            <li>Una canzone aperta almeno 30 secondi in esibizione conta come "suonata" nelle statistiche.</li>
        </ul>`,
    },
    {
        id: "stampa", icon: "bi-printer", title: "Stampare in PDF", views: [],
        body: `<ul>
            <li><b>Una scaletta</b>: nella scaletta ${k("bi-printer", "PDF")}. <b>Il canzoniere intero</b>: Centro Stampe (capi). <b>Una canzone</b>: nell'editor ${k("", "Export")} → PDF (capi).</li>
            <li>Opzioni: due colonne, accordi sì/no, indice, numeri di pagina, grandezza del testo, copertina.</li>
            <li><b>Non spezzare le canzoni</b> (acceso): una canzone che non ci sta in fondo parte dalla colonna o pagina dopo. <b>Una canzone per foglio</b>: ognuna su una pagina nuova.</li>
            <li>Se ci sono canzoni trasposte, prima del PDF compare l'elenco: per ognuna scegli con che accordi stamparla (di base come le hai trasposte).</li>
        </ul>`,
    },
    {
        id: "accordi", icon: "bi-type", title: "Come si scrivono testo e accordi", views: [],
        body: `<ul>
            <li>Ogni accordo va <b>tra parentesi quadre, subito prima della sillaba</b> su cui cade: <code>[Do]Ti addormenti di [Sol]sera</code>.</li>
            <li>Si scrivono all'italiana: ${chord("Do")} ${chord("Re")} ${chord("Mi")} ${chord("Fa")} ${chord("Sol")} ${chord("La")} ${chord("Si")}, con ${chord("m")} minore, ${chord("7")}, ${chord("#")} / ${chord("b")}: <code>[Lam] [Mi7] [Fa#m] [Sib]</code>.</li>
            <li>Parti senza testo: <code>[Intro] [Do] [Sol] [Lam]</code>. Note e indicazioni: <code>[Rit.]</code> <code>[x2]</code>.</li>
            <li><code>**grassetto**</code> e <code>__corsivo__</code>; una <b>riga vuota</b> separa strofe e ritornelli.</li>
            <li>Mentre scrivi <code>[</code> compare la barra con gli accordi già usati nella canzone: tocca quello che ti serve.</li>
        </ul>`,
    },
    {
        id: "proporre", icon: "bi-send", title: "Proporre una canzone", views: ["view-propose"], guest: true,
        body: `<ul>
            <li>Menu ${k("bi-list")} → <b>Proponi Canzone</b>: titolo, autore, sezione e il tuo nome.</li>
            <li>Scrivi il testo con gli accordi tra [ ] (vedi <i>Come si scrivono testo e accordi</i>), oppure ${k("bi-camera", "Scatta foto")} / ${k("bi-file-earmark-pdf", "Foto o PDF")}: l'app legge testo e accordi da sola (anche screenshot dei siti di accordi, più d'uno insieme). Poi controlla.</li>
            <li>Accanto vedi l'anteprima riga per riga. Invia: un capo la controlla e la aggiunge.</li>
        </ul>`,
    },
    {
        id: "segnalare", icon: "bi-flag", title: "Segnalare un errore", views: [],
        body: `<ul>
            <li>Nella canzone tocca ${k("bi-flag")}, scegli cosa non va (accordi sbagliati, nel punto sbagliato, mancanti, testo, tonalità, dati, canzone doppia...) e scrivi due parole.</li>
            <li>La segnalazione arriva ai capi. Finché non la sistemano, chi apre la canzone vede l'avviso col motivo (senza il tuo nome).</li>
        </ul>`,
    },
    {
        id: "cielo", icon: "bi-stars", title: "Il cielo sopra di te", views: [],
        body: `<ul>
            <li>Lo <b>sfondo</b> dell'app è il cielo vero in questo momento: al centro c'è il punto sopra la tua testa, in alto il Nord, a sinistra l'Est (come una carta del cielo tenuta sopra la testa). Si aggiorna da solo.</li>
            <li><b>Da dove guardi</b>: di base è il cielo di Feltre. Se permetti la posizione al telefono, sfondo e mappa mostrano il cielo di dove sei (al campo, in gita, all'estero). Si sceglie nella mappa toccando il titolo o ${k("bi-sliders")}: ${k("bi-geo-alt", "Dove sono io")} o ${k("", "Feltre")}. La posizione resta sul telefono, non va da nessuna parte.</li>
            <li>Menu ${k("bi-list")} → <b>Mappa del cielo</b>: trascina col dito per guardarti intorno, allarga o stringi con due dita (o con la rotellina).</li>
            <li>Il mirino al centro dice <b>che costellazione stai guardando</b> e dove (direzione e altezza sull'orizzonte). La sua figura si illumina e i confini sono tratteggiati.</li>
            <li>Tocca una stella, un pianeta, la Luna o un punto del cielo: ti dice cos'è e dov'è adesso. ${k("bi-crosshair", "Centra")} ce la porta in mezzo.</li>
            <li>${k("bi-compass", "Punta il telefono")}: alza il telefono verso il cielo e la mappa segue dove punti. Se la direzione è sbagliata, muovi il telefono a forma di 8 per sistemare la bussola.</li>
            <li>${k("bi-search")} cerca costellazioni, stelle e pianeti; ${k("", "−1 h")} ${k("", "Adesso")} ${k("", "+1 h")} e ${k("bi-sliders")} cambiano giorno e ora (anche "Stasera alle 21") e cosa mostrare: figure, nomi, confini, Via Lattea, terreno.</li>
            <li>${k("bi-signpost-2", "Trova il Nord")} (nella mappa o nel menu): una guida in 3 passi ti porta alla Stella Polare partendo dal Grande Carro (o da Cassiopea, se il Carro è basso). A ogni passo la mappa si sposta da sola e ti dice dove guardare nel cielo vero: direzione e altezza in «pugni» (un pugno col braccio teso è circa 10°). Sotto la Polare, sull'orizzonte, c'è il Nord.</li>
            <li>${k("bi-moon-stars")} <b>luce rossa</b>: la mappa diventa tutta rossa e scura, così di notte non ti abbaglia e non perdi la vista al buio.</li>
            <li>Nella pagina iniziale, ${k("", "Stasera in cielo")} (si apre toccandolo): fase della Luna e quando c'è, i pianeti che si vedono, tramonto e buio, una costellazione facile da cercare con come riconoscerla, e ${k("bi-crosshair", "Mostrala nella mappa")}.</li>
            <li>Tocca una stella famosa, un pianeta o una galassia: vedi anche <b>quanto è lontana</b> e quando è partita la luce che vedi.</li>
            <li>Sotto, gli <b>eventi del cielo</b>: stelle cadenti (quando c'è uno sciame lo dice già sul tasto chiuso), la prossima Luna piena e nuova, i pianeti nel periodo migliore e la Luna vicina a un pianeta.</li>
            <li>Funziona anche senza internet.</li>
        </ul>`,
    },
    {
        id: "universo", icon: "bi-rocket-takeoff", title: "L'universo, veglie e carta del cielo", views: [],
        body: `<ul>
            <li>Menu ${k("bi-list")} → <b>Il cielo</b> → <b>L'universo: oggi scopri e veglie</b> (oppure ${k("bi-lightbulb", "Oggi scopri")} in "Stasera in cielo").</li>
            <li>${k("bi-lightbulb", "Oggi scopri")}: ogni giorno una curiosità sull'universo, uguale per tutti, con la fonte (NASA, ESA, ESO...). Nel giorno dell'anniversario di una scoperta esce quella. ${k("bi-chevron-right", "Un'altra")} le sfoglia; ${k("bi-crosshair", "Trovala nel cielo")} apre la mappa su quello di cui parla.</li>
            <li>${k("bi-fire", "Veglie alle stelle")}: cinque tracce pronte, ognuna con durata, per chi, materiale, i momenti con i minuti, i giochi, le domande per riflettere e le fonti. Dai bottoni "Cosa cercare nel cielo" si apre la mappa su quella stella o costellazione (di sera, alle 21, se è ancora giorno). ${k("bi-music-note-list", "Cerca nel canzoniere")} trova le canzoni a tema; ${k("bi-file-earmark-pdf", "Scarica la traccia")} fa il PDF da stampare.</li>
            <li>${k("bi-map", "Carta del cielo")}: scegli giorno e ora e scarica il cielo in PDF (A4, da stampare in bianco e nero) o come immagine. Si tiene sopra la testa con la N verso nord: il centro è il punto sopra di te, il bordo l'orizzonte. Si scarica anche dalla mappa del cielo (${k("bi-sliders")}) per l'ora che stai guardando.</li>
            <li>Se usi la posizione del telefono, sulla carta il posto è scritto solo in modo approssimato.</li>
            <li>Menu → Aiuto e app → <b>Crediti e fonti</b>: tutte le fonti e le licenze di quello che usa l'app.</li>
        </ul>`,
    },
    {
        id: "so-suonare", icon: "bi-music-note-list", title: "Le canzoni che so suonare", views: [],
        body: `<ul>
            <li>Menu ${k("bi-list")} → <b>Le canzoni che so suonare</b>: tocca gli accordi che sai fare (sono in ordine, dai più usati nel canzoniere). ${k("bi-mortarboard", "I primi accordi")} mette quelli che si imparano per primi.</li>
            <li>Sotto trovi le canzoni che puoi suonare <b>subito</b>, quelle che puoi suonare <b>col capotasto</b> (stessa tonalità per chi canta) e quelle <b>cambiando tono</b>.</li>
            <li>"Ti manca un accordo": canzoni a cui manca un solo accordo. In alto c'è anche il <b>prossimo accordo da imparare</b>, quello che ti fa suonare più canzoni nuove.</li>
            <li>Con "accordi simili" basta l'accordo base: La al posto di La7 o Lasus4, Do al posto di Do/Si.</li>
            <li>Toccando una canzone si apre già pronta: col capotasto giusto o nel tono giusto per i tuoi accordi. Gli accordi che sai restano salvati sul telefono.</li>
        </ul>`,
    },
    {
        id: "strumenti", icon: "bi-tools", title: "Preferiti, accordatore, statistiche, offline", views: ["view-stats"],
        body: `<ul>
            <li>${k("bi-star")} <b>Preferiti</b>: salvati su questo telefono; menu → <i>I miei preferiti</i>.</li>
            <li><b>Accordatore</b> (menu): chitarra o ukulele; pizzica una corda vicino al telefono, oppure tocca una corda per sentire la nota giusta.</li>
            <li><b>Statistiche</b> (menu): le più suonate, quelle non suonate da 3 mesi e mai suonate (idee per variare).</li>
            <li><b>Uso offline</b> (menu): le canzoni si salvano sul telefono da sole ogni volta che apri l'app con la rete; senza rete compare ${k("bi-wifi-off", "Offline")} e usi quelle salvate.</li>
        </ul>`,
    },

    // ---------------------------------------------------------------- PER I CAPI
    {
        id: "accesso", admin: false, capi: true, icon: "bi-person-lock", title: "Entrare come capo", views: [],
        body: `<ul>
            <li>Menu ${k("bi-list")} → <b>Accesso Capi</b>, con email e password. Nel menu compare l'<b>Area capi</b>, divisa in «Da sistemare», «Canzoniere» e «Stampa e file».</li>
            <li>Per uscire: menu → <b>Esci</b>.</li>
        </ul>`,
    },
    {
        id: "aggiungere", admin: true, icon: "bi-plus-circle", title: "Aggiungere una canzone", views: ["view-propose"],
        body: `<ul>
            <li>Menu → <b>Aggiungi Canzone</b>: titolo (obbligatorio), autore, sezione, anno, nota.</li>
            <li>Testo e accordi: scrivili, incollali, oppure ${k("bi-camera", "Scatta foto")} / ${k("bi-file-earmark-pdf", "Foto o PDF")} (anche più screenshot di un sito di accordi: l'app li unisce). Se c'è già del testo ti chiede se sostituirlo o aggiungere in fondo.</li>
            <li>A destra l'anteprima <b>riga per riga</b> accanto al testo (vedi <i>Modificare una canzone</i>: doppio tocco, trascinare gli accordi...).</li>
            <li>${k("bi-check-lg", "Crea Subito")}: se esiste già una canzone simile l'app te lo dice prima.</li>
        </ul>`,
    },
    {
        id: "modificare", admin: true, icon: "bi-pencil-square", title: "Modificare una canzone (editor)", views: ["view-editor"],
        body: `<ul>
            <li>A sinistra il <b>testo con le [ ]</b>, a destra l'<b>anteprima</b>: ogni riga sta accanto alla sua, anche quando va a capo. La fascia azzurra segna la riga su cui scrivi.</li>
            <li><b>Doppio tocco sull'anteprima</b>: il cursore va nel testo in quel punto; su un accordo lo seleziona, pronto da riscrivere.</li>
            <li><b>Trascina un accordo</b> dell'anteprima sopra un'altra sillaba (anche su un'altra riga): si sposta nel testo. Sul computer Ctrl+Z annulla.</li>
            <li>${k("bi-eye", "Solo accordi sopra")} nasconde il testo con le [ ] e lascia l'anteprima larga: sistemi la canzone solo trascinando gli accordi, ${k("bi-arrow-counterclockwise", "Annulla")} rimette l'ultimo spostamento. ${k("bi-code-square", "Mostra le [ ]")} (o doppio tocco su un punto) riapre il testo. La scelta resta su questo telefono.</li>
            <li>Scrivendo <code>[</code> compare la barra con gli accordi della canzone; ${k("", "B")} ${k("", "I")} grassetto e corsivo.</li>
            <li>${k("bi-pencil-fill")} titolo, autore, sezione, anno e nota. ${k("bi-tags", "Etichette")} i momenti (Messa, fuoco, strada, branca...).</li>
            <li>${k("bi-save", "Salva")} salva il testo <b>e il tono</b> che vedi: con ${k("", "b")}/${k("", "#")} + Salva cambi il tono della canzone per tutti.</li>
            <li>${k("bi-clock-history")} <b>Cronologia</b>: le versioni precedenti della canzone, da guardare o ripristinare.</li>
            <li>Accordi colorati in modo diverso = sospetti o non riconosciuti: toccali per vedere perché; se sono giusti, <i>segna come giusto</i>.</li>
            <li>Se un altro capo modifica la stessa canzone mentre la stai modificando, non perdi niente: compare un avviso con <i>Carica la nuova</i>.</li>
            <li>Eliminare una canzone ${k("bi-trash")}: solo il responsabile del canzoniere.</li>
        </ul>`,
    },
    {
        id: "pennino", admin: true, icon: "bi-magic", title: "La bacchetta magica (correzione automatica)", views: ["view-editor"],
        body: `<ul>
            <li>Nell'editor ${k("bi-magic")}: sistema la canzone da sola, poi <b>controlla e premi Salva</b>.</li>
            <li>Corregge i <b>refusi</b> e gli accordi scritti male (es. <code>[Maj7]</code> → <code>[Mimaj7]</code> dove è sicuro).</li>
            <li>Gli accordi scritti <b>sulla riga sopra</b> il testo li mette dentro il testo, tra [ ], nel punto giusto (le parti solo strumentali restano come sono).</li>
            <li><b>Completa gli accordi</b>: le strofe e i ritornelli che non li hanno li prendono da quelli uguali nel resto della canzone.</li>
        </ul>`,
    },
    {
        id: "tono", admin: true, icon: "bi-sliders", title: "Tono salvato, tono delle scalette, capotasto", views: [],
        body: `<ul>
            <li><b>Tono salvato</b> (editor: ${k("", "b")}/${k("", "#")} + Salva): è il tono della canzone per tutti, anche nei PDF.</li>
            <li><b>Tono della scaletta</b>: ogni canzone può avere il suo tono nella scaletta; se non lo scegli vale il tono salvato.</li>
            <li><b>Capotasto</b>: è di ogni telefono, non cambia la canzone per gli altri.</li>
        </ul>`,
    },
    {
        id: "proposte", admin: true, icon: "bi-inbox-fill", title: "Revisionare le proposte", views: ["view-proposals"],
        body: `<ul>
            <li>Area capi → <b>Revisiona proposte</b> (il numero rosso dice quante sono in attesa; arriva anche una mail al responsabile).</li>
            <li>Apri una proposta: correggi dati e testo (con l'anteprima riga per riga e il doppio tocco), poi ${k("bi-check-lg", "Salva e approva")} oppure rifiuta.</li>
        </ul>`,
    },
    {
        id: "segnalazioni", admin: true, icon: "bi-flag-fill", title: "Le segnalazioni", views: ["view-reports"],
        body: `<ul>
            <li>Area capi → <b>Segnalazioni</b>: cosa hanno segnalato e su quale canzone (arriva anche una mail).</li>
            <li>Apri la canzone, correggi e salva, poi segna la segnalazione come risolta: il pallino <span class="status-dot status-red" style="margin:0 2px"></span> rosso e l'avviso nella canzone spariscono.</li>
            <li>Il pallino accanto a ogni canzone (lo vedono solo i capi): <span class="status-dot status-green" style="margin:0 2px"></span> verde = nessuna segnalazione, <span class="status-dot status-yellow" style="margin:0 2px"></span> giallo = senza accordi, <span class="status-dot status-red" style="margin:0 2px"></span> rosso = segnalata.</li>
            <li>Nella pagina iniziale, sotto ogni sezione: quante canzoni sono a posto <span class="status-dot status-green" style="margin:0 2px"></span>, senza accordi <span class="status-dot status-yellow" style="margin:0 2px"></span> e segnalate <span class="status-dot status-red" style="margin:0 2px"></span>.</li>
        </ul>`,
    },
    {
        id: "sezioni", admin: true, icon: "bi-gear-wide-connected", title: "Gestione sezioni", views: ["view-manage-sections"],
        body: `<ul>
            <li>Area capi → <b>Sezioni</b>: ${k("bi-plus", "Nuova")} sezione, ${k("bi-pencil")} nome e copertina, frecce per l'ordine, elimina.</li>
            <li>L'ordine è quello della pagina iniziale e del canzoniere stampato.</li>
        </ul>`,
    },
    {
        id: "etichette", admin: true, icon: "bi-tags-fill", title: "Etichette delle canzoni", views: ["view-tags"],
        body: `<ul>
            <li>Le etichette dicono <b>quando</b> si canta una canzone: momenti della Messa, bans, fuoco, strada, preghiera, canti scout, branca (L/C, E/G, R/S). Servono per il filtro ${k("bi-funnel", "Momento e branca")} della ricerca.</li>
            <li>Area capi → <b>Etichette</b>: ${k("bi-stars")} sono proposte dell'app (da sezione, titolo, autore e parole del testo): ${k("bi-stars", "Aggiungi le proposte")} oppure tocca per aggiungere o togliere.</li>
            <li>Filtri: <i>Con proposte</i>, <i>Senza etichette</i>.</li>
        </ul>`,
    },
    {
        id: "controllo", admin: true, icon: "bi-clipboard2-pulse", title: "Controllo canzoni", views: ["view-doctor"],
        body: `<ul>
            <li>Area capi → <b>Controllo canzoni e backup</b>: trova le canzoni con problemi, divisi per tipo (refusi, accordi sopra il testo, accordi non riconosciuti, parentesi non chiuse, caratteri strani, titoli doppi, canzoni vuote o senza accordi...).</li>
            <li>Tocca un tipo per vedere le canzoni; dove si può, ${k("bi-magic", "Correggi automaticamente tutte")}.</li>
            <li>${k("bi-download", "Backup")} scarica tutte le canzoni in un file; ${k("bi-upload", "Ripristina")} rimette i testi da un backup.</li>
            <li><b>Backup automatici</b>: ogni 7 giorni, quando un capo apre l'app, il canzoniere si salva da solo nel database (si tengono gli ultimi 8). Nel riquadro in alto: ${k("bi-download")} scarica quel backup, ${k("bi-arrow-counterclockwise")} rimette i testi di quel giorno, ${k("bi-cloud-arrow-up", "Fai adesso")} ne fa uno subito.</li>
            <li>Se nel riquadro compare una <b>regola</b>, il database non permette ancora di salvare i backup: copiala con ${k("bi-clipboard", "Copia la regola")} e incollala nella console di Firebase (Firestore → Regole).</li>
            <li>Le copertine troppo pesanti si possono comprimere da qui (l'app si carica prima).</li>
        </ul>`,
    },
    {
        id: "registro", admin: true, icon: "bi-clock-history", title: "Ultime modifiche e annulla", views: ["view-log"],
        body: `<ul>
            <li>Area capi → <b>Ultime modifiche</b>: tutte le modifiche al canzoniere fatte da chiunque e da qualsiasi telefono, aggiornate in diretta (canzoni, sezioni, scalette, proposte).</li>
            <li>Ogni modifica si può <b>annullare entro 10 minuti</b>.</li>
            <li>Per le versioni più vecchie di una canzone: nell'editor ${k("bi-clock-history")} Cronologia.</li>
        </ul>`,
    },
    {
        id: "centro-stampe", admin: true, icon: "bi-printer-fill", title: "Centro stampe ed export", views: ["view-export"],
        body: `<ul>
            <li>Area capi → <b>Centro stampe (PDF)</b>: togli la spunta alle sezioni da escludere e trascinale per l'ordine; copertina generale e copertine delle sezioni.</li>
            <li>${k("bi-file-earmark-pdf-fill", "Stampa Canzoniere (PDF)")} con le opzioni di <i>Stampare in PDF</i>; poi Excel (.csv), lista semplice (.txt), sorgente LaTeX (.tex).</li>
            <li><b>Importare da TXT</b>: <code>SEZIONE: Nome</code> per creare una sezione, ogni canzone comincia con <code>1. Titolo</code>, volendo <code> - Autore: Nome</code>.</li>
        </ul>`,
    },
];

let sheet = null;

function currentContext() {
    const pv = document.getElementById("performView");
    if (pv && !pv.hidden) return "perform";
    const v = document.querySelector(".view-screen.active");
    return v ? v.id : "view-dashboard";
}

function topicFor(ctx, admin) {
    const list = TOPICS.filter(t => visibleFor(t, admin) && t.views.includes(ctx));
    // a pari pagina, per i capi prima l'argomento dei capi (es. editor: Modificare)
    return (admin ? list.find(t => t.admin) : null) || list.find(t => !t.admin) || null;
}

const visibleFor = (t, admin) => (t.admin ? admin : true) && !(t.guest && admin) && !(t.capi && admin);

function render(admin, openId) {
    const item = (t) => `<details class="g-topic${t.admin ? " g-admin" : ""}" data-id="${t.id}"${t.id === openId ? " open" : ""}>
            <summary><i class="bi ${t.icon}"></i><span>${t.title}</span>${t.admin ? '<span class="g-badge">capi</span>' : ""}</summary>
            <div class="g-body">${t.body}</div>
        </details>`;
    const general = TOPICS.filter(t => !t.admin && !t.capi && visibleFor(t, admin));   // "Entrare come capo" sta solo sotto "Per i capi"
    const capi = TOPICS.filter(t => (t.admin || t.capi) && visibleFor(t, admin));
    return `<div class="guide">
        <div class="g-search"><i class="bi bi-search"></i><input type="search" class="form-control" placeholder="Cerca nella guida (es. tono, PDF, diretta...)" aria-label="Cerca nella guida"></div>
        <button type="button" class="g-news" data-act="news"><i class="bi bi-stars"></i> Novità degli ultimi aggiornamenti <i class="bi bi-chevron-right ms-auto"></i></button>
        ${admin ? `<div class="g-group">Per i capi</div>${capi.map(item).join("")}<div class="g-group">Per tutti</div>` : ""}
        ${general.map(item).join("")}
        ${!admin ? `<div class="g-group">Per i capi</div>${capi.map(item).join("")}` : ""}
        <p class="g-empty" hidden>Nessun argomento con queste parole.</p>
        <p class="g-foot">Il punto di domanda in alto apre sempre la guida sulla pagina in cui sei.</p>
    </div>`;
}

export function openGuide(topicId) {
    const admin = document.body.classList.contains("user-admin");
    const openId = topicId || (topicFor(currentContext(), admin) || {}).id || null;
    try { localStorage.setItem("guideSeen", "1"); } catch (e) { /* niente */ }
    document.querySelectorAll(".guide-btn").forEach(b => b.classList.remove("guide-new"));
    if (sheet) { try { sheet.close(); } catch (e) { /* niente */ } }
    sheet = openSheet({ title: "Guida", wide: true, html: render(admin, openId), onClose: () => { sheet = null; } });
    const body = sheet.body;
    const target = openId && body.querySelector(`[data-id="${openId}"]`);
    // l'argomento della pagina in cima, sotto la ricerca (che resta ferma in alto)
    if (target) requestAnimationFrame(() => {
        const sc = target.closest(".app-sheet") || body;
        const top = target.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
        const search = body.querySelector(".g-search");
        sc.scrollTop = Math.max(0, top - (search ? search.offsetHeight + 14 : 0));
    });
    // un argomento aperto alla volta (si legge meglio sul telefono)
    body.addEventListener("toggle", (e) => {
        const d = e.target;
        if (d.matches && d.matches("details.g-topic") && d.open && !body.querySelector(".g-search input").value.trim())
            body.querySelectorAll("details.g-topic[open]").forEach(o => { if (o !== d) o.open = false; });
    }, true);
    body.querySelector("[data-act=news]").addEventListener("click", () => { sheet.close(); setTimeout(() => window.openNews && window.openNews(), 50); });
    const input = body.querySelector(".g-search input");
    input.addEventListener("input", () => {
        const words = input.value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/).filter(Boolean);
        let shown = 0;
        body.querySelectorAll("details.g-topic").forEach(d => {
            const text = d.textContent.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const ok = words.every(w => text.includes(w));
            d.hidden = !ok;
            d.open = ok && words.length > 0;
            if (ok) shown++;
        });
        body.querySelectorAll(".g-group").forEach(g => { g.hidden = words.length > 0; });
        body.querySelector(".g-empty").hidden = shown > 0;
        if (!words.length && openId) { const t = body.querySelector(`[data-id="${openId}"]`); if (t) t.open = true; }
    });
}

window.openGuide = openGuide;

// la prima volta il punto di domanda ha un pallino, finché non apri la guida
function start() {
    let seen = false;
    try { seen = localStorage.getItem("guideSeen") === "1"; } catch (e) { /* niente */ }
    if (!seen) document.querySelectorAll(".guide-btn").forEach(b => b.classList.add("guide-new"));
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
