---
plugin: three-d-codeblocks
bereich: how-to
summary: "Kurze Rezepte: Kameraansicht speichern, ohne Eingriff ins Original bearbeiten, viele Modelle je Notiz, komprimierter Export, Animationen, Shader, Prompts und Anfasser."
---

# Anleitungen

Ein kurzes Rezept je Aufgabe. Alle Einstellungen und Befehle stehen in der [Referenz](reference.de.md). Also in [English](how-to.md).

## Eine Kameraansicht speichern

1. Setz das Modell in einen `3d`-Codeblock. Nur ein `3d`-Block kann eine Ansicht speichern.
2. Dreh das Modell in den gewünschten Winkel.
3. Drück **Ansicht speichern** in der 3D-Ansicht (Befehl **3D-Ansicht öffnen**) oder den Stecknadel-Knopf, der beim Überfahren des Modells erscheint.

Der Block bekommt eine Zeile `view:`, die mit der Notiz wandert und in git-Diffs sichtbar ist. Die Modelldatei bleibt unverändert. **Ansicht löschen** entfernt die Zeile nach Rückfrage, **Einpassen** setzt die Kamera zurück, ohne sie anzurühren. Nach dem Drehen führt **Zurück zur gespeicherten Ansicht** (neben **Einpassen**; in der Seitenleiste **Gespeicherte Ansicht**) zum gespeicherten Winkel zurück; solange der Block keine gespeicherte Ansicht hat, ist der Knopf ausgegraut. Ein Block mit `view: camera:<name>` bekommt beim Speichern die Zahlen des Winkels, aus dem du gerade blickst.

## Ein Modell bearbeiten, ohne das Original anzurühren

1. Öffne ein `.gltf`- oder `.glb`-Modell in einem `3d`-Block oder die Datei selbst.
2. Drück den Stift **Modell bearbeiten** in der Werkzeugleiste oder in der 3D-Ansicht. Einbettungen und geöffnete Dateien bieten ihn nur in der 3D-Ansicht.
3. Klick ein Teil an, dann zieh mit **Verschieben** oder **Skalieren** oder trag die Zahlen in die Felder der 3D-Ansicht ein.
4. Drück **Änderungen speichern**.

