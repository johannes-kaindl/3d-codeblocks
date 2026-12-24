---
plugin: three-d-codeblocks
bereich: tutorial
summary: "Ein 3D-Modell von Hand als glTF-Text schreiben, in eine Notiz einfügen und verstehen, was darin steht."
---

# Ein 3D-Modell von Hand schreiben

Die meisten 3D-Dateien werden exportiert und nie gelesen. Diese Anleitung geht den anderen Weg: Du schreibst ein Modell als Text, fügst es in eine Notiz ein und siehst es entstehen. Am Ende kannst du jede `.gltf`-Datei öffnen und verstehst, was sie sagt. Du brauchst nur Obsidian und dieses Plugin, kein Blender und keinen Build-Schritt. Also in [English](writing-gltf-by-hand.md).

> Jedes Beispiel der englischen Fassung und dieser Fassung wird bei jedem Commit geprüft: Ein Test holt jeden Block heraus und lädt ihn mit demselben Code, den das Plugin benutzt. Ginge eines kaputt, schlüge der Build fehl, bevor du es siehst.

## Der Block, in den du schreibst

Der Codeblock `gltf` nimmt glTF-**JSON** direkt. Er hat keine Optionen; was zwischen den Zäunen steht, ist das ganze Modell.

````markdown
```gltf
{ "asset": { "version": "2.0" } }
```
````

Füg das ein, und du bekommst eine Meldung statt eines Modells: Es ist gültiges glTF, enthält aber nichts. Geben wir ihm etwas.

## Schritt 1: ein Dreieck

Hier ist ein vollständiges, funktionierendes Modell. Füg es in eine Notiz ein, und du siehst ein Dreieck, das du umkreisen kannst.

```gltf
{
  "asset": { "version": "2.0" },
  "scene": 0,
  "scenes": [{ "nodes": [0] }],
  "nodes": [{ "mesh": 0 }],
  "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0, "NORMAL": 1 } }] }],
  "accessors": [
    {
      "bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
      "min": [0, 0, 0], "max": [1, 1, 0]
    },
    { "bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC3" }
  ],
  "bufferViews": [
    { "buffer": 0, "byteOffset": 0, "byteLength": 36 },
    { "buffer": 0, "byteOffset": 36, "byteLength": 36 }
  ],
  "buffers": [
    {
      "byteLength": 72,
      "uri": "data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/"
    }
  ]
}
```

Das ist viel JSON für ein Dreieck, und der Grund lohnt das Verstehen: **glTF trennt, was die Daten bedeuten, davon, wo die Daten liegen.** Lies von unten nach oben.

| Schicht | Was sie sagt | In Alltagssprache |
|---|---|---|
| `buffers` | 72 Bytes, hier sind sie | Das Rohmaterial, noch ohne Bedeutung |
| `bufferViews` | Bytes 0–35 sind das eine, 36–71 das andere | Zwei Scheiben dieses Materials |
| `accessors` | Scheibe 0 ist 3 × `VEC3` vom Typ `5126` | *Wie* eine Scheibe zu lesen ist: drei Gruppen aus drei 32-Bit-Zahlen |
| `meshes` | `POSITION` ist Accessor 0, `NORMAL` Accessor 1 | Wozu jede Scheibe dient |
| `nodes` | dieser Knoten zeigt Mesh 0 | Ein Objekt, in die Welt gestellt |
| `scenes` | die Szene enthält Knoten 0 | Was gezeigt wird |

Die Zahl `5126` ist der glTF-Code für „32-Bit-Gleitkommazahl“. Sie wirkt wie eine magische Zahl, weil sie eine ist: glTF hat diese Codes von OpenGL übernommen.

### Warum NORMAL nicht optional ist

`POSITION` sagt, wo die Ecken sind. `NORMAL` sagt, wohin die Fläche zeigt; ohne sie hat das Licht nichts, womit es arbeiten kann. Lösch die `NORMAL`-Zeilen, und das Dreieck verschwindet nicht, es wird dunkel, weil jedes Licht der Szene auf eine Fläche ohne Richtung trifft. Das ist der häufigste Grund, warum ein handgeschriebenes Modell schwarz erscheint.

