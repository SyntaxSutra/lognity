// What both 3D pictures share: a canvas that draws only while somebody can see
// it, gives up detail on a slow computer, and cleans up after itself.
import { PCFShadowMap, Scene, Vector2, WebGLRenderer, type Camera } from "three";

export interface Stage {
  scene: Scene;
  pointer: Vector2; // -1 to 1 over the picture
  inside: () => boolean;
  still: boolean; // the person asked for less motion
  redraw: () => void;
  ready: Promise<void>; // until then nothing is drawn
  dispose: () => void;
}

// Without a graphics card the processor draws every pixel, and the whole page crawls.
function drawnByProcessor(gl: WebGL2RenderingContext) {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(
    String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
  );
}

export function openStage(
  host: HTMLElement,
  camera: Camera,
  options: {
    resize: (width: number, height: number) => void;
    frame: (seconds: number, step: number) => void;
    onLost: () => void;
  },
): Stage {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { antialias: true, alpha: true, powerPreference: "low-power" });
  if (!context) throw new Error("no WebGL");
  if (drawnByProcessor(context)) {
    context.getExtension("WEBGL_lose_context")?.loseContext();
    throw new Error("no graphics card");
  }
  const renderer = new WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
  host.append(canvas);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  let ratio = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(ratio);

  const scene = new Scene();
  const pointer = new Vector2();
  let over = false;
  let visible = false;
  let prepared = false;
  let handle = 0;
  let last = 0;
  let clock = 0;
  let slow = 0;

  const draw = (now: number) => {
    handle = 0;
    const gap = last ? (now - last) / 1000 : 0;
    last = now;
    const step = Math.min(gap, 0.05);
    clock += step;
    options.frame(clock, step);
    renderer.render(scene, camera);
    if (still) return;
    // Many slow frames in a row: draw fewer pixels, then no shadows, then no 3D.
    // Very slow ones count more, so that nobody waits long for it.
    slow = gap > 0.04 ? slow + (gap > 0.12 ? 3 : 1) : 0;
    if (slow > 12 && ratio > 0.6) {
      slow = 0;
      ratio = ratio > 1 ? 1 : 0.6;
      renderer.setPixelRatio(ratio);
      if (ratio < 1) renderer.shadowMap.autoUpdate = false;
    } else if (slow > 12 && gap > 0.12) {
      return options.onLost();
    }
    plan();
  };
  const plan = () => {
    if (!handle && prepared && visible && !document.hidden) handle = requestAnimationFrame(draw);
  };
  const wake = () => {
    last = 0;
    plan();
  };

  const size = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    options.resize(w, h);
    plan();
  });
  size.observe(host);
  const seen = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    if (visible) wake();
  });
  seen.observe(host);

  // The graphics card gets its programs ready beside the page. Drawing at once would make
  // the page wait for them. The caller fills the scene first, so this starts a moment later.
  const ready = Promise.resolve()
    .then(() => renderer.compileAsync(scene, camera))
    .then(() => {
      prepared = true;
      wake();
    });

  const stop = new AbortController();
  const listen = { signal: stop.signal };
  host.addEventListener(
    "pointermove",
    (e) => {
      const box = host.getBoundingClientRect();
      pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
      over = true;
      plan();
    },
    listen,
  );
  host.addEventListener(
    "pointerleave",
    () => {
      over = false;
      pointer.set(0, 0);
      plan();
    },
    listen,
  );
  document.addEventListener("visibilitychange", wake, listen);
  canvas.addEventListener("webglcontextlost", options.onLost, listen);

  return {
    scene,
    pointer,
    still,
    inside: () => over,
    redraw: plan,
    ready,
    dispose() {
      stop.abort();
      size.disconnect();
      seen.disconnect();
      cancelAnimationFrame(handle);
      visible = false;
      scene.traverse((o) => {
        const { geometry, material } = o as {
          geometry?: { dispose(): void };
          material?: { dispose(): void };
        };
        geometry?.dispose();
        material?.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };
}
