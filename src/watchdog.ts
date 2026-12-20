import { writeSync } from 'node:fs';
import { isMainThread, Worker, workerData } from 'node:worker_threads';

// 共有するのは拍数と最後に通った処理の番号だけ。要求や Orca の値を記録しない。
const phases = ['startup', 'poll', 'snapshot', 'rpc', 'transcript', 'apex', 'runs', 'json'] as const;
let status: Int32Array | undefined;

export function noteActivity(phase: (typeof phases)[number]): void {
  if (status) Atomics.store(status, 1, phases.indexOf(phase));
}

export function startWatchdog(interval = 1000, limit = 30): void {
  const shared = new Int32Array(new SharedArrayBuffer(8));
  status = shared;
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { watchdog: true, shared, interval, limit },
    execArgv: [],
  });
  worker.unref();
  setInterval(() => Atomics.add(shared, 0, 1), interval).unref();
}

if (!isMainThread && workerData?.watchdog === true) {
  const { shared, interval, limit } = workerData as { shared: Int32Array; interval: number; limit: number };
  let previous = Atomics.load(shared, 0);
  let missed = 0;
  // スリープ中は監視側も止まる。経過時刻だけでは判定しない。
  setInterval(() => {
    const current = Atomics.load(shared, 0);
    missed = current === previous ? missed + 1 : 0;
    previous = current;
    if (missed < limit) return;
    const last = phases[Atomics.load(shared, 1)];
    try {
      // Worker の console は停止中のメイン経由になるので、launchd のログへ直接書く。
      writeSync(
        2,
        `orca-web: event-loop-stall at=${new Date().toISOString()} pid=${process.pid} missed=${missed} last=${last}\n`,
      );
    } finally {
      // SIGTERM の処理もメイン待ちになる。KeepAlive で起動し直す。
      process.kill(process.pid, 'SIGKILL');
    }
  }, interval);
}
