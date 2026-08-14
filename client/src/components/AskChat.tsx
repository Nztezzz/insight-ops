import { useState } from 'react';
import { askDashboard } from '../api/client';

interface ChatEntry {
  question: string;
  answer?: string;
  error?: string;
}

export function AskChat(): JSX.Element {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<ChatEntry[]>([]);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || loading) return;

    setQuestion('');
    setLoading(true);
    setHistory((prev) => [...prev, { question: trimmed }]);

    try {
      const result = await askDashboard(trimmed);
      setHistory((prev) => prev.map((entry, i) => (i === prev.length - 1 ? { ...entry, answer: result.answer } : entry)));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to get an answer.';
      setHistory((prev) => prev.map((entry, i) => (i === prev.length - 1 ? { ...entry, error: message } : entry)));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="ask-chat">
      <div className="ask-chat__history">
        {history.length === 0 && (
          <p className="empty-state">
            Ask something like "why did latency spike yesterday at 3pm?" or "what happened in the last hour?"
          </p>
        )}
        {history.map((entry, i) => (
          <div key={i} className="ask-chat__entry">
            <p className="ask-chat__question">{entry.question}</p>
            {entry.answer && <p className="ask-chat__answer">{entry.answer}</p>}
            {entry.error && <p className="ask-chat__error">Error: {entry.error}</p>}
            {!entry.answer && !entry.error && <p className="ask-chat__answer ask-chat__answer--pending">Thinking…</p>}
          </div>
        ))}
      </div>
      <form className="ask-chat__form" onSubmit={handleSubmit}>
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask the dashboard..."
          disabled={loading}
        />
        <button type="submit" disabled={loading || !question.trim()}>
          Ask
        </button>
      </form>
    </div>
  );
}
