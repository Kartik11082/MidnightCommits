import { PENDING_ANSWERS } from '../pending';

// One section of the page: a question, its answer in a sentence, one visual,
// and an optional note on what the data covers.
export function Question({ id, question, answer, note, children }) {
  return (
    <section className="question" aria-labelledby={id}>
      <h2 id={id}>{question}</h2>
      <p className="answer">{answer}</p>
      {children && <div className="visual">{children}</div>}
      {note && <p className="note">{note}</p>}
    </section>
  );
}

// A question whose answer isn't available: still loading, the API is down,
// or the window has no data.
export function Pending({ id, question, reason }) {
  return <Question id={id} question={question} answer={PENDING_ANSWERS[reason]} />;
}
