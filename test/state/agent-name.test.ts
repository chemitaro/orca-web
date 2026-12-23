// 名前と会話の題名（subtitle）を、題名を持つどの文書にも同じ規則で出す。合成の値だけを使う。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApexList } from '../../src/apex/build.ts';
import { monitorSnapshot } from '../../src/apex/monitor.ts';
import { buildTeam } from '../../src/apex/team.ts';
import { buildRunTree } from '../../src/runs/tree.ts';
import { subtitleOf } from '../../src/state/agent-name.ts';
import { buildWorktreeSummary } from '../../src/summary/build.ts';
import { buildMarks, nameText } from '../../web/embed/agent-marks-view.js';
import { agent, fact, input, NOW, repo, task, worker, worktree } from '../inbox/fixture.ts';
import { run } from '../runs/fixture.ts';

const named = (id: string, title: string | null, conversation: string | null, patch = {}) =>
  agent(id, { title: fact(title), conversationTitle: fact(conversation), ...patch });

test('subtitleOf は違うときだけ会話の題名を出し、なければ鍵ごと省く', () => {
  assert.deepEqual(subtitleOf('Alpha', named('a', 'Alpha', 'Home')), { subtitle: 'Home' });
  assert.deepEqual(subtitleOf('Home', named('a', 'Home', 'Home')), {});
  assert.deepEqual(subtitleOf('Alpha', named('a', 'Alpha', null)), {});
  assert.deepEqual(subtitleOf('Alpha', undefined), {});
});

test('要約・頂点・監視用の文書が name・title と subtitle を持ち、名前のない要約は鍵を省く', async () => {
  const state = input({
    worktrees: [worktree()],
    repos: [repo()],
    agents: [named('a', 'Alpha', 'Home'), named('b', 'Alpha', '別の会話'), named('c', null, null)],
  }).state;
  const agents = buildWorktreeSummary(state).worktrees[0]?.agents ?? [];
  assert.deepEqual(
    agents.map((a) => [a.name, a.subtitle, 'name' in a, 'subtitle' in a]),
    [
      ['Alpha', 'Home', true, true],
      ['Alpha', '別の会話', true, true],
      [undefined, undefined, false, false],
    ],
  );
  const doc = buildApexList({ state, now: NOW, project: null });
  const row = doc.items.find((i) => i.id === 'a');
  assert.deepEqual([row?.title, row?.subtitle], ['Alpha', 'Home']);
  const snapshot = await monitorSnapshot(doc, state, NOW);
  const item = snapshot.items.find((i) => i.id === 'b');
  assert.deepEqual([item?.name, item?.subtitle], ['Alpha', '別の会話']);
});

test('チームと Run の木は Task の題名を主にし、ps から消えた閉じた担当も題名を保つ', () => {
  const t = task({ title: fact('仮の作業') });
  const w = worker();
  const live = named('m', 'Alpha', 'Home', { worker: { dispatchId: w.dispatchId, taskId: t.id, runId: 'run-a' } });
  const team = (members: { agent: typeof live; parentId: string; depth: number }[]) =>
    buildTeam({
      apexId: 'top',
      members,
      promoted: new Set(),
      dispatches: [w],
      workers: [w],
      tasks: new Map([[t.id, t]]),
    }).map((n) => [n.kind, n.title, n.subtitle]);
  assert.deepEqual(team([{ agent: live, parentId: 'top', depth: 1 }]), [['agent', '仮の作業', 'Home']]);
  assert.deepEqual(team([]), [['dispatch', '仮の作業', undefined]]);

  const base = input({ worktrees: [worktree()], runs: [run()], tasks: [t], workers: [w], agents: [live] }).state;
  const child = buildRunTree(base, 'run-a')?.root.children[0];
  assert.deepEqual([child?.title, child?.subtitle], ['仮の作業', 'Home']);
});

test('印は名前を label に混ぜず、name に会話の題名を添えて持つ。名前のない古い要約でも動く', () => {
  assert.equal(nameText('Alpha', 'Home'), 'Alpha（Home）');
  assert.equal(nameText('Alpha', 'Alpha'), 'Alpha');
  assert.equal(nameText(null, 'Home'), null);
  const marks = (a: object) => buildMarks({ agents: [{ id: 'a', mark: 'done', agentType: 'codex', ...a }] }).marks[0];
  assert.deepEqual(
    [marks({ name: 'Alpha', subtitle: 'Home' })?.name, marks({ name: 'Alpha' })?.label],
    ['Alpha（Home）', 'Codex、完了'],
  );
  assert.equal(marks({})?.name, null);
});
