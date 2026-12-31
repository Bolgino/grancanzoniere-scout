// --- CREDITI E FONTI ---------------------------------------------------------------------------------------
// Una pagina (menu → Aiuto e app → Crediti e fonti) con tutto quello che l'app usa e che va citato: da dove
// vengono i dati del cielo, i metodi di calcolo, le fonti delle curiosità e delle veglie, le librerie open source
// con la loro licenza. Il testo completo delle licenze dei dati del cielo è in LICENZE-CIELO.txt.

import { openSheet } from "./ui.js";
import { SOURCES } from "./universo-dati.js";

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const a = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);

// [testo, link (facoltativo), nota]
export const CREDITS = [
    { title: "Il cielo: stelle e costellazioni", icon: "bi-stars", items: [
        ["d3-celestial di Olaf Frohn (licenza BSD-3): da qui vengono stelle, figure e confini delle costellazioni, nomi e forma della Via Lattea", "https://github.com/ofrohn/d3-celestial", "Testo della licenza nel file LICENZE-CIELO.txt"],
        ["Stelle: catalogo Hipparcos dell'ESA, nella raccolta XHIP (Anderson e Francis, 2012, VizieR V/137D)", "http://cdsarc.u-strasbg.fr/viz-bin/Cat?V/137D"],
        ["Figure delle costellazioni: pagina delle costellazioni dell'Unione Astronomica Internazionale (IAU)", "http://www.iau.org/public/themes/constellations/"],
        ["Confini delle costellazioni: Davenhall e Leggett, Catalogue of Constellation Boundary Data (1989, VizieR VI/49)", "http://vizier.cfa.harvard.edu/viz-bin/Cat?VI/49"],
        ["Via Lattea: Milky Way Outline Catalog di José R. Vieira", "http://www.skymap.com/milkyway_cat.htm"],
        ["In che costellazione cade un punto: N. G. Roman, «Identification of a Constellation from a Position», PASP 99, 695 (1987), CDS VI/42"],
        ["Distanze delle stelle: catalogo Hipparcos tramite il database HYG di David Nash (licenza CC BY-SA 4.0); la tabella delle distanze dell'app, presa da lì, è sotto la stessa licenza", "https://github.com/astronexus/HYG-Database"],
        ["Distanze di Pleiadi, Nebulosa di Orione, Presepe e Galassia di Andromeda: schede NASA del catalogo di Messier", "https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-31/"],
    ] },
    { title: "Il cielo: i calcoli", icon: "bi-calculator", items: [
        ["Pianeti: E. M. Standish, «Keplerian Elements for Approximate Positions of the Major Planets» (NASA JPL)", "https://ssd.jpl.nasa.gov/?planet_pos"],
        ["Luna: formula breve dell'Astronomical Almanac (U.S. Naval Observatory e HM Nautical Almanac Office)"],
        ["Precessione (il lento giro dell'asse terrestre): sistema IAU 1976, Lieske e altri, Astronomy & Astrophysics 58, 1 (1977)"],
        ["Rifrazione dell'aria vicino all'orizzonte: G. G. Bennett, Journal of Navigation 35, 255 (1982)"],
        ["Stelle cadenti (date degli sciami): calendario dell'International Meteor Organization (IMO)", "https://www.imo.net/resources/calendar/"],
        ["Misurare il cielo con la mano (un pugno ≈ 10 gradi): NASA Chandra e NASA JPL Night Sky Network", "https://nightsky.jpl.nasa.gov/news/236"],
        ["Le posizioni calcolate dall'app sono state confrontate con Astropy: stelle entro mezzo primo d'arco, pianeti entro pochi primi, Luna entro qualche primo.", "https://www.astropy.org/"],
    ] },
    { title: "L'universo: curiosità e veglie", icon: "bi-rocket-takeoff", note: "Testi scritti per l'app con parole nostre; i numeri vengono da queste fonti (controllati a dicembre 2026).", items: "SOURCES" },
    { title: "Strumenti per suonare", icon: "bi-music-note-beamed", items: [
        ["Accordatore: metodo di McLeod e Wyvill, «A smarter way to find pitch» (International Computer Music Conference, 2005)"],
        ["Codici QR: costruiti come dice lo standard ISO/IEC 18004"],
        ["Diagrammi degli accordi per chitarra, ukulele e pianoforte: disegnati dall'app"],
    ] },
    { title: "Librerie open source", icon: "bi-box-seam", items: [
        ["Bootstrap 5.3 (licenza MIT)", "https://getbootstrap.com/"],
        ["Bootstrap Icons 1.10 (licenza MIT)", "https://icons.getbootstrap.com/"],
        ["jsPDF 2.5 per i PDF (licenza MIT)", "https://github.com/parallax/jsPDF"],
        ["Firebase di Google per il database delle canzoni (licenza Apache 2.0)", "https://firebase.google.com/"],
        ["PDF.js di Mozilla per leggere i PDF delle canzoni (licenza Apache 2.0)", "https://mozilla.github.io/pdf.js/"],
        ["Tesseract.js per leggere il testo dalle foto (licenza Apache 2.0)", "https://github.com/naptha/tesseract.js"],
    ] },
];

export function openCredits() {
    const section = (s) => {
        const items = s.items === "SOURCES" ? Object.values(SOURCES).map(x => [x.n, x.u]) : s.items;
        return `<section class="cred-sec"><h6><i class="bi ${s.icon}"></i> ${esc(s.title)}</h6>
            ${s.note ? `<p class="cred-note">${esc(s.note)}</p>` : ""}
            <ul>${items.map(([t, u, n]) => `<li>${a(u, t)}${n ? `<div class="cred-note">${esc(n)}</div>` : ""}</li>`).join("")}</ul></section>`;
    };
    return openSheet({ title: "Crediti e fonti", wide: true, html: `<div class="cred">
        <p class="cred-lead">Qui c'è tutto quello che l'app usa e che va citato: da dove vengono i dati, i metodi di calcolo e le librerie, ciascuno con la sua licenza.</p>
        ${CREDITS.map(section).join("")}
        <section class="cred-sec"><h6><i class="bi bi-shield-lock"></i> I tuoi dati</h6><ul>
            <li>La posizione del telefono si usa solo se la permetti: resta salvata sul telefono, arrotondata a circa un chilometro, e serve solo per disegnare il cielo. Non viene mandata al database né ad altri siti.</li>
            <li>Sulle carte del cielo scaricate il posto è scritto solo in modo approssimato (al decimo di grado), a meno che tu non sia a Feltre.</li>
            <li>I link alle fonti si aprono solo se li tocchi.</li>
        </ul></section>
        <p class="cred-note"><a href="LICENZE-CIELO.txt" target="_blank" rel="noopener">Testo completo delle licenze dei dati del cielo</a></p>
    </div>` });
}
