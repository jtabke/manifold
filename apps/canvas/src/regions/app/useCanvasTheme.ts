import { createContext, useEffect, useLayoutEffect, useState } from "react";
import {
  canvasTheme,
  DEFAULT_CANVAS_THEME,
  themeAppearance,
  type CanvasTheme,
} from "../canvasTheme";

// Paint cached in SVG images and canvas backing stores must refresh with the CSS palette.
export const CanvasThemeContext =
  createContext<CanvasTheme>(DEFAULT_CANVAS_THEME);

const key = "manifold.canvasTheme";

export function useCanvasTheme() {
  const [theme, setTheme] = useState(() => {
    try {
      return canvasTheme(localStorage.getItem(key));
    } catch {
      return DEFAULT_CANVAS_THEME;
    }
  });

  useLayoutEffect(() => {
    const appearance = themeAppearance[theme];
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) {
      icon.type = appearance.iconType;
      icon.href = appearance.icon;
    }
    const color = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    if (color) color.content = appearance.browserColor;
  }, [theme]);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      if (event.storageArea === window.localStorage)
        setTheme(canvasTheme(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function chooseTheme(next: CanvasTheme) {
    setTheme(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // The selection still applies in this tab when storage is unavailable.
    }
  }
  return { theme, chooseTheme };
}
