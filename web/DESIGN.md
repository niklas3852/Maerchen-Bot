# Marmeladenoma · Corporate Design

## Visuelle Leitidee

Ein warmes Marmeladenglas auf winterlichem Papier: Beerenrot und Marmeladenorange tragen die Marke, Tannengrün schafft den Weihnachtsrahmen, Creme und Papierstruktur sorgen für Ruhe statt Kitsch.

Es werden bewusst **keine KI-generierten Motive, Stockfotos oder generischen Illustrationen** eingesetzt. Die Marke entsteht aus eigenständigen CSS-Flächen, einer handgezeichneten Vektor-Wortmarke und ruhigen Materialfarben.

## Inhaltsrhythmus

1. **Orientierung:** Name, Saison, Navigation und der nächste sinnvolle Schritt.
2. **Arbeitsfläche:** Einsendungen, Entwürfe und klar lesbare Status.
3. **Fokus:** Ein Editor mit einer echten Discord-nahen Vorschau.
4. **Vertrauen:** Privatsphäre und der Hinweis, dass erst die bewusste Einsendung etwas an das Team weitergibt.

## Interaktionsprinzipien

- Beim Laden steigen Navigation, Inhalt und Vorschau nacheinander ruhig ein.
- Aktive Einträge verschieben sich minimal in den Vordergrund; Statusfarben bleiben funktional und nicht dekorativ.
- Die winterlichen Randmotive bewegen sich nur sehr langsam und werden bei `prefers-reduced-motion` vollständig abgeschaltet.

## Tokens

| Rolle | Token | Verwendung |
| --- | --- | --- |
| Markenfarbe | `--berry-700` | Wortmarke, Fokus, primäre Aktionen |
| Wärme/Aktion | `--orange-500` | saisonale Akzente, Hinweislinien |
| Weihnachtsrahmen | `--pine-700` | Navigation, positive/aktive Zustände |
| Oberfläche | `--paper` | primäre Arbeitsfläche |
| Typografie | `--ink`, `--ink-soft` | Inhalt und sekundäre Information |
| Erfolg | `--pine-500` | Veröffentlichung / Annahme |
| Warnung | `--orange-600` | Prüfung und Entwurf |
| Ablehnung | `--danger` | Ablehnung und destruktive Aktionen |

Die vollständigen Farb-, Radius-, Schatten-, Typografie- und Bewegungs-Token liegen in `src/design/tokens.css`.

## Komponentenregeln

- **Buttons:** Ein ausgefüllter Primärbutton je Bereich; Sekundäraktionen bleiben textbasiert oder transparent.
- **Status:** Farbe wird immer durch Punkt und Klartext ergänzt.
- **Formulare:** sichtbare Labels, 44px Mindesthöhe, klarer Fokuszustand.
- **Flächen:** Keine Kachelwand. Nur Editor, Vorschau und Upload sind als echte Arbeitsflächen gerahmt.
- **Vorschau:** Die Discord-nahe Darstellung ist explizit als Vorschau markiert und nicht als zweites Produktdesign.

## Prüfkriterien

- Kontrast und Fokus sind per Tastatur sichtbar.
- Die Gestaltung funktioniert ohne Dekor auf 320px Breite.
- Animationen werden bei reduzierter Bewegung entfernt.
- Produktstatus ist ohne Farbe allein verständlich.
