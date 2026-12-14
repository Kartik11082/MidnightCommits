import { formatPercent, plainEventName } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'What are people doing?';

// Question 6: the mix of event types, as ranked rows in plain language.
export function Activity({ status, types, windowLabel }) {
  const reason = pendingReason(status, !types?.length);
  if (reason) return <Pending id="activity" question={QUESTION} reason={reason} />;

  const total = types.reduce((sum, t) => sum + t.events, 0);
  const ranked = [...types].sort((a, b) => b.events - a.events);
  const top = ranked[0];
  // Types under 1% each are folded into one row so the list stays readable.
  const shown = ranked.filter((t) => t.events / total >= 0.01);
  const restEvents = total - shown.reduce((sum, t) => sum + t.events, 0);

  return (
    <Question
      id="activity"
      question={QUESTION}
      answer={
        <>
          Mostly <strong>{plainEventName(top.event_type).toLowerCase()}</strong>:{' '}
          {formatPercent(top.events, total)} of everything.
        </>
      }
      note={`All public events in ${windowLabel}, located or not, bots included.`}
      method={{
        text: 'A straight count of every public event by its GitHub type. Types under 1% each are folded into “Everything else”.',
        source: 'activity_hourly → SUM(events) GROUP BY event_type',
      }}
    >
      <ol className="rows">
        {shown.map((t) => (
          <Row key={t.event_type} name={plainEventName(t.event_type)} events={t.events} max={top.events} total={total} />
        ))}
        {restEvents > 0 && <Row name="Everything else" events={restEvents} max={top.events} total={total} />}
      </ol>
    </Question>
  );
}

function Row({ name, events, max, total }) {
  return (
    <li>
      <span className="row-name">{name}</span>
      <span className="row-track">
        <span className="row-bar" style={{ width: `${(events / max) * 100}%` }} />
      </span>
      <span className="row-value">{formatPercent(events, total)}</span>
    </li>
  );
}
