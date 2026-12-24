/** Approved Python models for one command, as live functions of the worksheet. The
 * caller must hold the user's approval: this runs their files. */
import {
  MessageChannel,
  Worker,
  receiveMessageOnPort,
} from "node:worker_threads";

export function openLiveModels(folder, options = {}) {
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
  // Each request has its own limit; this only covers a thread that is gone.
  const limit = (options.timeoutMs ?? 60_000) + 10_000;
  const ask = (message) => {
    Atomics.store(flag, 0, 0);
    port1.postMessage(message);
    if (Atomics.wait(flag, 0, 0, limit) === "timed-out")
      return { error: "The model process did not answer." };
    return receiveMessageOnPort(port1).message;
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
      port1.close();
      thread.postMessage("close");
      await new Promise((resolve) => thread.once("exit", resolve));
    },
  };
}