Deine Werte gehen in `<name>.edit.gltf` (oder `.edit.glb`) neben der Datei; das Original wird nie geschrieben. Gibt es die Datei schon, werden die Werte nach Knotennamen darauf angewendet, und vorher wird ein Stand gesichert (Befehl **Stände der bearbeiteten Modelldatei**). Außerhalb des Bearbeitungsmodus zeigt die Ansicht das Original mit dem Hinweis **Nicht angewendete Änderungen**. Bearbeiten lassen sich nur Knoten der obersten Ebene; Knoten ohne eindeutigen Namen, mit Matrix oder mit [gesperrtem Präfix](reference.de.md#einstellungen) nicht.

## Viele Modelle in einer Notiz, ohne die 3D-Ansichten auszuschöpfen

Browser begrenzen die Zahl lebendiger 3D-Ansichten und verwerfen die ältesten. Zwei Einstellungen helfen:

1. Halte die **Höchstzahl lebendiger 3D-Ansichten** (Vorgabe 6) niedrig genug; ältere Ansichten werden zu Standbildern, ein Klick holt eine zurück.
2. Stell den **Ansichtsmodus** auf **Standbild, per Klick aktivieren**, wenn eine Notiz viele Modelle enthält.

Blöcke werden erst gebaut, wenn sie in die Nähe des Sichtfelds kommen. Gib jedem `3d`-Block einen Titel, damit du die Standbilder unterscheiden kannst.

## Ein komprimiertes Modell exportieren, das das Plugin lesen kann

Nimm Meshopt, nicht Draco. Zum Beispiel `gltfpack -i modell.glb -o modell-klein.glb -cc`, dann die Datei in den Vault legen. Eine Draco-komprimierte Datei wird mit dem Grund gemeldet statt angezeigt.

## Eine Animation abspielen

1. Setz ein glTF- oder GLB-Modell mit Animationen in eine Notiz oder öffne es.
2. Drück unten links in der Ansicht **Animation abspielen**. Bei mehreren Spuren wählst du eine in der Auswahlliste.

## Einen Shader ausführen

1. Schreib einen `shader`-Block mit einer Funktion `mainImage`:

````markdown
```shader
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  fragColor = vec4(uv, 0.5 + 0.5 * sin(iTime), 1.0);
}
```
````

2. Klick **Shader ausführen**, dann **Animation abspielen**.

Eine `.glsl`- oder `.frag`-Datei geht genauso und öffnet mit **Bild | Text | Geteilt**.

## Ein Modell per Prompt machen und je Teil prüfen

1. Richte ein [Sprachmodell](modelling-with-shapes.de.md#sprachmodell-einrichten) ein und führe den Befehl **Seitenleiste öffnen** aus.
2. Beschreib das Modell und drück **Erzeugen**.
3. Beschreib eine Änderung und drück **Ändern**. Unter der Vorschau zeigt **Änderungen in dieser Runde** eine Karte je Teil.
4. Drück auf einer Karte **Annehmen** oder **Ablehnen**, oder **Alle annehmen** / **Alle ablehnen**. Alle Karten gelten zunächst als angenommen. **Kommentieren** schickt deine Notiz mit dem nächsten Auftrag mit.
5. Übernimm das Ergebnis. Wo Vorhandenes überschrieben wird, erscheint vorher eine Prüfung.

Um ein glTF- oder GLB-Modell per Prompt zu ändern, benutze es einmal und führe dann **shapes-Modell im Prompt-Panel bearbeiten** aus oder klick **Im Prompt-Panel bearbeiten** in der Werkzeugleiste seines `3d`-Blocks. Das Sprachmodell darf nur die Objekte verschieben und skalieren, die auch der Bearbeitungsmodus verschieben kann. Das Ergebnis wird in `<name>.edit.gltf` (oder `.edit.glb`) geschrieben, also **zeigt die Originalansicht die Änderung nicht**; im Bearbeitungsmodus siehst du sie.

## Teile mit Anfassern verschieben und skalieren

1. Drück den Stift **Modell bearbeiten** an einem `shapes`-Block oder einer `.shapes`-Datei.
2. Klick ein Teil an. **Verschieben** ändert sein `at`, **Skalieren** seine `size`. Ein Quader skaliert je Achse, eine Kugel gleichmäßig; Zylinder und Kegel haben einen Radius und eine Höhe.
3. Drück **Änderungen speichern**. Der Text wird für die angefassten Teile neu geschrieben; die anderen Zeilen bleiben, wie sie waren.

Vorher wird ein Stand gesichert (Befehl **Stände dieser Datei anzeigen**). Eine Zeile mit unbekannten Wörtern lässt sich nicht bearbeiten. Hat sich der Text inzwischen geändert, wird nichts geschrieben. Eingebettete `.shapes`-Dateien bieten keine Anfasser.

## Einen SVG-Grundriss in ein 3D-Modell verwandeln

1. Gib den Wänden im SVG (Linien oder Rechtecke) eine `id`, die mit `wand-` beginnt, oder das Attribut `data-role="wall"`. Elemente, deren `id` mit `tuer`, `tür` oder `fenster` beginnt und die auf einer Wand liegen, schneiden sie auf.
2. Öffne die `.svg`-Datei oder setz den Cursor in einen `svg`- oder `svg-studio`-Block.
3. Führe **Grundriss als 3D-Modell** aus.

Du bekommst eine neue `.shapes`-Datei im Anhangordner. Längen sind Zentimeter, außer das `svg`-Element trägt `data-unit="m"` oder `"mm"`; Wände sind 250 cm hoch, außer `data-height` sagt etwas anderes, und mindestens 10 cm dick. Kurven, Polygone, Türblätter, Stürze und Brüstungen werden nicht übersetzt.
