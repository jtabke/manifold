/** Camera-only presentation. Crossing a threshold never edits the worksheet. */
export function zoomBand(zoom: number) {
  return zoom < 0.65 ? "overview" : zoom > 1.2 ? "detail" : "interface";
}
