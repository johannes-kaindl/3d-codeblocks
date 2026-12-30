# 3D Codeblocks

3D-Artefakte (GLB, glTF, STL) in Obsidian ansehen — drehen, zoomen und schieben, ohne die Notiz zu verlassen. 3D-Dateien verhalten sich wie PDFs: klicken zum Öffnen, `![[…]]` zum Einbetten.

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/LICENSE) [![Docs: CC BY-SA 4.0](https://img.shields.io/badge/docs-CC%20BY--SA%204.0-lightgrey.svg)](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/LICENSE-DOCS) [![Release](https://img.shields.io/github/v/release/johannes-kaindl/3d-codeblocks?label=release)](https://github.com/johannes-kaindl/3d-codeblocks/releases) [![Obsidian](https://img.shields.io/badge/obsidian-1.16.2%2B-purple)](https://obsidian.md)

> **Hinweis:** Diese Übersetzung folgt der englischen [`README.md`](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/README.md). Bei Abweichungen gilt die englische Fassung.

<p align="center"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/hero-clip.webp" width="800" alt="Im Prompt-Fenster wird „A small round table“ getippt, ein Tisch erscheint als 3D-Vorschau, kommt als Codeblock in die Notiz und wird durch Ziehen gedreht."></p>

<p align="center">Zusammengesetzt aus einzelnen Aufnahmen von Obsidian 1.16.2. Das Modell ist <code>qwen/qwen3.8-27b</code> in LM Studio; die Wartezeit auf die Antwort (24,4 s) ist gekürzt, der Mauszeiger ist eingezeichnet.</p>

## Features

- `.glb`-, `.gltf`-, `.stl`-, `.3mf`-, `.obj`-, `.ply`-, `.gcode`-, `.xyz`- und `.pcd`-Dateien in einem eigenen Tab öffnen oder mit `![[…]]` einbetten, so wie man ein PDF einbettet.
- Drei Codeblöcke: `3d` für einen Dateiverweis mit optionalem Titel und optionaler Höhe, `gltf` für glTF-JSON direkt in der Notiz, `shapes` für ein Modell mit einem Teil je Zeile.
- Drehen, zoomen, schieben; **einen Kamerawinkel im Block speichern**, sodass die Ansicht mit der Notiz reist und im Git-Diff auftaucht — oder mit einer Kamera starten, die die Modelldatei selbst mitbringt.
- **Bearbeitungsmodus:** die obersten Knoten eines glTF-/GLB-Modells verschieben und skalieren. Änderungen landen in einer eigenen `.edit.gltf` — das Original wird nie verändert.
- **Modell per Prompt:** ein Modell in Worten beschreiben oder eine Änderung an einem shapes- oder glTF-/GLB-Modell wünschen (geschrieben nach `<name>.edit.gltf`/`.glb`; die Originalansicht zeigt sie nicht), in einem Seitenpanel; Vorschau prüfen und als Codeblock oder Datei übernehmen. [So funktioniert es](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.de.md#modellieren-per-prompt).
- Theme-treues Standardmaterial für STL, das selbst keines mitbringt.
- Animationen von glTF-/GLB-Modellen abspielen und GLSL-Shader aus einem `shader`-Block oder einer `.glsl`/`.frag`-Datei ausführen.
- Keine dauerhafte Render-Schleife: gezeichnet wird nur, wenn sich etwas ändert oder während du eine Animation oder einen Shader abspielst.

<a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/orbit.gif"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/orbit.gif" width="380" alt="Das Modell wird in der Notiz umkreist und gezoomt"></a><br><sub>Klick auf die Vorschau zeigt die Schleife in voller Groesse</sub>

## Voraussetzungen

- **Obsidian 1.16.2** oder neuer.
- Optional, für *Modell per Prompt*: ein OpenAI-kompatibler Sprachmodell-Endpunkt (siehe [Einrichtungsanleitung](https://jkaindl.de/uplink/llm-setup/)) oder ein Claude-Eintrag des LLM Endpoint Managers. Mit einem Claude-Eintrag geht dein Prompt (bei einer Änderung auch die aktuellen Teile des Modells) an Anthropic. Bei „automatisch (erster erreichbarer)“ gewinnt der erste erreichbare, aktivierte Eintrag in der Liste des Managers; steht ein Claude-Eintrag vor deinem lokalen, wird er zuerst genommen. Alles andere braucht kein Modell.
- WebGL-Unterstützung im Renderer — auf dem Desktop Standard. Auf Mobilgeräten funktioniert es, aber große Modelle sind langsam und das Browser-Limit für gleichzeitige 3D-Ansichten ist früher erreicht.
- **Kein Draco.** Meshopt-komprimierte Dateien funktionieren; Draco-komprimierte können nicht gelesen werden (siehe [Unterstützte Formate](#unterstützte-formate)).

## Installation

**Aus Obsidian heraus.** Einstellungen → Community-Plugins → Durchsuchen → nach *3D Codeblocks* suchen → Installieren, dann Aktivieren.

**Aus dem Quellcode**, für den aktuellen Entwicklungsstand: mit `npm install && npm run build` bauen, dann `main.js`, `manifest.json` und `styles.css` nach `<vault>/.obsidian/plugins/three-d-codeblocks/` kopieren.

## Verwendung

### Wege, ein Modell zu zeigen

**1. Eine Datei öffnen.** Klick auf eine Modelldatei (`.gltf`, `.glb`, `.stl`, `.3mf`, `.obj`, `.ply`, `.gcode`, `.xyz` oder `.pcd`) im Dateibaum — sie öffnet sich in einem eigenen Tab, in voller Größe und vollständig bedienbar.

**2. Eine Datei einbetten** mit der normalen Wiki-Embed-Syntax. `|<höhe>` setzt eine feste Höhe:

```markdown
![[weltmodell/3d/eg.gltf]]
![[weltmodell/3d/eg.gltf|300]]
```

**3. Der `3d`-Codeblock** — ein Dateiverweis mit optionalem Titel und optionaler Höhe. Am besten, wenn mehrere Modelle in einer Notiz stehen sollen (etwa jedes Geschoss eines Gebäudes), jedes mit eigener Beschriftung:

````markdown
```3d
file: weltmodell/3d/eg.glb
height: 420
title: Erdgeschoss
```
````

Nur `file:` ist Pflicht; ein Block, der nichts als einen Pfad enthält, geht auch.

**4. Der `gltf`-Codeblock** — glTF-**JSON** direkt in der Notiz, für kleine, von Hand geschriebene Skizzenmodelle. (Binäres GLB passt nicht in einen Textblock; dafür eine Datei nehmen.)

````markdown
```gltf
{ "asset": { "version": "2.0" }, "scenes": [], "nodes": [] }
```
````

**5. Der `shapes`-Codeblock** — ein Modell mit einem Teil je Zeile (`box`, `cylinder`, `sphere`, `cone`), ohne JSON und ohne Datei. Derselbe Text in einer `.shapes`-Datei verhält sich wie jede Modelldatei.

````markdown
```shapes
title: Table
box Top size 1.2 0.05 0.7 at 0 0.725 0 color #8b5a2b
box Leg-1 size 0.05 0.7 0.05 at -0.55 0.35 -0.3
```
````

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/code-and-render.png" width="820" alt="Links ein 3d-Codeblock im Editor, rechts das gerenderte Modell">

### Anleitungen

- [Anleitungen](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.de.md): Kameraansichten, Bearbeiten ohne Eingriff ins Original, viele Modelle je Notiz, komprimierter Export, Animationen, Shader, Prompts, Anfasser.
- [Referenz](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md): alle Codeblöcke und Blockschlüssel, Formate mit Grenzen, Einstellungen, Befehle und Kommandozeile.
- [Hintergründe](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.de.md): warum Änderungen in eine eigene Datei gehen, warum es kein Draco gibt, warum nicht ständig gezeichnet wird.
- [Modellieren mit Formen](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/modelling-with-shapes.de.md): ein Modell mit einem Teil je Zeile beschreiben und als glTF exportieren.
- [Ein 3D-Modell von Hand schreiben](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/writing-gltf-by-hand.de.md): ein Modell als Text in einer Notiz bauen und dabei lernen, jede `.gltf`-Datei zu lesen. Jedes Beispiel wird bei jedem Commit geprüft.

### Unterstützte Formate

`.glb`, `.gltf`, `.shapes`, `.stl`, `.3mf`, `.obj`, `.ply`, `.gcode`, `.xyz`, `.pcd` und die Shader-Dateien `.glsl` und `.frag`. Was jedes zeigt und wo die Grenzen liegen: [Referenz, Dateiformate](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#dateiformate-und-ihre-grenzen).

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/colored-stl.png" width="380" alt="Ein STL-Modell mit eigenen Flächenfarben — jede Fläche in einer anderen Farbe statt dem Theme-Standard">

Eine `.gltf` lädt ihre `.bin` und Texturen aus dem Vault, relativ zur Modelldatei; Fehlendes wird unter der Ansicht benannt. Adressen im Netz werden nur geladen, wenn **Externe Ressourcen erlauben** eingeschaltet ist. **Meshopt-Kompression funktioniert, Draco nicht** ([warum](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.de.md#warum-es-kein-draco-gibt)).

### Beleuchtung

Metallische Oberflächen brauchen eine Umgebung, um zu spiegeln, und ein Material nur mit Grundfarbe ist in glTF trotzdem vollständig metallisch. Die Einstellung **Beleuchtung** kennt *Originalgetreue Farben* (Vorgabe), *Hoher Kontrast* und *Aus*.

<p align="center">
<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-off.png" width="400" alt="Ein metallisches Modell mit Beleuchtung: Aus — fast schwarz gerendert, nichts zum Spiegeln da"> <img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/lighting-faithful.png" width="400" alt="Dasselbe metallische Modell mit Beleuchtung: Originalgetreue Farben — sichtbare Reflexionen statt einer schwarzen Fläche">
</p>
<p align="center"><sub>Beleuchtung: Aus (links) vs. Originalgetreue Farben, Standard seit 0.4.0 (rechts)</sub></p>

Die Einstellung **Eigene Lichter des Modells** nimmt die Beleuchtung des Plugins zurück, wenn eine Datei eigene mitbringt; mit *Ignorieren* gilt immer die des Plugins.

### Block-Schlüssel und Kameraansichten

Ein `3d`-Block kennt `file:` (Pflicht), `height:`, `title:` und `view:`. `view:` ist eine Vorgabe (`front` … `iso`), drei Zahlen `azimuth,elevation,distance` oder `camera:<name>` für eine Kamera aus der Datei selbst. Alle Werte: [Referenz](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#blockschlüssel-3d).

```3d
file: haus.gltf
view: camera:Schnitt
```

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/camera-view.png" width="820" alt="Ein Modell aus einer Kamera, die die Datei selbst mitbringt, erhöhter Blick von schräg oben in das dachlose Haus — anders als das automatische Einpassen">

Dreh das Modell in den gewünschten Winkel und drück **Ansicht speichern**, in der Seitenleiste (Befehl **3D-Ansicht öffnen**) oder über die Nadel, die beim Überfahren des Modells erscheint. Der Winkel landet als `view:` im Block; nach dem Drehen führt **Zurück zur gespeicherten Ansicht** neben **Einpassen** dorthin zurück (ausgegraut, solange nichts gespeichert ist). Die Modelldatei wird nie verändert ([Anleitung](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.de.md#eine-kameraansicht-speichern)).

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/hover-toolbar.png" width="820" alt="Die Werkzeugleiste ueber einem Modell: anheften, loesen, einpassen, bearbeiten">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/sidebar-controls.png" width="820" alt="Die 3D-Sidebar neben einem Modell: Ansichts-Vorgaben, Save view, Clear view, Fit und Edit model">

<img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/saved-view.png" width="820" alt="Links der view:-Schluessel im Codeblock, rechts das entsprechend gedrehte Modell">

### Bearbeitungsmodus

Die obersten Knoten eines `.gltf`- oder `.glb`-Modells verschiebst und skalierst du mit dem Stift **Modell bearbeiten**. **Originale werden nie verändert:** Änderungen landen in `<name>.edit.gltf` (oder `.edit.glb`), und die Ansicht zeigt weiter das Original mit dem Hinweis **Nicht angewendete Änderungen**. Schritte: [Anleitung](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.de.md#ein-modell-bearbeiten-ohne-das-original-anzurühren); Grenzen: [Referenz](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#kamera-und-bearbeitungsmodus-im-einzelnen). Teile eines `shapes`-Modells haben [Anfasser](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/how-to.de.md#teile-mit-anfassern-verschieben-und-skalieren), die den Text selbst umschreiben.

<table>
<tr>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/edit-mode.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/edit-mode.png" width="380" alt="Bearbeitungsmodus"></a><br><sub>Bearbeitungsmodus</sub></td>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/unapplied-edits.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/unapplied-edits.png" width="380" alt="Nicht angewendete Aenderungen"></a><br><sub>Nicht angewendete Aenderungen</sub></td>
</tr>
<tr>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/unknown-key.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/unknown-key.png" width="380" alt="Ein 3d-Block meldet einen unbekannten Schluessel unter dem Viewport, statt ihn zu ignorieren"></a><br><sub>Unbekannter Schluessel</sub></td>
<td><a href="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/settings.png"><img src="https://raw.githubusercontent.com/johannes-kaindl/3d-codeblocks/main/docs/images/thumbs/settings.png" width="380" alt="Die Plugin-Einstellungen: Standardhoehe, Bodenraster, maximale aktive Ansichten, Platzierung der Bedienelemente, gesperrte Knoten-Praefixe"></a><br><sub>Einstellungen</sub></td>
</tr>
</table>

## Kommandozeile

Das Plugin ergänzt die Kommandozeile von Obsidian um Befehle wie `three-d-codeblocks:check-shapes` und `three-d-codeblocks:export-shapes-gltf`. Parameter und Antworten: [Referenz, Kommandozeile](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#kommandozeile).

## Konfiguration

Einstellungen → 3D Codeblocks. Alle Einstellungen mit Vorgaben: [Referenz, Einstellungen](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#einstellungen). Alle Befehle: [Referenz, Befehle](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/reference.de.md#befehle).

## Funktionsweise

Erzeugte 3D-Ausgaben — ein Grundriss, ein Scan, ein CAD-Export — liegen meist neben der Notiz, die sie bespricht, aber zum Anschauen muss man Obsidian verlassen. Dieses Plugin hält sie an Ort und Stelle: Datei neu erzeugen, und die Ansicht aktualisiert sich ohne Neustart.

Keine dauerhafte Render-Schleife: gezeichnet wird nur, wenn sich etwas ändert oder während du eine Animation oder einen Shader abspielst. Warum: [Hintergründe](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/guide/explanation.de.md#warum-nicht-ständig-gezeichnet-wird).

Der Code liegt in der gemeinsamen Bibliothek obsidian-kit (App `three-d-codeblocks`) und wird nach `src/vendor/kit-app/` vendort; `src/main.ts` bindet ihn nur ein. Die App ist so geschnitten, dass jede Schicht für sich testbar bleibt: `core/` trägt die pure Logik (Konfigurations-Parsing, Formaterkennung, Kamera-Einpassung, Kontext-Budget) und importiert weder `obsidian` noch `three`, geprüft von den Tests der Bibliothek. `viewer/` kapselt three.js und weiß nichts von Obsidian. `obsidian/` verbindet beide und besitzt den Lebenszyklus.

## Dokumentation

- [Dokumentations-Index](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/README.md) — alle Anleitungen an einem Ort *(englisch)*.
- [Getting started](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/getting-started.md) — von der Installation bis zum ersten Modell in einer Notiz *(englisch)*.
- [Troubleshooting](https://github.com/johannes-kaindl/3d-codeblocks/blob/main/docs/troubleshooting.md) — die genaue Meldung, ihre Ursache und die Abhilfe *(englisch)*.

## Entwicklung

```bash
npm install
npm run dev     # Watch-Build
npm run gate    # lint + typecheck + tests + purity + bundle size
```

Frühe Entwürfe und Pläne stehen in der Git-History (`docs/superpowers/`, nach 0.9.1 entfernt). Manuelle Testcheckliste: `docs/SMOKE.md`.

## Lizenz

AGPL-3.0-or-later
