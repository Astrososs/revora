import { useEffect, useRef, type RefObject } from "react";

/**
 * Animated "routes" background (canvas 2D).
 *
 * A few smooth, sweeping curves — like roads or map contours — enter from the
 * left and right edges. Small highlights travel slowly along them, and nearby
 * curves bend gently toward the cursor and ease back when it moves away. The
 * centre (headline, search bar, chat) is erased to keep it clear.
 *
 * - Lightweight: ~8 curves, full frame rate (~30 fps on small/touch screens).
 * - Small or touch screens: fewer curves, no cursor tracking.
 * - prefers-reduced-motion: a single static frame.
 *
 * Variants:
 * - "light" (Fråga Revora): fixed behind the whole page on ivory, centre cleared.
 * - "dark" (Bilar hero): fills its positioned parent on deep forest, with pale
 *   sage curves and ivory highlights; the area behind `quietRef` is dimmed. It
 *   pauses while scrolled out of view.
 */

// Canvas needs concrete colours; keep in sync with :root in styles.css.
const PALETTES = {
  light: {
    line: "#79A58C", // --route
    accent: "#246348", // --forest
    tail: "69,184,137", // emerald
    head: "rgba(36,99,72,0.95)",
    mainAlpha: 0.9,
    accentAlpha: 0.5,
  },
  dark: {
    line: "#BFD8C7", // pale sage on deep forest
    accent: "#F6F5F0", // ivory
    tail: "246,245,240", // ivory
    head: "rgba(255,255,255,0.95)",
    mainAlpha: 0.55,
    accentAlpha: 0.35,
  },
} as const;

type Pt = [number, number];
interface Route {
  /** Cubic bezier in viewport fractions (x 0–1, y 0–1). */
  p: [Pt, Pt, Pt, Pt];
  kind: "main" | "accent" | "contour";
  phase: number;
  /** Highlight speed in path fractions per second. */
  speed: number;
}

const LEFT: Route[] = [
  { p: [[-0.05, 0.1], [0.2, 0.16], [0.22, 0.56], [-0.05, 0.86]], kind: "main", phase: 0, speed: 0.045 },
  { p: [[-0.05, 0.34], [0.12, 0.42], [0.25, 0.76], [0.1, 1.1]], kind: "main", phase: 1.7, speed: 0.035 },
  { p: [[0.1, -0.1], [0.1, 0.22], [0.27, 0.34], [-0.05, 0.62]], kind: "accent", phase: 3.1, speed: 0.04 },
  { p: [[-0.05, 0.46], [0.07, 0.52], [0.1, 0.74], [-0.05, 0.98]], kind: "contour", phase: 4.4, speed: 0 },
];
// The right side mirrors the left horizontally and vertically, so it doesn't look symmetric.
const RIGHT: Route[] = LEFT.map((r, i) => ({
  ...r,
  p: r.p.map(([x, y]) => [1 - x, 1 - y]) as Route["p"],
  phase: r.phase + 0.9,
  speed: r.speed ? r.speed * (i % 2 ? 1.15 : 0.9) : 0,
}));

const bez = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

