"use client";

import { useSyncExternalStore } from "react";
import {
  agentModel,
  DEFAULT_AGENT_EFFORT,
  DEFAULT_AGENT_MODEL,
  effortAfterSwitch,
  type AgentEffort,
  type AgentModelId,
} from "@/domain";

/** The model and effort the next question is asked with. */
export interface AgentChoice {
  model: AgentModelId;
  effort: AgentEffort;
}

export const DEFAULT_AGENT_CHOICE: AgentChoice = {
  model: DEFAULT_AGENT_MODEL,
  effort: DEFAULT_AGENT_EFFORT,
};

/**
 * One choice for every place Zeno answers: the console, the bubble and the learning page's drawer.
 *
 * Module state rather than storage, like the bubble's handoff: it survives moving between pages and
 * is gone on a reload, so "the only thing this site stores in your browser is the theme" stays true.
 */
let choice = DEFAULT_AGENT_CHOICE;
const listeners = new Set<() => void>();

function set(next: AgentChoice): void {
  choice = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Keeps the effort where the new model has it, so switching back and forth loses nothing it need not. */
export function chooseAgentModel(model: AgentModelId): void {
  set({ model, effort: effortAfterSwitch(agentModel(model), choice.effort) });
}

export function chooseAgentEffort(effort: AgentEffort): void {
  set({ ...choice, effort });
}

export function useAgentChoice(): AgentChoice {
  return useSyncExternalStore(
    subscribe,
    () => choice,
    () => DEFAULT_AGENT_CHOICE,
  );
}
