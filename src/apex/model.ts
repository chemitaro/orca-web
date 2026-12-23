import type { AgentMark } from '../inbox/classify.ts';
import type { AgentKind, Connection, ModelDisplay, StateDocument } from '../state/model.ts';
import type { OrchestrationExtras } from './extras.ts';
import type { ApexVerdictMemo } from './memo.ts';
import type { BundleOwners } from './owners.ts';

export const APEXES_SCHEMA = 'orca-web.apexes/v1';

export type ApexStatus = 'needs_action' | 'working' | 'done';
export type ApexGroup = 'needs_action' | 'working' | 'done_recent' | 'done_older' | 'sleeping' | 'unknown';
/** 並びは判定の順（R-02）。文書の reasons もこの順。 */
export type ApexReason =
  | 'apex_blocked'
  | 'apex_waiting'
  | 'member_blocked'
  | 'member_waiting'
  | 'question'
  | 'decision'
  | 'question_working'
  | 'question_answered'
  | 'decision_resolved'
  | 'stalled'
  | 'apex_closed'
  | 'failed'
  | 'working'
  | 'monitoring'
  | 'members_working'
  | 'live_work'
  | 'member_grace'
  | 'grace'
  | 'done'
  | 'sleeping';
export type ApexTag = 'unverified';
export type ApexBadgeKind = 'merge_pending' | 'ci_failed' | 'failed_members' | 'remaining_tasks';

/** 完了の頂点の残りの札（R-05）。count は worktree・Dispatch・task の数。毎回データから出す。 */
export interface ApexBadge {
  kind: ApexBadgeKind;
  count: number;
}
export type UnlinkedReason = 'parent_missing' | 'worker_without_parent' | 'cycle';

export interface ApexProject {
  id: string;
  name: string;
}

export interface ApexMember {
  id: string;
  parentId: string;
  /** 頂点からの段数（1 から）。 */
  depth: number;
  mark: AgentMark;
  agentType: string | null;
  title: string | null;
  /** 会話の題名。title と違うときだけある。 */
  subtitle?: string;
  worktreeId: string;
  stateStartedAt: string | null;
  /** そのエージェントの表示用のモデル・推論レベル（iss-00114。Orca の値のまま）。 */
  model: ModelDisplay;
}

export type ApexTeamStatus = 'working' | 'waiting' | 'done' | 'failed' | 'live' | 'unknown';

/** チームの節（R-01）。エージェントと Dispatch が同じなら1節（agent）。並びは深さ優先、兄弟は createdAt の古い順。 */
export interface ApexTeamNode {
  /** `agent:<エージェントの id>` か `dispatch:<Dispatch の id>`。 */
  key: string;
  kind: 'agent' | 'dispatch';
  agentId: string | null;
  dispatchId: string | null;
  /** 親の節の鍵。頂点の直下は null。 */
  parentKey: string | null;
  /** 頂点からの段数（1 から）。 */
  depth: number;
  /** task の題名か、エージェントの題名（200 字まで）。 */
  title: string | null;
  /** 会話の題名。title と違うときだけある。 */
  subtitle?: string;
  status: ApexTeamStatus;
  createdAt: string | null;
  /** task の completedAt。エージェントだけの節は null。 */
  completedAt: string | null;
  /** エージェントの節だけ。 */
  stateStartedAt: string | null;
  /** agent の節はエージェントの、dispatch の節はその worker（起動の値）の表示用の値。どちらもなければ null（iss-00114）。 */
  model: ModelDisplay | null;
  /** Bot の名前（iss-00124 D-03）。帰属がなければ鍵ごと省く。判定・並び・折り畳み・件数には使わない。 */
  botName?: string;
}

/**
 * 頂点・結べないエージェントの Bot（iss-00124 D-03）。Bot の本拠の構造化 Chat は chat（名前と役割の全文）、
 * ほかの帰属は work（名前だけ）。帰属がなければ鍵ごと省く。
 */
export type ApexBot = { kind: 'chat'; name: string; specialty: string | null } | { kind: 'work'; name: string };

/** 許可待ち・入力待ちのメンバー（iss-00080 D-00）。理由 member_blocked・member_waiting と同じ条件で当たったもの。 */
export interface ApexWaitingMember {
  id: string;
  title: string | null;
  /** 会話の題名。title と違うときだけある。 */
  subtitle?: string;
  mark: AgentMark;
}

