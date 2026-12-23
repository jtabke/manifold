import { withLiveModels } from "../liveModelClient";
import { studyContext } from "../studySpace";
import type { Page } from "../document";
import { useEffect, useState } from "react";
import type { JointResult } from "../jointTarget";
import type { JointJob, JointWork, JointReply } from "../jointTarget.worker";
import { project, rowSettingView } from "../worksheetProjection";
function jointWork(page: Page, request: JointJob): JointWork {
  const p = project(page);
  const work: JointWork = {
    request,
    links: page.links,
    ...studyContext(page, request.study?.plot),
    regions: page.regions.flatMap((region): JointWork["regions"] => {
      const setter = rowSettingView(region);
      if (setter)
        return [{ id: region.id, text: region.text, liveView: setter }];
      const {
        id,
        mathVersion,
        label,
        provisional,
        displayUnit,
        data,
        indexedCsv,
        external,
        liveView,
        source,
        indexedBinding,
      } = region;
      return data || indexedCsv || external || liveView
        ? []
        : [
            {
              id,
              text: p.texts[id],
              mathVersion,
              label,
              provisional,
              displayUnit,
              source,
              indexedBinding,
            },
          ];
    }),
  };
  return work;
}
function jointWorker() {
  return withLiveModels(
    new Worker(new URL("../jointTarget.worker.ts", import.meta.url), {
      type: "module",
    }),
  );
}

// The result and the trial that produced it are inseparable. Discard a
// superseded response even before cleanup terminates its worker.
export function useJointWork(
  page: Page,
  request?: JointJob,
  baseline?: JointResult,
) {
  const [answer, setAnswer] = useState<{
    page: Page;
    request: JointJob;
    baseline?: JointResult;
    reply: JointReply;
  }>();
  useEffect(() => {
    if (!request || (("groups" in request || "axis" in request) && !baseline))
      return;
    let worker: Worker | undefined;
    let active = true;
    const receive = (reply: JointReply) => {
      if (!active) return;
      if (reply.progress === undefined) worker?.terminate();
      setAnswer({ page, request, baseline, reply });
    };
    const timer = window.setTimeout(() => {
      try {
        const work = jointWork(page, request);
        work.baseline = baseline;
        worker = jointWorker();
        worker.onmessage = ({ data }) => receive(data);
        worker.onmessageerror = worker.onerror = () =>
          receive({
            error:
              "The search could not finish. Review the ranges and try again.",
          });
        worker.postMessage(work);
      } catch (e) {
        receive({ error: (e as Error).message });
      }
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
      worker?.terminate();
    };
  }, [page, request, baseline]);
  return answer?.page === page &&
    answer.request === request &&
    answer.baseline === baseline
    ? answer.reply
    : undefined;
}
