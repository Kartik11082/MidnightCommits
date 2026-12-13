import { formatHour, formatNumber } from '../format';
import { smoothPath } from '../geometry';
import { useWidth } from '../useWidth';
import { PENDING_ANSWERS, pendingReason } from '../pending';

const PAD_TOP = 56;
const PAD_BOTTOM = 32;

// Question 1, the first viewport: the day's tide of activity by local hour,
// with each live event landing as a coral mark at its author's local hour.
export function LiveNow({ status, hours, live, windowLabel }) {
  const [ref, width] = useWidth();
  const height = Math.max(260, Math.min(480, width * 0.4));
  const reason = pendingReason(status, !hours?.length);

  return (
    <section className="question live" aria-labelledby="live-now">
      <div className="live-head">
        <h1 id="live-now">Who’s coding right now?</h1>
        <LiveCount live={live} />
      </div>
      <div className="visual" ref={ref}>
        {reason ? (
          <p className="curve-pending" style={{ height }}>
            {PENDING_ANSWERS[reason]}
          </p>
        ) : (
          width > 0 && <TideCurve hours={hours} ticks={live.ticks} width={width} height={height} />
        )}
      </div>
      <p className="note">
        The curve is activity by the developer’s local hour over {windowLabel}. Each coral mark
        is a new event landing at its author’s local time; only events with a known location
        appear. GitHub’s public feed runs about five minutes behind.
      </p>
    </section>
  );
}

// The count of events that happened in the last minute, or the stream's
// state when it isn't connected. The coral dot shows only while live.
function LiveCount({ live }) {
  if (live.status === 'connecting' || live.status === 'offline') {
    return (
      <p className="live-count">
        {live.status === 'connecting' ? 'Connecting to the live stream…' : 'Live stream offline, retrying…'}
      </p>
    );
  }
  return (
    <p className="live-count">
      <span className="live-dot" aria-hidden="true" />
      <strong>{formatNumber(live.perMinute)}</strong> new events in the last minute
    </p>
  );
}

function TideCurve({ hours, ticks, width, height }) {
  const base = height - PAD_BOTTOM;
  const max = Math.max(...hours.map((h) => h.count)) * 1.05;
  const x = (hour) => ((hour + 0.5) / 24) * width;
  const y = (count) => base - (count / max) * (base - PAD_TOP);

  const points = hours.map((h) => [x(h.hour), y(h.count)]);
  const line = smoothPath(points);
  const area = `${line} L${x(23)},${base} L${x(0)},${base} Z`;

  const high = hours.reduce((a, b) => (b.count > a.count ? b : a));
  const low = hours.reduce((a, b) => (b.count < a.count ? b : a));
  const countAt = (hour) => hours[Math.floor(hour) % 24].count;

  const summary = `Activity peaks at ${formatHour(high.hour)} local time with ${formatNumber(
    high.count,
  )} events and is lowest at ${formatHour(low.hour)} with ${formatNumber(low.count)}.`;

  return (
    <svg width={width} height={height} role="img" aria-label={summary} className="tide">
      <path d={area} className="tide-area" />
      <path d={line} className="tide-line" />

      {ticks.map((tick) => (
        <line
          key={tick.id}
          className="tide-tick"
          x1={(tick.hour / 24) * width}
          x2={(tick.hour / 24) * width}
          y1={base}
          y2={y(countAt(tick.hour))}
        />
      ))}

      <Mark x={x(high.hour)} y={y(high.count)} width={width} label="High" hour={high.hour} count={high.count} />
      <Mark x={x(low.hour)} y={y(low.count)} width={width} label="Low" hour={low.hour} count={low.count} />

      <line x1={0} x2={width} y1={base} y2={base} className="axis-line" />
      {[0, 6, 12, 18].map((hour) => (
        <text key={hour} x={x(hour)} y={height - 8} className="axis-label" textAnchor="middle">
          {formatHour(hour)}
        </text>
      ))}
    </svg>
  );
}

// A high or low water mark: a short leader above the point and its label.
function Mark({ x, y, width, label, hour, count }) {
  const anchor = x < 90 ? 'start' : x > width - 90 ? 'end' : 'middle';
  return (
    <g className="tide-mark">
      <circle cx={x} cy={y} r={3.5} />
      <line x1={x} x2={x} y1={y - 8} y2={y - 22} />
      <text x={x} y={y - 30} textAnchor={anchor}>
        <tspan className="mark-label">{label}</tspan> {formatHour(hour)} · {formatNumber(count)}
      </text>
    </g>
  );
}