/** 束の Dispatch の未回答の ask（attention input）と未解決の gate（approval）。本文は持たない（iss-00080 D-00）。 */
export interface ApexQuestion {
  dispatchId: string;
  /** task の題名（200 字まで）。 */
  taskTitle: string | null;
  kind: 'ask' | 'gate';
  /** 作業者が作業を続けながら出した問い（`projection.stage.activity` が working）。対応が必要の材料にしない（iss-00091）。 */
  working: boolean;
  /**
   * やり取りと門の一覧で確かめた結果（iss-00098）。ask は最新の質問が返事済みなら真、gate は task に pending の門がなければ真。
   * null は確かめられない（読めない、やり取りにその Dispatch の質問がない）。
   */
  answered: boolean | null;
}

/**
 * 頂点自身の Orca の未読の判定（iss-00120 D-03）。known が真なら今の読みの値、偽なら同じ頂点の前の値（なければ両方 null）。
 * 判定・並び・通知の入力には使わない。
 */
export interface ApexBell {
  known: boolean;
  unread: boolean | null;
  sortAt: number | null;
}

export interface ApexItem {
  id: string;
  kind: AgentKind;
  agentType: string | null;
  /** 頂点の表示用のモデル・推論レベル（iss-00114。Orca の値のまま）。 */
  model: ModelDisplay;
  /** エージェントの題名、なければ worktree の名前。 */
  title: string | null;
  /** 会話の題名。title と違うときだけある。 */
  subtitle?: string;
  worktreeId: string;
  worktreeName: string | null;
  project: ApexProject | null;
  issue: string | null;
  mark: AgentMark;
  status: ApexStatus;
  group: ApexGroup;
  reasons: ApexReason[];
  tags: ApexTag[];
  /** 完了の頂点だけに付ける。並びは merge_pending、ci_failed、failed_members、remaining_tasks。 */
  badges: ApexBadge[];
  /** 頂点とメンバーの stateStartedAt の最大、なければ worktree の lastActivityAt。 */
  lastActivityAt: string | null;
  stateStartedAt: string | null;
  members: ApexMember[];
  /** 生きた辺のメンバーと束の Dispatch を、Dispatch の id で重ねずに数える。 */
  counts: { total: number; working: number; waiting: number; done: number };
  /** 生きた辺のメンバーと束の Dispatch の木（R-01）。 */
  team: ApexTeamNode[];
  /** 対応のカードの材料（iss-00080）。並びはメンバーの並び。 */
  waitingMembers: ApexWaitingMember[];
  /** 対応のカードの材料（iss-00080）。A3 の猶予や頂点の状態に関わらず、問いがあれば出す。並びは Dispatch の並び、ask が先。 */
  questions: ApexQuestion[];
  /** 頂点自身の Orca の未読の判定（iss-00120）。頂点にだけ付ける。 */
  bell: ApexBell;
  /** Bot の帰属（iss-00124）。なければ鍵ごと省く。 */
  bot?: ApexBot;
}

export interface UnlinkedAgentItem {
  id: string;
  kind: AgentKind;
  agentType: string | null;
  /** 表示用のモデル・推論レベル（iss-00114。Orca の値のまま）。 */
  model: ModelDisplay;
  title: string | null;
  /** 会話の題名。title と違うときだけある。 */
  subtitle?: string;
  worktreeId: string;
  project: ApexProject | null;
  issue: string | null;
  mark: AgentMark;
  reason: UnlinkedReason;
  /** Bot の帰属（iss-00124）。なければ鍵ごと省く。 */
  bot?: ApexBot;
}

/** どの頂点にも結べない束のうち、生きた Dispatch か問いがあるもの。 */
export interface UnlinkedBundleItem {
  /** 束の鍵（`<Run の id>#<世代>`）。 */
  id: string;
  kind: 'bundle';
  runId: string;
  /** Run の目的の1行（200 字まで）。 */
  objective: string | null;
  generation: number | null;
  /** 生きた Dispatch の数。 */
  live: number;
  /** 未回答の ask か未解決の gate のある Dispatch の数。 */
  questions: number;
}

export type UnlinkedItem = UnlinkedAgentItem | UnlinkedBundleItem;

export interface ApexListDocument {
  schema: typeof APEXES_SCHEMA;
  generatedAt: string;
  stale: boolean;
  connection: Connection;
  project: string | null;
  counts: Record<ApexStatus, number>;
  items: ApexItem[];
  unlinked: UnlinkedItem[];
}

export interface BuildApexListInput {
  state: StateDocument;
  now: number;
  project: string | null;
  /** 頂点の一覧だけが使う内部の値。なければ生きた辺だけで結ぶ。 */
  extras?: OrchestrationExtras;
  /** 束 → 頂点の対応表。app の生存の間に1つ。 */
  owners?: BundleOwners | null;
  /** 鮮度が偽の間に使う最後の A3〜A6 の判定。app の生存の間に1つ。 */
  memo?: ApexVerdictMemo | null;
}
