import { _decorator, BlockInputEvents, Camera, Canvas, Color, Component, Graphics, Label, Layers, Node,
  screen, sys, UITransform, view } from 'cc';
import type { ForestLaunch } from '../net/ForestBridge';
import { click, element, label, plate } from './ForestUI';
import { forestViewport, fitForestPanel } from './ForestViewport';
import type { InputState } from './InputState';
import { plazaDialog, type PlazaAction, type PlazaDialogKind, type PlazaDenial } from './PlazaDialog';

const { ccclass } = _decorator;
const ink = '#133D4B', ivory = '#FFFCED', teal = '#145767', gold = '#FFD258';
const dialogWidth = 360, dialogHeight = 148;

function drawArrow(g: Graphics, x: number, right: boolean) {
  const dx = right ? 1 : -1;
  g.strokeColor = new Color(ink);
  g.lineWidth = 2.5;
  g.moveTo(x - 6 * dx, 0); g.lineTo(x + 6 * dx, 0);
  g.moveTo(x, 6); g.lineTo(x + 6 * dx, 0); g.lineTo(x, -6); g.stroke();
}

function hudButton(parent: Node, name: string, caption: string, primary: boolean, act: () => void) {
  const width = primary ? 128 : 80, height = primary ? 54 : 44;
  const node = plate(parent, name, 0, 0, width, height, primary ? gold : ivory, ink);
  const graphics = node.getComponent(Graphics)!;
  drawArrow(graphics, primary ? 36 : -22, primary);
  label(node, caption, primary ? -9 : 9, 0, width - 28, primary ? 24 : 17, ink).isBold = true;
  click(node, act);
  return node;
}

@ccclass('PlazaUI')
export class PlazaUI extends Component {
  nameplates!: Node;
  camera!: Camera;
  private safe!: Node;
  private back!: Node;
  private match!: Node;
  private occupancy!: Node;
  private count!: Label;
  private reconnecting!: Node;
  private status!: Label;
  private dialog?: Node;
  private shade?: Node;
  private words!: Record<string, string>;
  private controls!: InputState;
  private launch?: ForestLaunch | null;
  private action!: (action: PlazaAction) => void;

  init(controls: InputState, words: Record<string, string>, launch?: ForestLaunch | null,
    onAction: (action: PlazaAction) => void = action => console.info('[plaza] ' + action)) {
    this.controls = controls;
    this.words = words;
    this.launch = launch;
    this.action = onAction;
    this.node.layer = Layers.Enum.UI_2D;
    const canvas = this.node.addComponent(Canvas);
    const cameraNode = new Node('PlazaUICamera');
    cameraNode.layer = Layers.Enum.UI_2D;
    this.node.addChild(cameraNode);
    this.camera = cameraNode.addComponent(Camera);
    this.camera.projection = Camera.ProjectionType.ORTHO;
    this.camera.clearFlags = Camera.ClearFlag.DEPTH_ONLY;
    this.camera.visibility = Layers.Enum.UI_2D;
    this.camera.priority = 100;
    this.camera.near = .1;
    this.camera.far = 2000;
    canvas.cameraComponent = this.camera;
    this.nameplates = element(this.node, 'Nameplates', 0, 0, 0, 0);
    this.safe = element(this.node, 'PlazaSafeArea', 0, 0, 1, 1);
    controls.attachNativeTouch(this.safe, this.camera, words, true);
    this.back = hudButton(this.safe, 'Return', words.return, false, () => this.action('return'));
    this.match = hudButton(this.safe, 'Match', words.plazaMatch, true, () => this.action('match'));
    this.occupancy = plate(this.safe, 'Occupancy', 0, 0, 98, 32, teal, '#D6F2DE');
    const people = this.occupancy.getComponent(Graphics)!;
    people.fillColor = new Color('#BBECDB');
    for (const [x, y, r] of [[-31, 4, 3.4], [-24, 4, 2.5]]) {
      people.circle(x, y, r); people.fill();
      people.roundRect(x - r - 1, -7, r * 2 + 2, 7, 2.5); people.fill();
    }
    this.count = label(this.occupancy, '', 9, 0, 68, 16, ivory);
    this.count.isBold = true;
    this.reconnecting = plate(this.safe, 'Reconnecting', 0, 0, 150, 28, teal);
    this.status = label(this.reconnecting, words.plazaReconnecting, 0, 0, 144, 15, ivory);
    this.setReconnecting(false);
    this.layout();
    view.on('canvas-resize', this.layout, this);
    view.on('design-resolution-changed', this.layout, this);
  }

