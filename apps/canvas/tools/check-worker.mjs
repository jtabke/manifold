/** Persistent worker process for pure local canvas checks.
 * Reuses Node + mathjs + document.ts module graph across checks while isolating
 * per-check stdout/stderr logs and preserving process-group timeout reaping.
 */
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { format } from "node:util";

let buffer = "";
const origStdout = process.stdout.write.bind(process.stdout);
const origStderr = process.stderr.write.bind(process.stderr);
const capture = (chunk, encoding, cb) => {
  buffer +=
    typeof chunk === "string"
      ? chunk
      : chunk.toString(typeof encoding === "string" ? encoding : "utf8");
  if (typeof encoding === "function") encoding();
  else if (typeof cb === "function") cb();
  return true;
};

process.on("message", async (msg) => {
  if (!msg || msg.type !== "run") return;
  const started = performance.now();
  buffer = "";
  process.stdout.write = capture;
  process.stderr.write = capture;
  let code = 0;
  let hasUnhandled = false;
  let unhandled;
  const onReject = (reason) => {
    if (!hasUnhandled) {
      hasUnhandled = true;
      unhandled = reason;
    }
  };
  process.on("unhandledRejection", onReject);
  try {
    await import(`${pathToFileURL(msg.file).href}?run=${msg.seq}`);
    if (hasUnhandled) throw unhandled;
  } catch (error) {
    code = 1;
    buffer += `\n${format(error)}\n`;
  } finally {
    process.off("unhandledRejection", onReject);
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
  }
  try {
    await writeFile(msg.log, buffer);
  } catch (error) {
    origStderr(`Failed to write check log ${msg.log}: ${format(error)}\n`);
    code = 1;
  }
  process.send?.({
    type: "done",
    id: msg.id,
    code,
    ms: Math.round(performance.now() - started),
  });
});
