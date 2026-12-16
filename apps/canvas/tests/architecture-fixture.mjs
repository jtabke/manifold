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

export function placePowerSystem(w) {
  const { original, backup } = placeDrivePair(w);
  const { power } = original.outputs;
  function attach(prefix, expression) {
    const instance = w.transaction(w.read().id, (e) =>
      e.createReusableModel(
        prefix,
        {
          rows: [
            { id: "load", text: "load = 10 W" },
            { id: "output", mathVersion: 3, text: "result = " + expression },
          ],
          inputs: ["load"],
          outputs: ["output"],
        },
        { x: 100, y: 700 },
      ),
    );
    const revision = w
      .worksheetComponents()
      .items.find((m) => m.instance === instance).revision;
    return w.transaction(w.read().id, (e) =>
      e.insertWorksheetComponent({
        instance,
        revision,
        prefix,
        bindings: { load: power },
      }),
    );
  }
  const battery = attach("battery", "load * (10 s)");
  const controller = attach("controller", "load * 0.9");
  return { original, backup, battery, controller };
}
