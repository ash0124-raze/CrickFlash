import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

interface LoadingCurtainProps {
  ready: boolean;
  onFinished: () => void;
}

const LOADER_SPARKS = 10;

export function LoadingCurtain({ ready, onFinished }: LoadingCurtainProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const logoRef = useRef<HTMLImageElement | null>(null);
  const arcOuterRef = useRef<HTMLDivElement | null>(null);
  const arcInnerRef = useRef<HTMLDivElement | null>(null);
  const barFillRef = useRef<HTMLDivElement | null>(null);
  const creaseRuleRef = useRef<HTMLDivElement | null>(null);
  const pctRef = useRef<HTMLSpanElement | null>(null);
  const sparkRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [minElapsed, setMinElapsed] = useState(false);
  const [forcedTimeout, setForcedTimeout] = useState(false);
  const exitingRef = useRef(false);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;

  const reducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const triggerExit = useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    const root = rootRef.current;
    if (!root || reducedMotion) {
      onFinishedRef.current();
      return;
    }

    gsap.killTweensOf([root, barFillRef.current]);
    const tl = gsap.timeline({
      onComplete: () => {
        ScrollTrigger.refresh();
        onFinishedRef.current();
      },
    });
    if (barFillRef.current) {
      tl.to(barFillRef.current, { scaleX: 1, duration: 0.12, ease: 'power2.out' }, 0);
    }
    if (pctRef.current) {
      pctRef.current.textContent = '100%';
    }
    tl.to(
      root,
      {
        yPercent: -100,
        opacity: 0.92,
        duration: 0.36,
        ease: 'power3.inOut',
      },
      0.04
    );
  }, [reducedMotion]);

  // Entrance & ambient energy choreography (runs strictly once on mount)
  useEffect(() => {
    if (reducedMotion) {
      onFinishedRef.current();
      return;
    }

    const minTimer = window.setTimeout(() => setMinElapsed(true), 450);
    const maxTimer = window.setTimeout(() => setForcedTimeout(true), 1500);

    const root = rootRef.current;
    if (!root) {
      return () => {
        window.clearTimeout(minTimer);
        window.clearTimeout(maxTimer);
      };
    }

    const ctx = gsap.context(() => {
      const counter = { val: 0 };
      const letters = root.querySelectorAll('.cf-loader-word');
      const sub = root.querySelector('.cf-loader-sub');

      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });

      if (creaseRuleRef.current) {
        tl.fromTo(
          creaseRuleRef.current,
          { scaleX: 0, opacity: 0 },
          { scaleX: 1, opacity: 1, duration: 0.42 },
          0
        );
      }

      if (logoRef.current) {
        tl.fromTo(
          logoRef.current,
          { scale: 0.58, opacity: 0, y: 10 },
          { scale: 1, opacity: 1, y: 0, duration: 0.4, ease: 'back.out(1.7)' },
          0.04
        );
      }

      tl.fromTo(
        letters,
        { y: 20, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.36, stagger: 0.05 },
        0.12
      );

      if (sub) {
        tl.fromTo(sub, { y: 8, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3 }, 0.22);
      }

      if (barFillRef.current) {
        tl.fromTo(
          barFillRef.current,
          { scaleX: 0.08 },
          { scaleX: 0.94, duration: 0.45, ease: 'power2.out' },
          0.08
        );
      }

      tl.to(
        counter,
        {
          val: 94,
          duration: 0.45,
          ease: 'power2.out',
          onUpdate: () => {
            if (pctRef.current && !exitingRef.current) {
              pctRef.current.textContent = `${String(Math.round(counter.val)).padStart(2, '0')}%`;
            }
          },
        },
        0.08
      );

      if (arcOuterRef.current) {
        gsap.to(arcOuterRef.current, {
          rotation: 360,
          duration: 7,
          repeat: -1,
          ease: 'none',
        });
      }
      if (arcInnerRef.current) {
        gsap.to(arcInnerRef.current, {
          rotation: -360,
          duration: 4.5,
          repeat: -1,
          ease: 'none',
        });
      }

      // Radial ember sparks bursting softly around the loader mark
      sparkRefs.current.forEach((sp, i) => {
        if (!sp) return;
        const angle = (i / LOADER_SPARKS) * Math.PI * 2;
        const dist = 58 + (i % 3) * 14;
        const deg = (angle * 180) / Math.PI + 90;
        gsap.fromTo(
          sp,
          { x: 0, y: 0, scale: 0.5, opacity: 0, rotate: deg },
          {
            x: Math.cos(angle) * dist,
            y: Math.sin(angle) * dist,
            scale: 1.15,
            opacity: 0.95,
            duration: 0.68,
            repeat: -1,
            repeatDelay: 0.15,
            delay: i * 0.08,
            ease: 'power2.out',
            keyframes: [
              { opacity: 0.95, offset: 0.3 },
              { opacity: 0, offset: 1 },
            ],
          }
        );
      });
    }, root);

    return () => {
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
      ctx.revert();
    };
  }, [reducedMotion]);

  useEffect(() => {
    if ((ready && minElapsed) || forcedTimeout) {
      triggerExit();
    }
  }, [ready, minElapsed, forcedTimeout, triggerExit]);

  if (reducedMotion) return null;

  return (
    <div
      ref={rootRef}
      className="cf-preloader"
      role="status"
      aria-live="polite"
      aria-label="Loading CrickFlash match centre"
    >
      <div className="cf-loader-backdrop" aria-hidden="true" />
      <div ref={creaseRuleRef} className="cf-loader-crease" aria-hidden="true" />

      <div className="cf-loader-stage">
        <div className="cf-loader-emblem">
          <div ref={arcOuterRef} className="cf-loader-arc outer" aria-hidden="true" />
          <div ref={arcInnerRef} className="cf-loader-arc inner" aria-hidden="true" />
          <img
            ref={logoRef}
            src="/assets/crickflash-logo.png"
            alt="CrickFlash"
            width={108}
            height={108}
            className="cf-loader-img"
          />
          <div className="cf-loader-sparks" aria-hidden="true">
            {Array.from({ length: LOADER_SPARKS }, (_, idx) => (
              <span
                key={idx}
                ref={(el) => {
                  sparkRefs.current[idx] = el;
                }}
                className={`cf-spark cf-spark-${idx % 3}`}
              />
            ))}
          </div>
        </div>

        <div className="cf-loader-wordmark" aria-label="CrickFlash">
          <span className="cf-word-clip" aria-hidden="true">
            <span className="cf-loader-word">Crick</span>
          </span>
          <span className="cf-word-clip" aria-hidden="true">
            <span className="cf-loader-word accent">Flash</span>
          </span>
        </div>

        <p className="cf-loader-sub">Live pitch telemetry &amp; AI scoreboard</p>

        <div className="cf-loader-meter">
          <div className="cf-loader-track">
            <div ref={barFillRef} className="cf-loader-fill" />
          </div>
          <span ref={pctRef} className="cf-loader-pct tabular">
            00%
          </span>
        </div>

        <button type="button" className="cf-loader-skip" onClick={triggerExit}>
          Skip intro
        </button>
      </div>
    </div>
  );
}
