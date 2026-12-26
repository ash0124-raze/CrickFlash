import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { api, loadOfflineSnapshot, saveOfflineSnapshot } from './api';
import { AdminScorerPad } from './components/AdminScorerPad';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { CommentaryFeed } from './components/CommentaryFeed';
import { CreateMatchModal } from './components/CreateMatchModal';
import { CrickFlashLogo } from './components/CrickFlashLogo';
import { FanChatPanel } from './components/FanChatPanel';
import { HeroStage } from './components/HeroStage';
import { LoadingCurtain } from './components/LoadingCurtain';
import { MatchCraftSection } from './components/MatchCraftSection';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScorecardView } from './components/ScorecardView';
import { ScoreboardHero } from './components/ScoreboardHero';
import { SeasonEffect, SeasonalOverlay, ThemeMode } from './components/SeasonalOverlay';
import { SolarIcon } from './components/SolarIcon';
import {
  BallRecord,
  ChatMessageRecord,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchDetailView,
  MatchSummaryView,
  PredictionRecord,
  PublicUser,
} from './types';

gsap.registerPlugin(ScrollTrigger);

type MobileTab = 'commentary' | 'scorecard' | 'predict' | 'chat' | 'ask';
type MainSubTab = 'commentary' | 'scorecard';
type SideSubTab = 'predict' | 'chat' | 'ask';

const AUTH_TOKEN_KEY = 'krikbuzz_auth_token';
const THEME_KEY = 'krikbuzz_theme_v1';
const SEASON_KEY = 'krikbuzz_season_v1';

