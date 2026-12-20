// --- MENU A TENDINA TUTTI UGUALI -------------------------------------------------------------------------
// Ogni <select> dell'app diventa un bottone con la freccia: toccandolo si apre un menu scuro, con lo stesso
// stile delle altre finestre dell'app, uguale su telefono e computer. Il <select> vero resta nella pagina
// (nascosto) e tiene il valore: il resto del codice continua a leggere e scrivere .value, a riempirlo di
// <option> e a ricevere "change" esattamente come prima.
// Un <select> con data-native resta quello normale del telefono.

const states = new WeakMap();      // select -> stato
const buttons = new WeakSet();     // bottoni creati qui (per riconoscere copie "morte" rifatte da innerHTML +=)
let open = null;                   // { st, menu, items, active, host }
let suppressClickUntil = 0;
let typed = "", typedAt = 0;
let uid = 0;

const optionText = (o) => (o.label || o.textContent || "").replace(/\s+/g, " ").trim();
const SKIP_CLASS = /^(form-select|bg-|text-|border|app-select)/;

function enhance(sel) {
    if (!sel || sel.tagName !== "SELECT" || states.has(sel)) return;
    if (sel.multiple || sel.size > 1 || sel.hasAttribute("data-native")) return;
    // copia lasciata da un innerHTML += (senza più i suoi comandi): la tolgo
    const next = sel.nextElementSibling;
    if (next && next.classList.contains("app-select-btn") && !buttons.has(next)) next.remove();

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "app-select-btn";
    buttons.add(btn);
    sel.classList.forEach(c => { if (!SKIP_CLASS.test(c)) btn.classList.add(c); });
    if (sel.classList.contains("form-select-sm")) btn.classList.add("sm");
    if (sel.classList.contains("form-select-lg")) btn.classList.add("lg");
    btn.setAttribute("aria-haspopup", "listbox");
    btn.setAttribute("aria-expanded", "false");
    btn.innerHTML = '<span class="app-select-label"></span><i class="bi bi-chevron-down app-select-caret" aria-hidden="true"></i>';
    if (sel.title) btn.title = sel.title;
    sel.classList.add("app-select-native");
    sel.after(btn);

    const st = { sel, btn, refresh: () => {} };
    st.refresh = () => {
        const o = sel.options[sel.selectedIndex];
        btn.querySelector(".app-select-label").textContent = o ? optionText(o) : "";
        btn.classList.toggle("empty", !o || o.value === "");
        btn.disabled = sel.disabled;
        btn.hidden = sel.hidden || sel.style.display === "none";
        if (open && open.st === st) renderItems();
    };
    states.set(sel, st);

    // valore cambiato dal codice (sel.value = ..., sel.selectedIndex = ...): aggiorno la scritta
    ["value", "selectedIndex"].forEach(prop => {
        const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, prop);
        if (!d || !d.set) return;
        Object.defineProperty(sel, prop, {
            configurable: true,
            get() { return d.get.call(this); },
            set(v) { d.set.call(this, v); st.refresh(); },
        });
    });
    // opzioni aggiunte / tolte / rinominate, select disattivato o nascosto
    new MutationObserver(() => st.refresh()).observe(sel, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ["disabled", "selected", "label", "style", "hidden"],
    });
    sel.addEventListener("change", st.refresh);
    sel.addEventListener("input", st.refresh);
    const form = sel.form;
    if (form) form.addEventListener("reset", () => setTimeout(st.refresh, 0));

    // le etichette <label for="..."> portano al menu
    if (sel.id) {
        const lab = `${sel.id}-label`;
        document.querySelectorAll(`label[for="${CSS.escape(sel.id)}"]`).forEach(l => {
            if (!l.id) l.id = lab;
            if (!btn.id) btn.id = `app-select-${++uid}`;
            btn.setAttribute("aria-labelledby", `${l.id} ${btn.id}`);
            l.addEventListener("click", (e) => { e.preventDefault(); btn.focus(); });
        });
    }

    btn.addEventListener("click", () => {
        if (Date.now() < suppressClickUntil) return;
        if (open && open.st === st) close(); else openMenu(st);
    });
    btn.addEventListener("keydown", (e) => {
        if (open && open.st === st) return;     // gestito sotto (tastiera col menu aperto)
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); openMenu(st); }
    });
    st.refresh();
}

