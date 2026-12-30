---
plugin: three-d-codeblocks
bereich: reference
summary: "Alle Codeblöcke, Blockschlüssel, Dateiformate, Einstellungen und Befehle des Plugins."
---

# Referenz

Alle Codeblöcke, Blockschlüssel, Dateiformate, Einstellungen und Befehle samt ihren Grenzen. Die Schritte zu einer Aufgabe stehen in den [Anleitungen](how-to.de.md), die Gründe in den [Hintergründen](explanation.de.md). Also in [English](reference.md).

## Wege, ein Modell zu zeigen

| Weg | Was du schreibst oder tust | Speichert eine Kameraansicht | Bearbeiten |
|---|---|---|---|
| Datei öffnen | Eine Modelldatei im Datei-Explorer anklicken | nein | glTF/GLB, nur in der Seitenleiste; `.shapes` in eigener Ansicht |
| Einbetten | `![[modell.glb]]`, mit `\|300` für die Höhe | nein | glTF/GLB, nur in der Seitenleiste |
| `3d`-Block | Ein Verweis auf eine Datei | ja | glTF/GLB, Werkzeugleiste oder Seitenleiste |
| `gltf`-Block | glTF-JSON in der Notiz | nein | nein |
| `shapes`-Block | Ein Teil je Zeile | mit der Kopfzeile `view:` | Teile verschieben und skalieren |
| `shader`-Block | Ein GLSL-Fragment-Shader | nein | nein |

Die Einbettung einer Datei, die Text enthält (etwa `.gltf`, `.obj` oder `.shapes`), hat oben den Umschalter **Modell | Text | Geteilt**. Der Text ist nur lesbar, mit **Text kopieren** und **Datei öffnen** (**Bearbeiten** bei `.shapes`). Gezeigt werden nur die ersten 200.000 Zeichen; **Text kopieren** nimmt alle. Binärdateien haben keinen Umschalter.

## Blockschlüssel (`3d`)

| Schlüssel | Pflicht | Bedeutung |
|---|---|---|
| `file:` | ja | Pfad zum Modell, aufgelöst wie ein Wikilink. Eine Zeile ohne Schlüssel gilt als Pfad |
| `height:` | nein | Höhe der Ansicht in Pixeln, größer als 0 (sonst die Einstellung **Standardhöhe**) |
| `title:` | nein | Überschrift über der Ansicht |
| `view:` | nein | `front`, `back`, `left`, `right`, `top`, `bottom`, `iso`, drei Zahlen `azimuth,elevation,distance` oder `camera:<name>` |

- `azimuth` ist 0 bis 359 Grad (0 blickt von vorn, +Z), `elevation` -89 bis 89 Grad, `distance` ein Vielfaches des Einpass-Abstands und größer als 0.
- `camera:<name>` nutzt eine Kamera aus einer glTF- oder GLB-Datei. Gesucht wird erst in den Knotennamen, dann in den Kameranamen, ohne Groß-/Kleinschreibung. Orthografische Kameras werden nicht unterstützt. Ein fehlender Name wird unter der Ansicht gemeldet, und das Modell wird eingepasst.
- Unbekannte Schlüssel werden unter der Ansicht gemeldet. Steht `file:` zweimal da, zählt das letzte.

