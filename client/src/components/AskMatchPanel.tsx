import React, { useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../api';
import { AskResponse } from '../types';
import { SolarIcon } from './SolarIcon';

interface AskMatchPanelProps {
  matchId: string;
  token: string | null;
  isOffline: boolean;
}

interface QaTurn {
  id: string;
  question: string;
  response: AskResponse;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who took the most wickets?',
  'What is the current score and run rate?',
  'Who won the 2011 World Cup?',
];

export function AskMatchPanel({ matchId, token, isOffline }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaTurn[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const voiceSupported = useMemo(() => {
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  async function submitQuestion(qText: string) {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setError(null);
    setLoading(true);
    try {
      const response = await api.askMatch(matchId, trimmed, token);
      setHistory((prev) => [
        { id: `${Date.now()}-${Math.random()}`, question: trimmed, response },
        ...prev,
      ]);
      setQuestion('');

      if (speakReplies && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(response.answer);
        utter.rate = 1.05;
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to answer right now');
    } finally {
      setLoading(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  function toggleVoiceMic() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setError('Voice recognition is not supported in this browser.');
      return;
    }

    setError(null);
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setError('Voice capture did not succeed. Try speaking again or type your question.');
    };
    rec.onend = () => {
      setListening(false);
    };
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <div className="panel-body stack-md">
      <div className="ask-header">
        <div className="title-with-icon">
          <SolarIcon name="cpu-bolt-linear" size={16} />
          <strong>Ask the match</strong>
        </div>
        <button
          type="button"
          className={`icon-pill ${speakReplies ? 'active' : ''}`}
          onClick={() => setSpeakReplies((v) => !v)}
          title="Read answers aloud"
          aria-pressed={speakReplies}
        >
          {speakReplies ? (
            <SolarIcon name="volume-loud-linear" size={14} />
          ) : (
            <SolarIcon name="volume-cross-linear" size={14} />
          )}
          <span>{speakReplies ? 'Voice on' : 'Voice off'}</span>
        </button>
      </div>

      <p className="muted-xs">
        Answers come strictly from balls recorded in this match. Unrecorded topics are declined.
      </p>

      <div className="chip-row">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="chip-btn"
            disabled={loading || isOffline}
            onClick={() => void submitQuestion(sample)}
          >
            {sample}
          </button>
        ))}
      </div>

      <form onSubmit={handleFormSubmit} className="chat-input-row">
        <input
          type="text"
          value={question}
          maxLength={400}
          disabled={loading || isOffline}
          placeholder={
            listening
              ? 'Listening...'
              : isOffline
              ? 'Offline — Ask AI unavailable'
              : 'Ask about runs, batters, wickets...'
          }
          aria-label="Ask a question about the match"
          onChange={(e) => setQuestion(e.target.value)}
        />
        {voiceSupported && (
          <button
            type="button"
            className={`btn-secondary ${listening ? 'mic-active' : ''}`}
            disabled={loading || isOffline}
            onClick={toggleVoiceMic}
            aria-label={listening ? 'Stop voice input' : 'Ask using voice microphone'}
            title="Voice question"
          >
            {listening ? (
              <SolarIcon name="microphone-2-off-linear" size={16} />
            ) : (
              <SolarIcon name="microphone-2-linear" size={16} />
            )}
          </button>
        )}
        <button
          type="submit"
          className="btn-primary"
          disabled={loading || isOffline || !question.trim()}
          aria-label="Ask"
        >
          <SolarIcon name="plain-linear" size={16} />
        </button>
      </form>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      <div className="qa-history">
        {history.length === 0 ? (
          <div className="empty-state">
            <p>Ask a question or pick a prompt above to check live match stats.</p>
          </div>
        ) : (
          history.map((turn) => (
            <div key={turn.id} className="qa-card">
              <div className="qa-q">{turn.question}</div>
              <div className="qa-a">{turn.response.answer}</div>
              <div className="qa-footer">
                <span className={`ground-badge ${turn.response.refused ? 'refused' : 'verified'}`}>
                  <SolarIcon name="shield-check-linear" size={12} />
                  {turn.response.refused ? 'Outside match records' : 'From match scorecard'}
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
