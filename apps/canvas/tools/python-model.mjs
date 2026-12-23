/** Runs one declared Python model in a child process. The caller must hold the
 * user's approval: this executes their file with their permissions. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const WORKER = fileURLToPath(new URL("./model_worker.py", import.meta.url));

export async function openPythonModel({
  file,
  functionName,
  python = "python3",
  timeoutMs = 60_000,
}) {
  const sha256 = createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
  const child = spawn(python, [WORKER, file, functionName], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let printed = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    printed = (printed + chunk).slice(-2000);
  });
  let pending;
  let failure;
  const fail = (message) => {
    failure ??= Error(
      printed.trim() ? `${message} Output: ${printed.trim()}` : message,
    );
    pending?.reject(failure);
    pending = undefined;
  };
  child.on("error", (error) =>
    fail(`Could not start ${python}: ${error.message}.`),
  );
  // `close` follows the last output, so a reported error arrives first.
  child.on("close", (code) => fail(`The model process ended (exit ${code}).`));
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", (line) => {
    const waiting = pending;
    pending = undefined;
    try {
      waiting?.resolve(JSON.parse(line));
    } catch {
      waiting?.reject(Error("The model process sent an invalid reply."));
    }
  });
  const reply = () =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        fail(`The model did not answer within ${timeoutMs} ms.`);
      }, timeoutMs);
      const settle = (done) => (value) => {
        clearTimeout(timer);
        done(value);
      };
      pending = { resolve: settle(resolve), reject: settle(reject) };
    });

  let hello;
  try {
    hello = await reply();
    if (hello.error)
      throw Error(`The model could not be loaded. ${hello.error}`);
  } catch (error) {
    child.kill("SIGKILL");
    throw error;
  }
  let id = 0;
  return {
    source: { file, function: functionName, sha256, python: hello.python },
    tracks: hello.track,
    async evaluate(calls) {
      const answer = reply();
      child.stdin.write(`${JSON.stringify({ id: ++id, calls })}\n`);
      const { id: answered, results } = await answer;
      if (answered !== id) throw Error("The model process lost its place.");
      return results;
    },
    close() {
      failure ??= Error("The model is closed.");
      child.stdin.end();
      child.kill();
    },
  };
}