  setCount(players: number, capacity: number) {
    this.count.string = this.words.plazaCount.replace('{n}', String(players)).replace('{max}', String(capacity));
  }
  setReconnecting(value: boolean) { this.setStatus(value ? 'plazaReconnecting' : undefined); }
  setStatus(key?: 'plazaReconnecting' | 'plazaDraining' | 'plazaTimeWarning') {
    this.reconnecting.active = !!key;
    if (key) this.status.string = this.words[key];
  }

  private layout() {
    const size = view.getVisibleSize(), pixels = screen.windowSize;
    if (pixels.width <= 0 || pixels.height <= 0 || size.width <= 0 || size.height <= 0) return;
    const safeRect = sys.getSafeAreaRect(false);
    const area = this.launch?.safeArea ?? {
      left: safeRect.x * pixels.width / size.width, right: (size.width - safeRect.xMax) * pixels.width / size.width,
      bottom: safeRect.y * pixels.height / size.height, top: (size.height - safeRect.yMax) * pixels.height / size.height,
    };
    const v = forestViewport(pixels, size, this.launch?.displayDensity ?? screen.devicePixelRatio, area);
    this.nameplates.getComponent(UITransform)!.setContentSize(size.width, size.height);
    this.safe.getComponent(UITransform)!.setContentSize(v.width, v.height);
    this.safe.setPosition(v.x, v.y, 0);
    this.safe.setScale(v.scaleX, v.scaleY, 1);
    const scale = v.compact ? 1 : 1.16, inset = v.compact ? 14 : 24;
    this.back.setScale(scale, scale, 1); this.match.setScale(scale, scale, 1);
    this.back.setPosition(-v.width / 2 + inset + 40 * scale, v.height / 2 - inset - 22 * scale, 0);
    this.match.setPosition(v.width / 2 - inset - 64 * scale, -v.height / 2 + inset + 27 * scale, 0);
    this.occupancy.setPosition(0, v.height / 2 - inset - 16, 0);
    this.reconnecting.setPosition(0, v.height / 2 - inset - 50, 0);
    this.controls.layoutNativeTouch(v.width, v.height, v.compact);
    this.layoutDialog();
  }

  showDialog(kind: PlazaDialogKind, reason?: PlazaDenial) {
    const spec = plazaDialog(kind, reason);
    this.hideDialog();
    this.controls.setModal(true);
    this.shade = element(this.safe, 'ModalShade', 0, 0, 1, 1);
    this.shade.addComponent(Graphics);
    this.shade.addComponent(BlockInputEvents);
    this.dialog = plate(this.safe, 'Dialog', 0, 0, dialogWidth, dialogHeight, ivory, ink);
    this.dialog.addComponent(BlockInputEvents);
    const text = label(this.dialog, this.words[spec.message], 0, spec.choices.length ? 26 : 0, dialogWidth - 24, 22, ink);
    text.isBold = true;
    for (const [index, choice] of spec.choices.entries()) {
      const x = (index - (spec.choices.length - 1) / 2) * 158;
      const n = plate(this.dialog, choice.action, x, -32, 148, 44, index === 0 ? gold : '#D8EBDD', ink);
      label(n, this.words[choice.caption], 0, 0, 140, 17, ink).isBold = true;
      click(n, () => { this.hideDialog(); this.action(choice.action); });
    }
    this.layoutDialog();
  }

  private layoutDialog() {
    if (!this.shade || !this.dialog) return;
    const { width, height } = this.safe.getComponent(UITransform)!;
    this.shade.getComponent(UITransform)!.setContentSize(width, height);
    const paint = this.shade.getComponent(Graphics)!;
    paint.clear(); paint.fillColor = new Color('#173A4E99');
    paint.rect(-width / 2, -height / 2, width, height); paint.fill();
    const scale = fitForestPanel({ width, height }, { width: dialogWidth, height: dialogHeight });
    this.dialog.setScale(scale, scale, 1);
  }
  hideDialog() {
    for (const node of [this.dialog, this.shade]) {
      if (node) { node.active = false; node.destroy(); }
    }
    this.dialog = this.shade = undefined;
    this.controls.setModal(false);
  }
  protected onDestroy() {
    view.off('design-resolution-changed', this.layout, this);
    view.off('canvas-resize', this.layout, this);
  }
}
