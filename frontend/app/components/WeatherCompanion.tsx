"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Pause, Play, RotateCcw, X } from "lucide-react";
import { ForecastDay, WeatherMetrics, WeatherUnit } from "../types/weather";
import {
  CompanionScene,
  resolveWeatherCompanion,
} from "../utils/weatherCompanion";

interface WeatherCompanionProps {
  weather: WeatherMetrics;
  today?: ForecastDay;
  unit: WeatherUnit;
}

type AngleMode = "auto" | "front" | "left" | "right";

const ASSET_PATHS = {
  catFront: "/assets/companion/cat-front.png",
  catLeft: "/assets/companion/cat-side-left.png",
  catRight: "/assets/companion/cat-side-right.png",
  umbrellaOpen: "/assets/companion/umbrella-open.png",
  umbrellaClosed: "/assets/companion/umbrella-closed.png",
  raincoat: "/assets/companion/raincoat.png",
  winterJacket: "/assets/companion/winter-jacket.png",
  summerShirt: "/assets/companion/summer-shirt.png",
  sunHat: "/assets/companion/sun-hat.png",
  sunglasses: "/assets/companion/sunglasses.png",
  scarf: "/assets/companion/scarf.png",
  snowBeanie: "/assets/companion/snow-beanie.png",
  icedDrink: "/assets/companion/iced-drink.png",
} as const;

type AssetKey = keyof typeof ASSET_PATHS;
type LoadedAssets = Partial<Record<AssetKey, HTMLImageElement>>;

interface Drop {
  x: number;
  y: number;
  speed: number;
  len: number;
  alpha: number;
  drift: number;
}

interface Puff {
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
}

const ANGLE_ORDER: AngleMode[] = ["auto", "front", "left", "right"];
const ANGLE_LABEL: Record<AngleMode, string> = {
  auto: "Auto",
  front: "Front",
  left: "Left",
  right: "Right",
};