function mergeBalls(existing: BallRecord[], incoming: BallRecord[], cycle: number): BallRecord[] {
  const map = new Map<number, BallRecord>();
  for (const b of existing) {
    if (b.cycle === cycle) map.set(b.seq, b);
  }
  for (const b of incoming) {
    if (b.cycle === cycle) map.set(b.seq, b);
  }
  return Array.from(map.values()).sort((a, b) => b.seq - a.seq);
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });
  const [season, setSeason] = useState<SeasonEffect>(() => {
    const saved = localStorage.getItem(SEASON_KEY);
    if (saved === 'winter' || saved === 'fall' || saved === 'spring' || saved === 'off') {
      return saved;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return 'off';
    }
    return 'winter';
  });

  const [matches, setMatches] = useState<MatchSummaryView[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchDetailView | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);

  const [loadingMatch, setLoadingMatch] = useState(true);
  const [introVisible, setIntroVisible] = useState<boolean>(
    () => !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [usingCachedOffline, setUsingCachedOffline] = useState(false);

  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>(
    'connecting'
  );
  const [wicketFlash, setWicketFlash] = useState<BallRecord | null>(null);
  const [dismissedCompleteId, setDismissedCompleteId] = useState<string | null>(null);
  const [switchCountdown, setSwitchCountdown] = useState<number | null>(null);
  const prevMatchStatusRef = useRef<{ id: string; status: string } | null>(null);

  const [token, setToken] = useState<string | null>(() => localStorage.getItem(AUTH_TOKEN_KEY));
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalError, setAuthModalError] = useState<string | null>(null);
  const [createMatchOpen, setCreateMatchOpen] = useState(false);
  const [scorerOpen, setScorerOpen] = useState(true);

  const [mobileTab, setMobileTab] = useState<MobileTab>('commentary');
  const [mainTab, setMainTab] = useState<MainSubTab>('commentary');
  const [sideTab, setSideTab] = useState<SideSubTab>('predict');

  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  );
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );

  const lastSeqRef = useRef<number>(0);
  const userSelectedMatchRef = useRef<boolean>(false);
  const alertsEnabledRef = useRef<boolean>(alertsEnabled);
  alertsEnabledRef.current = alertsEnabled;
  const lenisRef = useRef<Lenis | null>(null);

  // Single smooth-scroll engine (Lenis) wired to GSAP ScrollTrigger; bypassed under reduced motion
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const lenis = new Lenis({
      duration: 1.05,
      smoothWheel: true,
    });
    lenisRef.current = lenis;

    lenis.on('scroll', ScrollTrigger.update);
    const onTick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(onTick);
    gsap.ticker.lagSmoothing(0);

    document.fonts?.ready.then(() => {
      ScrollTrigger.refresh();
    });

    return () => {
      gsap.ticker.remove(onTick);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  const scrollToTarget = useCallback((selector: string) => {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (!el) return;
    if (lenisRef.current) {
      lenisRef.current.scrollTo(el, { offset: -72 });
      return;
    }
    el.scrollIntoView({ behavior: 'auto' });
  }, []);

  const refreshMatchList = useCallback(async () => {
    if (isOffline) return;
    try {
      const res = await api.listMatches();
      setMatches(res.matches);
    } catch {
      // ignore transient background refresh failure
    }
  }, [isOffline]);

  // Apply theme attribute & persist choices
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem(SEASON_KEY, season);
  }, [season]);

  // Complete Google OAuth callback (?oauth_code=...) or display ?auth_error=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthCode = params.get('oauth_code');
    const authError = params.get('auth_error');
    if (!oauthCode && !authError) return;

    window.history.replaceState({}, '', window.location.pathname);

    if (authError) {
      setAuthModalError(authError);
      setAuthModalOpen(true);
      return;
    }

    if (oauthCode) {
      api
        .exchangeGoogleCode(oauthCode)
        .then((res) => {
          localStorage.setItem(AUTH_TOKEN_KEY, res.token);
          setToken(res.token);
          setUser(res.user);
          setAuthModalError(null);
        })
        .catch((err) => {
          setAuthModalError(err instanceof Error ? err.message : 'Google sign-in failed.');
          setAuthModalOpen(true);
        });
    }
  }, []);

  // Hydrate auth session
  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    api
      .me(token)
      .then((res) => setUser(res.user))
      .catch(() => {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        setToken(null);
        setUser(null);
      });
  }, [token]);

  // Monitor browser online/offline state for PWA mode
  useEffect(() => {
    const onOnline = () => {
      setIsOffline(false);
      setUsingCachedOffline(false);
    };
    const onOffline = () => {
      setIsOffline(true);
      setWsStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const triggerWicketNotification = useCallback(async (ball: BallRecord) => {
    if (!alertsEnabledRef.current || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;

    const title = `WICKET! ${ball.dismissedBatter || ball.batter} OUT`;
    const body = `${ball.teamRuns}/${ball.teamWickets} (${ball.overs} ov) · ${ball.bowler} strikes (${ball.wicketType || 'out'})`;

    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: `wicket-${ball.matchId}-${ball.seq}`,
        });
        return;
      }
      new Notification(title, { body, icon: '/icon.svg' });
    } catch {
      // ignore if notifications blocked by OS
    }
  }, []);

  async function toggleWicketAlerts() {
    if (typeof Notification === 'undefined') return;
    if (Notification.permission === 'granted') {
      setAlertsEnabled((v) => !v);
      return;
    }
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
    setAlertsEnabled(perm === 'granted');
  }

  // Initial bootstrap: discover available matches so real CricketData matches take priority over demo
  useEffect(() => {
    let cancelled = false;
    let followupTimer: number | null = null;

    const pickPreferredId = (list: MatchSummaryView[]): string | null => {
      const requested = new URLSearchParams(window.location.search).get('matchId');
      if (requested && list.some((m) => m.id === requested)) return requested;
      const liveReal = list.find((m) => m.id.startsWith('cd-') && m.status === 'live');
      if (liveReal) return liveReal.id;
      const liveLocal = list.find((m) => m.id.startsWith('local-') && m.status === 'live');
      if (liveLocal) return liveLocal.id;
      const anyLive = list.find((m) => m.status === 'live');
      if (anyLive) return anyLive.id;
      return list[0]?.id ?? null;
    };

    const bootstrapMatches = async () => {
      try {
        const listRes = await api.listMatches();
        if (cancelled) return;
        setMatches(listRes.matches);

        const chosen = pickPreferredId(listRes.matches);
        if (chosen) {
          setSelectedMatchId((cur) => cur ?? chosen);
        } else {
          setLoadingMatch(false);
          setLoadError('No live matches are currently active.');
        }

        // If CricketData is enabled and startup sync was still running, check once more shortly
        if (
          listRes.cricketDataEnabled &&
          !listRes.liveFeedLastSyncAt &&
          !listRes.matches.some((m) => m.id.startsWith('cd-'))
        ) {
          followupTimer = window.setTimeout(async () => {
            try {
              const secondRes = await api.listMatches();
              if (cancelled) return;
              setMatches(secondRes.matches);
              if (!userSelectedMatchRef.current) {
                const nextChosen = pickPreferredId(secondRes.matches);
                if (nextChosen && nextChosen.startsWith('cd-')) {
                  setSelectedMatchId(nextChosen);
                }
              }
            } catch {
              // ignore transient follow-up error
            }
          }, 1800);
        }
      } catch (err) {
        if (cancelled) return;
        // Fallback to cached offline demo or offline check
        setSelectedMatchId((cur) => cur ?? 'demo');
        if (!navigator.onLine) {
          setLoadError(err instanceof Error ? err.message : 'Offline');
        }
      }
    };

    void bootstrapMatches();

    return () => {
      cancelled = true;
      if (followupTimer !== null) window.clearTimeout(followupTimer);
    };
  }, []);

  // Fetch selected match snapshot (with offline fallback)
  const loadMatchData = useCallback(
    async (matchId: string, refreshList = false) => {
      setLoadingMatch(true);
      setLoadError(null);
      try {
        const [detailRes, lbRes, chatRes, listRes] = await Promise.all([
          api.getMatch(matchId),
          api.getLeaderboard(matchId),
          api.getChat(matchId),
          refreshList ? api.listMatches() : Promise.resolve(null),
        ]);
        if (listRes) setMatches(listRes.matches);
        setMatch(detailRes.match);
        setBalls(detailRes.match.recentBalls);
        lastSeqRef.current = detailRes.match.lastSeq;
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
        setUsingCachedOffline(false);
        saveOfflineSnapshot(matchId, detailRes.match);

        if (token) {
          api
            .getMyPredictions(matchId, token)
            .then((r) => setPredictions(r.predictions))
            .catch(() => setPredictions([]));
        } else {
          setPredictions([]);
        }
      } catch (err) {
        const cached = loadOfflineSnapshot(matchId);
        if (cached) {
          setMatch(cached);
          setBalls(cached.recentBalls);
          lastSeqRef.current = cached.lastSeq;
          setUsingCachedOffline(true);
        } else {
          setLoadError(err instanceof Error ? err.message : 'Unable to load match data');
        }
      } finally {
        setLoadingMatch(false);
      }
    },
    [token]
  );

  useEffect(() => {
    if (!selectedMatchId) return;
    void loadMatchData(selectedMatchId);
  }, [selectedMatchId, loadMatchData]);

  // Refresh user predictions when logging in/out
  useEffect(() => {
    if (!selectedMatchId) return;
    if (!token || isOffline) {
      if (!token) setPredictions([]);
      return;
    }
    api
      .getMyPredictions(selectedMatchId, token)
      .then((r) => setPredictions(r.predictions))
      .catch(() => undefined);
  }, [token, selectedMatchId, isOffline]);

  // Realtime WebSocket connection with automatic reconnect + seq catch-up replay
  useEffect(() => {
    if (!selectedMatchId) return;
    const activeMatchId = selectedMatchId;
    if (isOffline) {
      setWsStatus('offline');
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const wsUrl = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(
        activeMatchId
      )}&since=${since}`;

      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (ev) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(ev.data as string) as Record<string, unknown>;

          if (msg.type === 'ball' && msg.ball) {
            const ball = msg.ball as BallRecord;
            const nextMatch = msg.match as MatchDetailView | undefined;
            lastSeqRef.current = Math.max(lastSeqRef.current, ball.seq);

            setBalls((prev) => mergeBalls(prev, [ball], ball.cycle));

            if (nextMatch) {
              setMatch(nextMatch);
              saveOfflineSnapshot(activeMatchId, nextMatch);
              setMatches((prev) =>
                prev.map((m) =>
                  m.id === nextMatch.id
                    ? {
                        ...m,
                        status: nextMatch.status,
                        currentCycle: nextMatch.currentCycle,
                        currentInnings: nextMatch.currentInnings,
                        battingTeam: nextMatch.battingTeam,
                        bowlingTeam: nextMatch.bowlingTeam,
                        runs: nextMatch.runs,
                        wickets: nextMatch.wickets,
                        overs: nextMatch.overs,
                        runRate: nextMatch.runRate,
                        lastSeq: nextMatch.lastSeq,
                        winner: nextMatch.winner,
                        resultText: nextMatch.resultText,
                      }
                    : m
                )
              );
              if (nextMatch.status === 'completed') {
                void refreshMatchList();
              }
            } else {
              setMatch((prev) =>
                prev && ball.cycle === prev.currentCycle
                  ? {
                      ...prev,
                      runs: ball.teamRuns,
                      wickets: ball.teamWickets,
                      overs: ball.overs,
                      runRate: ball.runRate,
                      lastSeq: Math.max(prev.lastSeq, ball.seq),
                    }
                  : prev
              );
            }

            if (ball.isWicket) {
              setWicketFlash(ball);
              window.setTimeout(() => {
                setWicketFlash((cur) => (cur?.seq === ball.seq ? null : cur));
              }, 4500);
              void triggerWicketNotification(ball);
            }

            if (ball.isLegal && ball.legalBallsInnings % 6 === 0 && token) {
              api
                .getMyPredictions(activeMatchId, token)
                .then((r) => setPredictions(r.predictions))
                .catch(() => undefined);
            }
          } else if (msg.type === 'commentary') {
            const seq = Number(msg.seq);
            const cycle = Number(msg.cycle);
            const commentary = String(msg.commentary);
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === seq && b.cycle === cycle ? { ...b, commentary } : b
              )
            );
          } else if (msg.type === 'chat' && msg.message) {
            const incoming = msg.message as ChatMessageRecord;
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === incoming.id)) return prev;
              return [...prev.slice(-79), incoming];
            });
          } else if (msg.type === 'leaderboard' && Array.isArray(msg.leaderboard)) {
            setLeaderboard(msg.leaderboard as LeaderboardEntry[]);
            if (token) {
              api
                .getMyPredictions(activeMatchId, token)
                .then((r) => setPredictions(r.predictions))
                .catch(() => undefined);
            }
          } else if (msg.type === 'innings_summary' && msg.summary) {
            const summary = msg.summary as InningsSummaryRecord;
            setMatch((prev) => {
              if (!prev || prev.currentCycle !== summary.cycle) return prev;
              const filtered = prev.inningsSummaries.filter((s) => s.innings !== summary.innings);
              const updated = {
                ...prev,
                inningsSummaries: [...filtered, summary].sort((a, b) => a.innings - b.innings),
              };
              saveOfflineSnapshot(activeMatchId, updated);
              return updated;
            });
          } else if (msg.type === 'cycle_reset' && msg.match) {
            const resetMatch = msg.match as MatchDetailView;
            lastSeqRef.current = resetMatch.lastSeq;
            setMatch(resetMatch);
            setBalls(resetMatch.recentBalls ?? []);
            setPredictions([]);
            saveOfflineSnapshot(activeMatchId, resetMatch);
            void refreshMatchList();
          } else if (msg.type === 'match_update' && msg.match) {
            const updatedMatch = msg.match as MatchDetailView;
            lastSeqRef.current = Math.max(lastSeqRef.current, updatedMatch.lastSeq);
            setMatch(updatedMatch);
            saveOfflineSnapshot(activeMatchId, updatedMatch);
            setMatches((prev) =>
              prev.map((m) =>
                m.id === updatedMatch.id
                  ? {
                      ...m,
                      status: updatedMatch.status,
                      currentCycle: updatedMatch.currentCycle,
                      currentInnings: updatedMatch.currentInnings,
                      battingTeam: updatedMatch.battingTeam,
                      bowlingTeam: updatedMatch.bowlingTeam,
                      runs: updatedMatch.runs,
                      wickets: updatedMatch.wickets,
                      overs: updatedMatch.overs,
                      runRate: updatedMatch.runRate,
                      lastSeq: updatedMatch.lastSeq,
                      winner: updatedMatch.winner,
                      resultText: updatedMatch.resultText,
                    }
                  : m
              )
            );
            void refreshMatchList();
          } else if (msg.type === 'sync') {
            api
              .getMatch(activeMatchId)
              .then((res) => {
                if (!disposed) {
                  setMatch(res.match);
                  setBalls((prev) => mergeBalls(prev, res.match.recentBalls, res.match.currentCycle));
                  lastSeqRef.current = Math.max(lastSeqRef.current, res.match.lastSeq);
                  saveOfflineSnapshot(activeMatchId, res.match);
                }
              })
              .catch(() => undefined);
          }
        } catch {
          // ignore unparseable frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus('reconnecting');
        attempt += 1;
        const delay = Math.min(5000, 800 * Math.pow(1.6, attempt - 1));
        retryTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer !== null) clearTimeout(retryTimer);
      ws?.close();
    };
  }, [selectedMatchId, isOffline, token, triggerWicketNotification, refreshMatchList]);

  const nextLiveMatch =
    matches.find((m) => m.id !== match?.id && m.id.startsWith('cd-') && m.status === 'live') ??
    matches.find((m) => m.id !== match?.id && m.id.startsWith('local-') && m.status === 'live') ??
    matches.find((m) => m.id !== match?.id && m.status === 'live') ??
    null;

  // Keep match selector fresh so finished matches update and newly started live matches appear
  useEffect(() => {
    if (isOffline) return;
    const intervalMs = match?.status === 'completed' ? 15_000 : 30_000;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshMatchList();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isOffline, match?.status, refreshMatchList]);

  // Detect live -> completed transition on the watched match and offer smooth next-match handoff
  useEffect(() => {
    if (!match) {
      prevMatchStatusRef.current = null;
      return;
    }
    const prev = prevMatchStatusRef.current;
    const transitionedToCompleted =
      prev !== null && prev.id === match.id && prev.status !== 'completed' && match.status === 'completed';

    if (transitionedToCompleted) {
      void refreshMatchList();
      setDismissedCompleteId(null);
      setSwitchCountdown(8);
    } else if (!prev || prev.id !== match.id || match.status !== 'completed') {
      setSwitchCountdown(null);
    }

    prevMatchStatusRef.current = { id: match.id, status: match.status };
  }, [match?.id, match?.status, refreshMatchList]);

  useEffect(() => {
    if (switchCountdown === null) return;
    if (!nextLiveMatch || dismissedCompleteId === match?.id) {
      setSwitchCountdown(null);
      return;
    }
    if (switchCountdown <= 0) {
      const targetId = nextLiveMatch.id;
      setSwitchCountdown(null);
      userSelectedMatchRef.current = false;
      setSelectedMatchId(targetId);
      return;
    }
    const timer = window.setTimeout(() => {
      setSwitchCountdown((c) => (c === null ? null : c - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [switchCountdown, nextLiveMatch?.id, dismissedCompleteId, match?.id]);

  function handleAuthenticated(newToken: string, newUser: PublicUser) {
    localStorage.setItem(AUTH_TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
  }

  function handleLogout() {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken(null);
    setUser(null);
    setPredictions([]);
  }

  const handleIntroFinished = useCallback(() => setIntroVisible(false), []);

  return (
    <div id="top" className="app-shell">
      {introVisible && (
        <LoadingCurtain ready={!loadingMatch} onFinished={handleIntroFinished} />
      )}
      <SeasonalOverlay season={season} theme={theme} />

      <header className="top-bar">
        <CrickFlashLogo
          size={36}
          isLive={wsStatus === 'live'}
          onClick={() => scrollToTarget('#top')}
        />

        <nav className="top-nav-links" aria-label="Quick navigation">
          <button
            type="button"
            className="nav-link-btn"
            onClick={() => scrollToTarget('#match-centre')}
          >
            Live centre
          </button>
          <button
            type="button"
            className="nav-link-btn"
            onClick={() => scrollToTarget('#match-craft')}
          >
            How it works
          </button>
        </nav>

        <div className="top-controls">
          <label className="sr-only" htmlFor="match-select">
            Select match
          </label>
          <select
            id="match-select"
            className="match-select"
            value={selectedMatchId ?? matches[0]?.id ?? 'demo'}
            onChange={(e) => {
              userSelectedMatchRef.current = true;
              setSelectedMatchId(e.target.value);
            }}
          >
            {matches.length === 0 ? (
              <option value="demo">Loading matches...</option>
            ) : (
              matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.teamAShort} vs {m.teamBShort}{' '}
                  {m.id.startsWith('cd-')
                    ? m.status === 'live'
                      ? '(LIVE)'
                      : '(Result)'
                    : m.id.startsWith('local-')
                    ? '(Local)'
                    : m.id === 'demo'
                    ? '(Demo Live)'
                    : '(Manual)'}
                </option>
              ))
            )}
          </select>

          <span
            className={`conn-pill ${wsStatus}`}
            title="Live stream status"
            aria-live="polite"
          >
            <SolarIcon name="bolt-linear" size={13} />
            <span>
              {wsStatus === 'live'
                ? 'Live'
                : wsStatus === 'reconnecting'
                ? 'Syncing'
                : wsStatus === 'offline'
                ? 'Offline'
                : 'Connecting'}
            </span>
          </span>

          <button
            type="button"
            className="icon-pill"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
          >
            <SolarIcon name={theme === 'dark' ? 'sun-2-linear' : 'moon-linear'} size={14} />
            <span className="hide-xs">{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          <div className="season-select-wrap" title="Seasonal atmosphere effect">
            <SolarIcon name="snowflake-linear" size={13} className="season-icon" />
            <label className="sr-only" htmlFor="season-select">
              Seasonal overlay effect
            </label>
            <select
              id="season-select"
              className="season-select"
              value={season}
              onChange={(e) => setSeason(e.target.value as SeasonEffect)}
            >
              <option value="winter">Winter snow</option>
              <option value="fall">Fall maple</option>
              <option value="spring">Spring blossom</option>
              <option value="off">Effects off</option>
            </select>
          </div>

          {typeof Notification !== 'undefined' && (
            <button
              type="button"
              className={`icon-pill ${alertsEnabled ? 'active' : ''}`}
              onClick={() => void toggleWicketAlerts()}
              title={
                notifPermission === 'denied'
                  ? 'Notifications blocked in browser settings'
                  : 'Toggle Wicket Push Notifications'
              }
              aria-pressed={alertsEnabled}
            >
              <SolarIcon name={alertsEnabled ? 'bell-linear' : 'bell-off-linear'} size={14} />
              <span className="hide-xs">{alertsEnabled ? 'Alerts on' : 'Alerts'}</span>
            </button>
          )}

          {user?.role === 'admin' && (
            <>
              <button
                type="button"
                className="icon-pill"
                onClick={() => setCreateMatchOpen(true)}
                title="Create a local match with custom team names"
              >
                <span>+ New Match</span>
              </button>
              <button
                type="button"
                className={`icon-pill ${scorerOpen ? 'active' : ''}`}
                onClick={() => setScorerOpen((v) => !v)}
                aria-expanded={scorerOpen}
                title="Toggle Official Scorer Console"
              >
                <SolarIcon name="stars-linear" size={13} />
                <span className="hide-xs">Scorer</span>
              </button>
            </>
          )}

          {user ? (
            <div className="user-pill">
              <span className="user-name">
                {user.avatarUrl && (
                  <img
                    src={user.avatarUrl}
                    alt=""
                    width={20}
                    height={20}
                    referrerPolicy="no-referrer"
                    className="user-avatar"
                  />
                )}
                {user.name}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={handleLogout}
                aria-label="Log out"
                title="Log out"
              >
                <SolarIcon name="logout-2-linear" size={15} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => setAuthModalOpen(true)}
            >
              <SolarIcon name="login-2-linear" size={14} /> Sign in
            </button>
          )}
        </div>
      </header>

      {(isOffline || usingCachedOffline) && (
        <div className="offline-bar" role="status">
          <SolarIcon name="wi-fi-cross-linear" size={15} />
          <span>
            Offline mode — showing cached scorecard (Ball #{match?.lastSeq ?? 0}). Live updates
            resume automatically once reconnected.
          </span>
        </div>
      )}

      <HeroStage
        match={match}
        introReady={!introVisible}
        onJumpToCentre={() => scrollToTarget('#match-centre')}
        onJumpToAsk={() => {
          setSideTab('ask');
          setMobileTab('ask');
          scrollToTarget('#match-centre');
        }}
      />

      <main id="match-centre" className="main-container">
        {user?.role === 'admin' && token && match && scorerOpen && (
          <AdminScorerPad
            match={match}
            token={token}
            isOffline={isOffline}
            onMatchUpdated={(updated, newBalls) => {
              setMatch(updated);
              if (newBalls && newBalls.length > 0) {
                setBalls((prev) => mergeBalls(prev, newBalls, updated.currentCycle));
              }
              lastSeqRef.current = Math.max(lastSeqRef.current, updated.lastSeq);
              saveOfflineSnapshot(updated.id, updated);
              if (updated.status === 'completed') {
                void refreshMatchList();
              }
            }}
            onSyncedExternalMatches={async () => {
              const list = await api.listMatches();
              setMatches(list.matches);
              const firstReal =
                list.matches.find((m) => m.id.startsWith('cd-') && m.status === 'live') ??
                list.matches.find((m) => m.id.startsWith('cd-'));
              if (firstReal && !selectedMatchId?.startsWith('cd-')) {
                userSelectedMatchRef.current = false;
                setSelectedMatchId(firstReal.id);
              }
            }}
            onOpenCreateMatch={() => setCreateMatchOpen(true)}
          />
        )}

        {loadError && !match ? (
          <div className="panel error-panel" role="alert">
            <p>{loadError}</p>
            <div className="pad-row">
              {selectedMatchId && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void loadMatchData(selectedMatchId, true)}
                >
                  <SolarIcon name="restart-linear" size={15} /> Retry
                </button>
              )}
              {user?.role === 'admin' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setCreateMatchOpen(true)}
                >
                  + Create Local Match
                </button>
              )}
            </div>
          </div>
        ) : !match ? (
          <div className="panel panel-body cf-inline-loader" role="status" aria-live="polite">
            <div className="cf-inline-spinner">
              <div className="cf-loader-arc inner" aria-hidden="true" />
              <img
                src="/assets/crickflash-logo.png"
                alt="Loading match"
                width={42}
                height={42}
              />
            </div>
            <p className="muted-sm">Syncing live scoreboard...</p>
          </div>
        ) : (
          <>
            {match.status === 'completed' && nextLiveMatch && dismissedCompleteId !== match.id && (
              <div className="match-complete-banner" role="status" aria-live="polite">
                <div className="match-complete-info">
                  <SolarIcon name="cup-star-linear" size={16} />
                  <span>
                    <strong>Match finished.</strong>{' '}
                    {match.resultText ? `${match.resultText} · ` : ''}
                    Live now: <strong>{nextLiveMatch.teamAShort} vs {nextLiveMatch.teamBShort}</strong>
                    {switchCountdown !== null ? ` · switching in ${switchCountdown}s` : ''}
                  </span>
                </div>
                <div className="match-complete-actions">
                  <button
                    type="button"
                    className="btn-primary btn-xs"
                    onClick={() => {
                      setSwitchCountdown(null);
                      userSelectedMatchRef.current = false;
                      setSelectedMatchId(nextLiveMatch.id);
                    }}
                  >
                    Watch {nextLiveMatch.teamAShort} vs {nextLiveMatch.teamBShort}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => {
                      setSwitchCountdown(null);
                      setDismissedCompleteId(match.id);
                    }}
                  >
                    Stay here
                  </button>
                </div>
              </div>
            )}

            <ScoreboardHero match={match} balls={balls} wicketFlash={wicketFlash} />

            {/* Mobile navigation tabs (< 960px) */}
            <nav className="mobile-tabs" role="tablist" aria-label="Match sections">
              {(
                [
                  ['commentary', 'Live feed'],
                  ['scorecard', 'Scorecard'],
                  ['predict', 'Predict'],
                  ['chat', 'Chat'],
                  ['ask', 'Ask AI'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === key}
                  className={mobileTab === key ? 'active' : ''}
                  onClick={() => setMobileTab(key)}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Mobile single-panel view */}
            <div className="mobile-only-view">
              {mobileTab === 'commentary' && (
                <section className="panel">
                  <div className="panel-header">
                    <h2>Ball-by-ball commentary</h2>
                    <span className="muted-xs tabular">{balls.length} balls</span>
                  </div>
                  <CommentaryFeed balls={balls} loading={loadingMatch} />
                </section>
              )}
              {mobileTab === 'scorecard' && (
                <section className="panel">
                  <ScorecardView match={match} />
                </section>
              )}
              {mobileTab === 'predict' && (
                <section className="panel">
                  <PredictionsPanel
                    match={match}
                    user={user}
                    token={token}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    isOffline={isOffline}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onPredictionCreated={(p) => setPredictions((prev) => [p, ...prev])}
                  />
                </section>
              )}
              {mobileTab === 'chat' && (
                <section className="panel chat-panel-mobile">
                  <FanChatPanel
                    matchId={match.id}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    isOffline={isOffline}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onMessageSent={(m) =>
                      setChatMessages((prev) =>
                        prev.some((x) => x.id === m.id) ? prev : [...prev, m]
                      )
                    }
                  />
                </section>
              )}
              {mobileTab === 'ask' && (
                <section className="panel">
                  <AskMatchPanel matchId={match.id} token={token} isOffline={isOffline} />
                </section>
              )}
            </div>

            {/* Desktop multi-panel view (>= 960px) */}
            <div className="desktop-grid">
              <section className="panel main-col">
                <div className="panel-header">
                  <div className="segmented-tabs compact" role="tablist" aria-label="Primary view">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mainTab === 'commentary'}
                      className={mainTab === 'commentary' ? 'active' : ''}
                      onClick={() => setMainTab('commentary')}
                    >
                      Ball-by-ball
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mainTab === 'scorecard'}
                      className={mainTab === 'scorecard' ? 'active' : ''}
                      onClick={() => setMainTab('scorecard')}
                    >
                      Full scorecard
                    </button>
                  </div>
                  <span className="muted-xs tabular">
                    {match.overs} ov, {balls.length} deliveries shown
                  </span>
                </div>

                {mainTab === 'commentary' ? (
                  <CommentaryFeed balls={balls} loading={loadingMatch} />
                ) : (
                  <ScorecardView match={match} />
                )}
              </section>

              <aside className="panel side-col">
                <div className="panel-header">
                  <div className="segmented-tabs compact" role="tablist" aria-label="Interactive tools">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sideTab === 'predict'}
                      className={sideTab === 'predict' ? 'active' : ''}
                      onClick={() => setSideTab('predict')}
                    >
                      Predict
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sideTab === 'chat'}
                      className={sideTab === 'chat' ? 'active' : ''}
                      onClick={() => setSideTab('chat')}
                    >
                      Fan chat
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sideTab === 'ask'}
                      className={sideTab === 'ask' ? 'active' : ''}
                      onClick={() => setSideTab('ask')}
                    >
                      Ask match
                    </button>
                  </div>
                </div>

                {sideTab === 'predict' && (
                  <PredictionsPanel
                    match={match}
                    user={user}
                    token={token}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    isOffline={isOffline}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onPredictionCreated={(p) => setPredictions((prev) => [p, ...prev])}
                  />
                )}
                {sideTab === 'chat' && (
                  <FanChatPanel
                    matchId={match.id}
                    messages={chatMessages}
                    user={user}
                    token={token}
                    isOffline={isOffline}
                    onRequireAuth={() => setAuthModalOpen(true)}
                    onMessageSent={(m) =>
                      setChatMessages((prev) =>
                        prev.some((x) => x.id === m.id) ? prev : [...prev, m]
                      )
                    }
                  />
                )}
                {sideTab === 'ask' && (
                  <AskMatchPanel matchId={match.id} token={token} isOffline={isOffline} />
                )}
              </aside>
            </div>
          </>
        )}

        <MatchCraftSection />
      </main>

      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <div className="footer-brand-row">
              <CrickFlashLogo size={26} isLive={false} showWordmark={false} />
              <strong>CrickFlash</strong>
            </div>
            <span>Real-time cricket telemetry, offline scorecard cache, and verified match Q&A.</span>
          </div>

          <div className="footer-links">
            <button
              type="button"
              className="nav-link-btn"
              onClick={() => scrollToTarget('#top')}
            >
              Back to top
            </button>
            <button
              type="button"
              className="nav-link-btn"
              onClick={() => scrollToTarget('#match-centre')}
            >
              Live scoreboard
            </button>
            <button
              type="button"
              className="nav-link-btn"
              onClick={() => {
                setSideTab('ask');
                setMobileTab('ask');
                scrollToTarget('#match-centre');
              }}
            >
              Ask AI
            </button>
          </div>
        </div>
      </footer>

      <AuthModal
        open={authModalOpen}
        initialError={authModalError}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthModalError(null);
        }}
        onAuthenticated={handleAuthenticated}
      />

      {user?.role === 'admin' && token && (
        <CreateMatchModal
          open={createMatchOpen}
          token={token}
          onClose={() => setCreateMatchOpen(false)}
          onCreated={(created) => {
            userSelectedMatchRef.current = true;
            setScorerOpen(true);
            setLoadError(null);
            lastSeqRef.current = created.lastSeq;
            setMatch(created);
            setBalls(created.recentBalls);
            setSelectedMatchId(created.id);
            void api
              .listMatches()
              .then((res) => setMatches(res.matches))
              .catch(() => undefined);
            scrollToTarget('#match-centre');
          }}
        />
      )}
    </div>
  );
}

export default App;