### Wozu min und max da sind

`POSITION`-Accessoren müssen `min` und `max` tragen, die Ecken der Box, in die die Geometrie passt. Hier besteht glTF darauf, weil ein Betrachter wissen muss, wie groß ein Modell ist, *bevor* er die Daten dekodiert. Dieses Plugin richtet damit die Kamera auf dein Modell statt ins Leere. Sind die Werte falsch, bricht nichts sichtbar; die Kamera zielt nur seltsam.

## Schritt 2: Ecken mit Indizes wiederverwenden

Ein Quadrat sind zwei Dreiecke. Ausgeschrieben wären das sechs Ecken, doch ein Quadrat hat vier, zwei wären doppelt. Mit `indices` nennst du jede Ecke einmal und sagst dann, in welcher Reihenfolge sie besucht werden:

```gltf
{
  "asset": { "version": "2.0" },
  "scene": 0,
  "scenes": [{ "nodes": [0] }],
  "nodes": [{ "mesh": 0 }],
  "meshes": [
    { "primitives": [{ "attributes": { "POSITION": 0, "NORMAL": 1 }, "indices": 2 }] }
  ],
  "accessors": [
    {
      "bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
      "min": [0, 0, 0], "max": [1, 1, 0]
    },
    { "bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC3" },
    { "bufferView": 2, "componentType": 5123, "count": 6, "type": "SCALAR" }
  ],
  "bufferViews": [
    { "buffer": 0, "byteOffset": 0, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 48, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 96, "byteLength": 12 }
  ],
  "buffers": [
    {
      "byteLength": 108,
      "uri": "data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAABAAIAAAACAAMA"
    }
  ]
}
```

Die Indizes sind `0,1,2, 0,2,3`: zwei Dreiecke, die sich die Ecken 0 und 2 teilen. Ihr `componentType` ist `5123`, der glTF-Code für „vorzeichenlose 16-Bit-Ganzzahl“, und ihr Typ ist `SCALAR`, weil ein Index eine einzelne Zahl ist und kein Tripel.

**Die Reihenfolge zählt.** Gegen den Uhrzeigersinn genannte Ecken zeigen zu dir; im Uhrzeigersinn zeigt die Fläche weg. So weiß ein Betrachter, wo bei einer Wand innen und außen ist. Vertausch zwei Indizes, und die Hälfte deines Quadrats verschwindet aus manchen Winkeln.

## Schritt 3: Farbe geben

Bisher sagte nichts etwas über das Aussehen, also griff das Plugin auf eine Vorgabe zurück. Materialien stehen in einer eigenen Liste, und eine Primitive zeigt auf eines:

```gltf
{
  "asset": { "version": "2.0" },
  "scene": 0,
  "scenes": [{ "nodes": [0] }],
  "nodes": [{ "mesh": 0 }],
  "meshes": [
    {
      "primitives": [
        { "attributes": { "POSITION": 0, "NORMAL": 1 }, "indices": 2, "material": 0 }
      ]
    }
  ],
  "materials": [
    {
      "name": "Terracotta",
      "pbrMetallicRoughness": {
        "baseColorFactor": [0.79, 0.38, 0.25, 1.0],
        "metallicFactor": 0.0,
        "roughnessFactor": 0.7
      }
    }
  ],
  "accessors": [
    {
      "bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
      "min": [0, 0, 0], "max": [1, 1, 0]
    },
    { "bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC3" },
    { "bufferView": 2, "componentType": 5123, "count": 6, "type": "SCALAR" }
  ],
  "bufferViews": [
    { "buffer": 0, "byteOffset": 0, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 48, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 96, "byteLength": 12 }
  ],
  "buffers": [
    {
      "byteLength": 108,
      "uri": "data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAABAAIAAAACAAMA"
    }
  ]
}
```

Der Puffer hat sich nicht geändert. Geometrie und Aussehen sind in glTF getrennte Dinge: dieselbe Form, einmal beschrieben, in anderem Gewand.

