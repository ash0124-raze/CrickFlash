import { useCallback, useEffect, useRef } from 'react';
import gsap from 'gsap';

interface CrickFlashLogoProps {
  size?: number;
  isLive?: boolean;
  onClick?: () => void;
  showWordmark?: boolean;
}

const SPARK_COUNT = 8;

export function CrickFlashLogo({
  size = 38,
  isLive = false,
  onClick,
  showWordmark = true,
}: CrickFlashLogoProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const ringRef = useRef<HTMLSpanElement | null>(null);
  const sparkRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const lastSparkAtRef = useRef<number>(0);

  const triggerSparks = useCallback((intensity = 1) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const now = performance.now();
    if (now - lastSparkAtRef.current < 160) return;
    lastSparkAtRef.current = now;

    if (imgRef.current) {
      gsap.fromTo(
        imgRef.current,
        { scale: 1, rotate: 0 },
        {
          scale: 1.14,
          rotate: -4,
          duration: 0.16,
          ease: 'power2.out',
          yoyo: true,
          repeat: 1,
          clearProps: 'transform',
        }
      );
    }

    if (ringRef.current) {
      gsap.fromTo(
        ringRef.current,
        { scale: 0.72, opacity: 0.9 },
        {
          scale: 1.6,
          opacity: 0,
          duration: 0.48,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        }
      );
    }

    sparkRefs.current.forEach((spark, idx) => {
      if (!spark) return;
      const baseAngle = (idx / SPARK_COUNT) * Math.PI * 2;
      const angle = baseAngle + (Math.random() - 0.5) * 0.45;
      const radius = (size * 0.55 + Math.random() * 14) * intensity;
      const tx = Math.cos(angle) * radius;
      const ty = Math.sin(angle) * radius;
      const deg = (angle * 180) / Math.PI + 90;

      gsap.killTweensOf(spark);
      gsap.fromTo(
        spark,
        {
          x: 0,
          y: 0,
          scale: 0.4,
          opacity: 1,
          rotate: deg,
        },
        {
          x: tx,
          y: ty,
          scale: idx % 2 === 0 ? 1.15 : 0.85,
          opacity: 0,
          rotate: deg + (Math.random() > 0.5 ? 25 : -25),
          duration: 0.36 + idx * 0.025,
          delay: (idx % 3) * 0.025,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        }
      );
    });
  }, [size]);

  useEffect(() => {
    return () => {
      sparkRefs.current.forEach((sp) => {
        if (sp) gsap.killTweensOf(sp);
      });
    };
  }, []);

  const content = (
    <>
      <div
        ref={wrapRef}
        className={`cf-logo-wrap ${isLive ? 'is-live' : ''}`}
        style={{ width: size, height: size }}
      >
        <span ref={ringRef} className="cf-spark-ring" aria-hidden="true" />
        <img
          ref={imgRef}
          src="/assets/crickflash-logo.png"
          alt="CrickFlash flame and lightning emblem"
          width={size}
          height={size}
          className="cf-logo-img"
        />
        <span className="cf-spark-field" aria-hidden="true">
          {Array.from({ length: SPARK_COUNT }, (_, idx) => (
            <span
              key={idx}
              ref={(el) => {
                sparkRefs.current[idx] = el;
              }}
              className={`cf-spark cf-spark-${idx % 3}`}
            />
          ))}
        </span>
      </div>
      {showWordmark && <h1>CrickFlash</h1>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className="brand brand-btn"
        onClick={onClick}
        onPointerEnter={() => triggerSparks(1)}
        onFocus={() => triggerSparks(0.9)}
        aria-label="CrickFlash home — scroll to top"
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className="brand"
      onPointerEnter={() => triggerSparks(1)}
    >
      {content}
    </div>
  );
}
