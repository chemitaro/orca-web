import type { RpcOutcome, RpcTransport } from './rpc.ts';

export class ActivityReadRpc {
  readonly #transport: RpcTransport;
  constructor(transport: RpcTransport) {
    this.#transport = transport;
  }
  async call(method: string, params: unknown, ...extra: never[]): Promise<RpcOutcome> {
    if (
      extra.length !== 0 ||
      method !== 'agentActivity.setRead' ||
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params) ||
      Reflect.ownKeys(params).length !== 3 ||
      !['paneKeys', 'read', 'upToTimestamp'].every((k) => Object.hasOwn(params, k))
    )
      throw new Error('invalid activity read');
    const { paneKeys, read, upToTimestamp } = params as Record<string, unknown>;
    const pane = Array.isArray(paneKeys) ? paneKeys[0] : null;
    if (
      !Array.isArray(paneKeys) ||
      paneKeys.length !== 1 ||
      Reflect.ownKeys(paneKeys).length !== 2 ||
      typeof pane !== 'string' ||
      !pane.trim() ||
      read !== true ||
      typeof upToTimestamp !== 'number' ||
      !Number.isSafeInteger(upToTimestamp) ||
      upToTimestamp < 0
    )
      throw new Error('invalid activity read');
    return this.#transport.call(method, { paneKeys: [pane], read: true, upToTimestamp }, { timeoutMs: 15000 });
  }
}