export function RoutesBackground({
  variant = "light",
  quietRef,
}: {
  variant?: keyof typeof PALETTES;
  /** Dark variant: element (e.g. the heading) whose area is kept quieter. */
  quietRef?: RefObject<HTMLElement | null>;
} = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const contained = variant === "dark";

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const pal = PALETTES[variant];
    const SAGE = pal.line;
    const FOREST = pal.accent;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;

    let w = 0;
    let h = 0;
    let small = false;
    let routes: Route[] = [];
    let samples = 90;
    /** Eased cursor offsets per route, per sample point. */
    let offsets: Float32Array[] = [];
    /** Canvas position on screen (contained variant) and the quiet area inside it. */
    let rect = { left: 0, top: 0 };
    let quiet: { x: number; y: number; rx: number; ry: number } | null = null;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (contained) {
        const r = canvas.getBoundingClientRect();
        w = Math.max(1, r.width);
        h = Math.max(1, r.height);
      } else {
        w = window.innerWidth;
        h = window.innerHeight;
      }
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      small = !finePointer || w < 768;
      // Small screens: two curves per side, no faint contours.
      routes = small
        ? [LEFT[0]!, LEFT[2]!, RIGHT[0]!, RIGHT[2]!]
        : [...LEFT, ...RIGHT];
      samples = small ? 120 : 220;
      offsets = routes.map(() => new Float32Array((samples + 1) * 2));
      measure();
    };
    const measure = () => {
      if (!contained) return;
      const r = canvas.getBoundingClientRect();
      rect = { left: r.left, top: r.top };
      const q = quietRef?.current?.getBoundingClientRect();
      quiet = q
        ? {
            x: q.left - r.left + q.width / 2,
            y: q.top - r.top + q.height / 2,
            rx: q.width / 2 + 60,
            ry: q.height / 2 + 50,
          }
        : null;
    };
    resize();

    const mouse = { x: -9999, y: -9999, active: false };

    /** Points of a route at time `t` (seconds), including the eased cursor bend. */
    const pointsOf = (r: Route, idx: number, t: number, ease: boolean): Pt[] => {
      // Slow drift of the inner control points keeps the curves alive.
      const dx = Math.sin(t * 0.18 + r.phase) * 0.012;
      const dy = Math.cos(t * 0.14 + r.phase) * 0.015;
      const [a, b, c, d] = r.p;
      const off = offsets[idx]!;
      const pts: Pt[] = [];
      const radius = 160;
      for (let i = 0; i <= samples; i++) {
        const s = i / samples;
        let fx = bez(a[0], b[0] + dx, c[0] - dx, d[0], s);
        // Narrow screens: squeeze the curves toward the edges, away from the text.
        if (small) fx = fx < 0.5 ? fx * 0.5 : 1 - (1 - fx) * 0.5;
        let x = fx * w;
        let y = bez(a[1], b[1] + dy, c[1] - dy, d[1], s) * h;
        if (ease) {
          let tx = 0;
          let ty = 0;
          if (mouse.active) {
            const mx = mouse.x - x;
            const my = mouse.y - y;
            const dist = Math.hypot(mx, my);
            if (dist < radius * 2.5 && dist > 0.5) {
              const pull = Math.min(dist * 0.35, 34) * Math.exp(-(dist * dist) / (radius * radius));
              tx = (mx / dist) * pull;
              ty = (my / dist) * pull;
            }
          }
          // Smoothly toward the target, and back to rest when the cursor leaves.
          off[i * 2] = off[i * 2]! + (tx - off[i * 2]!) * 0.05;
          off[i * 2 + 1] = off[i * 2 + 1]! + (ty - off[i * 2 + 1]!) * 0.05;
        }
        x += off[i * 2]!;
        y += off[i * 2 + 1]!;
        pts.push([x, y]);
      }
      return pts;
    };

    /** Point at a fractional sample index, so highlights glide instead of stepping. */
    const at = (pts: Pt[], f: number): Pt => {
      const i = Math.min(Math.floor(f), samples - 1);
      const k = f - i;
      const p = pts[i]!;
      const q = pts[i + 1]!;
      return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
    };
    const strokePath = (pts: Pt[], from: number, to: number) => {
      const s0 = at(pts, from);
      ctx.beginPath();
      ctx.moveTo(s0[0], s0[1]);
      for (let i = Math.floor(from) + 1; i < to; i++) ctx.lineTo(pts[i]![0], pts[i]![1]);
      const s1 = at(pts, to);
      ctx.lineTo(s1[0], s1[1]);
      ctx.stroke();
    };

    const draw = (t: number, ease: boolean) => {
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      routes.forEach((r, idx) => {
        const pts = pointsOf(r, idx, t, ease);
        // The route itself.
        if (r.kind === "contour") {
          ctx.strokeStyle = SAGE;
          ctx.globalAlpha = pal.mainAlpha * 0.5;
          ctx.lineWidth = 1.1;
        } else if (r.kind === "accent") {
          ctx.strokeStyle = FOREST;
          ctx.globalAlpha = pal.accentAlpha;
          ctx.lineWidth = 1.5;
        } else {
          ctx.strokeStyle = SAGE;
          ctx.globalAlpha = pal.mainAlpha;
          ctx.lineWidth = small ? 1.8 : 2.2;
        }
        strokePath(pts, 0, samples);
        // A faint parallel "lane" beside main routes, like a road edge.
        if (r.kind === "main" && !small) {
          ctx.globalAlpha = pal.mainAlpha * 0.4;
          ctx.lineWidth = 1;
          ctx.save();
          ctx.translate(7, 5);
          strokePath(pts, 0, samples);
          ctx.restore();
        }

        // Travelling highlights: one continuous stroke with a soft gradient tail.
        // Positions follow distance along the curve (not the bezier parameter),
        // so they move at an even speed instead of speeding up and slowing down.
        if (!r.speed) return;
        const cum = new Float32Array(samples + 1);
        for (let i = 1; i <= samples; i++) {
          cum[i] = cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
        }
        const total = cum[samples]!;
        if (total < 1) return;
        const indexAt = (d: number) => {
          const dist = Math.max(0, Math.min(total, d));
          let lo = 0;
          let hi = samples;
          while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (cum[mid]! < dist) lo = mid;
            else hi = mid;
          }
          const span = cum[hi]! - cum[lo]!;
          return lo + (span > 0 ? (dist - cum[lo]!) / span : 0);
        };
        const heads = small ? 1 : 2;
        const tailLen = Math.min(total * 0.1, small ? 70 : 110);
        ctx.globalAlpha = 1;
        ctx.lineWidth = small ? 2.6 : 3;
        for (let k = 0; k < heads; k++) {
          const pos = (t * r.speed + r.phase * 0.17 + k / heads) % 1;
          const headD = pos * (total + tailLen);
          const a = indexAt(headD - tailLen);
          const b = indexAt(headD);
          if (b - a < 0.01) continue;
          const pa = at(pts, a);
          const pb = at(pts, b);
          const grad = ctx.createLinearGradient(pa[0], pa[1], pb[0], pb[1]);
          grad.addColorStop(0, `rgba(${pal.tail},0)`);
          grad.addColorStop(0.6, `rgba(${pal.tail},0.7)`);
          grad.addColorStop(1, pal.head);
          ctx.strokeStyle = grad;
          strokePath(pts, a, b);
        }
      });

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "destination-out";
      if (contained) {
        // Hero: dim (not erase) the area behind the heading so it stays readable.
        if (quiet) {
          ctx.save();
          ctx.translate(quiet.x, quiet.y);
          ctx.scale(quiet.rx, quiet.ry);
          const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
          rg.addColorStop(0, "rgba(0,0,0,0.75)");
          rg.addColorStop(0.7, "rgba(0,0,0,0.6)");
          rg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = rg;
          ctx.fillRect(-1, -1, 2, 2);
          ctx.restore();
        }
        ctx.globalCompositeOperation = "source-over";
        return;
      }
      // Keep the centre (headline, search bar, chat) clear.
      const g = ctx.createLinearGradient(0, 0, w, 0);
      const clear = small ? 0.3 : 0.17; // fully clear within this distance of the centre
      const fade = small ? 0.44 : 0.32; // fully visible beyond this distance
      g.addColorStop(0, "rgba(0,0,0,0)");
      g.addColorStop(0.5 - fade, "rgba(0,0,0,0)");
      g.addColorStop(0.5 - clear, "rgba(0,0,0,1)");
      g.addColorStop(0.5 + clear, "rgba(0,0,0,1)");
      g.addColorStop(0.5 + fade, "rgba(0,0,0,0)");
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "source-over";
    };

    // Static frame for reduced motion: highlights frozen mid-route.
    const STATIC_T = 6;
    if (reduce) {
      draw(STATIC_T, false);
      const onResize = () => {
        resize();
        draw(STATIC_T, false);
      };
      window.addEventListener("resize", onResize);
      const staticRo = contained ? new ResizeObserver(onResize) : null;
      staticRo?.observe(canvas);
      return () => {
        window.removeEventListener("resize", onResize);
        staticRo?.disconnect();
      };
    }

    const start = performance.now();
    let raf = 0;
    let last = 0;
    let visible = true;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible) return;
      // Small screens: ~30 fps to save battery; desktop runs every frame for smooth motion.
      if (small && now - last < 30) return;
      last = now;
      draw((now - start) / 1000 + STATIC_T, true);
    };
    raf = requestAnimationFrame(loop);

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || small) return;
      if (contained) {
        const r = canvas.getBoundingClientRect();
        rect = { left: r.left, top: r.top };
      }
      mouse.x = e.clientX - rect.left;
      mouse.y = e.clientY - rect.top;
      // Contained: only react while the cursor is over (or just around) the hero.
      mouse.active = !contained || (mouse.y > -80 && mouse.y < h + 80);
    };
    const onLeave = () => {
      mouse.active = false;
    };
    window.addEventListener("resize", resize);
    const ro = contained ? new ResizeObserver(() => resize()) : null;
    ro?.observe(canvas);
    const io = contained
      ? new IntersectionObserver(([entry]) => {
          visible = entry?.isIntersecting ?? true;
        })
      : null;
    io?.observe(canvas);
    if (finePointer) {
      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      window.addEventListener("blur", onLeave);
    }

    return () => {
      ro?.disconnect();
      io?.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
    };
  }, [variant, contained, quietRef]);

  return (
    <div
      aria-hidden
      className={
        contained
          ? "pointer-events-none absolute inset-0 overflow-hidden"
          : "pointer-events-none fixed inset-0 -z-10"
      }
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
