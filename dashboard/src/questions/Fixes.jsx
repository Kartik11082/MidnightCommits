import { pendingReason } from '../pending';
import { Pending, Question } from './Question';

const QUESTION = 'How often is a push a fix?';

// Question 5: how many pushes are fixes, by day and by night, each shown as
// 100 squares with the fixes filled in.
export function Fixes({ status, byDaylight, windowLabel }) {
  const reason = pendingReason(status, !byDaylight?.day.pushes || !byDaylight?.night.pushes);
  if (reason) return <Pending id="fixes" question={QUESTION} reason={reason} />;

  const pushes = byDaylight.day.pushes + byDaylight.night.pushes;
  const fixes = byDaylight.day.fixes + byDaylight.night.fixes;
  const oneIn = fixes ? Math.round(pushes / fixes) : 0;
  const dayRate = byDaylight.day.fixes / byDaylight.day.pushes;
  const nightRate = byDaylight.night.fixes / byDaylight.night.pushes;

  return (
    <Question
      id="fixes"
      question={QUESTION}
      answer={
        <>
          About <strong>1 in {oneIn}</strong> pushes fixes something,{' '}
          {nightRate > dayRate ? 'more often at night than by day.' : 'more often by day than at night.'}
        </>
      }
      note={`Pushes with a known location, in ${windowLabel}.`}
      method={{
        text: 'The pipeline fetches each push’s latest commit and flags it as a fix if the message contains a word like fix, bug or revert, or the branch starts with hotfix/. Pushes whose commit couldn’t be fetched (the GitHub API budget ran out) count as non-fixes, so this is a lower bound.',
        source: 'regex on commit message → is_panic → activity_hourly → SUM(panic) / SUM(pushes) by day_night',
      }}
    >
      <div className="fix-groups">
        <FixGrid label="Day" rate={dayRate} />
        <FixGrid label="Night" rate={nightRate} />
      </div>
    </Question>
  );
}

function FixGrid({ label, rate }) {
  const filled = Math.round(rate * 100);
  return (
    <figure className="fix-grid">
      <div className="fix-cells" aria-hidden="true">
        {Array.from({ length: 100 }, (_, i) => (
          <span key={i} className={i < filled ? 'cell fix' : 'cell'} />
        ))}
      </div>
      <figcaption>
        <strong>{label}</strong> {filled} in 100 pushes
      </figcaption>
    </figure>
  );
}