function enhanceIn(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.tagName === "SELECT") return enhance(root);
    if (root.getElementsByTagName("select").length) root.querySelectorAll("select").forEach(enhance);
}

// --- MENU APERTO ----------------------------------------------------------------------------------------
function renderItems() {
    const { st, menu } = open;
    const sel = st.sel;
    const items = [];
    let html = "";
    const optHtml = (o) => {
        const i = o.index;
        items[i] = !o.disabled;
        return `<div class="app-select-option${o.disabled ? " disabled" : ""}${i === sel.selectedIndex ? " selected" : ""}" role="option"
            id="${menu.id}-o${i}" data-i="${i}" aria-selected="${i === sel.selectedIndex}"${o.disabled ? ' aria-disabled="true"' : ""}>
            <span class="app-select-text"></span><i class="bi bi-check2" aria-hidden="true"></i></div>`;
    };
    [...sel.children].forEach(ch => {
        if (ch.tagName === "OPTGROUP") {
            html += `<div class="app-select-group" role="presentation"></div>`;
            [...ch.children].forEach(o => { if (o.tagName === "OPTION") html += optHtml(o); });
        } else if (ch.tagName === "OPTION") html += optHtml(ch);
    });
    menu.innerHTML = html || '<div class="app-select-empty">Nessuna scelta</div>';
    // testi messi con textContent (niente HTML dalle opzioni)
    menu.querySelectorAll(".app-select-option").forEach(el => { el.querySelector(".app-select-text").textContent = optionText(sel.options[+el.dataset.i]); });
    let g = 0;
    const groups = [...sel.children].filter(c => c.tagName === "OPTGROUP");
    menu.querySelectorAll(".app-select-group").forEach(el => { el.textContent = groups[g++].label || ""; });
    open.items = items;
    setActive(sel.selectedIndex >= 0 && items[sel.selectedIndex] ? sel.selectedIndex : firstEnabled(1, -1), false);
}

function firstEnabled(dir, from) {
    const items = open.items, n = open.st.sel.options.length;
    for (let i = from + dir; i >= 0 && i < n; i += dir) if (items[i]) return i;
    return open.active ?? -1;
}

function setActive(i, scroll = true) {
    if (!open) return;
    open.active = i;
    open.menu.querySelectorAll(".app-select-option.active").forEach(el => el.classList.remove("active"));
    const el = i >= 0 ? open.menu.querySelector(`[data-i="${i}"]`) : null;
    if (el) {
        el.classList.add("active");
        open.st.btn.setAttribute("aria-activedescendant", el.id);
        if (scroll) el.scrollIntoView({ block: "nearest" });
    }
}

function position() {
    if (!open) return;
    const { st, menu } = open;
    if (!st.btn.isConnected) return close();
    const r = st.btn.getBoundingClientRect();
    if (!r.width && !r.height) return close();
    const vv = window.visualViewport;
    const vw = vv ? vv.width : window.innerWidth, vh = vv ? vv.height : window.innerHeight;
    const gap = 6, margin = 8;
    menu.style.maxHeight = "none";
    menu.style.minWidth = Math.min(r.width, vw - 2 * margin) + "px";
    const natural = Math.min(menu.scrollHeight, 340);
    const below = vh - r.bottom - gap - margin, above = r.top - gap - margin;
    const up = below < Math.min(natural, 220) && above > below;
    const maxH = Math.max(100, Math.min(340, up ? above : below));
    menu.style.maxHeight = maxH + "px";
    const h = Math.min(menu.scrollHeight, maxH);
    let top = up ? r.top - gap - h : r.bottom + gap;
    let left = Math.min(Math.max(margin, r.left), Math.max(margin, vw - margin - menu.offsetWidth));
    menu.style.top = top + "px"; menu.style.left = left + "px";
    // se un contenitore sposta gli elementi "fixed", correggo
    const m = menu.getBoundingClientRect();
    if (Math.abs(m.top - top) > 1 || Math.abs(m.left - left) > 1) {
        menu.style.top = (top + (top - m.top)) + "px";
        menu.style.left = (left + (left - m.left)) + "px";
    }
    menu.classList.toggle("above", up);
}

