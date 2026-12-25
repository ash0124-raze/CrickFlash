import { useEffect, useRef } from 'react';

export type SeasonEffect = 'off' | 'winter' | 'fall' | 'spring';
export type ThemeMode = 'dark' | 'light';

interface SeasonalOverlayProps {
  season: SeasonEffect;
  theme: ThemeMode;
}

interface Particle {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
  rot: number;
  rotSpeed: number;
  opacity: number;
  color: string;
  variant: number;
}

const FALL_COLORS = ['#dc2626', '#ea580c', '#d97706', '#b45309', '#f59e0b', '#9a3412'];
const SPRING_COLORS_DARK = ['#f9a8d4', '#f472b6', '#fbcfe8', '#fda4af', '#fff1f2'];
const SPRING_COLORS_LIGHT = ['#ec4899', '#f472b6', '#fb7185', '#f9a8d4', '#e11d48'];

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function drawSnowflakeCrystal(ctx: CanvasRenderingContext2D, radius: number) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
  }
  ctx.stroke();
}

function drawMapleLeaf(ctx: CanvasRenderingContext2D, s: number) {
  // Stylized 5-point maple leaf silhouette
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.22, -s * 0.35);
  ctx.lineTo(s * 0.85, -s * 0.45);
  ctx.lineTo(s * 0.48, -s * 0.05);
  ctx.lineTo(s * 0.92, s * 0.25);
  ctx.lineTo(s * 0.32, s * 0.35);
  ctx.lineTo(s * 0.42, s * 0.72);
  ctx.lineTo(0, s * 0.5);
  ctx.lineTo(-s * 0.42, s * 0.72);
  ctx.lineTo(-s * 0.32, s * 0.35);
  ctx.lineTo(-s * 0.92, s * 0.25);
  ctx.lineTo(-s * 0.48, -s * 0.05);
  ctx.lineTo(-s * 0.85, -s * 0.45);
  ctx.lineTo(-s * 0.22, -s * 0.35);
  ctx.closePath();
  ctx.fill();

  // Subtle stem
  ctx.fillRect(-s * 0.04, s * 0.48, s * 0.08, s * 0.45);
}

function drawSakuraPetal(ctx: CanvasRenderingContext2D, s: number, fullBlossom: boolean) {
  if (!fullBlossom) {
    // Single notched cherry blossom petal
    ctx.beginPath();
    ctx.moveTo(0, s * 0.75);
    ctx.bezierCurveTo(-s * 0.75, s * 0.25, -s * 0.65, -s * 0.65, -s * 0.14, -s * 0.75);
    ctx.lineTo(0, -s * 0.5);
    ctx.lineTo(s * 0.14, -s * 0.75);
    ctx.bezierCurveTo(s * 0.65, -s * 0.65, s * 0.75, s * 0.25, 0, s * 0.75);
    ctx.closePath();
    ctx.fill();
    return;
  }

  for (let i = 0; i < 5; i++) {
    ctx.save();
    ctx.rotate(((Math.PI * 2) / 5) * i);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-s * 0.35, -s * 0.3, -s * 0.32, -s * 0.88, 0, -s * 0.95);
    ctx.bezierCurveTo(s * 0.32, -s * 0.88, s * 0.35, -s * 0.3, 0, 0);
    ctx.fill();
    ctx.restore();
  }
}

export function SeasonalOverlay({ season, theme }: SeasonalOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (season === 'off') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const count =
      season === 'winter'
        ? Math.min(64, Math.max(26, Math.floor(width / 22)))
        : Math.min(36, Math.max(16, Math.floor(width / 38)));

    const makeParticle = (randomY: boolean): Particle => {
      const springColors = theme === 'dark' ? SPRING_COLORS_DARK : SPRING_COLORS_LIGHT;
      const color =
        season === 'winter'
          ? theme === 'dark'
            ? Math.random() < 0.75
              ? '#ffffff'
              : '#bae6fd'
            : Math.random() < 0.7
            ? '#38bdf8'
            : '#0284c7'
          : season === 'fall'
          ? pick(FALL_COLORS)
          : pick(springColors);

      const size =
        season === 'winter'
          ? 2 + Math.random() * 4.5
          : season === 'fall'
          ? 7 + Math.random() * 8
          : 5 + Math.random() * 6;

      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -24 - Math.random() * 40,
        size,
        speedY:
          season === 'winter'
            ? 0.55 + Math.random() * 1.15
            : season === 'fall'
            ? 0.85 + Math.random() * 1.1
            : 0.65 + Math.random() * 1.0,
        speedX: season === 'winter' ? (Math.random() - 0.5) * 0.35 : (Math.random() - 0.35) * 0.5,
        swayAmp: season === 'winter' ? 0.35 + Math.random() * 0.55 : 0.7 + Math.random() * 1.2,
        swayFreq: 0.008 + Math.random() * 0.015,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * (season === 'winter' ? 0.015 : 0.032),
        opacity:
          season === 'winter'
            ? theme === 'dark'
              ? 0.38 + Math.random() * 0.52
              : 0.3 + Math.random() * 0.45
            : 0.62 + Math.random() * 0.32,
        color,
        variant: Math.random(),
      };
    };

    const particles: Particle[] = Array.from({ length: count }, () => makeParticle(true));
    let tick = 0;

    const render = () => {
      if (!document.hidden) {
        tick += 1;
        ctx.clearRect(0, 0, width, height);

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          p.y += p.speedY;
          p.x += p.speedX + Math.sin(tick * p.swayFreq + p.phase) * p.swayAmp;
          p.rot += p.rotSpeed;

          if (p.y > height + 30 || p.x < -40 || p.x > width + 40) {
            particles[i] = makeParticle(false);
            continue;
          }

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = p.opacity;

          if (season === 'winter') {
            if (p.variant > 0.74 && p.size > 3.6) {
              ctx.strokeStyle = p.color;
              ctx.lineWidth = 1.2;
              drawSnowflakeCrystal(ctx, p.size * 1.35);
            } else {
              ctx.fillStyle = p.color;
              ctx.beginPath();
              ctx.arc(0, 0, p.size, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (season === 'fall') {
            // Subtle 2.5D tumble squash
            const tumble = 0.65 + 0.35 * Math.cos(tick * 0.03 + p.phase);
            ctx.scale(1, tumble);
            ctx.fillStyle = p.color;
            drawMapleLeaf(ctx, p.size);
          } else {
            const flutter = 0.6 + 0.4 * Math.sin(tick * 0.04 + p.phase);
            ctx.scale(1, flutter);
            ctx.fillStyle = p.color;
            drawSakuraPetal(ctx, p.size, p.variant > 0.78);
          }

          ctx.restore();
        }
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [season, theme]);

  if (season === 'off') return null;

  return (
    <canvas
      ref={canvasRef}
      className="seasonal-canvas"
      aria-hidden="true"
    />
  );
}
