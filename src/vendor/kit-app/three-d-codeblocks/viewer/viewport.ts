// vendored from obsidian-kit@0.167.1, src/apps/three-d-codeblocks/viewer/viewport.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
// Renderer-Lebenszyklus, on-demand-Rendering, Poster. Kennt Obsidian nicht.
//
// Zwei Eigenheiten, die kein Detail sind:
//  1. KEIN rAF-Dauerloop — ein Frame wird nur geplant, wenn sich etwas geaendert hat
//     oder Autorotate laeuft. Eine offene Notiz kostet im Ruhezustand keine GPU-Zeit.
//  2. `dispose()` gibt ALLES frei (Geometrien, Materialien, Texturen, Kontext). Obsidian
//     wirft Codeblock-DOM beim Tippen staendig weg; ohne das leckt WebGL in Minuten.
import {
  ACESFilmicToneMapping,
  AnimationClip,
  Box3,
  Color,
  Mesh,
  NeutralToneMapping,
  NoToneMapping,
  Object3D,
  PMREMGenerator,
  PerspectiveCamera,
  Points,
  Scene,
  Texture,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { fitCamera, type CameraFit } from "../core/camera-fit";
import { RefitTracker } from "../core/refit-policy";
import { configurePan } from "./orbit-config";
import { cameraToView, viewToCamera, type ViewSpec } from "../core/view-spec";
import { AnimationPlayer } from "./animation";
import { EditRig, type EditRigCallbacks } from "./edit-controls";
import { fileCameraFit } from "./file-camera";
import type { FileCamera } from "./loaders";
import { decideLighting, type LightingMode, type ModelLightsMode } from "../core/lighting";
import { GRID_NAME, type SceneColors, buildScene, hasOwnLights, makeGrid, setFillLights } from "./scene";

const FOV_DEG = 50;

export interface ViewportOptions {
  container: HTMLElement;
  colors: SceneColors;
  autoRotate: boolean;
  showGrid: boolean;
  lighting: LightingMode;
  modelLights: ModelLightsMode;
  onContextLost: () => void;
  onInteract: () => void;
  /** Während eine Animation läuft, höchstens einmal je Sekunde: der Viewport gilt als benutzt. */
  onAnimating?: () => void;
}

export class Viewport {
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly options: ViewportOptions;
  private readonly resizeObserver: ResizeObserver;
  /** Fenster des Containers, nicht das globale — sonst bricht rAF in Popout-Fenstern. */
  private readonly view: Window;

  private model: Object3D | null = null;
  private bounds: { min: Vector3; max: Vector3 } | null = null;
  private currentColors: SceneColors;
  private needsRender = true;
  private frame: number | null = null;
  private disposed = false;
  /** Letzte Fit-Groesse und „Nutzer hat bewegt“ (s. `RefitTracker` in core/refit-policy.ts). */
  private readonly refit = new RefitTracker();
  /** Hat der Nutzer die Kamera SELBST bewegt (echter Orbit/Pan/Zoom)? Dann darf
      `resize()` den Fit nicht mehr nachziehen, egal wie instabil das Layout noch ist —
      sonst risse ein Sidebar-Wechsel eine laufende Interaktion weg. Erkannt wird das
      NICHT über OrbitControls' "start"/"end" (die haengen an `setPointerCapture` und
      feuern bei synthetischen Pointer-Events im GUI-Smoke gemessen unzuverlaessig —
      B6b blieb rot, obwohl der Orbit selbst nachweislich griff), sondern über das
      "change"-Event: jede Positions-/Zieländerung, die NICHT aus einem eigenen Fit
      (`applyFit()`) stammt, ist per Definition eine Nutzeraktion. */
  private applyingFit = false;
  /** Datei-Kamera, gesetzt bevor ein Modell da ist — angewendet sobald Bounds vorliegen.
      Schliesst `pendingView` gegenseitig aus: es gilt immer nur die zuletzt gesetzte Ansicht. */
  private pendingFileCamera: FileCamera | null = null;
  /** Gewuenschte Ansicht, gesetzt bevor ein Modell da ist — angewendet sobald `setModel` Bounds liefert. */
  private pendingView: ViewSpec | null = null;
  /** Vom Setting gewuenschter Autorotate-Wert — getrennt von `controls.autoRotate`,
      weil der Edit-Modus die Drehung hart pausiert (Smoke-#5-Befund: gegen ein
      rotierendes Ziel laesst sich kein Raum greifen). */
  private autoRotateWanted: boolean;
  private editSuspendsRotate = false;
  private lighting: LightingMode;
  private modelLights: ModelLightsMode;
  /** PMREM-Ergebnis. Gehoert in `dispose()` — eine entkommende Environment-Textur ist
      genau die Sorte Leck, vor der der Klassenkommentar oben warnt. */
  private environmentMap: Texture | null = null;
  private animation: AnimationPlayer | null = null;
  /** Nur sichtbare Flächen spielen ab; der Wunsch (`playing`) bleibt außerhalb des Sichtfelds erhalten. */
  private visible = true;
  private visibilityObserver: IntersectionObserver | null = null;
  private lastFrame: number | null = null;
  private lastActivity = 0;

  constructor(options: ViewportOptions) {
    this.options = options;
    this.autoRotateWanted = options.autoRotate;
    this.lighting = options.lighting;
    this.modelLights = options.modelLights;
    this.view = options.container.ownerDocument.defaultView ?? window;

    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      // Fuer `capturePoster()`: ohne das liefert `toDataURL` nach dem Frame-Wechsel
      // ein leeres Bild. Poster werden in BEIDEN Modi gebraucht (Klick-Modus und
      // LRU-Degradierung), deshalb dauerhaft an statt situativ.
      preserveDrawingBuffer: true,
      powerPreference: "default",
    });
    this.renderer.setPixelRatio(Math.min(this.view.devicePixelRatio, 2));
    options.container.appendChild(this.renderer.domElement);

    this.currentColors = options.colors;
    // Noch ohne Modellwissen: `hasOwnLights` kann erst nach `setModel` antworten.
    // `applyLighting()` zieht die Fuelllichter dort nach.
    this.scene = buildScene(
      options.colors,
      decideLighting(this.lighting, this.modelLights, false).fillLights,
    );
    this.camera = new PerspectiveCamera(FOV_DEG, this.aspect(), 0.1, 1000);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    configurePan(this.controls);
    // Pfeiltasten schieben die Ansicht, sobald die Flaeche den Fokus hat (Klick darauf).
    // tabIndex -1: ein Klick fokussiert die Flaeche (dann gehen die Pfeiltasten), aber sie ist kein Tab-Stopp —
    // sonst wuerde jeder 3D-Block in einer Notiz einen Tabulator-Halt bekommen.
    this.renderer.domElement.tabIndex = -1;
    this.controls.listenToKeyEvents(this.renderer.domElement);
    // Escape gibt den Fokus wieder ab und bleibt auf der Flaeche (nichts anderes im Plugin hoert auf Escape).
    this.renderer.domElement.addEventListener("keydown", this.handleKeyDown);
    this.controls.autoRotate = options.autoRotate;
    this.controls.addEventListener("change", () => {
      // s. Feldkommentar an `userMoved`: jede Aenderung ausserhalb eines eigenen Fits
      // ist eine Nutzeraktion (Orbit, Pan, Zoom-Rad) — auch waehrend des Damping-
      // Nachlaufs nach einem Drag, der ja Teil derselben Interaktion ist.
      if (!this.applyingFit) this.refit.noteUserMove();
      this.requestRender();
    });
    // Nur echte Nutzerinteraktion fuettert das Kontext-Budget — sonst wuerde
    // Autorotate den Viewport dauerhaft als "gerade benutzt" markieren.
    this.controls.addEventListener("start", () => options.onInteract());

    this.renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost);
    // Doppelklick setzt die Kamera auf den Einpass-Blick zurueck.
    this.renderer.domElement.addEventListener("dblclick", this.handleDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(options.container);
    const Observer = (this.view as Window & { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
    if (Observer) {
      this.visibilityObserver = new Observer((entries) => this.setVisible(entries.some((e) => e.isIntersecting)));
      this.visibilityObserver.observe(options.container);
    }

    this.applyLighting();
    this.resize();
  }

  /** Den Plan auf Renderer und Szene anwenden. Wird bei jeder Aenderung gerufen, die
      ihn beeinflussen kann: Konstruktor, `setModel` (erst dort steht fest, ob das
      Modell eigene Lichter mitbringt) und `setLighting`. */
  private applyLighting(): void {
    const plan = decideLighting(
      this.lighting,
      this.modelLights,
      this.model ? hasOwnLights(this.model) : false,
    );

    this.renderer.toneMapping =
      plan.toneMapping === "aces"
        ? ACESFilmicToneMapping
        : plan.toneMapping === "neutral"
          ? NeutralToneMapping
          : NoToneMapping;

    if (plan.environment) {
      if (!this.environmentMap) {
        const pmrem = new PMREMGenerator(this.renderer);
        this.environmentMap = pmrem.fromScene(new RoomEnvironment()).texture;
        pmrem.dispose();
      }
      this.scene.environment = this.environmentMap;
    } else {
      this.scene.environment = null;
    }

    setFillLights(this.scene, plan.fillLights);

    // Tone Mapping steckt im Shader-Programm: ohne Invalidierung behalten bereits
    // kompilierte Materialien die alte Kurve, und ein Umschalten bliebe wirkungslos.
    this.model?.traverse((child) => {
      if (child instanceof Mesh) {
        const material = child.material as { needsUpdate?: boolean } | undefined;
        if (material) material.needsUpdate = true;
      }
    });

    this.requestRender();
  }

  /** Beleuchtungs-Einstellungen zur Laufzeit anwenden — Gegenstueck zu `setAutoRotate`. */
  setLighting(lighting: LightingMode, modelLights: ModelLightsMode): void {
    if (this.disposed) return;
    this.lighting = lighting;
    this.modelLights = modelLights;
    this.applyLighting();
  }

  setModel(object: Object3D, animations: readonly AnimationClip[] = []): void {
    if (this.disposed) return;

    this.animation?.dispose();
    this.animation = null;
    if (this.model) {
      this.scene.remove(this.model);
      disposeObject(this.model);
    }

    this.model = object;
    this.scene.add(object);
    if (animations.length > 0) this.animation = new AnimationPlayer(object, animations);

    // Erst jetzt ist bekannt, ob das Modell eigene Lichter mitbringt.
    this.applyLighting();

    const box = new Box3().setFromObject(object);
    this.bounds = { min: box.min.clone(), max: box.max.clone() };
    this.updateGrid();
    // Neues Modell: frisch einpassen (Groesse und „Nutzer hat bewegt“ beginnen von vorn).
    this.refit.reset();
    if (this.pendingFileCamera) this.setFileCamera(this.pendingFileCamera);
    else this.setView(this.pendingView);
  }

  setColors(colors: SceneColors): void {
    if (this.disposed) return;

    this.currentColors = colors;
    this.scene.background = new Color(colors.background);
    this.updateGrid();

    if (this.model) {
      this.model.traverse((child) => {
        if ((child instanceof Mesh || child instanceof Points) && child.userData.tdcbThemedMaterial === true) {
          const material = child.material as { color?: Color };
          material.color?.set(colors.material);
        }
      });
    }

    this.requestRender();
  }

  /** "Auto-rotate"-Setting zur Laufzeit anwenden. Waehrend des Edit-Modus wird nur
      der Wunsch gemerkt — die Drehung bleibt pausiert, bis das Rig verschwindet. */
  setAutoRotate(on: boolean): void {
    if (this.disposed) return;
    this.autoRotateWanted = on;
    this.controls.autoRotate = on && !this.editSuspendsRotate;
    this.requestRender();
  }

  animationNames(): string[] {
    return this.animation?.names() ?? [];
  }

  isAnimationPlaying(): boolean {
    return this.animation?.playing ?? false;
  }

  /** Nur auf Befehl; im Edit-Modus nie (die Spur überschriebe die Knoten, die bearbeitet werden). */
  setAnimationPlaying(on: boolean): void {
    if (this.disposed || !this.animation) return;
    if (on && this.editSuspendsRotate) return;
    if (on) this.animation.play();
    else this.animation.pause();
    this.lastFrame = null;
    this.requestRender();
  }

  selectAnimation(index: number): void {
    if (this.disposed || !this.animation) return;
    this.animation.select(index);
    this.lastFrame = null;
    this.requestRender();
  }

  private setVisible(visible: boolean): void {
    if (this.disposed || visible === this.visible) return;
    this.visible = visible;
    this.lastFrame = null;
    if (visible) this.requestRender();
  }

  resize(): void {
    if (this.disposed) return;

    const { clientWidth, clientHeight } = this.options.container;
    if (clientWidth === 0 || clientHeight === 0) return;

    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = this.aspect();
    this.camera.updateProjectionMatrix();

    // Ein nicht bewegter Blick wird bei JEDER Groessenaenderung neu eingepasst (Mitte der Box im Zentrum des
    // Panes), ein bewegter bleibt. Synchron statt entprellt: die Rechnung ist billig, und ein verzoegerter Fit
    // liesse zwischendurch ein falsch gerahmtes Bild stehen.
    if (this.refit.shouldRefit({ width: clientWidth, height: clientHeight }, this.bounds !== null)) {
      if (this.pendingFileCamera) this.setFileCamera(this.pendingFileCamera);
      else this.setView(this.pendingView);
    }

    this.requestRender();
  }

  resetCamera(): void {
    this.setView(null);
  }

  /** Kamera auf die Ansicht setzen; `null` = automatisch einpassen. */
  setView(spec: ViewSpec | null): void {
    this.pendingView = spec;
    this.pendingFileCamera = null;
    if (this.disposed || !this.bounds) return;

    const fit =
      spec === null
        ? fitCamera(this.bounds.min, this.bounds.max, FOV_DEG, this.aspect())
        : viewToCamera(spec, this.bounds.min, this.bounds.max, FOV_DEG, this.aspect());

    // Zurueck auf den Haus-Bildwinkel: eine vorher angefahrene Datei-Kamera darf ihren
    // eigenen `yfov` nicht an die naechste gerechnete Ansicht vererben.
    this.camera.fov = FOV_DEG;
    this.applyFit(fit);
  }

  /** Eine in der Datei definierte Kamera exakt anfahren. Nimmt `unknown` wie `setModel`,
      damit die Obsidian-Schicht three nicht kennen muss — der Typ ist `FileCamera`.
      Danach orbitiert der Nutzer frei; das Ziel liegt auf der Blickachse des Autors.

      Der Bildwinkel der Datei wird mit uebernommen: die Position allein ergibt noch nicht
      dasselbe Bild. ⚠️ Bekannte Grenze: `getView()` misst seine Basisdistanz weiterhin bei
      `FOV_DEG`, weil `setView()` bei genau diesem Wert wiederherstellt — wer aus einer
      Datei-Kamera heraus "Save view" drueckt, bekommt deshalb einen leicht anderen
      Ausschnitt zurueck. Der Alternativfehler waere groesser: ein von Anfang an falsch
      gerahmtes Bild bei JEDEM Oeffnen statt einer Abweichung nach einem Speichervorgang. */
  setFileCamera(camera: unknown): void {
    const file = camera as FileCamera;
    this.pendingFileCamera = file;
    this.pendingView = null;
    if (this.disposed || !this.bounds) return;

    this.camera.fov = file.yfov > 0 ? (file.yfov * 180) / Math.PI : FOV_DEG;
    this.applyFit(fileCameraFit(file, this.bounds.min, this.bounds.max));
  }

  /** Kamera, Clipping und Orbit-Ziel aus einem fertigen Fit setzen — der eine Ort, an dem
      beide Wege (gerechnete Ansicht und Datei-Kamera) zusammenlaufen. */
  private applyFit(fit: CameraFit): void {
    this.applyingFit = true;
    // Den Rest der Daempfung VOR dem Setzen abraeumen: Mit `enableDamping` rechnet OrbitControls den
    // Restschwung eines vorigen Zugs ueber mehrere Bilder weiter und feuert dabei `change` mit
    // `applyingFit === false` — der frisch eingepasste Blick gaelte 100 ms nach Reset/Fit-Knopf wieder
    // als „vom Nutzer bewegt“. Ohne Daempfung wendet `update()` den Rest vollstaendig an und nullt ihn.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.camera.position.set(fit.position.x, fit.position.y, fit.position.z);
    this.camera.near = fit.near;
    this.camera.far = fit.far;
    this.camera.updateProjectionMatrix();
    this.controls.target.set(fit.target.x, fit.target.y, fit.target.z);
    this.controls.update();
    this.applyingFit = false;
    this.refit.noteFit({ width: this.options.container.clientWidth, height: this.options.container.clientHeight });
    this.requestRender();
  }

  /** Aktuelle Kamera als Spec — `null`, solange kein Modell geladen ist.
      Die Basisdistanz wird HIER neu berechnet (nicht beim Laden zwischengespeichert):
      `setView()` → `viewToCamera()` passt `fitCamera(...)` immer ans AKTUELLE
      Seitenverhaeltnis an. Ein beim Laden eingefrorener Wert waere bei aspect < 1
      (schmaler Bereich, hohe Blöcke, Handy quer→hoch) nicht mehr derselbe wie beim
      Speichern — bis zu ~1.6x daneben bei fov 50 — und die gespeicherte `view:`-Zeile
      wuerde beim naechsten Oeffnen zu nah/zu weit einrasten. Beide Richtungen muessen
      dasselbe Seitenverhaeltnis benutzen. */
  getView(): ViewSpec | null {
    if (this.disposed || !this.bounds) return null;
    const base = fitCamera(this.bounds.min, this.bounds.max, FOV_DEG, this.aspect()).distance;
    return cameraToView(this.camera.position, this.controls.target, base);
  }

  /** Rig fuer den Edit-Modus — `null`, solange kein Modell geladen ist. */
  createEditRig(cb: EditRigCallbacks): EditRig | null {
    if (this.disposed || !this.model) return null;
    // Edit-Modus pausiert die Drehung hart — gegen ein rotierendes Ziel laesst sich
    // weder klicken noch ziehen (Smoke-#5-Befund). Der Settings-Wunsch bleibt in
    // `autoRotateWanted` erhalten und kommt beim Rig-Dispose zurueck.
    this.editSuspendsRotate = true;
    this.controls.autoRotate = false;
    // Ausgangshaltung zurück, bevor das Rig die Transforms liest: sonst landete eine Zwischenstellung der Animation im Patch.
    this.animation?.stop();
    return new EditRig(
      {
        scene: this.scene,
        camera: this.camera,
        domElement: this.renderer.domElement,
        modelRoot: this.model,
        setOrbitEnabled: (on) => {
          this.controls.enabled = on;
        },
        requestRender: () => this.requestRender(),
        onDispose: () => {
          this.editSuspendsRotate = false;
          this.controls.autoRotate = this.autoRotateWanted;
          this.requestRender();
        },
      },
      cb,
    );
  }

  /** Aktuellen Frame als Data-URL — Grundlage des Poster-Modus. */
  capturePoster(): string | null {
    if (this.disposed) return null;
    try {
      this.renderer.render(this.scene, this.camera);
      return this.renderer.domElement.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.frame !== null) this.view.cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.visibilityObserver?.disconnect();
    this.animation?.dispose();
    this.animation = null;
    this.renderer.domElement.removeEventListener("webglcontextlost", this.handleContextLost);
    this.renderer.domElement.removeEventListener("dblclick", this.handleDoubleClick);
    this.renderer.domElement.removeEventListener("keydown", this.handleKeyDown);
    this.controls.dispose();

    disposeObject(this.scene);
    this.scene.environment = null;
    this.environmentMap?.dispose();
    this.environmentMap = null;

    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Grid an die Bounding-Box anpassen: Grundfläche X/Z, an der Unterkante (min.y). */
  private updateGrid(): void {
    const existing = this.scene.getObjectByName(GRID_NAME);
    if (existing) {
      this.scene.remove(existing);
      disposeObject(existing);
    }
    if (!this.options.showGrid || !this.bounds) return;

    const extentX = this.bounds.max.x - this.bounds.min.x;
    const extentZ = this.bounds.max.z - this.bounds.min.z;
    const size = Math.max(extentX, extentZ, 1) * 1.4;
    this.scene.add(makeGrid(this.currentColors.grid, size, this.bounds.min.y));
  }

  private aspect(): number {
    const { clientWidth, clientHeight } = this.options.container;
    return clientHeight > 0 ? clientWidth / clientHeight : 1;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    this.renderer.domElement.blur();
  };

  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.options.onContextLost();
  };

  private readonly handleDoubleClick = (): void => {
    this.options.onInteract();
    this.resetCamera();
  };

  private requestRender(): void {
    this.needsRender = true;
    this.schedule();
  }

  private schedule(): void {
    if (this.frame !== null || this.disposed) return;
    this.frame = this.view.requestAnimationFrame(this.tick);
  }

  private readonly tick = (timestamp = 0): void => {
    this.frame = null;
    if (this.disposed) return;

    const animating = this.visible && (this.animation?.playing ?? false);
    if (animating) {
      // Zeit nach der Uhr, nach einer Pause nie ein Sprung (höchstens 100 ms je Bild).
      const seconds = this.lastFrame === null ? 0 : Math.min((timestamp - this.lastFrame) / 1000, 0.1);
      this.lastFrame = timestamp;
      this.animation?.advance(seconds);
      this.needsRender = true;
      if (timestamp - this.lastActivity >= 1000) {
        this.lastActivity = timestamp;
        this.options.onAnimating?.();
      }
    } else {
      this.lastFrame = null;
    }

    // `update()` feuert bei echter Aenderung 'change' → setzt `needsRender`.
    this.controls.update();

    if (this.needsRender) {
      this.needsRender = false;
      this.renderer.render(this.scene, this.camera);
      // Noch ein Frame, damit nachlaufendes Damping zu Ende laeuft.
      this.schedule();
    } else if (this.controls.autoRotate || animating) {
      this.schedule();
    }
  };
}

/** Geometrien, Materialien und deren Texturen rekursiv freigeben. */
export function disposeObject(root: Object3D): void {
  root.traverse((child) => {
    const mesh = child as Partial<Mesh> & Object3D;
    mesh.geometry?.dispose();

    const material = mesh.material;
    if (!material) return;
    for (const entry of Array.isArray(material) ? material : [material]) {
      disposeMaterial(entry as unknown as Record<string, unknown> & { dispose(): void });
    }
  });
}

const TEXTURE_SLOTS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "emissiveMap",
  "aoMap",
  "alphaMap",
  "envMap",
] as const;

function disposeMaterial(material: Record<string, unknown> & { dispose(): void }): void {
  for (const slot of TEXTURE_SLOTS) {
    const texture = material[slot];
    if (texture instanceof Texture) texture.dispose();
  }
  material.dispose();
}
