// C12/C13 use Android dp. Launch insets and Cocos' native window size both use physical pixels.
type Size = { width: number; height: number };
type Insets = { left: number; top: number; right: number; bottom: number };

export function forestViewport(window: Size, visible: Size, density: number, area: Insets) {
  const ux = visible.width / window.width, uy = visible.height / window.height;
  const width = (window.width - area.left - area.right) / density;
  const height = (window.height - area.top - area.bottom) / density;
  return {
    width, height,
    compact: window.height / density < 480,
    x: (area.left - area.right) * ux / 2,
    y: (area.bottom - area.top) * uy / 2,
    scaleX: density * ux,
    scaleY: density * uy,
  };
}

export function fitForestPanel(available: Size, panel: Size) {
  // The border and its soft edge stay inside the safe rectangle on both sides.
  return Math.min(1, (available.width - 12) / panel.width, (available.height - 12) / panel.height);
}

export function touchQuizLayout(available: Size, paired: boolean, optionCount: number) {
  const width = Math.min(540, available.width - 12);
  const height = Math.min(paired ? 358 : 334, available.height - 12);
  const top = height / 2, rows = Math.ceil(optionCount / 2);
  const controlsY = -top + 27;
  const feedbackY = controlsY + 34;
  const lastRowY = feedbackY + 35;
  const rowStep = Math.min(55, (height - (paired ? 193 : 169)) / Math.max(1, rows));
  return {
    width, height, controlsY, feedbackY,
    promptY: top - 79,
    pairY: top - 103,
    optionWidth: (width - 34) / 2,
    rowY: (i: number) => lastRowY + (rows - 1 - Math.floor(i / 2)) * rowStep,
  };
}
