import { formatDuration, plainEventName } from '../format';
import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'How late does GitHub tell us?';

const DAY = 24 * 3600;
const AXIS = [0, 6, 12, 18, 24];
const MAX_ROWS = 8;

// Question 7: how late GitHub delivers each event type, drawn to true scale
// on a 0-24 hour axis, so hours and seconds are visibly different.
export function Lateness({ status, freshness }) {
  const reason = pendingReason(status, !freshness?.length);
  if (reason) return <Pending id="lateness" question={QUESTION} reason={reason} />;

  const push = freshness.find((f) => f.event_type === 'PushEvent');
  const fastest = Math.min(...freshness.map((f) => f.median_delay_s));
  // The API sorts by volume; the busiest types are enough to tell the story.
  const shown = freshness.slice(0, MAX_ROWS);

  return (
    <Question
      id="lateness"
      question={QUESTION}
      answer={
        push ? (
          <>
            Pushes reach us about <strong>{formatDuration(roundToHour(push.median_delay_s))}</strong>{' '}
            after they happen; the fastest events in {formatDuration(fastest)}.
          </>
        ) : (
          <>
            The fastest events reach us in <strong>{formatDuration(fastest)}</strong>.
          </>
        )
      }
      note="Bar: median delay between an event happening and the pipeline receiving it. Tick: 9 in 10 events arrive by then. This is why pushes never appear among the live marks at the top: by the time one reaches us it is hours old."
      method={{
        text: 'Every event carries two timestamps: when it happened on GitHub and when it reached our Kafka topic. The gap is its delay. Medians and 90th percentiles are computed over the raw events, because percentiles can’t be added up from hourly totals.',
        source: 'delay_s = ingest_time − event_time → percentile_cont(0.5 / 0.9) over events, by event_type',
      }}
    >
      <div className="delays">
        <ol className="rows">
          {shown.map((f) => (
            <li key={f.event_type}>
              <span className="row-name">{plainEventName(f.event_type)}</span>
              <span className="row-track">
                <span className="row-bar" style={{ width: `${onAxis(f.median_delay_s)}%` }} />
                <span className="row-tick" style={{ left: `${onAxis(f.p90_delay_s)}%` }} />
              </span>
              <span className="row-value">{formatDuration(f.median_delay_s)}</span>
            </li>
          ))}
        </ol>
        <div className="delay-axis" aria-hidden="true">
          {AXIS.map((h) => (
            <span key={h} style={{ left: `${(h / 24) * 100}%` }}>
              {h} h
            </span>
          ))}
        </div>
      </div>
    </Question>
  );
}

const roundToHour = (seconds) => Math.round(seconds / 3600) * 3600;

// Position on the 0-24 h axis as a percentage; anything later sits at the end.
const onAxis = (seconds) => Math.min((seconds / DAY) * 100, 100);
