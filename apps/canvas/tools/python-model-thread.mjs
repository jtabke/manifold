/** Helper thread that lets the synchronous equation engine wait for Python. */
import { parentPort, workerData } from "node:worker_threads";
import { pythonModelFolder } from "./python-model.mjs";

const { port, signal, folder, options } = workerData;
const flag = new Int32Array(signal);
const models = pythonModelFolder(folder, options);

port.on("message", async ({ node, calls }) => {
  let reply;
  try {
    const model = await models.model(node);
    reply = {
      sha256: model.sha256,
      ...(calls ? { results: await model.evaluate(calls) } : {}),
    };
  } catch (error) {
    reply = { error: error.message };
  }
  port.postMessage(reply);
  Atomics.store(flag, 0, 1);
  Atomics.notify(flag, 0);
});
parentPort.on("message", async () => {
  await models.close();
  port.close();
  parentPort.close();
});
