import type { AgentState } from './model.ts';

/** 主な名前のそばに小さく出す会話の題名。会話の題名がないか、主な名前と同じなら鍵ごと省く。 */
export function subtitleOf(name: string | null, agent: AgentState | undefined): { subtitle?: string } {
  const conversation = agent?.conversationTitle.value ?? null;
  return conversation === null || conversation === name ? {} : { subtitle: conversation };
}