**`baseColorFactor` sind vier Zahlen von 0 bis 1**: Rot, Grün, Blau, Alpha. Nicht 0–255. Ein Wert über 1 ist nicht heller, sondern ungültig.

**`metallicFactor` ist eine Aussage über das Material, kein Look.** Bei `1.0` nimmt die Fläche ihre Farbe fast ganz aus dem, was sie spiegelt, und in einer leeren Szene gibt es nichts zu spiegeln: Ein voll metallisches Objekt wird dunkel.

Die Falle: **`metallicFactor` hat die Vorgabe `1.0`**, nicht `0.0`. Schreibst du ein Material mit nur einem `baseColorFactor`, hast du poliertes Metall erklärt. Das ist der zweithäufigste Grund für ein schwarzes Modell, gleich nach fehlenden Normalen, und deshalb setzt das Beispiel den Wert ausdrücklich.

## Schritt 4: zwei Objekte aus einem Mesh

Ein Knoten ist nicht die Form, sondern ihre *Platzierung*. Zeigen zwei Knoten auf dasselbe Mesh, hast du zwei Objekte zum Preis von einem:

```gltf
{
  "asset": { "version": "2.0" },
  "scene": 0,
  "scenes": [{ "nodes": [0, 1] }],
  "nodes": [
    { "name": "Ground", "mesh": 0, "scale": [3, 3, 1], "rotation": [-0.7071, 0, 0, 0.7071] },
    { "name": "Panel", "mesh": 0, "translation": [0.5, 0, 0.5] }
  ],
  "meshes": [
    { "primitives": [{ "attributes": { "POSITION": 0, "NORMAL": 1 }, "indices": 2 }] }
  ],
  "accessors": [
    {
      "bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
      "min": [0, 0, 0], "max": [1, 1, 0]
    },
    { "bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC3" },
    { "bufferView": 2, "componentType": 5123, "count": 6, "type": "SCALAR" }
  ],
  "bufferViews": [
    { "buffer": 0, "byteOffset": 0, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 48, "byteLength": 48 },
    { "buffer": 0, "byteOffset": 96, "byteLength": 12 }
  ],
  "buffers": [
    {
      "byteLength": 108,
      "uri": "data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAACAPwAAgD8AAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAAAAAAAAAAAAIA/AAABAAIAAAACAAMA"
    }
  ]
}
```

Zwei Dinge sind hier wichtig.

**Das Koordinatensystem.** glTF hat Y oben und ist rechtshändig: **X** nach rechts, **Y** nach oben, **Z** auf dich zu. Eine Einheit ist ein Meter. Darum musste die Bodenfläche gedreht werden: Ein in X/Y gezeichnetes Quadrat steht wie eine Wand, flach legen heißt eine Vierteldrehung um X.

**Drehungen sind Quaternionen**, vier Zahlen statt drei Winkel. `[-0.7071, 0, 0, 0.7071]` ist −90° um X. Von Hand ist das unangenehm, und du musst es nicht: Die Formel für eine Drehung um den Winkel *a* um eine Einheitsachse ist `[x·sin(a/2), y·sin(a/2), z·sin(a/2), cos(a/2)]`. Für −90° um X ergibt das sin(−45°) ≈ −0,7071 und cos(−45°) ≈ 0,7071.

**Knoten zu benennen lohnt sich.** `name` ist optional, aber der Bearbeitungsmodus führt Knoten nach Namen, und die gesperrten Präfixe prüfen Namen. Einen unbenannten Knoten kann man nicht ansprechen.

## Kameras: ein Knoten ohne Form

Ein Knoten muss nicht auf ein Mesh zeigen. Zeigt er auf eine *Kamera*, trägt die Datei einen eigenen Blickpunkt, den Winkel, aus dem ein Leser anfangen soll. `cameras[]` sagt, was für eine Linse es ist, und der Eintrag in `nodes[]`, wo sie steht.

```json
{
  "cameras": [
    { "type": "perspective", "perspective": { "yfov": 0.7854, "znear": 0.1 } }
  ],
  "nodes": [
    {
      "name": "Section",
      "camera": 0,
      "translation": [0, 5, 0],
      "rotation": [-0.7071, 0, 0, 0.7071]
    }
  ]
}
```

