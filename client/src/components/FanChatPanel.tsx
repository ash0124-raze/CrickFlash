import React, { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api';
import { ChatMessageRecord, PublicUser } from '../types';
import { SolarIcon } from './SolarIcon';

interface FanChatPanelProps {
  matchId: string;
  messages: ChatMessageRecord[];
  user: PublicUser | null;
  token: string | null;
  isOffline: boolean;
  onRequireAuth: () => void;
  onMessageSent: (msg: ChatMessageRecord) => void;
}

export function FanChatPanel({
  matchId,
  messages,
  user,
  token,
  isOffline,
  onRequireAuth,
  onMessageSent,
}: FanChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modBlocked, setModBlocked] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setError(null);
    setModBlocked(false);
    setSending(true);
    try {
      const res = await api.sendChat(matchId, trimmed, token);
      onMessageSent(res.message);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setModBlocked(true);
        }
        setError(err.message);
      } else {
        setError('Failed to send message');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="chat-container">
      <div className="chat-messages" ref={listRef} aria-live="polite" aria-label="Live fan chat">
        {messages.length === 0 ? (
          <div className="empty-state">
            <p>No messages yet. Cheer on your side or react to the last over.</p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={`chat-bubble ${user?.id === m.userId ? 'chat-mine' : ''}`}
            >
              <div className="chat-meta">
                <strong>{m.userName}</strong>
                <span className="tabular">
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p>{m.text}</p>
            </div>
          ))
        )}
      </div>

      {error && (
        <div className={`alert ${modBlocked ? 'warning' : 'error'}`} role="alert">
          {modBlocked && <SolarIcon name="shield-warning-linear" size={15} />}
          <span>{error}</span>
        </div>
      )}

      {!user ? (
        <div className="chat-signin-bar">
          <button type="button" className="btn-primary full-width" onClick={onRequireAuth}>
            Sign in to join fan chat
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="chat-input-row">
          <input
            type="text"
            value={text}
            maxLength={500}
            disabled={sending || isOffline}
            placeholder={isOffline ? 'Offline — chat unavailable' : 'Write a message...'}
            aria-label="Fan chat message"
            onChange={(e) => setText(e.target.value)}
          />
          <button
            type="submit"
            className="btn-primary"
            disabled={sending || isOffline || !text.trim()}
            aria-label="Send chat message"
          >
            <SolarIcon name="plain-linear" size={16} />
          </button>
        </form>
      )}
    </div>
  );
}
