export async function holdPointer(page, surface, { x, y }) {
  await surface.evaluate((node) => {
    node.addEventListener(
      "pointerdown",
      ({ pointerId }) => (node.dataset.testPointer = String(pointerId)),
      { once: true },
    );
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  return {
    x,
    y,
    pointer: Number(await surface.getAttribute("data-test-pointer")),
  };
}

// Dispatch a hardware-rate burst between two display frames. The real pointer
// stays down so capture and the React handlers use the browser's pointer ID.
export const pointerBurst = (surface, at, moves, terminal) =>
  surface.evaluate(
    (node, { at, moves, terminal }) => {
      const frames = new Map();
      let requested = 0;
      let ran = 0;
      const request = window.requestAnimationFrame;
      const cancel = window.cancelAnimationFrame;
      window.requestAnimationFrame = (callback) => {
        const id = -++requested;
        frames.set(id, callback);
        return id;
      };
      window.cancelAnimationFrame = (id) => {
        if (id < 0) frames.delete(id);
        else cancel(id);
      };
      const dispatch = (type, { dx, value }, buttons) => {
        if (value !== undefined) {
          const set = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set;
          set.call(node, String(value));
          if (type === "pointermove")
            node.dispatchEvent(new Event("input", { bubbles: true }));
        }
        node.dispatchEvent(
          new PointerEvent(type, {
            pointerId: at.pointer,
            pointerType: "mouse",
            isPrimary: true,
            button: type === "pointermove" ? -1 : 0,
            buttons,
            clientX: at.x + dx,
            clientY: at.y,
            bubbles: true,
          }),
        );
      };
      try {
        for (const move of moves) dispatch("pointermove", move, 1);
        if (terminal) dispatch(terminal.type, terminal, 0);
        for (const callback of [...frames.values()]) {
          ran++;
          callback(performance.now());
        }
        return { requested, ran };
      } finally {
        window.requestAnimationFrame = request;
        window.cancelAnimationFrame = cancel;
      }
    },
    { at, moves, terminal },
  );