Der `shapes`-Block kennt die Kopfzeilen `title`, `height` und `view`, siehe [Modellieren mit Formen](modelling-with-shapes.de.md#kopf). Der `gltf`-Block hat keine Schlüssel: Alles zwischen den Zäunen ist das Modell.

## Dateiformate und ihre Grenzen

| Endung | Was du bekommst | Grenzen |
|---|---|---|
| `.glb`, `.gltf` | Materialien, Kameras und Animationen der Datei | Keine Draco-Kompression; Meshopt geht |
| `.shapes` | Quader, Zylinder, Kugeln und Kegel aus Text | Siehe [Modellieren mit Formen](modelling-with-shapes.de.md) |
| `.stl` | Farben je Fläche, wenn die Datei sie hat, sonst eine Theme-Farbe | Das Format kennt keine Materialien |
| `.3mf` | Farben und Materialien der Datei | Z-oben, wird nach Y-oben gedreht |
| `.obj` | Materialien der darin genannten `.mtl`-Datei (`mtllib`), neben dem Modell gesucht; sonst eine Theme-Farbe | Für `.mtl` und Texturen werden nur Dateien aus dem Vault geladen, nie Web-Adressen |
| `.ply` | Flächen mit den Farben der Datei | Ohne Flächen als Punktwolke |
| `.gcode` | Der Druckweg als Linien (Leerfahrten rot, Extrusion grün) | Kein Körper; die Kamera passt den Weg ein |
| `.xyz`, `.pcd` | Punktwolken mit Dateifarben oder Theme-Farbe | Die Punktgröße richtet sich nach der Ausdehnung |
| `.glsl`, `.frag` | Shader als Bild und Text, siehe [Shader](#shader) | Keine Texturen oder Puffer |

- Eine Datei ohne Geometrie wird als nicht ladbar gemeldet.
- Eine `.gltf` lädt ihre `.bin` und Texturen aus dem Vault, relativ zur Datei. Fehlende oder abgelehnte Dateien werden unter der Ansicht genannt.
- Web-Adressen in einer `.gltf`-Datei oder einem `gltf`-Block werden nur mit **Externe Ressourcen erlauben** geladen.
- Ein `gltf`-Block kann kein binäres `.glb` enthalten.

## Kamera und Bearbeitungsmodus im Einzelnen

- Eine Kamera der Datei liefert Position, Blickrichtung und Bildwinkel; gedreht wird dann um den Punkt, auf den sie blickt. Namen mit Leerzeichen gehen (`view: camera:Schnitt A`). Ein fehlender Name wird samt den vorhandenen Namen gemeldet.
- **Zurück zur gespeicherten Ansicht** (Werkzeugleiste und Seitenleiste, neben **Einpassen**; der Knopf der Seitenleiste heißt **Gespeicherte Ansicht**) dreht das Modell eines `3d`-Blocks, oder eines `shapes`-Blocks mit der Kopfzeile `view:`, auf diese Ansicht zurück. Ein `3d`-Block ohne `view:` zeigt ihn ausgegraut.
- Der Bearbeitungsmodus verschiebt und skaliert nur: keine Drehung, keine Mehrfachauswahl, kein schrittweises Rückgängig. **Knoten zurücksetzen** betrifft den gewählten Knoten, **Änderungen speichern** und **Änderungen verwerfen** die ganze Sitzung; beim Verlassen mit ungesicherten Änderungen wird gefragt.
- STL-Dateien und `gltf`-Blöcke lassen sich nicht bearbeiten. Knoten, die sich ein Mesh teilen, sind gesperrt.
- Beim erneuten Bearbeiten wird die Änderungsdatei nach Knotennamen auf das aktuelle Original angewendet; was nicht mehr passt, nennt eine Meldung.

## Animationen

Ein glTF- oder GLB-Modell mit Animationen bekommt unten links in der Ansicht den Knopf **Animation abspielen**. Nichts startet von selbst. Bei mehreren Spuren wählst du eine in der Auswahlliste. **Animation anhalten** hält die Stellung. Der Bearbeitungsmodus stoppt die Animation und stellt die Ausgangshaltung wieder her.

## Shader

Ein `shader`-Block oder eine geöffnete oder eingebettete `.glsl`/`.frag`-Datei führt einen GLSL-ES-3.0-Fragment-Shader im Shadertoy-Stil aus: Schreib `void mainImage(out vec4 fragColor, in vec2 fragCoord)`. Gesetzt werden `iResolution`, `iTime`, `iTimeDelta`, `iFrame`, `iMouse` und `iDate`.

- Kompiliert wird erst nach einem Klick auf **Shader ausführen**. Dann erscheint ein Standbild zur Zeit 0; **Animation abspielen** startet, **Ab Zeit 0 neu beginnen** setzt zurück. Ziehen auf dem Bild setzt `iMouse`.
- Ein Fehler beim Kompilieren wird mit Zeilennummer gezeigt.
- Die Wiedergabe ruht, solange der Shader außer Sicht ist. Gezeichnet wird mit höchstens etwa 1280 × 720 Bildpunkten.
- Eine Shader-Ansicht zählt zur **Höchstzahl lebendiger 3D-Ansichten**. Eine verdrängte wird zum Standbild; ein Klick startet sie neu.
- Hat ein Shader die App blockiert, startet er beim nächsten Mal nicht von selbst; **Trotzdem anzeigen** führt ihn noch einmal aus.
- Block und Einbettung nutzen die **Standardhöhe**. WebGL 2 ist nötig.

## Einstellungen

Einstellungen → 3D Codeblocks. Die Hilfe-Zeile oben führt zur Dokumentation und zum Problem-Tracker.

| Bereich | Einstellung | Vorgabe | Bedeutung |
|---|---|---|---|
| 3D-Ansicht | Ansichtsmodus | Sofort interaktiv | Oder **Standbild, per Klick aktivieren** |
| 3D-Ansicht | Standardhöhe | 400 | Höhe in Pixeln für Blöcke ohne `height:` |
| 3D-Ansicht | Automatisch drehen | aus | Dreht das Modell fortlaufend |
| 3D-Ansicht | Bodenraster zeigen | aus | Raster unter dem Modell |
| 3D-Ansicht | Beleuchtung | Originalgetreue Farben | **Aus** (metallische Flächen erscheinen schwarz), **Originalgetreue Farben** oder **Hoher Kontrast** |
| 3D-Ansicht | Eigene Lichter des Modells | Verwenden | Oder **Ignorieren**, dann immer die Beleuchtung des Plugins |
| 3D-Ansicht | Ort der Bedienelemente | Seitenleiste, wenn offen, sonst Werkzeugleiste | Oder **Nur Seitenleiste**, **Nur Werkzeugleiste** |
| Ablage | Hauptknopf für neue Modelle | Codeblock am Cursor | Oder **Datei im Anhangordner**; beides bleibt im Prompt-Panel wählbar |
| Ablage | Ordner für den Verlauf | leer (`3D Codeblocks/History`) | Wohin Aufträge und Ergebnisse des Prompt-Panels kommen |
| Ablage | Einträge aufbewahren | 50 | 0 bis 500 vergangene Aufträge; 0 schaltet den Verlauf aus |
| Darstellung | Statusleiste | an | Eintrag des Prompt-Panels in der Statusleiste |
| Verbindung | Sprachmodell | keines | Endpunkte für *Modell per Prompt*, siehe [Sprachmodell einrichten](modelling-with-shapes.de.md#sprachmodell-einrichten) |
| Erweitert | Externe Ressourcen erlauben | aus | Auch Dateien von http(s)-Adressen laden, einschließlich localhost und Heimnetz |
| Erweitert | Höchstzahl lebendiger 3D-Ansichten | 6 (0 bis 12) | Ältere Ansichten in Notizen werden zu Standbildern; 0 schaltet die Grenze ab. Geöffnete Dateien zählen nicht |
| Erweitert | Gesperrte Knoten-Präfixe | `env__` | Durch Komma getrennte Namensanfänge, die nicht bearbeitet werden |

## Befehle

Befehle der Befehlspalette. Manche erscheinen nur, wo sie passen.

| Befehl | Was er tut | Wann |
|---|---|---|
| 3D-Ansicht öffnen | Öffnet die 3D-Ansicht in der Seitenleiste | immer |
| Seitenleiste öffnen | Öffnet das Prompt-Panel mit einem neuen Modell als Ziel | immer |
| shapes-Modell im Prompt-Panel bearbeiten | Öffnet das Prompt-Panel für das zuletzt benutzte Modell: einen `shapes`-Block oder ein glTF/GLB- oder `.shapes`-Modell | nur mit so einem Modell |
| Vergangene Aufträge anzeigen | Öffnet den Verlauf im Prompt-Panel | wenn **Einträge aufbewahren** über 0 liegt |
| Aktuelle Ansicht im Block speichern | Schreibt `view:` in den `3d`-Block des zuletzt benutzten Modells | braucht ein aktives Modell |
| Gespeicherte Ansicht löschen | Entfernt die Zeile `view:`, nach Rückfrage | braucht ein aktives Modell |
| Kamera auf das Modell einpassen | Setzt die Kamera zurück | braucht ein aktives Modell |
| Aktuelle Ansicht als Bild speichern | Speichert ein PNG in den Anhangordner; überschreibt nie | braucht ein aktives Modell |
| Grundriss als 3D-Modell | Baut aus einem SVG-Grundriss eine neue `.shapes`-Datei | bei einer `.svg`-Datei oder einem `svg`/`svg-studio`-Block; auch im Dateimenü von `.svg`-Dateien |
| shapes-Modell als glTF exportieren | Schreibt eine `.gltf` aus einem `shapes`-Block oder einer `.shapes`-Datei | Cursor im Block oder `.shapes`-Datei offen |
| shapes-Block in eine .shapes-Datei verschieben | Aus dem Block wird eine Datei und ein `3d`-Block | Cursor in einem `shapes`-Block |
| .shapes-Datei in einen Codeblock verschieben | Der Rückweg | auf dem Verweis auf die Datei oder in der Datei selbst |
| Stände dieser Datei anzeigen | Gesicherte Stände der aktiven Datei | mit aktiver Datei |
| Stände der bearbeiteten Modelldatei | Gesicherte Stände von `<name>.edit.gltf`/`.glb` | bei einer glTF/GLB-Datei |

## Kommandozeile

Das Plugin ergänzt die Kommandozeile von Obsidian, die in den allgemeinen Einstellungen eingeschaltet sein muss. Die Befehle laufen als `obsidian <befehl>` gegen die laufende Desktop-App und antworten auf Englisch. In einem Vault, der nicht der Standard-Vault ist, erreicht sie nur `vault=<name>` als **erstes** Argument, sonst kommt `Error: Command … not found`. Der Exit-Code ist auch bei einem Fehler 0 und stderr bleibt leer; `obsidian-shell run` macht daraus den Exit-Code 20. Für Skripte `format=json` anhängen und `ok` in der Antwort lesen.

| Befehl | Parameter | Was er tut |
|---|---|---|
| `three-d-codeblocks:status` | | Listet die Befehle und Einstellungen des Plugins |
| `three-d-codeblocks:check-shapes` | `path=` oder `file=`; `line=` bei einer Notiz; `limit=` (Vorgabe 50, höchstens 500) | Liest: Teile, Fehler und Warnungen, Zeile für Zeile |
| `three-d-codeblocks:export-shapes-gltf` | `path=` oder `file=`; `line=` bei einer Notiz; `dry-run` | Schreibt ein shapes-Modell als `.gltf` in den Anhangordner; überschreibt nie eine Datei mit anderem Inhalt |
| `three-d-codeblocks:shapes-block-to-file` | `path=` oder `file=`; `line=`; `dry-run` | Verschiebt einen `shapes`-Block in eine neue `.shapes`-Datei und hinterlässt einen `3d`-Block |
| `three-d-codeblocks:shapes-file-to-block` | `path=` oder `file=` einer `.shapes`-Datei; `delete`; `dry-run` | Holt das Modell zurück in einen Block und entfernt die Datei so, wie **Gelöschte Dateien** in Obsidian es festlegt; abgelehnt, wenn die Datei mehrfach benutzt oder anderswo erwähnt wird |
| `three-d-codeblocks:clear-view` | `path=` oder `file=`; `line=`; `delete`; `dry-run` | Entfernt die gespeicherte `view:` aus einem `3d`-Block |

`path=` ist ein genauer Pfad ab der Vault-Wurzel, `file=` wird wie ein Wikilink aufgelöst. Ein shapes-Modell ist eine `.shapes`-Datei (ohne `line=`) oder ein `shapes`-Block einer Notiz. `line=` ist eine beliebige Zeile des Blocks, Zäune eingeschlossen, gezählt ab 1; Blöcke in Zitaten oder Callouts werden nicht erreicht. `dry-run` schreibt nichts und nennt die Dateien, die der echte Aufruf schriebe. `clear-view` und `shapes-file-to-block` brauchen den Schalter `delete` anstelle der Rückfrage der App. Die App fragt, bevor sie einen Export überschreibt; die Kommandozeile fragt nicht und überschreibt nicht, sondern nennt die Datei unter `needs_review`. Ein echter Export oder ein Verschieben legt außer den Dateien in `paths` den Anhangordner an, falls er fehlt. Kamera, Ansichtssteuerung, Bearbeitungsmodus und Modell per Prompt brauchen die laufende Ansicht und haben keinen Befehl. Beispielaufrufe stehen in der [englischen Fassung](reference.md#command-line).
