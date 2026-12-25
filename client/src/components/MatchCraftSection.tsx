import { Fragment, useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SolarIcon } from './SolarIcon';
import { SolarIconName } from './solarIcons';

gsap.registerPlugin(ScrollTrigger);

interface Pillar {
  icon: SolarIconName;
  title: string;
  detail: string;
}

const PILLARS: Pillar[] = [
  {
    icon: 'bolt-linear',
    title: 'Zero missed balls on reconnect',
    detail:
      'Every delivery carries an increasing sequence number. When mobile signal drops, your browser reconnects with its last sequence and replays every missed ball in order before resuming live updates.',
  },
  {
    icon: 'target-linear',
    title: 'Over predictions locked at ball one',
    detail:
      'Pick 0–5, 6–10, or 11+ runs before the first ball of an over is bowled. Picks score automatically when the sixth legal ball lands—10 points for exact, 3 for the neighbouring bucket.',
  },
  {
    icon: 'shield-check-linear',
    title: 'Grounded AI without invented stats',
    detail:
      'Ball commentary runs asynchronously so live scores never stall, while Ask the Match reads only pre-computed database figures and refuses unrecorded career trivia or future predictions.',
  },
];

export function MatchCraftSection() {
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const ctx = gsap.context(() => {
        const headingWords = el.querySelectorAll('.craft-word');
        const items = el.querySelectorAll('.craft-pillar');

        gsap.from(headingWords, {
          y: 16,
          opacity: 0,
          duration: 0.5,
          stagger: 0.04,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 84%',
            once: true,
          },
        });

        gsap.from(items, {
          y: 18,
          opacity: 0,
          duration: 0.55,
          stagger: 0.1,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 78%',
            once: true,
          },
        });
      }, el);

      return () => ctx.revert();
    });

    return () => mm.revert();
  }, []);

  const titleWords = ['Built', 'for', 'the', 'final-over', 'rush'];

  return (
    <section
      id="match-craft"
      ref={sectionRef}
      className="craft-section"
      aria-label="How the match centre works"
    >
      <div className="craft-header">
        <h2 aria-label="Built for the final-over rush">
          {titleWords.map((w, i) => (
            <Fragment key={i}>
              <span className="craft-word" aria-hidden="true">
                {w}
              </span>
              {i < titleWords.length - 1 ? ' ' : ''}
            </Fragment>
          ))}
        </h2>
        <p className="craft-lead">
          Designed for congested stadium networks, clean mobile focus, and verifiable match truth.
        </p>
      </div>

      <div className="craft-grid">
        {PILLARS.map((p) => (
          <article key={p.title} className="craft-pillar">
            <div className="craft-icon">
              <SolarIcon name={p.icon} size={20} />
            </div>
            <h3>{p.title}</h3>
            <p>{p.detail}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
