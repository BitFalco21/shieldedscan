"use client";

import {
  agentModel,
  OFFERED_AGENT_MODELS,
  type AgentEffort,
  type AgentModel,
  type AgentModelId,
} from "@/domain";
import { chooseAgentEffort, chooseAgentModel, useAgentChoice } from "./agent-choice";
import { ModelLogo } from "./ModelLogo";
import { PickerMenu } from "./PickerMenu";

/** Speeds as measured on the question set in `server/agent/evals`, 2026-12-30. */
const MODEL_LINES: Record<AgentModelId, string> = {
  deepseek: "the default, and the fastest",
  glm: "thinks before every answer",
  kimi: "thinks before every answer, the slowest",
};

const EFFORT_LINES: Record<AgentEffort, string> = {
  auto: "Zeno picks for each question",
  low: "the quickest",
  high: "thinks before answering",
  xhigh: "thinks longer",
  max: "thinks the longest, the slowest",
};

export interface AgentPickersProps {
  /** Only more than one is a menu; one is a name. */
  models?: readonly AgentModel[];
}

/**
 * Which model answers the next question and how hard it thinks. A change made while an answer is
 * arriving applies to the question after it.
 */
export function AgentPickers({ models = OFFERED_AGENT_MODELS }: AgentPickersProps) {
  const choice = useAgentChoice();
  const model = agentModel(choice.model);
  const named = (
    <>
      <ModelLogo model={model.id} />
      <span className="@md:hidden">{model.shortName} TEE</span>
      <span className="hidden @md:inline">{model.name} TEE</span>
    </>
  );
  return (
    <>
      {models.length > 1 ? (
        <PickerMenu
          title="Model"
          trigger={named}
          options={models.map((m) => ({
            value: m.id,
            name: `${m.name} TEE`,
            line: MODEL_LINES[m.id],
            mark: <ModelLogo model={m.id} className="h-5 w-5" />,
          }))}
          value={model.id}
          onPick={chooseAgentModel}
        />
      ) : (
        <span className="inline-flex min-h-8 items-center gap-1.5 pr-1 text-xs whitespace-nowrap text-ink">
          {named}
        </span>
      )}
      <PickerMenu
        title="Effort"
        trigger={choice.effort}
        options={model.efforts.map((e) => ({ value: e, name: e, line: EFFORT_LINES[e] }))}
        value={choice.effort}
        onPick={chooseAgentEffort}
      />
    </>
  );
}
