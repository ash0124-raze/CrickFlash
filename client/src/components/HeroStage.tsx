import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { MatchDetailView } from '../types';
import { SolarIcon } from './SolarIcon';

gsap.registerPlugin(ScrollTrigger);

interface HeroStageProps {
  match: MatchDetailView | null;
  introReady?: boolean;
  onJumpToCentre: () => void;
  onJumpToAsk: () => void;
}

const HEADLINE_WORDS = ['Every', 'delivery,', 'live', 'before', 'the', 'roar', 'settles.'];

export function HeroStage({
  match,
  introReady = true,
  onJumpToCentre,
  onJumpToAsk,
}: HeroStageProps) {
  const rootRef = useRef<HTMLElement | null>(null);
  const mediaFrameRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLImageElement | null>(null);
  const introPlayedRef = useRef<boolean>(false);

  useEffect(() => {
    const root = rootRef.current;
    const frame = mediaFrameRef.current;
    if (!root || !frame) return;

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        gsap.to(frame, {
          yPercent: 10,
          ease: 'none',
          scrollTrigger: {
            trigger: root,
            start: 'top top',
            end: 'bottom top',
            scrub: true,
          },
        });
      }, root);
      return () => ctx.revert();
    });
    return () => mm.revert();
  }, []);

  useEffect(() => {
    if (!introReady || introPlayedRef.current) return;
    const root = rootRef.current;
    if (!root) return;
    introPlayedRef.current = true;

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        const words = root.querySelectorAll('.hero-word');
        const sub = root.querySelector('.hero-subcopy');
        const actions = root.querySelector('.hero-actions');
        const scoreBadge = root.querySelector('.hero-live-chip');

        const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
        tl.from(words, {
          y: 22,
          opacity: 0,
          duration: 0.65,
          stagger: 0.045,
          clearProps: 'transform,opacity',
        })
          .from(
            sub,
            { y: 14, opacity: 0, duration: 0.5, clearProps: 'transform,opacity' },
            '-=0.35'
          )
          .from(
            [actions, scoreBadge],
            { y: 12, opacity: 0, duration: 0.45, stagger: 0.08, clearProps: 'transform,opacity' },
            '-=0.3'
          );
      }, root);

      return () => ctx.revert();
    });

    return () => mm.revert();
  }, [introReady]);

  // Additive fine-pointer depth response on hero stadium photography
  useEffect(() => {
    const root = rootRef.current;
    const img = mediaRef.current;
    if (!root || !img) return;
    const finePointer = window.matchMedia?.('(pointer: fine)').matches;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reduced) return;

    let raf = 0;
    let targetX = 0;
    let targetY = 0;

    const apply = () => {
      raf = 0;
      img.style.transform = `scale(1.035) translate3d(${targetX}px, ${targetY}px, 0)`;
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const rect = root.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      targetX = Math.round(nx * -12);
      targetY = Math.round(ny * -8);
      if (!raf) raf = requestAnimationFrame(apply);
    };

    const reset = () => {
      targetX = 0;
      targetY = 0;
      if (!raf) raf = requestAnimationFrame(apply);
    };

    root.addEventListener('pointermove', onMove, { passive: true });
    root.addEventListener('pointerleave', reset);
    window.addEventListener('blur', reset);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', reset);
      window.removeEventListener('blur', reset);
    };
  }, []);

  return (
    <section ref={rootRef} className="hero-stage" aria-label="Match showcase">
      <div ref={mediaFrameRef} className="hero-media-frame">
        <img
          ref={mediaRef}
          src="/assets/stadium-hero.jpg"
          alt="Cricket bowler running in under night stadium floodlights as the batter and wicketkeeper prepare at the crease"
          width={1376}
          height={768}
          loading="eager"
          decoding="async"
          className="hero-bg-img"
        />
        <div className="hero-floodlight-beam" aria-hidden="true" />
        <div className="hero-scrim" aria-hidden="true" />
      </div>

      <div className="hero-stage-inner">
        <div className="hero-copy-col">
          {match && (
            <div className="hero-live-chip tabular" aria-live="polite">
              {match.status === 'live' ? (
                <span className="pulse-dot" aria-hidden="true" />
              ) : (
                <SolarIcon
                  name={match.status === 'completed' ? 'cup-star-linear' : 'pause-linear'}
                  size={13}
                />
              )}
              <span>
                {match.teamAShort} vs {match.teamBShort}
              </span>
              <span className="chip-sep" aria-hidden="true" />
              <strong>
                {match.runs}/{match.wickets} ({match.overs} ov)
                {match.status === 'completed' ? ' · Final' : ''}
              </strong>
            </div>
          )}

          <h2
            className="hero-headline"
            aria-label="Every delivery, live before the roar settles."
          >
            {HEADLINE_WORDS.map((word, idx) => (
              <React.Fragment key={idx}>
                <span className="hero-word-clip" aria-hidden="true">
                  <span className="hero-word">{word}</span>
                </span>
                {idx < HEADLINE_WORDS.length - 1 ? ' ' : ''}
              </React.Fragment>
            ))}
          </h2>

          <p className="hero-subcopy">
            Sub-second ball-by-ball streaming with gap-free catch-up, over predictions locked at
            ball one, moderated fan chat, and scorecard-grounded AI answers.
          </p>

          <div className="hero-actions">
            <button type="button" className="btn-primary hero-cta" onClick={onJumpToCentre}>
              <span>Watch live centre</span>
              <SolarIcon name="arrow-down-linear" size={16} />
            </button>
            <button type="button" className="btn-secondary hero-secondary" onClick={onJumpToAsk}>
              <SolarIcon name="cpu-bolt-linear" size={16} />
              <span>Ask the match</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
