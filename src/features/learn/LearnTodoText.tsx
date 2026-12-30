import type { LearnTodo } from "@/content/learn-steps";

export interface LearnTodoTextProps {
  todo: LearnTodo;
}

/** One instruction of a step, with the link inside it when it has one. */
export function LearnTodoText({ todo }: LearnTodoTextProps) {
  if (typeof todo === "string") return <>{todo}</>;
  return (
    <>
      {todo.before}
      <a
        href={todo.link.href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-green underline-offset-2 hover:underline"
      >
        {todo.link.label} ↗
      </a>
      {todo.after}
    </>
  );
}
