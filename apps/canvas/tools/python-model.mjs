/** Runs one declared Python model in a child process. The caller must hold the
 * user's approval: this executes their file with their permissions. */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const WORKER = fileURLToPath(new URL("./model_worker.py", import.meta.url));
const INSPECTOR = fileURLToPath(new URL("./model_inspect.py", import.meta.url));

/** Declarations of the models in a Python file, by function name. Never runs it. */
export function describePythonFile(file, python = "python3") {
  return new Promise((resolve, reject) => {
    execFile(
      python,
      [INSPECTOR, file],
      { maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => {
        let reply;
        try {
          reply = JSON.parse(stdout);
        } catch {
          return reject(Error(`Could not read ${file}: ${error?.message}`));
        }
        if (reply.error) reject(Error(reply.error));
        else resolve(reply.models);
      },
    );
  });
}

/** Identity of a model's code: its file and the Python beside it, which it can
 * import. `_digest` in python_models.py must give the same value. */
export async function modelDigest(file, functionName) {
  const folder = dirname(file);
  const digest = createHash("sha256").update(
    `${basename(file)}\0${functionName}\0`,
  );
  const entries = await readdir(folder, { withFileTypes: true });
  for (const { name } of entries
    .filter((e) => e.name.endsWith(".py") && !e.isDirectory())
    .sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const data = await readFile(join(folder, name));
    digest.update(`${name}\0${data.length}\0`).update(data);
  }
  return digest.digest("hex");
}

const ARTIFACT_HANDLE = /^art:[0-9a-f]{16}$/;

/** Models that saved canvas blocks may use, from one folder the user named. */
export function pythonModelFolder(folder, options = {}) {
  const open = new Map();
  const artifacts = new Map();
  const putArtifact = (payload) => {
    const raw = JSON.stringify(payload);
    const handle =
      "art:" + createHash("sha256").update(raw).digest("hex").slice(0, 16);
    artifacts.set(handle, payload);
    return handle;
  };
  return {
    async model({ model, file, function: functionName }) {
      const root = await realpath(resolve(folder));
      const path = await realpath(resolve(root, dirname(model), file)).catch(
        () => {
          throw Error(`${file} for the block "${model}" is not in ${root}.`);
        },
      );
      if (!path.startsWith(root + sep) || !path.endsWith(".py"))
        throw Error(`${file} is outside ${root}.`);
      const key = `${path}\0${functionName}`;
      if (!open.has(key))
        open.set(key, {
          sha256: await modelDigest(path, functionName),
          running: undefined,
        });
      const entry = open.get(key);
      return {
        sha256: entry.sha256,
        async evaluate(calls) {
          entry.running ??= openPythonModel({
            ...options,
            file: path,
            functionName,
          });
          const resolvedCalls = calls.map((call) => {
            if (!call.dataInputs) return call;
            const dataInputs = {};
            for (const [port, value] of Object.entries(call.dataInputs)) {
              if (typeof value === "string" && ARTIFACT_HANDLE.test(value)) {
                if (!artifacts.has(value))
                  throw Error(
                    `Upstream data for "${port}" is not cached; rerun the upstream block.`,
                  );
                dataInputs[port] = artifacts.get(value);
              } else {
                dataInputs[port] = value;
              }
            }
            return { ...call, dataInputs };
          });
          const results = await (await entry.running).evaluate(resolvedCalls);
          return results.map((item) => {
            if (!item || !item.dataOutputs) return item;
            const handles = {};
            for (const [port, payload] of Object.entries(item.dataOutputs))
              handles[port] = putArtifact(payload);
            return { ...item, dataOutputs: handles };
          });
        },
      };
    },
    async close() {
      for (const { running } of open.values())
        (await running?.catch(() => undefined))?.close();
    },
  };
}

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
    if (line.startsWith('{"progress"')) return;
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
