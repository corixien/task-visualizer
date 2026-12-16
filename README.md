# Task Visualizer

Ein lokales Korkbrett für Sticky-Notes und Tasks. Läuft im Browser auf `localhost`.

## Features

- **Plus-Button** oben rechts legt eine neue Notiz an.
- **Notizen verschieben** per Griff in der oberen Leiste, **Größe ändern** per Ecke unten rechts.
- **Bearbeiten**: Auf „Bearbeiten“ klicken (oder auf den Text), dann Schriftgröße, **fett**, *kursiv*, Absätze, Aufzählungen und Tasks. Mit „Fertig“ oder `Esc` wieder raus.
- **Farben** pro Notiz: Orange, Hellgrau, Grau, Dunkelgrau.
- **Tasks** sind Checkboxen in einer Notiz. Abgehakte Tasks bleiben durchgestrichen auf dem Board, bis du „Erledigte archivieren“ klickst.
- **Archiv** (zweite Seite, Switch oben): erledigte Tasks, mit „Zurück aufs Board“ oder „Löschen“.
- **Speicherung** automatisch in `data/board.json` über einen kleinen Node-Server.

## Starten

Voraussetzung: [Node.js](https://nodejs.org) 18 oder neuer. Keine Abhängigkeiten, kein `npm install` nötig.

```powershell
npm start
```

Dann im Browser öffnen: <http://localhost:3000>

Anderer Port: `$env:PORT=4000; npm start`

## Tests

```powershell
npm test
```

## Struktur

| Pfad | Inhalt |
| --- | --- |
| `server.js` | Node-Server: liefert `public/` aus und speichert das Board (`GET`/`PUT /api/board`) |
| `public/index.html` | Seitenstruktur |
| `public/styles.css` | Theme und Layout |
| `public/app.js` | Board, Editor, Tasks, Archiv |
| `test/server.test.js` | Tests für API und statische Auslieferung |
| `data/board.json` | Deine Daten (wird nicht ins Git committed) |

## Datensicherung

Die Daten liegen in `data/board.json`. Diese Datei sichern, wenn du nichts verlieren willst.
