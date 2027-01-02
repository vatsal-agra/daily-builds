// Runs one exported engine function on many inputs, across the machine's cores. Node only.
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

export async function pool(module, fn, argLists, onDone = () => {}) {
  const out = new Array(argLists.length); let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(argLists.length, Math.max(1, Math.min(availableParallelism(), 8))) }, () => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url)), give = () => { if (next < argLists.length) { const i = next++; w.postMessage({ i, module, fn, args: argLists[i] }); } else { w.terminate(); resolve(); } };
    w.on('message', ({ i, value, error }) => { if (error) { w.terminate(); reject(new Error(error)); return; } out[i] = value; onDone(++done, argLists.length); give(); });
    w.on('error', reject); give();
  })));
  return out;
}
if (!isMainThread && parentPort) parentPort.on('message', async ({ i, module, fn, args }) => {
  try { parentPort.postMessage({ i, value: (await import(new URL(module, import.meta.url)))[fn](...args) }); } catch (e) { parentPort.postMessage({ i, error: e.message }); }
});
