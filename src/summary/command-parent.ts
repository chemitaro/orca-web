import type { OrchestrationExtras } from '../apex/extras.ts';
import type { AgentState, StateDocument } from '../state/model.ts';
import type { AgentParent } from './model.ts';

const REQUIRED_SOURCES = ['runs', 'tasks', 'workers', 'tabs', 'worktreePs'] as const;

/** 子の parentPaneKey と paneKey が完全に一致する、自分でないエージェントがちょうど1つのときだけ結ぶ。 */
function orcaParentResolver(agents: readonly AgentState[]): (agent: AgentState) => AgentParent | null {
  const byPane = new Map<string, AgentState[]>();
  for (const agent of agents) {
    if (agent.paneKey === null) continue;
    const list = byPane.get(agent.paneKey);
    if (list) list.push(agent);
    else byPane.set(agent.paneKey, [agent]);
  }
  return (agent) => {
    const key = agent.parentPaneKey.value;
    if (key === null) return null;
    const matches = byPane.get(key) ?? [];
    const only = matches.length === 1 ? matches[0] : undefined;
    return only && only !== agent ? { id: only.id, worktreeId: only.worktreeId } : { id: null, worktreeId: null };
  };
}

export function commandParentResolver(
  state: StateDocument,
  extras: OrchestrationExtras | null,
): (agent: AgentState) => AgentParent | null {
  const orcaParent = orcaParentResolver(state.agents);
  if (!extras || state.connection.state !== 'connected' || REQUIRED_SOURCES.some((name) => state.sources[name].stale))
    return orcaParent;

  const agents = new Map(state.agents.map((agent) => [agent.id, agent]));
  const tasks = new Map(state.tasks.map((task) => [task.id, task]));
  const rootGenerations = (agent: AgentState) => {
    const runId = agent.worker?.runId;
    const taskId = agent.worker?.taskId;
    if (!runId || !taskId || tasks.get(taskId)?.parentId.value !== null) return null;
    const run = extras.runs.get(runId)?.generation;
    const task = extras.tasks.get(taskId)?.generation;
    if (typeof run !== 'number' || !Number.isInteger(run) || typeof task !== 'number' || !Number.isInteger(task))
      return null;
    return { runId, run, task };
  };

  const candidates = new Map<string, Set<string>>();
  for (const agent of state.agents) {
    const generations = rootGenerations(agent);
    if (!generations || generations.task !== generations.run) continue;
    const parentId = orcaParent(agent)?.id;
    if (parentId == null) continue;
    const parents = candidates.get(generations.runId);
    if (parents) parents.add(parentId);
    else candidates.set(generations.runId, new Set([parentId]));
  }

  const coordinators = new Map<string, AgentState>();
  for (const [runId, parents] of candidates) {
    if (parents.size !== 1) continue;
    for (const id of parents) {
      const coordinator = agents.get(id);
      if (coordinator) coordinators.set(runId, coordinator);
    }
  }

  return (agent) => {
    const base = orcaParent(agent);
    if (base === null) return base;
    const generations = rootGenerations(agent);
    if (!generations || generations.task >= generations.run) return base;
    const coordinator = coordinators.get(generations.runId);
    if (!coordinator || coordinator.id === agent.id) return base;
    return { id: coordinator.id, worktreeId: coordinator.worktreeId };
  };
}
