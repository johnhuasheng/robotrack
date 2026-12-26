import { evaluate, type EvalJob } from '../core';
self.onmessage = (e: MessageEvent<EvalJob>) => {
  try { (self as unknown as Worker).postMessage(evaluate(e.data)); } catch (x) { (self as unknown as Worker).postMessage({ id: e.data.id, cost: Infinity, cases: [], error: (x as Error).message }); }
};
