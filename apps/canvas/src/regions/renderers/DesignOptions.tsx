import type { designSpaceOptions } from "../designSpaceInputs";

type Option = ReturnType<typeof designSpaceOptions>["outputs"][number];
/** Keep the full worksheet available, with component interfaces ahead of
 * implementation details. A native select retains keyboard and search support. */
export function DesignOptions({ items }: { items: Option[] }) {
  const option = (item: Option) => (
    <option key={item.id} value={item.id}>
      {item.name}
      {item.unit ? " (" + item.unit + ")" : ""}
    </option>
  );
  if (!items.some((item) => item.model)) return items.map(option);
  const groups = new Map<
    string,
    { name: string; items: Option[]; internal: boolean }
  >();
  for (const item of items) {
    const { model } = item;
    const internal = model?.role === "internal";
    const key = model ? model.id + "." + model.role : "worksheet";
    let group = groups.get(key);
    if (!group) {
      const label =
        model?.role === "output" ? "Outputs" : internal ? "Inside" : "Inputs";
      group = {
        name: model ? model.name + " · " + label : "Worksheet",
        items: [],
        internal,
      };
      groups.set(key, group);
    }
    group.items.push(item);
  }
  return [...groups]
    .sort(([, a], [, b]) => Number(a.internal) - Number(b.internal))
    .map(([key, group]) => (
      <optgroup key={key} label={group.name}>
        {group.items.map(option)}
      </optgroup>
    ));
}