**`yfov` ist der senkrechte Bildwinkel in Radiant**, nicht in Grad: 0,7854 sind 45°. `znear` ist Pflicht und muss größer als null sein; `zfar` ist optional, und das Plugin rechnet seine Sichtgrenzen ohnehin aus der Größe des Modells aus. Alles andere kennst du aus Schritt 4: Diese Kamera steht 5 m hoch, ist eine Vierteldrehung um X gekippt und blickt gerade nach unten.

Eine Kamera lohnt sich, sobald das Modell als **Datei** im Vault liegt: Der `gltf`-Block hat keine Schlüssel für ein `view:`. Aus einem `3d`-Block, der auf die Datei zeigt, erreichst du die Kamera mit ihrem Namen:

````markdown
```3d
file: house.gltf
view: camera:Section
```
````

Der Name wird **in der Datei** gesucht: erst in den Knotennamen, dann in den Kameranamen, ohne Groß-/Kleinschreibung. Das ist wichtig, weil three.js beim Laden Leerzeichen in Unterstriche verwandelt; eine Kamera `Section A` bleibt so als `view: camera:Section A` erreichbar. Orthografische Kameras (`"type": "orthographic"`) werden gefunden, aber nicht benutzt; die Ansicht ist perspektivisch und sagt das unter der Ansicht.

## Die Zahlen selbst erzeugen

Von Hand tippen kann man nur den Puffer nicht. Dieser Shell-Befehl gibt die Base64 für eine Liste von Gleitkommazahlen aus:

```bash
node -e '
const floats = new Float32Array([0,0,0, 1,0,0, 0,1,0]);
console.log("byteLength", floats.byteLength);
console.log(Buffer.from(floats.buffer).toString("base64"));
'
```

Bei mehreren Scheiben hängst du sie in der Reihenfolge aneinander, die deine `bufferViews` behaupten, und beachtest zwei Regeln:

- **Offsets müssen ausgerichtet sein.** Eine Scheibe 32-Bit-Zahlen beginnt bei einem durch 4 teilbaren Offset, eine mit 16-Bit-Ganzzahlen bei einem durch 2 teilbaren. Stehen die Gleitkommazahlen vorn und die Indizes hinten, ergibt sich das von selbst.
- **`byteLength` des Puffers ist die Gesamtlänge**, und jede `bufferView` muss hineinpassen. Sei hier genau, auch wenn du mit einem Fehler durchkommen kannst: Der Lader des Plugins nimmt so viele Bytes, wie die `data:`-URI wirklich ergibt, und prüft deine Zahl nie, der glTF-Validator und andere Betrachter schon. Eine `bufferView`, die über die echten Daten hinausreicht, bricht dagegen sichtbar.

## Was dieser Block nicht kann

- **Kein binäres `.glb`.** Ein Codeblock ist Text, GLB ist ein Container. Dafür nimm eine Datei.
- **Keine Dateien daneben.** Ein Block hat keinen Ordner zum Nachsehen, also steht jedes Byte im Block selbst, als `data:`-URI. Eine `.gltf`-**Datei** im Vault darf ihre Geometrie in einer `.bin` daneben halten.
- **Keine Draco-Kompression.** Meshopt-komprimierte Dateien (`gltfpack -cc`) laden, aber als *Datei*: Komprimierte Daten sind binär, ein Codeblock ist Text. Draco-Modelle werden in Klartext gemeldet.

## Wie es weitergeht

- Speichere eine Kameraansicht mit `view:` im Block oder nimm eine Kamera der Datei mit `view: camera:<name>`, siehe [Referenz](reference.de.md#blockschlüssel-3d).
- Öffne ein echtes exportiertes Modell und lies es mit dem, was du jetzt weißt. Blender schreibt `scene.gltf` und `scene.bin`; das JSON hat dieselbe Gestalt wie oben, nur länger.
- Die vollständige Spezifikation ist [glTF 2.0](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html).
