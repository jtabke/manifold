# Interactive components

Choose **Investigate** on a live worksheet plot, then **Components**.
The first meter follows the primary equation. Its slider varies the plot
input. An input from a linked source can be read without being editable.

1. Choose a **Value** and **Style**, then **Add instrument**. A dial,
   meter or readout can refer to any worksheet quantity or equation.
2. Choose another editable input under **Control** and use **Add slider**.
   Drag or use the arrow keys. The readings update at the preview values.
   **Reset inputs** returns to the current worksheet assignments.
3. Switch to **Design map** if the equation has a second eligible input.
   The two views share the selected operating point. A point outside a
   slider's range keeps its actual value and shows a warning.
4. Choose **Save investigation** to keep the view and its preview. To
   preserve the assignments as an alternative too, choose **Keep as design**
   and enter a name before saving. The original assignments stay unchanged.

A meter or dial starts with a fixed scale spanning zero and the sampled
response. Its indicator stops at the scale endpoints. The numeric reading
can exceed the scale. When there is a check, the template binds to the
first matching constraint. A pass refers only to that check at the current
preview. Resolve unavailable readings in the worksheet.

## Draw your own component

Open **Edit layers**. The JSON contains the drawing size, ordered marks,
slider definitions and any preview inputs. Use **Bindings and source IDs**
to find worksheet IDs. Edit an existing layer or add marks in drawing
order, then choose **Apply layers** to preview. **Discard** leaves the
previous drawing in place. Save the investigation to commit the edit.

For example, substitute your input and equation IDs in this specification.
With power in watts, the rectangle grows and shifts from blue to red over
0–50 W. The live label shows the actual reading in its display unit.

```json
{
  "width": 400,
  "height": 120,
  "sliders": [{ "source": "<supply-id>", "low": 8, "high": 20, "step": 0.5 }],
  "marks": [
    {
      "kind": "rect",
      "x": 20, "y": 25, "height": 28,
      "width": { "source": "<power-id>", "domain": [0, 50], "range": [0, 360] },
      "color": { "source": "<power-id>", "domain": [0, 50], "range": ["#488FD6", "#EA7156"] }
    },
    { "kind": "text", "x": 20, "y": 90, "label": "Power ", "source": "<power-id>" }
  ]
}
```

Every mark has an origin `x`, `y` in drawing coordinates and an optional
`angle` in degrees about that origin. A coordinate, angle or size accepts a
number or a linear scale with a source ID, increasing domain and output
range. Reverse the range for a falling response. Domains, slider limits,
steps and preview values use physical base units, including kelvin for
absolute temperatures. Slider labels follow the assigned unit.

| Mark | Fields |
| --- | --- |
| `rect` | `width`, `height` |
| `circle` | `r` for radius |
| `line` | `x2`, `y2` and optional `stroke` width |
| `text` | `label`, `source` or both. Optional `size` and `align` of `start`, `middle` or `end`. Use `showName: true` to follow a source rename. A numeric `reference` shows a fixed tick in the source unit. |

Use a six-digit hex color, a two-color scale or a constraint binding such
as `{"source":"<check-id>","pass":"#53C6B5","fail":"#F17C6A"}`.
Labels are plain text. The reader draws only the defined shapes. A file
cannot supply markup, event handlers or scripts through these fields.

## Agents

Read `capabilities.canvas.investigations.instruments` and the
`setInvestigation` edit schema. Pass `investigation` with the plot ID to
`inspect_canvas`. Inspect the saved `study` or start from
`suggested.instruments`. Set the complete study with `setInvestigation`,
preserving any existing `surface`. The optional `instruments.inputs` maps
editable IDs to base-unit preview values. With a map, store its two axis
values in `surface.point` instead. Follow the pagination on
`investigation.instruments.items` to inspect resolved geometry. A null mark
indicates an unavailable binding. Use the standard [agent review and edit
workflow](../reference/mcp.md) to change or remove the investigation.
