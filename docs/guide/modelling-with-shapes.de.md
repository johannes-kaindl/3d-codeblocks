---
plugin: three-d-codeblocks
bereich: tutorial
summary: "Ein Modell als reinen Text schreiben, ein Teil je Zeile, und es in der Notiz sehen."
---

# Modellieren mit Formen

Schreib ein Modell als reinen Text, ein Teil je Zeile, und sieh es in der Notiz. Kein Blender, kein JSON, keine exportierte Modelldatei: Quader, Zylinder, Kugeln und Kegel reichen für einen Tisch, ein Regal, einen Grundriss oder eine Ideenskizze.

Die Anleitung beginnt mit einem Lernschritt (dein erstes Modell) und führt dann alle Regeln der Sprache auf. Blockschlüssel, Einstellungen und Befehle des ganzen Plugins stehen in der [Referenz](reference.de.md). Also in [English](modelling-with-shapes.md). Die Fehlermeldungen des Modells sind nur englisch und stehen hier im Wortlaut.

Du musst die Zeilen nicht selbst schreiben: Mit einem Sprachmodell beschreibst du ein Modell in Worten und änderst es mit weiteren Aufträgen, siehe [Modellieren per Prompt](#modellieren-per-prompt).

## Dein erstes Modell

Füg das in eine Notiz ein und wechsle in die Leseansicht oder die Live-Vorschau:

````markdown
```shapes
title: Table
box Top size 1.2 0.05 0.7 at 0 0.725 0 color #8b5a2b
box Leg-1 size 0.05 0.7 0.05 at -0.55 0.35 -0.3
box Leg-2 size 0.05 0.7 0.05 at 0.55 0.35 -0.3
box Leg-3 size 0.05 0.7 0.05 at -0.55 0.35 0.3
box Leg-4 size 0.05 0.7 0.05 at 0.55 0.35 0.3
```
````

Du bekommst eine braune Tischplatte auf vier grauen Beinen, die du wie jedes Modell drehen, zoomen und verschieben kannst. Die erste Zeile ist eine Kopfzeile, die der Ansicht einen Titel gibt; jede andere Zeile ist ein Teil.

Jetzt mach absichtlich etwas kaputt: Häng die Zeile `box Broken size 1 2` an. Der Tisch wird weiter gezeichnet, und unter der Ansicht steht `Line 7: ` mit dem Fehler. Eine kaputte Zeile kostet nur ihr eigenes Teil.

## Teile

Eine Teil-Zeile hat die Form `<form> <name> size … [at …] [rot …] [color …]`. Form, Name und `size` sind Pflicht; `at`, `rot` und `color` sind optional und dürfen in beliebiger Reihenfolge folgen.

| Form | `size` nimmt | Bedeutung |
|---|---|---|
| `box` | 1 oder 3 Zahlen | Eine Zahl ist ein Würfel; drei sind die Ausdehnung in X, Y und Z |
| `sphere` | 1 Zahl | Radius |
| `cylinder` | 2 Zahlen | Radius, Höhe; die Achse läuft entlang Y |
| `cone` | 2 Zahlen | Radius der Grundfläche, Höhe; die Achse läuft entlang Y, die Spitze zeigt nach oben (+Y) |

- **Name:** Buchstaben, Ziffern, `-` und `_` (keine Leerzeichen). Er muss im Block eindeutig sein und darf nicht `size`, `at`, `rot` oder `color` heißen.
- **`at x y z`:** wo die Mitte des Teils liegt. Vorgabe `0 0 0`.
- **`rot x y z`:** Drehung in Grad als Euler-Winkel, in der Reihenfolge X, Y, Z. Vorgabe `0 0 0`.
- **`color #rrggbb`:** eine Hex-Farbe, auch als `#rgb`. Ohne sie ist ein Teil grau (`#a0a0a0`).
- **Einheiten und Achsen:** Längen in Metern, Winkel in Grad, **Y ist oben**. Jede Form sitzt mittig auf ihrem Ursprung, ein Quader der Höhe 0.7 bei `y = 0.35` steht also auf dem Boden.
- **Die Unterteilung ist fest:** Zylinder und Kegel haben 24 Segmente, Kugeln 24 × 12. Eine Einstellung für glattere Flächen gibt es nicht.
- **Zahlen** mit Dezimalpunkt. Ein Dezimalkomma (`0,5`) wird nicht angenommen.
- **Größen** müssen größer als 0 sein.
- **Schreibweise:** Formnamen und Schlüsselwörter unterscheiden keine Groß-/Kleinschreibung, Teilnamen schon.
- **Kommentare:** Zeilen, die mit `#` beginnen, und Leerzeilen werden übersprungen. Ein Kommentar hinter einem Teil wird nicht unterstützt: `# …` gilt dort als unbekannte Wörter.

## Kopf

Zeilen der Form `schlüssel: wert` vor dem ersten Teil sind Kopfzeilen.

| Schlüssel | Wert | Wirkung |
|---|---|---|
| `title` | Text | Titel über der Ansicht; benennt auch die Exportdatei |
| `height` | Zahl größer als 0 | Höhe der Ansicht in Pixeln (Vorgabe: **Standardhöhe**) |
| `view` | `front`, `back`, `left`, `right`, `top`, `bottom`, `iso` oder drei Zahlen `azimuth,elevation,distance` | Anfangskamera |

Bekannte Grenze: `title`, `height` und `view` wirken nur im Block ```` ```shapes ````. In einer `.shapes`-Datei ignoriert die Ansicht sie (der Titel benennt weiterhin den Export).

Eine Kopfzeile nach dem ersten Teil ist ein Fehler, ebenso `file:` (ein shapes-Block enthält seine Teile selbst; für eine Datei nimm einen `3d`-Block). `camera:<name>` wird angenommen, aber ein shapes-Modell hat keine glTF-Kameras: Die Ansicht bleibt und meldet ``unknown camera `<name>` — this file has no cameras``. Ein unbekannter Schlüssel oder ein unbrauchbarer Wert ist eine Warnung: Die Zeile wird ignoriert, das Modell wird gezeichnet.

## Wenn eine Zeile falsch ist

Jedes Problem wird mit seiner Zeilennummer im Block oder in der Datei gemeldet, als `Line 7: …`. Fehler und Warnungen stehen zusammen, nach Zeilen geordnet, als Meldung unter der Ansicht, sobald der Block gezeichnet ist.

Eine Zeile mit Fehler verliert nur ihr eigenes Teil. Meldungen, denen du begegnen kannst:

- ``Unknown shape `boxx` — use box, cylinder, sphere or cone``
- ``Every part needs a name after the shape (letters, digits, `-`, `_`)``
- `` `size` is missing ``, `` `size` of a box needs 1 or 3 numbers ``, `` `size` of a sphere needs 1 number (radius) ``, `` `size` of a cylinder needs 2 numbers (radius, height) ``, `` `size` values must be greater than 0 ``
- `` `at` needs 3 numbers ``, `` `rot` needs 3 numbers ``
- `` `color` needs a hex colour like #8b5a2b ``
- `` `size` given twice `` (ebenso für jedes Schlüsselwort)
- ``Duplicate name `Leg-1` ``
- ``Header lines (`key: value`) must come before the first part``

Zwei Dinge sind nur Warnungen, das Teil wird also gezeichnet: ``Unknown word `foo` ignored`` (ein überzähliges Wort, etwa ein angehängter Kommentar) und die oben genannten Kopfwerte. Ergibt keine Zeile ein Teil, wird nichts gezeichnet und die Ansicht sagt `The shapes code has no valid part.` samt Gründen.

## Als Datei

Leg denselben Text in eine Datei mit der Endung `.shapes`, etwa `tisch.shapes`. Sie verhält sich wie eine `.gltf`:

- Ein Klick im Datei-Explorer öffnet sie in der 3D-Ansicht.
- Einbetten mit `![[tisch.shapes]]` (`|300` für die Höhe).
- Ein `3d`-Block kann auf sie zeigen:

````markdown
```3d
file: table.shapes
```
````

Änderst du die Datei, aktualisieren sich die Ansichten. Die Kopfschlüssel wirken nicht auf Dateien.

In einem `shapes`-Block und in einer `.shapes`-Datei kannst du Teile auch mit Anfassern verschieben und skalieren, siehe [Anleitung](how-to.de.md#teile-mit-anfassern-verschieben-und-skalieren).

## Eine .shapes-Datei bearbeiten

Eine `.shapes`-Datei öffnet in eigener Ansicht. Oben wählst du zwischen **Modell**, **Text** und **Geteilt**.

- **Modell** zeigt das Modell, **Text** einen Editor mit dem Dateitext, **Geteilt** beides nebeneinander.
- **Geteilt** gibt es erst ab 700 px Breite der Ansicht (nicht des Fensters). Ist sie breit genug, beginnt eine neue Ansicht geteilt, sonst mit dem Modell. Wird sie schmaler, zeigt sie das Modell und kehrt bei genügend Breite zu **Geteilt** zurück.
- Der gedrückte Knopf ist als gedrückt gekennzeichnet, der Zustand hängt also nicht an der Farbe.
- Der Editor ist so hoch wie sein Text (mindestens etwa drei Zeilen) und scrollt, wenn er die Höhe der Ansicht erreicht.
- Die Kamera passt das ganze Modell beim Öffnen und bei Größenänderungen ein. Hast du die Ansicht selbst bewegt, bleibt sie; Doppelklick auf das Modell oder **Einpassen** in der 3D-Ansicht passt neu ein.
- Ziehen dreht, Scrollen oder Zwei-Finger-Zoomen zoomt, Rechts- oder Umschalt-Ziehen verschiebt. Das gilt in Blöcken und in Dateien.
- Weil Zwei-Finger-Scrollen zoomt, gibt es einen zweiten Weg zum Verschieben: Klick das Modell (es bekommt einen Fokusrahmen) und nimm die Pfeiltasten. Umschalt, Strg oder Cmd mit Pfeiltaste dreht. Escape gibt den Fokus an die Notiz zurück.
- Bei eingeschaltetem automatischem Drehen wird nicht bei jeder Größenänderung neu eingepasst.
- Tippst du im Editor, wird nach kurzer Pause neu gezeichnet und die Datei selbst gespeichert.
- Eine Zeile mit Problem ist im Text markiert: Fehler mit rotem Balken, Wellenlinie und Hintergrund, Warnungen mit gepunktetem gelbem Balken. Zeig auf die Zeile für die Meldung; die erste steht auch neben den Knöpfen, etwa `1 error — Line 8: …`.
- Ändert sich die Datei von außen (etwa durch Sync), aktualisiert sich der Text, und der Cursor bleibt. Rückgängig funktioniert im Editor.

## Zwischen Block und Datei wechseln

Zwei Befehle verschieben ein Modell zwischen ```` ```shapes ````-Block und `.shapes`-Datei. Beides ist ein Umzug, keine Kopie: Danach gibt es den Text genau einmal. Jeder Befehl erscheint in der Befehlspalette und im Rechtsklick-Menü des Editors nur, wo er passt.

### Block in eine Datei

**shapes-Block in eine .shapes-Datei verschieben** (Menü: *shapes-Block in eine Datei verschieben*). Setz den Cursor in einen ```` ```shapes ````-Block in der Bearbeitungsansicht (Quelltext oder Live-Vorschau) und führe den Befehl aus.

- Die Datei ist **immer neu**. Sie landet im Anhangordner der Notiz und heißt wie die Kopfzeile `title`, ohne Titel wie die Notiz, mit denselben Zeichenregeln wie beim Export. Ist der Name belegt, wird eine Zahl angehängt; überschrieben wird nie.
- Der Block wird durch einen ```` ```3d ````-Block ersetzt, dessen `file:` auf die neue Datei zeigt. Die Datei enthält den Blocktext und endet mit einem Zeilenumbruch.
- Lässt sich die Notiz nach dem Anlegen nicht mehr ändern, wird die neue Datei wieder entfernt, und du erfährst es.
- Ein Block in einem Zitat oder Callout oder um vier oder mehr Leerzeichen eingerückt in einer Liste wird nicht gefunden. Ein um ein bis drei Leerzeichen eingerückter Block, ein Block ohne passenden Schlusszaun oder ein leerer Block wird mit Meldung abgelehnt. In all diesen Fällen ändert sich nichts.

### Datei in einen Block

**.shapes-Datei in einen Codeblock verschieben** (Menü: *.shapes-Datei in einen Codeblock verschieben*). Setz den Cursor in den ```` ```3d ````-Block oder auf die Zeile `![[…]]`, die die Datei nutzt, oder öffne die `.shapes`-Datei, und führe den Befehl aus.

- Er läuft nur, wenn **genau eine** Stelle die Datei nutzt und diese ein Block werden kann: eine Einbettung allein auf ihrer Zeile ganz außen oder ein ```` ```3d ````-Block mit `file:` ganz außen. Sie wird durch den ```` ```shapes ````-Block ersetzt, die Datei geht in den Papierkorb (nach deiner Einstellung **Gelöschte Dateien**).
- Er lehnt ab, immer mit Meldung und ohne Änderung, wenn die Datei nirgends oder mehrfach benutzt wird, nur mit `[[…]]` verlinkt ist oder die Stelle in Liste, Zitat, Callout, Tabelle, eingerückt, mitten im Satz oder in der Fortsetzung eines Absatzes steht.
- **Ein `3d`-Block muss dabei nur die Zeile `file:` enthalten** (Leerzeilen sind erlaubt). `height:`, `title:`, `view:` und `#`-Zeilen blockieren den Umzug; die Meldung nennt sie. Ebenso muss eine Einbettung mit Anzeigeoptionen (`|400`, `|alias`, `#überschrift`) erst davon befreit und eine Einbettung im Markdown-Stil `![](datei.shapes)` zu `![[datei.shapes]]` werden.
- Die Cursor-Form braucht eine Bearbeitungsansicht der Notiz. Aus der geöffneten `.shapes`-Datei geht es aus jeder Ansicht.
- **Andere Erwähnungen blockieren ebenfalls:** Kommt der Dateiname anderswo vor (im Fließtext, in einem Canvas, in einer Base oder als gleichnamige Datei in einem anderen Ordner), meldet der Befehl die Fundstelle. Bekannte Grenze: Auch eine Erwähnung nur dem Namen nach reicht.
- Offene Notizen werden so gelesen, wie sie im Editor stehen. Eine offene Ansicht der Datei wird vorher gespeichert und geschlossen. Ändert sich die Datei während des Befehls, bleibt sie erhalten, und du erfährst es.
- **Normalisierung:** Windows-Zeilenenden werden zu LF, eine Byte-Order-Mark entfällt, leere Schlusszeilen werden entfernt. Zurück in eine Datei ergibt das keine bytegleiche Datei.

## Export nach glTF

Der Befehl **shapes-Modell als glTF exportieren** macht aus einem Modell eine gewöhnliche `.gltf`, die andere Werkzeuge öffnen.

- **Quelle:** steht der Cursor in einem ```` ```shapes ````-Block, wird dieser exportiert, sonst die aktive `.shapes`-Datei.
- **Ziel:** der Anhangordner. Der Name ist der `title` aus dem Kopf, sonst der Name der Notiz oder Datei; unerlaubte Zeichen werden zu `-`, führende Punkte entfallen, nach 100 Zeichen ist Schluss, und bleibt nichts Brauchbares, heißt die Datei `model`.
- **Überschreiben:** Gibt es die Datei schon, wirst du gefragt. Nummerierte Kopien entstehen nicht.
- **Ausgelassene Zeilen:** Eine Zeile mit Problem wird nicht exportiert; die Bestätigung nennt höchstens drei davon.
- **Nichts zu exportieren:** Ergibt keine Zeile ein Teil, wird nichts geschrieben.
- **Der Export ist keine Quelle:** Die Datei vermerkt ihre Herkunft (`asset.extras.generatedFrom`), aber nichts führt zurück. Ändere den shapes-Text und exportiere erneut.

## Modellieren per Prompt

Statt die Zeilen selbst zu schreiben, kannst du ein Modell in Worten beschreiben und von einem Sprachmodell schreiben lassen. Das ist optional und braucht ein [eingerichtetes Sprachmodell](#sprachmodell-einrichten). Nur der genutzte Endpunkt bekommt deine Anfrage: deine Beschreibung und bei einer Änderung die aktuellen Teile als JSON. Bietet der LLM Endpoint Manager einen Claude-Eintrag an und wird dieser genutzt, geht die Anfrage an Anthropic. Das Ergebnis ist immer der hier beschriebene shapes-Text.

### Das Panel öffnen

- Führe **Seitenleiste öffnen** aus. Das Panel öffnet rechts mit einem neuen Modell als Ziel.
- Oder klick den Funken-Knopf **Im Prompt-Panel bearbeiten** in der Werkzeugleiste eines ```` ```shapes ````-Blocks, eines `.shapes`-Modells oder eines `3d`-Blocks mit glTF- oder GLB-Datei. Das Panel zielt dann auf dieses Modell.
- **shapes-Modell im Prompt-Panel bearbeiten** tut dasselbe für das zuletzt benutzte Modell, auch für glTF oder GLB.

Die erste Zeile zeigt, worauf ein Auftrag wirkt: `Neues Modell` oder `Ändern:` mit dem Titel des Blocks (bei einer `.shapes`-Datei ihr Name). Bei glTF und GLB ändert das Sprachmodell nur Position und Größe der verschiebbaren Objekte und schreibt `<name>.edit.gltf` (oder `.edit.glb`); **die Originalansicht zeigt die Änderung nicht**. Was sich nicht ändern lässt, etwa eine STL-Datei, meldet das Panel. Läuft ein Auftrag oder warten Runden, hält das Panel sein Ziel fest und sagt `Ziel festgehalten: …`.

### Modell wählen und die Qualitätszeile lesen

Die Modellzeile (**Auftrag**) listet die Modelle deines Endpunkts und **Automatisch**, womit der Server wählt. Der Knopf daneben lädt die Liste neu. Ein gewähltes, nicht mehr gelistetes Modell bleibt gewählt und ist mit „(gespeichert)“ markiert. Mit installiertem LLM Endpoint Manager öffnet der letzte Eintrag **Endpunkte verwalten …** dessen Einstellungen. Der Knopf für das **Denken** daneben bestimmt, wie viel das Modell vor der Antwort denken darf. Unter der Zeile steht, was über das gewählte Modell gemessen ist: wie viele Test-Prompts oder Test-Änderungswünsche gelungen sind (ein Versuch je Fall), bei nicht gemessenen Modellen ein Hinweis, dass nur ein kleines Referenzmodell getestet wurde, bei Claude-Modellen nur, dass nichts gemessen ist.

### Ein Modell erzeugen

Lass das Ziel auf `Neues Modell`, beschreib das Modell und klick **Erzeugen** oder drück Cmd/Strg+Enter. Danach erscheint die Vorschau mit `Fertig — prüfe die Vorschau, dann übernimm oder ändere weiter, oder starte mit Neu ein weiteres Modell.` Jeder weitere Auftrag baut auf diesem Modell auf; ein neues beginnt mit **Neu**. Unbrauchbare Teile werden weggelassen; eine Antwort ohne brauchbares Teil wird gemeldet.

### Ein Modell ändern

Mit `Ändern: …` oder nach einer ersten Runde heißt der Knopf **Ändern**. Beschreib, was anders werden soll: Teile verschieben, in der Größe ändern, drehen, umfärben, die Form wechseln, hinzufügen oder entfernen. Teile werden nach ihrem Namen gefunden. **Änderungen in dieser Runde** listet jede Änderung. Ändert die Antwort nichts, sagt das Panel `Die Antwort ändert nichts.`

### Runden

Jeder gelungene Auftrag fügt der Liste **Runden** eine Runde hinzu, mit deinen Worten und `neu` oder der Zahl der Änderungen. Ein Klick zeigt eine Runde; der nächste Auftrag baut auf der gewählten auf.

### Die Änderungen prüfen

Jedes Teil, das die Antwort anfasst, bekommt eine Karte mit **Annehmen**, **Ablehnen** und **Kommentieren**, dazu **Alle annehmen** und **Alle ablehnen**. Alle gelten zunächst als angenommen, und die Vorschau zeigt den Stand ohne die abgelehnten. Ein neues Modell hat keine Karten. Ablehnungen und Kommentare gehen mit dem nächsten Auftrag an das Modell.

### Übernehmen

**Übernehmen** schreibt die gewählte Runde:

- **Ein neues Modell** hat zwei Knöpfe, **Als Block** und **Als Datei**; **Hauptknopf für neue Modelle** legt fest, welcher der Hauptknopf ist. *Als Block* fügt einen ```` ```shapes ````-Block am Cursor der zuletzt benutzten Notiz ein, ohne etwas zu überschreiben (bei Auswahl danach, in einem Codeblock hinter diesem); dafür braucht die Notiz eine Bearbeitungsansicht. *Als Datei* legt eine `.shapes`-Datei im Anhangordner an (nie überschreibend) und fügt einen `3d`-Block ein.
- **Ein geändertes Modell** wird dort geändert, wo es ist, nach einer Prüfung. Bei einer `.shapes`-Datei werden die Änderungen auf den aktuellen Dateitext angewendet, Handänderungen bleiben also. Bei einem Codeblock muss es noch derselbe sein; sonst wird nichts geschrieben. Dann **Verwerfen** und den Knopf **Im Prompt-Panel bearbeiten** erneut klicken.

Nach dem Übernehmen sind die Runden geleert. **Verwerfen** wirft nicht übernommene Runden nach Rückfrage weg. **Neu** leert das Panel und fragt nicht, wenn der Verlauf alle Runden halten kann: Sie werden vorher dort abgelegt. Es fragt, wenn der Verlauf aus ist (**Einträge aufbewahren** steht auf 0), weniger Einträge behält, als es Runden gibt, oder das Ablegen scheitert. Vor dem Überschreiben wird ein Stand gesichert (Befehl **Stände dieser Datei anzeigen**).

### Dauer und Abbrechen

Ein Auftrag kann mehrere Minuten dauern. **Abbrechen** geht jederzeit; dann wird keine Runde hinzugefügt. Ist kein Sprachmodell eingerichtet, sagt das Panel `Noch kein Sprachmodell eingerichtet.` und bietet **Einstellungen öffnen** an.

## Sprachmodell einrichten

Öffne Einstellungen → 3D Codeblocks. Im Bereich **Verbindung** listet **Sprachmodell** deine Endpunkte: Adresse eines OpenAI-kompatiblen Servers (lokal wie LM Studio oder ein Anbieter), optional ein API-Schlüssel und das Modell. Der erste erreichbare Endpunkt wird genutzt. Schlüssel liegen im Geheimnis-Speicher von Obsidian, nicht in der Datendatei des Plugins. Der eingeklappte Abschnitt **Anfrage** zeigt erkannte Modellfamilie und Backend und die gesendeten Parameter. Wie man ein lokales Modell betreibt, steht im [LLM-Setup-Guide](https://jkaindl.de/uplink/llm-setup/).

Ist das Plugin **LLM Endpoint Manager** installiert, liefert es Endpunkte und Modelle anstelle der Liste. Es ist optional. Der Manager kann auch einen **Claude**-Eintrag führen (Anthropic-API). Unter „automatisch (erster erreichbarer)“ wird der erste erreichbare, aktivierte Chat-Eintrag genutzt; steht Claude vor deinem lokalen, geht dein Auftrag an Anthropic. Stell den lokalen Eintrag voran oder wähle ihn unter **Endpunkt**, wenn der Auftrag auf deinem Rechner bleiben soll. Hat der Manager ein Profil für das Modell, gelten dessen Werte für alles, was du im Plugin nicht selbst gesetzt hast.