function openMenu(st) {
    close();
    if (st.btn.disabled) return;
    const host = st.btn.closest(".modal, .offcanvas, .app-sheet-overlay, .app-dialog-overlay") || document.body;
    const menu = document.createElement("div");
    menu.className = "app-select-menu";
    menu.id = `app-select-menu-${++uid}`;
    menu.setAttribute("role", "listbox");
    host.appendChild(menu);
    open = { st, menu, items: [], active: -1, host };
    renderItems();
    position();
    setActive(open.active, true);
    st.btn.classList.add("open");
    st.btn.setAttribute("aria-expanded", "true");
    st.btn.setAttribute("aria-controls", menu.id);
    requestAnimationFrame(() => menu.classList.add("shown"));

    menu.addEventListener("click", (e) => {
        const el = e.target.closest(".app-select-option");
        if (el && !el.classList.contains("disabled")) pick(+el.dataset.i);
    });
    menu.addEventListener("pointermove", (e) => {
        const el = e.target.closest(".app-select-option");
        if (el && !el.classList.contains("disabled") && +el.dataset.i !== open.active) setActive(+el.dataset.i, false);
    });
    // il tocco sul menu non deve togliere il fuoco al bottone (tastiera e lettori di schermo)
    menu.addEventListener("mousedown", (e) => e.preventDefault());
}

function close() {
    if (!open) return;
    const { st, menu } = open;
    open = null;
    st.btn.classList.remove("open");
    st.btn.setAttribute("aria-expanded", "false");
    st.btn.removeAttribute("aria-activedescendant");
    menu.classList.remove("shown");
    setTimeout(() => menu.remove(), 150);
}

function pick(i) {
    if (!open) return;
    const { st } = open;
    const sel = st.sel;
    const changed = sel.selectedIndex !== i;
    close();
    if (changed) {
        sel.selectedIndex = i;
        sel.dispatchEvent(new Event("input", { bubbles: true }));
        sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    try { st.btn.focus({ preventScroll: true }); } catch (e) { /* niente */ }
}

// Tastiera col menu aperto: prima di tutto il resto (così Esc chiude il menu e non la finestra sotto)
window.addEventListener("keydown", (e) => {
    if (!open) return;
    const k = e.key, n = open.st.sel.options.length;
    const stop = () => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    if (k === "Escape") { stop(); const b = open.st.btn; close(); b.focus(); }
    else if (k === "Tab") close();
    else if (k === "ArrowDown") { stop(); setActive(firstEnabled(1, open.active)); }
    else if (k === "ArrowUp") { stop(); setActive(firstEnabled(-1, open.active)); }
    else if (k === "Home") { stop(); setActive(firstEnabled(1, -1)); }
    else if (k === "End") { stop(); setActive(firstEnabled(-1, n)); }
    else if (k === "PageDown") { stop(); let i = open.active; for (let s = 0; s < 6; s++) i = firstEnabled(1, i); setActive(i); }
    else if (k === "PageUp") { stop(); let i = open.active; for (let s = 0; s < 6; s++) i = firstEnabled(-1, i); setActive(i); }
    else if (k === "Enter" || k === " ") {
        stop();
        suppressClickUntil = Date.now() + 400;   // il bottone non deve riaprire il menu al rilascio del tasto
        if (open.active >= 0) pick(open.active); else close();
    } else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // scrivi le prime lettere per saltare a una voce
        stop();
        const now = Date.now();
        typed = (now - typedAt > 700 ? "" : typed) + k.toLowerCase();
        typedAt = now;
        const opts = [...open.st.sel.options];
        const start = typed.length === 1 ? open.active + 1 : open.active;
        for (let s = 0; s < opts.length; s++) {
            const i = (start + s + opts.length) % opts.length;
            if (open.items[i] && optionText(opts[i]).toLowerCase().startsWith(typed)) { setActive(i); break; }
        }
    }
}, true);

// tocco fuori dal menu: chiude
window.addEventListener("pointerdown", (e) => {
    if (!open) return;
    if (open.menu.contains(e.target) || open.st.btn.contains(e.target)) return;
    close();
}, true);
window.addEventListener("resize", position);
window.addEventListener("scroll", (e) => { if (open && !open.menu.contains(e.target)) position(); }, true);
if (window.visualViewport) window.visualViewport.addEventListener("resize", position);

// --- AVVIO: i select già nella pagina e quelli che l'app aggiunge dopo ------------------------------------
function start() {
    enhanceIn(document.body);
    new MutationObserver((muts) => {
        for (const m of muts) for (const nd of m.addedNodes) if (nd.nodeType === 1) enhanceIn(nd);
    }).observe(document.body, { childList: true, subtree: true });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();

export const closeSelectMenu = close;
