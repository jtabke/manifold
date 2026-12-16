// Place matching single and paired drive components using public commands.
export function placeDrivePair(workspace) {
  const ids = workspace.transaction(workspace.read().id, (editor) =>
    [1, 2].map((n) =>
      editor.createReusableModel(
        "Load " + n,
        {
          rows: [
            { id: "force", text: "load = 5 N" },
            { id: "speed", text: "speed = 2 m/s" },
            { id: "power", text: "power = " + n + " * load * speed" },
          ],
          inputs: ["force", "speed"],
          outputs: ["power"],
        },
        { x: n * 530, y: 30 },
      ),
    ),
  );
  const { items } = workspace.worksheetComponents();
  const [original, backup] = workspace.transaction(
    workspace.read().id,
    (editor) =>
      ids.map((instance, i) =>
        editor.insertWorksheetComponent({
          instance,
          revision: items.find((m) => m.instance === instance).revision,
          prefix: i ? "spare" : "main",
        }),
      ),
  );
  return { original, backup };
}
