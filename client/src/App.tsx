import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  LogIn,
  LogOut,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Shield,
  WifiOff,
  Zap,
} from 'lucide-react';
import { api, loadOfflineSnapshot, saveOfflineSnapshot } from './api';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { CommentaryFeed } from './components/CommentaryFeed';
import { FanChatPanel } from './components/FanChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScorecardView } from './components/ScorecardView';
import { ScoreboardHero } from './components/ScoreboardHero';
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

type MobileTab = 'commentary' | 'scorecard' | 'predict' | 'chat' | 'ask';
type MainSubTab = 'commentary' | 'scorecard';
type SideSubTab = 'predict' | 'chat' | 'ask';

const AUTH_TOKEN_KEY = 'krikbuzz_auth_token';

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
  const [matches, setMatches] = useState<MatchSummaryView[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');
  const [match, setMatch] = useState<MatchDetailView | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);

  const [loadingMatch, setLoadingMatch] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [usingCachedOffline, setUsingCachedOffline] = useState(false);

  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>(
    'connecting'
  );
  const [wicketFlash, setWicketFlash] = useState<BallRecord | null>(null);

  const [token, setToken] = useState<string | null>(() => localStorage.getItem(AUTH_TOKEN_KEY));
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [mobileTab, setMobileTab] = useState<MobileTab>('commentary');
  const [mainTab, setMainTab] = useState<MainSubTab>('commentary');
  const [sideTab, setSideTab] = useState<SideSubTab>('predict');

  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(
    typeof Notification !== 'undefined' ? Notification.permission : 'denied'
  );
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const [adminBusy, setAdminBusy] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const alertsEnabledRef = useRef<boolean>(alertsEnabled);
  alertsEnabledRef.current = alertsEnabled;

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

  // Fetch initial match list & selected match snapshot (with offline fallback)
  const loadMatchData = useCallback(
    async (matchId: string) => {
      setLoadingMatch(true);
      setLoadError(null);
      try {
        const [listRes, detailRes, lbRes, chatRes] = await Promise.all([
          api.listMatches(),
          api.getMatch(matchId),
          api.getLeaderboard(matchId),
          api.getChat(matchId),
        ]);
        setMatches(listRes.matches);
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
    void loadMatchData(selectedMatchId);
  }, [selectedMatchId, loadMatchData]);

  // Refresh user predictions when logging in/out
  useEffect(() => {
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
        selectedMatchId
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
              saveOfflineSnapshot(selectedMatchId, nextMatch);
            } else {
              // Replayed ball without full match payload: refresh match view smoothly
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

            // Refresh predictions when an over completes
            if (ball.isLegal && ball.legalBallsInnings % 6 === 0 && token) {
              api
                .getMyPredictions(selectedMatchId, token)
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
                .getMyPredictions(selectedMatchId, token)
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
              saveOfflineSnapshot(selectedMatchId, updated);
              return updated;
            });
          } else if (msg.type === 'cycle_reset' && msg.match) {
            const resetMatch = msg.match as MatchDetailView;
            setMatch(resetMatch);
            setBalls([]);
            setPredictions([]);
            saveOfflineSnapshot(selectedMatchId, resetMatch);
          } else if (msg.type === 'sync') {
            // Ensure full snapshot stays aligned after catch-up
            api
              .getMatch(selectedMatchId)
              .then((res) => {
                if (!disposed) {
                  setMatch(res.match);
                  setBalls((prev) => mergeBalls(prev, res.match.recentBalls, res.match.currentCycle));
                  lastSeqRef.current = Math.max(lastSeqRef.current, res.match.lastSeq);
                  saveOfflineSnapshot(selectedMatchId, res.match);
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
  }, [selectedMatchId, isOffline, token, triggerWicketNotification]);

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

  async function runAdminAction(body: Record<string, unknown>) {
    if (!token || user?.role !== 'admin') return;
    setAdminBusy(true);
    try {
      const res = await api.simulate(selectedMatchId, body, token);
      if (res.match) {
        setMatch(res.match);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Admin action failed');
    } finally {
      setAdminBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <span className="brand-mark">
            <Zap size={16} />
          </span>
          <div>
            <h1>Krikbuzz Live</h1>
            <span className="brand-sub">Real-time Match Centre</span>
          </div>
        </div>

        <div className="top-controls">
          <label className="sr-only" htmlFor="match-select">
            Select match
          </label>
          <select
            id="match-select"
            className="match-select"
            value={selectedMatchId}
            onChange={(e) => setSelectedMatchId(e.target.value)}
          >
            {matches.length === 0 ? (
              <option value="demo">IND vs AUS (Demo)</option>
            ) : (
              matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.teamAShort} vs {m.teamBShort} {m.id === 'demo' ? '(Always Live)' : ''}
                </option>
              ))
            )}
          </select>

          <span
            className={`conn-pill ${wsStatus}`}
            title="WebSocket connection status"
            aria-live="polite"
          >
            <Radio size={13} />
            <span>
              {wsStatus === 'live'
                ? 'LIVE'
                : wsStatus === 'reconnecting'
                ? 'SYNCING'
                : wsStatus === 'offline'
                ? 'OFFLINE'
                : 'CONNECTING'}
            </span>
          </span>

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
              {alertsEnabled ? <Bell size={14} /> : <BellOff size={14} />}
              <span className="hide-xs">{alertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}</span>
            </button>
          )}

          {user ? (
            <div className="user-pill">
              <span className="user-name">
                {user.role === 'admin' && <Shield size={13} />}
                {user.name}
              </span>
              <button
                type="button"
                className="icon-btn"
                onClick={handleLogout}
                aria-label="Log out"
                title="Log out"
              >
                <LogOut size={15} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => setAuthModalOpen(true)}
            >
              <LogIn size={14} /> Sign In
            </button>
          )}
        </div>
      </header>

      {(isOffline || usingCachedOffline) && (
        <div className="offline-bar" role="status">
          <WifiOff size={15} />
          <span>
            Offline PWA Mode — Showing last cached scorecard (Seq #{match?.lastSeq ?? 0}). Live
            updates will catch up automatically when back online.
          </span>
        </div>
      )}

      {user?.role === 'admin' && match && (
        <div className="admin-bar" role="region" aria-label="Admin simulator controls">
          <span className="admin-label">
            <Shield size={14} /> Admin Simulator
          </span>
          <div className="admin-btns">
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ count: 1 })}
            >
              +1 Ball
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ action: 'over' })}
            >
              +Finish Over
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ isWicket: true, wicketType: 'caught' })}
            >
              Wicket
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ runsOffBat: 6 })}
            >
              Six
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ extraType: 'wide', extras: 1 })}
            >
              Wide
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() =>
                void runAdminAction({ action: match.autoSimulate ? 'pause' : 'resume' })
              }
            >
              {match.autoSimulate ? <Pause size={12} /> : <Play size={12} />}
              {match.autoSimulate ? 'Pause Auto' : 'Resume Auto'}
            </button>
            <button
              type="button"
              className="btn-secondary btn-xs"
              disabled={adminBusy || isOffline}
              onClick={() => void runAdminAction({ action: 'reset' })}
            >
              <RotateCcw size={12} /> New Cycle
            </button>
          </div>
        </div>
      )}

      <main className="main-container">
        {loadError && !match ? (
          <div className="panel error-panel" role="alert">
            <p>{loadError}</p>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void loadMatchData(selectedMatchId)}
            >
              <RefreshCw size={15} /> Retry
            </button>
          </div>
        ) : !match ? (
          <div className="panel panel-body">
            <div className="skeleton-line" />
            <div className="skeleton-line short" />
          </div>
        ) : (
          <>
            <ScoreboardHero match={match} balls={balls} wicketFlash={wicketFlash} />

            {/* Mobile navigation tabs (< 960px) */}
            <nav className="mobile-tabs" role="tablist" aria-label="Match sections">
              {(
                [
                  ['commentary', 'Live Feed'],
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
                    <h2>Ball-by-Ball Commentary</h2>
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
                      Ball-by-Ball
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={mainTab === 'scorecard'}
                      className={mainTab === 'scorecard' ? 'active' : ''}
                      onClick={() => setMainTab('scorecard')}
                    >
                      Full Scorecard
                    </button>
                  </div>
                  <span className="muted-xs tabular">
                    {match.overs} ov · {balls.length} balls cached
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
                      Fan Chat
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={sideTab === 'ask'}
                      className={sideTab === 'ask' ? 'active' : ''}
                      onClick={() => setSideTab('ask')}
                    >
                      Ask Match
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
      </main>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}

export default App;
