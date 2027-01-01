import { useId } from "react";

/**
 * Questions near the one just answered, under its footer: one press asks. See `next-questions` for
 * how they are chosen. The label is spoken too: the conversation is a live region, and without it a
 * screen reader hears questions that seem to be put to the reader.
 */

export interface AgentNextQuestionsProps {
  questions: readonly string[];
  onAsk: (question: string) => void;
}

export function AgentNextQuestions({ questions, onAsk }: AgentNextQuestionsProps) {
  const labelId = useId();
  return (
    <section aria-labelledby={labelId} className="mt-5">
      <h3 id={labelId} className="microlabel uppercase">
        Ask next
      </h3>
      <ul className="mt-2 grid gap-2 @2xl:grid-cols-3">
        {questions.map((question) => (
          <li key={question} className="flex min-w-0">
            <button
              type="button"
              onClick={() => onAsk(question)}
              className="group flex w-full cursor-pointer gap-2 rounded-md border border-edge-faint px-3 py-2.5 text-left text-[13px] leading-snug text-ink hover:border-edge-strong hover:text-ink-bright"
            >
              <span aria-hidden className="text-green/60 group-hover:text-green">
                &gt;
              </span>
              <span className="min-w-0 break-words">{question}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
