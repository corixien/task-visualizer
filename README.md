# Task Visualizer

Eine große To-do-Liste als Board: jeder Task ist eine Karte, die du abhaken kannst.

## Features

- **Plus oben rechts** legt eine neue Task-Karte an, die direkt zum Schreiben bereit ist.
- **Karte anklicken** öffnet den Bearbeitungsmodus: Schriftgröße, **fett**, *kursiv*, Farbe. Mit „Fertig“ oder `Esc` wieder raus.
- **Karte verschieben**: einfach ziehen. **Größe ändern**: Ecke unten rechts ziehen.
- **Abhaken**: Kreis links in der Karte. Erledigte Karten bleiben durchgestrichen auf dem Board.
- **Erledigte archivieren** räumt alle abgehakten Karten ins Archiv.
- **Archiv** (Switch oben): Karten mit „Zurück aufs Board“ holen oder endgültig löschen.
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
| `public/app.js` | Board, Karten, Editor, Archiv |
| `test/server.test.js` | Tests für API und statische Auslieferung |
| `data/board.json` | Deine Daten (nicht im Git) |

## Datenmodell

```json
{
  "cards": [{ "id": "…", "x": 40, "y": 40, "w": 270, "h": 120, "color": "orange", "done": false, "html": "Text" }],
  "archive": [{ "id": "…", "html": "Text", "archivedAt": 1700000000000 }]
}
```

Die Daten sichern, wenn du nichts verlieren willst: `data/board.json` kopieren.
