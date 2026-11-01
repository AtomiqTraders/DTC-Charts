import { useEffect, useRef } from "react";
import { SHADERS, type ShaderName } from "./shaders";

interface Props {
  shader: ShaderName;
  accent: string;
  accent2: string;
  /** When true, renders one frame and stops (performance mode). */
  still: boolean;
  /** Fraction of device resolution to render at; shaders are soft so 0.5 looks the same. */
  scale?: number;
}

const VERT = "attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export function ShaderCanvas({ shader, accent, accent2, still, scale = 0.5 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const colors = useRef({ a1: rgb(accent), a2: rgb(accent2) });
  colors.current = { a1: rgb(accent), a2: rgb(accent2) };

  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false, powerPreference: "low-power" });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SHADERS[shader]));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const u = (n: string) => gl.getUniformLocation(prog, n);
    const uR = u("r"), uT = u("t"), uM = u("m"), uA1 = u("a1"), uA2 = u("a2");

    const mouse = { x: 0.5, y: 0.5, tx: 0.5, ty: 0.5 };
    const onMove = (e: PointerEvent) => {
      mouse.tx = e.clientX / innerWidth;
      mouse.ty = 1 - e.clientY / innerHeight;
    };
    window.addEventListener("pointermove", onMove);

    let raf = 0;
    const start = performance.now();
    const frame = () => {
      const dpr = Math.min(devicePixelRatio || 1, 2) * scale;
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      mouse.x += (mouse.tx - mouse.x) * 0.04;
      mouse.y += (mouse.ty - mouse.y) * 0.04;
      gl.uniform2f(uR, w, h);
      gl.uniform1f(uT, still ? 12 : (performance.now() - start) / 1000);
      gl.uniform2f(uM, mouse.x, mouse.y);
      gl.uniform3fv(uA1, colors.current.a1);
      gl.uniform3fv(uA2, colors.current.a2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!still && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) frame();
    };
    document.addEventListener("visibilitychange", onVis);
    const ro = new ResizeObserver(() => still && frame());
    ro.observe(canvas);
    frame();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
      // Free GPU objects but keep the context: the canvas is reused when the
      // effect re-runs, and a lost context can't be revived on it.
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    };
  }, [shader, still, scale, accent, accent2]);

  return <canvas ref={ref} className="wallpaper__media" />;
}
