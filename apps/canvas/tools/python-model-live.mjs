/** Approved Python models for one command, as live functions of the worksheet. The
 * caller must hold the user's approval: this runs their files. */
import {
  MessageChannel,
  Worker,
  receiveMessageOnPort,
} from "node:worker_threads";

export function openLiveModels(folder, options = {}) {
  // Each request has its own limit; this only covers a thread that is gone.
  const limit = (options.timeoutMs ?? 60_000) + 10_000;
  const terminating = new Set();
  let closed = false;
  const start = () => {
    const signal = new SharedArrayBuffer(4);
    const flag = new Int32Array(signal);
    const { port1, port2 } = new MessageChannel();
    const thread = new Worker(
      new URL("./python-model-thread.mjs", import.meta.url),
      {
        workerData: { port: port2, signal, folder, options },
        transferList: [port2],
      },
    );
    let exited = false;
    thread.once("exit", () => {
      exited = true;
    });
    return { flag, port1, thread, hasExited: () => exited };
  };
  let current = start();
  const discard = (worker) => {
    worker.port1.close();
    const done = worker.thread
      .terminate()
      .finally(() => terminating.delete(done));
    terminating.add(done);
  };
  const ask = (message) => {
    if (closed) return { error: "The model process is closed." };
    current ??= start();
    const worker = current;
    Atomics.store(worker.flag, 0, 0);
    worker.port1.postMessage(message);
    if (Atomics.wait(worker.flag, 0, 0, limit) === "timed-out") {
      // Retire the timed-out worker and channel so a late reply cannot desynchronize later calls.
      current = null;
      discard(worker);
      return { error: "The model process did not answer." };
    }
    return (
      receiveMessageOnPort(worker.port1)?.message ?? {
        error: "The model process did not answer.",
      }
    );
  };
  const known = new Map();
  return {
    host(node) {
      const key = JSON.stringify([node.model, node.file, node.function]);
      if (!known.has(key)) {
        const { model, file, function: name } = node;
        const target = { model, file, function: name };
        const found = ask({ node: target });
        known.set(key, {
          version: found.sha256 ?? "unavailable",
          run(calls) {
            // The reason reaches every check that needed this model.
            if (found.error) return calls.map(() => ({ error: found.error }));
            const reply = ask({
              node: target,
              calls: calls.map((c) => ({
                inputs: c.inputs,
                factors: {},
                ...(c.dataInputs ? { dataInputs: c.dataInputs } : {}),
                ...(c.dataOutputs ? { dataOutputs: c.dataOutputs } : {}),
              })),
            });
            return reply.results ?? calls.map(() => ({ error: reply.error }));
          },
        });
      }
      return known.get(key);
    },
    async close() {
      closed = true;
      if (current) {
        const worker = current;
        current = null;
        worker.port1.close();
        if (!worker.hasExited()) {
          const exited = new Promise((resolve) =>
            worker.thread.once("exit", resolve),
          );
          worker.thread.postMessage("close");
          await exited;
        }
      }
      await Promise.all([...terminating]);
    },
  };
}
