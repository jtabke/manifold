import type { Revision, View } from "@manifold/foundation";
import { useState, type ComponentProps } from "react";
import { worksheetComponent } from "../worksheetComponents";
import { WorksheetComponentDialog } from "./WorksheetComponentDialog";
import { IndependentModels } from "./IndependentModels";
import { ModelAnalyses } from "./ModelAnalyses";
import { ModelOptimizations } from "./ModelOptimizations";

/** Only loaded for a canvas with model representations. Reuse the layout's view selections. */
export default function ModelPanels({
  models,
  analyses,
  optimizations,
  responses,
  askAgent,
  finishInputs,
  componentCreated,
  ...ports
}: Omit<ComponentProps<typeof ModelAnalyses>, "views"> & {
  finishInputs: () => boolean;
  componentCreated: (id: string) => void;
  models: readonly View[];
  analyses: readonly View[];
  optimizations: readonly View[];
  responses: readonly Revision[];
  askAgent: ComponentProps<typeof IndependentModels>["askAgent"];
}) {
  const [component, setComponent] =
    useState<ReturnType<typeof worksheetComponent>>();
  return (
    <>
      <ModelOptimizations
        {...ports}
        views={optimizations}
        responses={responses}
      />
      <ModelAnalyses {...ports} views={analyses} />
      <IndependentModels
        session={ports.session}
        positions={ports.positions}
        move={ports.move}
        beforeAction={ports.beforeAction}
        editBuffers={ports.buffers}
        views={models}
        askAgent={askAgent}
        useInWorksheet={(instance) => {
          if (!finishInputs())
            throw Error("Finish editing inputs before placing a component.");
          setComponent(worksheetComponent(ports.session, instance));
        }}
      />
      {component && (
        <WorksheetComponentDialog
          source={component}
          session={ports.session}
          buffers={ports.buffers}
          close={() => setComponent(undefined)}
          created={componentCreated}
        />
      )}
    </>
  );
}
