import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyExtras } from '../../src/apex/extras.ts';
import type { AgentState, TaskState } from '../../src/state/model.ts';
import { commandParentResolver } from '../../src/summary/command-parent.ts';
import { agent, fact, input, task, worker } from '../inbox/fixture.ts';

const oldCoordinator = agent('old-coordinator');
const currentCoordinator = agent('current-coordinator', { worktreeId: 'wt-current' });
const oldParent = { id: 'old-coordinator', worktreeId: 'wt-a' };
const currentParent = { id: 'current-coordinator', worktreeId: 'wt-current' };

function dispatch(id: string, parentPane = 'old-coordinator', patch: Partial<AgentState> = {}) {
  return agent(id, {
    parentPaneKey: fact(parentPane),
    worker: worker({ taskId: id, dispatchId: `dispatch-${id}` }),
    ...patch,
  });
}

function scenario(
  children: readonly { child: AgentState; generation: number | null; taskPatch?: Partial<TaskState> }[],
  coordinators = [oldCoordinator, currentCoordinator],
) {
  const extras = emptyExtras();
  extras.runs.set('run-a', { generation: 3 });
  const tasks = children.map(({ child, generation, taskPatch }) => {
    extras.tasks.set(child.id, { generation, paneKey: null });
    return task({ id: child.id, ...taskPatch });
  });
  return { state: input({ agents: [...coordinators, ...children.map(({ child }) => child)], tasks }).state, extras };
}

test('T-01：前の両世代の root の子を、完了した子も含めて今の統括に結ぶ', () => {
  const first = dispatch('first');
  const second = dispatch('second', 'old-coordinator', {
    state: fact('done'),
    worker: worker({ taskId: 'second', dispatchStatus: fact('completed') }),
  });
  const current = dispatch('current', 'current-coordinator');
  const { state, extras } = scenario([
    { child: first, generation: 1 },
    { child: second, generation: 2 },
    { child: current, generation: 3 },
  ]);
  const parentOf = commandParentResolver(state, extras);
  assert.deepEqual(parentOf(first), currentParent);
  assert.deepEqual(parentOf(second), currentParent);
});

test('T-02：入れ子、今の世代、親や worker・task・Run を特定できない子は Orca の値に従う', () => {
  const current = dispatch('current', 'current-coordinator');
  const nested = dispatch('nested', 'current');
  const withoutParent = dispatch('without-parent', 'old-coordinator', { parentPaneKey: fact(null) });
  const withoutWorker = dispatch('without-worker', 'old-coordinator', { worker: null });
  const withoutRun = dispatch('without-run', 'old-coordinator', { worker: worker({ runId: null }) });
  const withoutTask = dispatch('without-task', 'old-coordinator', { worker: worker({ taskId: null }) });
  const unknownRun = dispatch('unknown-run', 'old-coordinator', {
    worker: worker({ runId: 'run-unknown', taskId: 'unknown-run' }),
  });
  const unknownTask = dispatch('unknown-task');
  const { state, extras } = scenario([
    { child: current, generation: 3 },
    { child: nested, generation: 1, taskPatch: { parentId: fact('current') } },
    ...[withoutParent, withoutWorker, withoutRun, withoutTask, unknownRun, unknownTask].map((child) => ({
      child,
      generation: 1,
    })),
  ]);
  state.tasks = state.tasks.filter(({ id }) => id !== 'unknown-task');
  const parentOf = commandParentResolver(state, extras);
  assert.deepEqual(parentOf(current), currentParent);
  assert.deepEqual(parentOf(nested), { id: 'current', worktreeId: 'wt-a' });
  assert.equal(parentOf(withoutParent), null);
  for (const child of [withoutWorker, withoutRun, withoutTask, unknownRun, unknownTask])
    assert.deepEqual(parentOf(child), oldParent, child.id);
});

test('T-03：今の世代の root の子の親が同じ統括を指せば、その統括に上位の親がいても選ぶ', () => {
  const older = dispatch('older');
  const currentA = dispatch('current-a', 'current-coordinator');
  const currentB = dispatch('current-b', 'current-coordinator');
  const higher = agent('higher');
  const coordinator = { ...currentCoordinator, parentPaneKey: fact('higher') };
  const { state, extras } = scenario(
    [
      { child: older, generation: 2 },
      { child: currentA, generation: 3 },
      { child: currentB, generation: 3 },
    ],
    [oldCoordinator, coordinator, higher],
  );
  assert.deepEqual(commandParentResolver(state, extras)(older), currentParent);
});

test('T-03：今の世代の候補がゼロ、複数、または古い世代の子自身なら付け替えない', () => {
  const older = dispatch('older');
  const current = dispatch('current', 'current-coordinator');
  const cases = [
    [],
    [{ child: dispatch('missing-parent', 'missing'), generation: 3 }],
    [{ child: dispatch('ambiguous-parent', 'same-pane'), generation: 3 }],
    [
      { child: current, generation: 3 },
      { child: dispatch('conflict', 'other'), generation: 3 },
    ],
    [{ child: dispatch('self-parent', 'self-parent'), generation: 3 }],
    [{ child: dispatch('coordinator-is-older', 'older'), generation: 3 }],
  ];
  for (const children of cases) {
    const { state, extras } = scenario(
      [{ child: older, generation: 2 }, ...children],
      [
        oldCoordinator,
        currentCoordinator,
        agent('other'),
        agent('duplicate-a', { paneKey: 'same-pane' }),
        agent('duplicate-b', { paneKey: 'same-pane' }),
      ],
    );
    assert.deepEqual(
      commandParentResolver(state, extras)(older),
      oldParent,
      children[0]?.child.id ?? 'no current child',
    );
  }
});

test('T-04：内部の値がない、接続できない、必要な取得元が古い、世代が整数でない場合は付け替えない', () => {
  const older = dispatch('older');
  const current = dispatch('current', 'current-coordinator');
  const { state, extras } = scenario([
    { child: older, generation: 2 },
    { child: current, generation: 3 },
  ]);
  assert.deepEqual(commandParentResolver(state, null)(older), oldParent);
  const offline = { ...state, connection: { ...state.connection, state: 'unreachable' as const } };
  assert.deepEqual(commandParentResolver(offline, extras)(older), oldParent);
  for (const source of ['runs', 'tasks', 'workers', 'tabs', 'worktreePs'] as const) {
    const stale = { ...state, sources: { ...state.sources, [source]: { ...state.sources[source], stale: true } } };
    assert.deepEqual(commandParentResolver(stale, extras)(older), oldParent, source);
  }
  for (const generation of [null, 2.5]) {
    extras.runs.set('run-a', { generation });
    assert.deepEqual(commandParentResolver(state, extras)(older), oldParent);
    extras.runs.set('run-a', { generation: 3 });
    extras.tasks.set('older', { paneKey: null, generation });
    assert.deepEqual(commandParentResolver(state, extras)(older), oldParent);
  }
});
