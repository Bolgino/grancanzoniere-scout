# GranCanzoniere scout: note per chi modifica l'app

- File di testo con fine riga CRLF (Windows): mantenerli così.
- A ogni modifica pubblicata:
  - alzare `script.js?v=N` in `index.html` e `CACHE_NAME` in `service-worker.js` (e aggiungere lì i file .js nuovi);
  - in `novita.js` alzare `APP_VERSION` (= N) e aggiungere in cima a `NEWS` le novità della versione,
    con `who`: "tutti" | "capi" (solo admin) | "utenti" (solo chi non è admin) e `guide` = argomento della guida;
  - se cambia il modo di usare qualcosa, aggiornare l'argomento in `guide.js` (il punto di domanda).
- Le funzioni che ci sono già non vanno cambiate senza motivo: aggiungere, non stravolgere.