import { Color, Graphics, isValid, Label, Layers, Node, resources, Sprite, SpriteFrame, UITransform } from 'cc';
import type { IconSlot } from '../core/Inventory';

export const ink = '#332d48',
  muted = '#665f72',
  panel = '#fffdf8',
  edge = '#d6cfdd',
  amber = '#90601b';
export function element(parent: Node, name: string, x: number, y: number, w: number, h: number) {
  const n = new Node(name);
  n.layer = Layers.Enum.UI_2D;
  parent.addChild(n);
  n.setPosition(x, y, 0);
  n.addComponent(UITransform).setContentSize(w, h);
  return n;
}
export function plate(
  parent: Node,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  border?: string,
) {
  const n = element(parent, name, x, y, w, h);
  const g = n.addComponent(Graphics);
  g.fillColor = new Color(fill);
  g.roundRect(-w / 2, -h / 2, w, h, 9);
  g.fill();
  if (border) {
    g.strokeColor = new Color(border);
    g.lineWidth = 1.5;
    g.roundRect(-w / 2, -h / 2, w, h, 9);
    g.stroke();
  }
  return n;
}
export function label(
  parent: Node,
  text: string,
  x: number,
  y: number,
  w: number,
  size: number,
  color = ink,
  align = Label.HorizontalAlign.CENTER,
) {
  const n = element(parent, 'Text', x, y, w, size * 1.7);
  const l = n.addComponent(Label);
  l.useSystemFont = true;
  l.fontFamily = 'PingFang SC, Microsoft YaHei, sans-serif';
  l.fontSize = size;
  l.lineHeight = Math.ceil(size * 1.35);
  l.horizontalAlign = align;
  l.verticalAlign = Label.VerticalAlign.CENTER;
  l.overflow = Label.Overflow.CLAMP;
  l.enableWrapText = false;
  l.color = new Color(color);
  l.string = text;
  return l;
}
export function click(n: Node, fn: () => void) {
  n.on(Node.EventType.TOUCH_END, fn);
}
export function button(
  parent: Node,
  name: string,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  fn: () => void,
) {
  const n = plate(parent, name, x, y, w, h, '#42596a', '#31465b');
  label(n, text, 0, 0, w - 10, 15, '#fffdf8').isBold = true;
  click(n, fn);
  return n;
}

const shapes: Record<string, number[][]> = {
  seed: [
    [-9, -7],
    [-10, 2],
    [-5, 9],
    [6, 12],
    [11, 4],
    [8, -6],
    [0, -12],
  ],
  leaf: [
    [-11, -9],
    [-9, 3],
    [-3, 10],
    [12, 12],
    [9, -2],
    [2, -9],
  ],
  feather: [
    [-10, -12],
    [-6, 2],
    [3, 11],
    [11, 13],
    [9, 4],
    [4, 2],
    [6, 0],
    [0, -4],
    [1, -6],
  ],
  ward: [
    [-11, 9],
    [0, 12],
    [11, 9],
    [9, -3],
    [0, -12],
    [-9, -3],
  ],
  shard: [
    [0, 14],
    [10, 3],
    [6, -7],
    [-3, -13],
    [-9, -2],
    [-7, 7],
  ],
  drop: [
    [0, 14],
    [5, 6],
    [10, -2],
    [7, -10],
    [0, -13],
    [-8, -9],
    [-10, -1],
  ],
  seal: [
    [-9, 10],
    [5, 12],
    [12, 3],
    [9, -9],
    [-5, -12],
    [-12, -4],
  ],
};
export function icon(parent: Node, slot: IconSlot, x: number, y: number) {
  const n = element(parent, 'ItemIcon', x, y, 34, 34);
  const g = n.addComponent(Graphics);
  g.fillColor = new Color(slot.color);
  g.strokeColor = new Color(slot.color);
  if (slot.shape === 'coil') {
    g.lineWidth = 3;
    g.moveTo(-12, -5);
    g.bezierCurveTo(-6, 16, 17, 12, 10, -2);
    g.bezierCurveTo(4, -14, -7, -8, -2, 0);
    g.bezierCurveTo(1, 6, 8, 4, 8, 0);
    g.stroke();
  } else {
    const points = shapes[slot.shape] ?? shapes.seal;
    g.moveTo(points[0][0], points[0][1]);
    for (const [a, b] of points.slice(1)) g.lineTo(a, b);
    g.close();
    g.fill();
    g.strokeColor = new Color('#294c40');
    g.lineWidth = 2;
    g.moveTo(-4, -5);
    g.lineTo(3, 6);
    g.lineTo(7, 7);
    g.stroke();
  }
  if (slot.resource)
    resources.load(slot.resource, SpriteFrame, (error, frame) => {
      if (error || !isValid(n, true)) return;
      g.enabled = false;
      const s = n.addComponent(Sprite);
      s.sizeMode = Sprite.SizeMode.CUSTOM;
      s.spriteFrame = frame;
    });
  return n;
}