function drawCentered(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | undefined,
  cx: number,
  cy: number,
  scaleX: number,
  scaleY: number,
  rotRad = 0,
  alpha = 1
) {
  if (!img || !img.complete || img.naturalWidth === 0 || alpha <= 0.005) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  if (rotRad !== 0) ctx.rotate(rotRad);
  ctx.scale(scaleX, scaleY);
  const w = 1024;
  const h = 1024;
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

/**
 * 2D HTML5 <canvas> compositor combining our 1024×1024 transparent PNG assets:
 * multiple cat angles (front / left / right), coats, shirts, hats, sunglasses,
 * scarf, iced drink, and animated closed→open umbrella with weather particles.
 */
function CompanionCanvas({
  scene,
  condition,
  paused,
  replayKey,
  angleMode,
}: {
  scene: CompanionScene;
  condition: string;
  paused: boolean;
  replayKey: number;
  angleMode: AngleMode;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const assetsRef = useRef<LoadedAssets>({});
  const pausedRef = useRef(paused);
  const sceneRef = useRef(scene);
  const condRef = useRef(condition);
  const angleRef = useRef(angleMode);
  const startTimeRef = useRef(0);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    sceneRef.current = scene;
    startTimeRef.current = performance.now();
  }, [scene, replayKey]);

  useEffect(() => {
    condRef.current = condition;
  }, [condition]);

  useEffect(() => {
    angleRef.current = angleMode;
  }, [angleMode]);

  useEffect(() => {
    let active = true;
    const loaded: LoadedAssets = {};

    (Object.keys(ASSET_PATHS) as AssetKey[]).forEach((key) => {
      const img = new Image();
      img.decoding = "async";
      img.src = ASSET_PATHS[key];
      img.onload = () => {
        if (!active) return;
        loaded[key] = img;
        assetsRef.current = { ...assetsRef.current, [key]: img };
      };
    });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const LOGIC_SIZE = 1024;
    let rafId = 0;
    let elapsed = 0;
    let lastNow = performance.now();
    startTimeRef.current = lastNow;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, Math.floor(rect.width * dpr));
      const ch = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
    };
    resize();

    const drops: Drop[] = Array.from({ length: 28 }, (_, i) => ({
      x: ((i * 73) % 940) + 40,
      y: (i * 119) % 1024,
      speed: 620 + (i % 5) * 95,
      len: 28 + (i % 4) * 14,
      alpha: 0.35 + (i % 4) * 0.14,
      drift: -105 - (i % 3) * 28,
    }));

    const flakes: Drop[] = Array.from({ length: 26 }, (_, i) => ({
      x: ((i * 91) % 980) + 20,
      y: (i * 141) % 1024,
      speed: 75 + (i % 5) * 24,
      len: 8 + (i % 4) * 5,
      alpha: 0.45 + (i % 4) * 0.12,
      drift: (i % 2 === 0 ? 1 : -1) * (18 + (i % 3) * 10),
    }));

    const puffs: Puff[] = Array.from({ length: 4 }, (_, i) => ({
      x: 455,
      y: 525,
      r: 18,
      life: i * 0.75,
      maxLife: 3.0,
      vx: -38 - i * 4,
      vy: -26 - i * 3,
    }));

    const drawFrame = (now: number, dt: number) => {
      resize();
      const cw = canvas.width;
      const ch = canvas.height;
      const scaleFactor = Math.min(cw, ch) / LOGIC_SIZE;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.save();
      ctx.translate((cw - LOGIC_SIZE * scaleFactor) / 2, (ch - LOGIC_SIZE * scaleFactor) / 2);
      ctx.scale(scaleFactor, scaleFactor);

      const assets = assetsRef.current;
      const activeScene = sceneRef.current;
      const condLower = condRef.current.toLowerCase();
      const isClear = condLower.includes("clear") || condLower.includes("sunny");
      const mode = angleRef.current;

      const t = prefersReducedMotion ? 5.0 : elapsed;
      const sinceStart = prefersReducedMotion
        ? 5.0
        : Math.max(0, (now - startTimeRef.current) / 1000);

      // Subtle grounded shadow ellipse on the 2D plane
      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.34)";
      ctx.beginPath();
      ctx.ellipse(512, 872, 165, 22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Sun shimmer rays behind the cat in warm/summer weather
      if (activeScene === "summer" || (activeScene === "warm" && isClear)) {
        ctx.save();
        ctx.translate(770, 210);
        ctx.rotate(t * 0.14);
        for (let r = 0; r < 8; r++) {
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = "rgba(242, 178, 76, 0.18)";
          ctx.beginPath();
          ctx.moveTo(0, -10);
          ctx.lineTo(130, 0);
          ctx.lineTo(0, 10);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        ctx.save();
        ctx.fillStyle = "rgba(242, 178, 76, 0.88)";
        ctx.beginPath();
        ctx.arc(770, 210, 56, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(242, 178, 76, 0.25)";
        ctx.beginPath();
        ctx.arc(770, 210, 88 + Math.sin(t * 2) * 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Soft lightning pulse in storm
      if (activeScene === "storm" && !prefersReducedMotion) {
        const flashPhase = (t * 0.45) % 1;
        if (flashPhase > 0.94 && flashPhase < 0.98) {
          ctx.fillStyle = "rgba(242, 245, 244, 0.12)";
          ctx.beginPath();
          ctx.arc(512, 420, 460, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Choose base angle:
      // - Rain/snowstorm starts briefly in left profile glancing in, then turns front as umbrella opens
      // - Mild/winter gently alternates front and left profile in auto mode
      const hasUmbrella =
        activeScene === "rain" ||
        activeScene === "storm" ||
        activeScene === "snowstorm";

      let activeAngle: "front" | "left" | "right" = "front";
      if (mode !== "auto") {
        activeAngle = mode;
      } else if (hasUmbrella && sinceStart < 0.65) {
        activeAngle = "left";
      } else if (
        (activeScene === "winter" ||
          activeScene === "cool" ||
          activeScene === "warm" ||
          activeScene === "fog") &&
        Math.sin(t * 0.55) > 0.72
      ) {
        activeAngle = "left";
      } else if (activeScene === "windy" && Math.sin(t * 0.7) > 0.4) {
        activeAngle = "left";
      }

      // Cat breathing / gentle weather motion
      const isColdShiver = activeScene === "freezing";
      const breathe = Math.sin(t * 2.1) * 5;
      const shiverX =
        isColdShiver && !prefersReducedMotion && Math.sin(t * 1.4) > 0.55
          ? Math.sin(t * 36) * 5
          : 0;
      const bobY = hasUmbrella ? Math.sin(t * 2.4) * 6 : breathe;
      const bodyTilt =
        activeScene === "storm" || activeScene === "windy"
          ? -0.04 + Math.sin(t * 3.1) * 0.02
          : Math.sin(t * 1.6) * 0.015;

      // Umbrella opening timeline (closed → elastic pop open!)
      let umbrellaOpenProgress = 1;
      if (hasUmbrella && !prefersReducedMotion) {
        if (sinceStart < 0.65) {
          umbrellaOpenProgress = 0;
        } else if (sinceStart < 1.35) {
          umbrellaOpenProgress = (sinceStart - 0.65) / 0.7;
        } else {
          umbrellaOpenProgress = 1;
        }
      }

      const catScale = hasUmbrella ? 0.78 : 0.84;
      const catBaseY = hasUmbrella ? 626 : 598;
      const catCX = 512 + shiverX;
      const catCY = catBaseY + bobY;

      // 1. Open umbrella canopy drawn behind the cat head
      if (hasUmbrella && activeAngle === "front") {
        if (umbrellaOpenProgress < 0.25) {
          // Draw folded closed umbrella beside the cat right before opening
          const lift = umbrellaOpenProgress * 4;
          drawCentered(
            ctx,
            assets.umbrellaClosed,
            392 + lift * 20,
            510 - lift * 60,
            0.52,
            0.52,
            -0.28 + lift * 0.22,
            1
          );
        } else {
          // Elastic open transition!
          const p = Math.min(1, (umbrellaOpenProgress - 0.25) / 0.75);
          const eased = easeOutBack(p);
          const sx = 0.22 + 0.78 * eased;
          const sy = 1.12 - 0.12 * Math.min(1, p);
          const sway =
            activeScene === "storm"
              ? -0.14 + Math.sin(t * 3.2) * 0.04
              : -0.06 + Math.sin(t * 1.7) * 0.025;
          drawCentered(
            ctx,
            assets.umbrellaOpen,
            catCX + 10,
            (activeScene === "snowstorm" ? 290 : 318) + bobY * 0.75,
            0.80 * sx,
            0.80 * sy,
            sway,
            Math.min(1, 0.35 + p * 0.65)
          );
        }
      } else if (hasUmbrella) {
        // Side-angle umbrella!
        const dir = activeAngle === "right" ? 1 : -1;
        if (sinceStart < 0.65 && mode === "auto") {
          drawCentered(
            ctx,
            assets.umbrellaClosed,
            catCX + dir * 130,
            550 + bobY,
            0.48,
            0.48,
            dir * 0.28,
            1
          );
        } else {
          drawCentered(
            ctx,
            assets.umbrellaOpen,
            catCX + dir * 24,
            (activeScene === "snowstorm" ? 294 : 322) + bobY * 0.75,
            0.78,
            0.78,
            dir * 0.11,
            1
          );
        }
      }

      // 2. Base cat sprite (angle-aware!)
      const catImg =
        activeAngle === "left"
          ? assets.catLeft
          : activeAngle === "right"
          ? assets.catRight
          : assets.catFront;

      ctx.save();
      ctx.translate(catCX, catCY);
      ctx.rotate(bodyTilt);
      drawCentered(ctx, catImg, 0, 0, catScale, catScale, 0, 1);

      // 3. Layered garments & accessories (aligned specifically to front view;
      //    side profiles stay crisp showing off the generated silhouette + umbrella/scarf!)
      if (activeAngle === "front") {
        // Torso outfit
        if (activeScene === "rain" || activeScene === "storm") {
          drawCentered(ctx, assets.raincoat, 2, 42, 0.81, 0.81, 0, 1);
        } else if (
          activeScene === "snowstorm" ||
          activeScene === "freezing" ||
          activeScene === "winter" ||
          activeScene === "fog" ||
          activeScene === "windy"
        ) {
          drawCentered(ctx, assets.winterJacket, 2, 42, 0.81, 0.81, 0, 1);
        } else if (activeScene === "summer" || activeScene === "warm") {
          drawCentered(ctx, assets.summerShirt, 2, 40, 0.80, 0.80, 0, 1);
        } else if (activeScene === "cool") {
          // Light sweater look using the striped tee + cozy scarf
          drawCentered(ctx, assets.summerShirt, 2, 40, 0.80, 0.80, 0, 1);
        }

        // Scarf
        if (
          activeScene === "snowstorm" ||
          activeScene === "freezing" ||
          activeScene === "winter" ||
          activeScene === "fog" ||
          activeScene === "windy" ||
          activeScene === "cool"
        ) {
          const flutter =
            activeScene === "windy"
              ? Math.sin(t * 7.5) * 0.06
              : Math.sin(t * 2.1) * 0.015;
          drawCentered(ctx, assets.scarf, -2, -4, 0.58, 0.58, flutter, 1);
        }

        // Winter knit beanie
        if (activeScene === "snowstorm" || activeScene === "freezing") {
          drawCentered(ctx, assets.snowBeanie, -2, -162, 0.67, 0.67, 0, 1);
        }

        // Sunglasses (summer or sunny warm)
        if (activeScene === "summer" || (activeScene === "warm" && isClear)) {
          drawCentered(ctx, assets.sunglasses, -2, -104, 0.56, 0.56, 0, 1);
        }

        // Woven straw sun hat (summer)
        if (activeScene === "summer") {
          const hatSway = Math.sin(t * 1.9) * 0.02;
          drawCentered(ctx, assets.sunHat, 0, -252, 0.62, 0.62, -0.04 + hatSway, 1);
        }

        // Chilled iced drink (summer)
        if (activeScene === "summer") {
          const drinkBob = Math.sin(t * 2.5 + 0.8) * 6;
          drawCentered(ctx, assets.icedDrink, -196, 86 + drinkBob, 0.36, 0.36, -0.1, 1);
        }
      } else {
        // Subtle accessory placement for side profiles
        const dir = activeAngle === "right" ? 1 : -1;
        if (activeScene === "summer") {
          drawCentered(ctx, assets.sunHat, -dir * 8, -238, 0.58, 0.58, dir * 0.06, 1);
        } else if (activeScene === "snowstorm" || activeScene === "freezing") {
          drawCentered(ctx, assets.snowBeanie, -dir * 8, -160, 0.62, 0.62, dir * 0.05, 1);
        }
      }

      ctx.restore();

      // 4. Cold breath puffs (freezing / snowstorm)
      if (activeScene === "freezing" || activeScene === "snowstorm") {
        puffs.forEach((p) => {
          if (!pausedRef.current && !prefersReducedMotion) {
            p.life += dt;
            if (p.life >= p.maxLife) {
              p.life = 0;
              p.x = 468;
              p.y = activeScene === "snowstorm" ? 545 : 515;
            }
          }
          const k = p.life / p.maxLife;
          const px = p.x + p.vx * p.life;
          const py = p.y + p.vy * p.life;
          const pr = p.r * (0.65 + k * 0.9);
          const alpha = Math.sin(k * Math.PI) * 0.65;
          if (alpha > 0.01) {
            ctx.save();
            ctx.fillStyle = `rgba(220, 232, 238, ${alpha})`;
            ctx.beginPath();
            ctx.arc(px, py, pr, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        });
      }

      // 5. Animated weather particles (rain / snow / wind / fog)
      if (activeScene === "rain" || activeScene === "storm") {
        const rainMult = activeScene === "storm" ? 1.45 : 1.0;
        ctx.save();
        ctx.lineCap = "round";
        drops.forEach((d) => {
          if (!pausedRef.current && !prefersReducedMotion) {
            d.y += d.speed * rainMult * dt;
            d.x += d.drift * rainMult * dt;
            if (d.y > 960 || d.x < -30) {
              d.y = -40;
              d.x = Math.random() * 1060 + 40;
            }
          }
          ctx.strokeStyle = `rgba(111, 183, 214, ${d.alpha})`;
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + d.drift * 0.045, d.y + d.len);
          ctx.stroke();
        });

        // Ground puddle ripple
        const rip = (t * 0.9) % 1;
        ctx.strokeStyle = `rgba(111, 183, 214, ${(1 - rip) * 0.5})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(350, 875, 18 + rip * 42, 4 + rip * 7, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (activeScene === "snowstorm" || activeScene === "freezing") {
        const count = activeScene === "snowstorm" ? flakes.length : 12;
        ctx.save();
        for (let i = 0; i < count; i++) {
          const f = flakes[i];
          if (!pausedRef.current && !prefersReducedMotion) {
            f.y += f.speed * (activeScene === "snowstorm" ? 1.45 : 0.85) * dt;
            f.x += Math.sin(t * 1.4 + i) * f.drift * dt;
            if (f.y > 960) {
              f.y = -20;
              f.x = Math.random() * 980 + 20;
            }
          }
          ctx.fillStyle = `rgba(242, 245, 244, ${f.alpha})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.len, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      if (activeScene === "windy" || activeScene === "storm") {
        ctx.save();
        ctx.strokeStyle = "rgba(147, 164, 171, 0.45)";
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        for (let i = 0; i < 4; i++) {
          const wx = ((980 - (t * 320 + i * 260)) % 1160) - 80;
          const wy = 240 + i * 165;
          ctx.beginPath();
          ctx.moveTo(wx, wy);
          ctx.lineTo(wx + 120, wy - 6);
          ctx.stroke();
        }
        ctx.restore();
      }

      if (activeScene === "fog") {
        ctx.save();
        for (let i = 0; i < 3; i++) {
          const fx = 512 + Math.sin(t * 0.4 + i * 2) * 80;
          const fy = 400 + i * 170;
          ctx.fillStyle = "rgba(147, 164, 171, 0.14)";
          ctx.beginPath();
          ctx.ellipse(fx, fy, 330, 34, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      ctx.restore();
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;
      if (!pausedRef.current && !prefersReducedMotion) {
        elapsed += dt;
      }
      drawFrame(now, dt);
      if (!prefersReducedMotion) {
        rafId = requestAnimationFrame(tick);
      }
    };

    drawFrame(performance.now(), 0);
    if (!prefersReducedMotion) {
      rafId = requestAnimationFrame(tick);
    }

    const ro = new ResizeObserver(() => drawFrame(performance.now(), 0));
    ro.observe(canvas);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className="h-full w-full"
      aria-hidden="true"
    />
  );
}

export function WeatherCompanion({
  weather,
  today,
  unit,
}: WeatherCompanionProps) {
  const [paused, setPaused] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [angleMode, setAngleMode] = useState<AngleMode>("auto");
  const [dismissed, setDismissed] = useState(false);
  const [tipExpanded, setTipExpanded] = useState(true);

  const advice = resolveWeatherCompanion(weather, today, unit);

  const handleReplay = () => {
    setPaused(false);
    setReplayKey((prev) => prev + 1);
  };

  const handleCycleAngle = () => {
    setAngleMode((prev) => {
      const idx = ANGLE_ORDER.indexOf(prev);
      return ANGLE_ORDER[(idx + 1) % ANGLE_ORDER.length];
    });
  };

  if (dismissed) {
    return (
      <button
        type="button"
        onClick={() => setDismissed(false)}
        aria-label="Show weather companion"
        className="fixed bottom-4 right-4 z-30 inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-shell px-3.5 text-sm font-medium text-paper transition-colors hover:bg-white/5"
      >
        Show companion
      </button>
    );
  }

  return (
    <aside
      aria-label="Weather companion and outfit guide"
      className="pointer-events-none fixed bottom-4 right-3 z-30 flex flex-col items-end gap-2 xl:bottom-6 xl:right-5"
    >
      {/* Animated transparent 2D <canvas> character in the empty right side space */}
      <div className="pointer-events-auto relative">
        <button
          type="button"
          onClick={handleReplay}
          title={
            advice.hasUmbrella
              ? "Click to replay umbrella animation"
              : "Click to replay animation"
          }
          aria-label={`${advice.ariaLabel}. Press to replay animation.`}
          className="block h-32 w-32 rounded-xl bg-transparent transition-opacity hover:opacity-95 xl:h-44 xl:w-44"
        >
          <CompanionCanvas
            scene={advice.scene}
            condition={weather.condition}
            paused={paused}
            replayKey={replayKey}
            angleMode={angleMode}
          />
        </button>

        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Hide weather companion"
          className="absolute -right-1 -top-1 flex h-11 w-11 items-center justify-center rounded-full border border-line bg-shell/90 text-mist transition-colors hover:bg-ink hover:text-paper"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Compact hairline guidance card directly below the cat (right-edge anchored) */}
      <div className="pointer-events-auto w-[196px] overflow-hidden rounded-xl border border-line bg-shell/95 shadow-lg">
        <button
          type="button"
          onClick={() => setTipExpanded((v) => !v)}
          aria-expanded={tipExpanded}
          className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-white/[0.03]"
        >
          <span className="truncate font-mono text-xs text-mist">
            {advice.sceneLabel}
          </span>
          {tipExpanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-mist" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 shrink-0 text-mist" aria-hidden="true" />
          )}
        </button>

        {tipExpanded && (
          <div className="space-y-2 border-t border-line/70 px-3 pb-3 pt-2.5">
            <p className="text-balance text-xs font-semibold leading-snug text-paper">
              {advice.headline}
            </p>
            <p className="text-pretty text-xs leading-relaxed text-mist">
              {advice.message}
            </p>

            <ul
              aria-label="Suggested items"
              className="flex flex-wrap gap-1 pt-0.5"
            >
              {advice.tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded border border-line bg-ink px-2 py-0.5 text-xs text-paper"
                >
                  {tag}
                </li>
              ))}
            </ul>

            <div className="grid grid-cols-3 gap-1 pt-1">
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-pressed={paused}
                aria-label={paused ? "Play animation" : "Pause animation"}
                className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-ink text-xs text-mist transition-colors hover:text-paper"
              >
                {paused ? (
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={handleReplay}
                aria-label="Replay character animation"
                className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-ink text-xs text-mist transition-colors hover:text-paper"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleCycleAngle}
                aria-label={`Character angle: ${ANGLE_LABEL[angleMode]}. Click to switch.`}
                className="inline-flex h-11 items-center justify-center rounded-md border border-line bg-ink font-mono text-xs text-mist transition-colors hover:text-paper"
              >
                {ANGLE_LABEL[angleMode]}
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
