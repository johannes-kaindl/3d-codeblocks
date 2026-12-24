---
plugin: three-d-codeblocks
bereich: explanation
summary: "Warum Änderungen in eine eigene Datei gehen, warum es kein Draco gibt und warum nicht ständig gezeichnet wird."
---

# Hintergründe

Warum sich das Plugin so verhält. Also in [English](explanation.md).

## Warum Änderungen in eine `.edit.gltf` gehen

Eine 3D-Datei im Vault ist oft das Ergebnis von etwas anderem: ein Grundriss-Skript, ein CAD-Export, ein Scan. Schriebe die Ansicht in diese Datei, überschriebe der nächste Lauf des Erzeugers still deine Arbeit, oder deine Arbeit würde still zur Quelle. Darum bleibt eine Änderung als Wunsch neben dem Original, in `<name>.edit.gltf` oder `.edit.glb`. Die Ansicht zeigt das Original und kennzeichnet den Zustand mit **Nicht angewendete Änderungen**, sodass beides nie verwechselt wird. Beim nächsten Bearbeiten werden die Änderungen nach Knotennamen auf das frische Original angewendet; so überstehen sie eine Neuerzeugung. Eine Datei, die schon auf `.edit.gltf` endet, ist deine Änderung und wird an Ort und Stelle gespeichert.

Dasselbe gilt für einen Prompt auf einem glTF-Modell: Er schreibt nur die Änderungsdatei.

## Warum es kein Draco gibt

Ein Draco-komprimiertes Modell braucht Dracos Dekoder, den three.js in einem Web Worker ausführt. Das Plugin enthält keinen; er wurde dafür weder gebaut noch gemessen. Solche Dateien werden vor dem Laden erkannt, und die Meldung nennt den Grund. Meshopt leistet für die meisten Modelle dasselbe, und sein Dekoder läuft im Hauptthread.

## Warum nicht ständig gezeichnet wird

Eine Notiz kann mehrere Modelle enthalten, und ein ruhendes Modell ändert sich nicht. Eine dauerhafte Render-Schleife kostete beim bloßen Lesen Grafikleistung und Akku. Darum wird ein Bild nur gezeichnet, wenn sich etwas ändert: Du bewegst die Kamera, eine Einstellung oder das Theme ändert sich, eine Datei wird neu geladen, oder du spielst eine Animation oder einen Shader ab. Blöcke bauen ihre Ansicht, wenn sie in die Nähe des sichtbaren Bereichs kommen. Auch das automatische Drehen ist eine Änderung und zeichnet, solange es an ist.

## Warum ein Shader auf einen Klick wartet

Ein Shader ist Code, und ein schwerer kann die App einfrieren. Das Öffnen einer Notiz kompiliert und zeichnet deshalb nichts. Das Plugin merkt sich auch einen Shader, der die App blockiert hat, und startet ihn nicht wieder von selbst.

## Warum manche Modelle zu Standbildern werden

Browser begrenzen die Zahl gleichzeitiger 3D-Kontexte (WebGL) und verwerfen den ältesten ohne Warnung. Stattdessen entscheidet das Plugin, welche Ansicht in der Notiz zum Standbild wird (**Höchstzahl lebendiger 3D-Ansichten**).
