import { PENDING_ANSWERS } from '../pending';

// One section of the page: a question, its answer in a sentence, one visual,
// an optional note on what the data covers, and how the answer is computed.
export function Question({ id, question, answer, note, method, children }) {
  return (
    <section className="question" aria-labelledby={id}>
      <h2 id={id}>{question}</h2>
      <p className="answer">{answer}</p>
      {children && <div className="visual">{children}</div>}
      {note && <p className="note">{note}</p>}
      {method && <Method {...method} />}
    </section>
  );
}

// How an answer is computed: a plain sentence or two, then the data path in
// the pipeline's own terms (tables, columns, functions).
export function Method({ text, source }) {
  return (
    <div className="method">
      <p>
        <span className="method-label">How it’s computed</span> {text}
      </p>
      <p className="method-source">
        <code>{source}</code>
      </p>
    </div>
  );
}

// A question whose answer isn't available: still loading, the API is down,
// or the window has no data.
export function Pending({ id, question, reason }) {
  return <Question id={id} question={question} answer={PENDING_ANSWERS[reason]} />;
}
