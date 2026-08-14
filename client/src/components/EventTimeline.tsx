import type { EventMarker } from '../types';

interface EventTimelineProps {
  events: EventMarker[];
}

const TYPE_LABEL: Record<EventMarker['type'], string> = {
  deploy: 'Deploy',
  config_change: 'Config change',
  feature_flag: 'Feature flag',
  scaling: 'Scaling',
  other: 'Event',
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function EventTimeline({ events }: EventTimelineProps): JSX.Element {
  const sorted = [...events].sort((a, b) => b.ts - a.ts);

  if (sorted.length === 0) {
    return <p className="empty-state">No deploy/config/scaling events in this window.</p>;
  }

  return (
    <ul className="event-timeline">
      {sorted.map((e) => (
        <li key={e.id} className={`event-timeline__item event-timeline__item--${e.type}`}>
          <span className="event-timeline__tag">{TYPE_LABEL[e.type]}</span>
          <span className="event-timeline__title">{e.title}</span>
          <span className="event-timeline__time">{formatTime(e.ts)}</span>
        </li>
      ))}
    </ul>
  );
}
