// vendored from code-kit@0.145.0, src/ts/web/shader.ts — do not hand-edit; re-vendor via tools/sync-kit.sh
/** A GLSL fragment shader on WebGL2 in Shadertoy style (`mainImage`). No textures and no buffers. Origin: obsidian-kit
 *  `apps/three-d-codeblocks/viewer/shader.ts` (core from `labs/shader-lab/playground/viewer.html`), moved in Welle 50. */

import { createFrameFence, type FrameFence } from "./gpu-fence";

/** In front of the user's code; `#line 1` makes the driver report the user's line numbers. */
const PRELUDE = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform vec3 iResolution; uniform float iTime; uniform float iTimeDelta; uniform int iFrame; uniform vec4 iMouse; uniform vec4 iDate;
uniform vec3 iChannelResolution[4]; uniform sampler2D iChannel0;
out vec4 kitColor;
#line 1
`;
const EPILOGUE = "\nvoid main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); mainImage(c, gl_FragCoord.xy); kitColor = vec4(c.rgb, 1.0); }\n";
const VERTEX = "#version 300 es\nvoid main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }\n";

export type CompileResult = { ok: true } | { ok: false; error: string };

/** One frame: time in seconds by the clock, size in drawing-buffer pixels, mouse as Shadertoy's `iMouse`. */
export interface ShaderFrame {
  time: number;
  delta: number;
  frame: number;
  width: number;
  height: number;
  mouse: readonly [number, number, number, number];
}

/** The driver message (`ERROR: 0:line: …`) with the user's source line under it; a missing `mainImage` has no line. */
function describeLog(log: string, code: string): string {
  const lines = code.split("\n");
  return log
    .split("\n")
    .map((l) => {
      const m = l.match(/(ERROR|WARNING):\s*\d+:(\d+):\s*(.*)/);
      if (!m) return l.replace(/\0/g, "");
      const n = Number(m[2]);
      const src = lines[n - 1]?.trim();
      return `Line ${n}: ${m[3] ?? ""}${src ? `\n    ${src}` : ""}`;
    })
    .filter((l) => l.trim() !== "")
    .join("\n");
}

export class ShaderRunner {
  private program: WebGLProgram | null = null;
  private uniforms = new Map<string, WebGLUniformLocation | null>();

  /** `null` without WebGL2. `preserveDrawingBuffer`: a still is read back from the canvas. */
  static create(canvas: HTMLCanvasElement): ShaderRunner | null {
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
    return gl ? new ShaderRunner(gl) : null;
  }

  constructor(private readonly gl: WebGL2RenderingContext) {}

  compile(code: string): CompileResult {
    const { gl } = this;
    const vs = this.shader(gl.VERTEX_SHADER, VERTEX);
    const fs = this.shader(gl.FRAGMENT_SHADER, PRELUDE + code + EPILOGUE);
    if (typeof fs === "string") return { ok: false, error: describeLog(fs, code) };
    if (typeof vs === "string") return { ok: false, error: vs };
    const program = gl.createProgram();
    if (!program) return { ok: false, error: "createProgram failed" };
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? "link failed";
      gl.deleteProgram(program);
      return { ok: false, error: describeLog(log, code) };
    }
    this.program = program;
    this.uniforms.clear();
    for (const name of ["iResolution", "iTime", "iTimeDelta", "iFrame", "iMouse", "iDate"]) this.uniforms.set(name, gl.getUniformLocation(program, name));
    return { ok: true };
  }

  draw(f: ShaderFrame): void {
    const { gl, program } = this;
    if (!program) return;
    const at = (name: string): WebGLUniformLocation | null => this.uniforms.get(name) ?? null;
    const d = new Date();
    gl.viewport(0, 0, f.width, f.height);
    gl.useProgram(program);
    gl.uniform3f(at("iResolution"), f.width, f.height, 1);
    gl.uniform1f(at("iTime"), f.time);
    gl.uniform1f(at("iTimeDelta"), f.delta);
    gl.uniform1i(at("iFrame"), f.frame);
    gl.uniform4f(at("iMouse"), ...f.mouse);
    gl.uniform4f(at("iDate"), d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds());
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A fence behind the frame drawn last (to measure GPU time); `null` if none is to be had. */
  fence(): FrameFence | null {
    return createFrameFence(this.gl);
  }

  dispose(): void {
    if (this.program) this.gl.deleteProgram(this.program);
    this.program = null;
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  private shader(type: number, source: string): WebGLShader | string {
    const { gl } = this;
    const shader = gl.createShader(type);
    if (!shader) return "createShader failed";
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    const log = gl.getShaderInfoLog(shader) ?? "compile failed";
    gl.deleteShader(shader);
    return log;
  }
}
