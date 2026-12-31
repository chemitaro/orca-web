import { agentMark, agentWorkingMode } from '../inbox/classify.ts';
import type { StateDocument } from '../state/model.ts';
import type { ApexListDocument } from './model.ts';

// src と dist のどちらでも同じ画面の純粋な関数を使う。未読順と、稼働中の節の選び方を二重に定義しない。
// 画面の上限（ほか n）は使わず、稼働中の節を全部返す。more は前の版の読み手のために残し、常に 0。
interface ViewRow {
  key: string;
  live?: { rows: { key: string; dim: boolean; marks: { urgent: boolean }[] }[] } | null;
}
interface CommandView {
  buildApexesView(
    doc: ApexListDocument,
    options: { now: number; teamLimit: number },
  ): { sections: { rows: ViewRow[] }[] };
}

export async function monitorSnapshot(doc: ApexListDocument, state: StateDocument, now: number) {
  const at = state.sources.worktreePs.lastSuccessAt;
  const schema = 'orca-web.monitor/v1';
  if (doc.stale || !at || state.sources.worktreePs.truncated) return { schema, at, stale: true, items: [] };
  const view: CommandView = await import(new URL('../../web/apexes-view.js', import.meta.url).href);
  const agents = new Map(state.agents.map((a) => [a.id, a]));
  const items = new Map(doc.items.map((a) => [a.id, a]));
  const ordered = view
    .buildApexesView(doc, { now, teamLimit: Number.POSITIVE_INFINITY })
    .sections.flatMap((section) => section.rows);
  function mark(id: string | null, fallback: string) {
    const a = id ? agents.get(id) : null;
    return a ? (agentWorkingMode(a) ?? agentMark(a)) : fallback;
  }
  return {
    schema,
    at,
    stale: false,
    items: ordered.flatMap((row) => {
      const item = items.get(row.key);
      if (!item || item.status === 'done') return [];
      const nodes = new Map(item.team.map((n) => [n.key, n]));
      const team = (row.live?.rows ?? []).map(({ key, dim, marks }) => {
        const n = nodes.get(key);
        if (!n) throw new Error('missing team node');
        return {
          id: n.agentId,
          key: n.key,
          bot: n.botName ?? null,
          vendor: n.agentId ? agents.get(n.agentId)?.agentType.value : null,
          status: mark(n.agentId, n.status),
          name: n.title,
          ...(n.subtitle === undefined ? {} : { subtitle: n.subtitle }),
          depth: n.depth,
          dim,
          // 対応が必要の印（質問・判断・許可待ち・入力待ち）のある節。読み手が畳んでも隠さないため。
          urgent: marks.some((m) => m.urgent),
          model: n.model?.model ?? null,
          effort: n.model?.effort ?? null,
          since: n.agentId ? n.stateStartedAt : n.createdAt,
        };
      });
      return [
        {
          id: item.id,
          group: item.group,
          status: mark(item.id, item.mark),
          vendor: item.agentType,
          name: item.title,
          ...(item.subtitle === undefined ? {} : { subtitle: item.subtitle }),
          project: item.project?.name ?? null,
          working: item.counts.working,
          total: item.counts.total,
          model: item.model.model,
          effort: item.model.effort,
          issue: item.issue,
          bot: item.bot?.name ?? null,
          memberIds: item.members.map((m) => m.id),
          since: item.stateStartedAt,
          team,
          more: 0,
        },
      ];
    }),
  };
}
