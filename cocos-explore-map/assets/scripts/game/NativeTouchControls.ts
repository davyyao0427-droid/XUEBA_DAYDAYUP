import { Camera, Color, EventTouch, Graphics, isValid, Label, Node, UIOpacity, UITransform, Vec3 } from 'cc';
import { element, label } from './ForestUI';
import { TouchGestures, touchLayout, type Control, type TouchAction } from './TouchGestures';

const ink = '#07264B', paper = '#FEFEFE', gold = '#FEDC36';
const captions: Record<Exclude<Control, 'move'>, string> = {
  interact: 'touchInteract', jump: 'touchJump', run: 'touchRun', ultimate: 'ultimate', pause: 'pause', inventory: 'bag',
};

function disc(g: Graphics, radius: number, color: string, y = 0) {
  g.fillColor = new Color(color);
  g.circle(0, y, radius);
  g.fill();
}

function arc(g: Graphics, r: number, start: number, end: number, width: number, color: string) {
  g.lineWidth = width;
  g.strokeColor = new Color(color);
  g.arc(0, 0, r, start, end, false);
  g.stroke();
}

function glyph(g: Graphics, key: Control, radius: number) {
  g.fillColor = new Color(ink);
  g.strokeColor = new Color(ink);
  g.lineWidth = 2;
  if (key === 'pause') {
    for (const x of [-7, 2]) { g.roundRect(x, -9, 5, 18, 2); g.fill(); }
  } else if (key === 'inventory') {
    // Handle, case and clasp of the inventory satchel.
    g.roundRect(-5, 2, 10, 7, 2); g.stroke();
    g.fillColor = new Color(gold);
    g.roundRect(-11, -8, 22, 14, 4); g.fill(); g.stroke();
    g.moveTo(-10, 0); g.lineTo(10, 0); g.stroke();
    g.fillColor = new Color(ink); g.roundRect(-2, -2, 4, 5, 1); g.fill();
  } else if (key === 'jump' || key === 'run') {
    const y = radius * .36;
    if (key === 'jump') {
      g.moveTo(0, y + 8); g.lineTo(9, y); g.lineTo(4, y); g.lineTo(4, y - 5);
      g.lineTo(-4, y - 5); g.lineTo(-4, y); g.lineTo(-9, y);
      g.close(); g.fill();
    } else {
      g.circle(3, y + 5, 3); g.fill();
      g.lineWidth = 2.4;
      g.moveTo(-8, y); g.lineTo(-3, y + 2); g.lineTo(2, y); g.lineTo(8, y + 2);
      g.moveTo(1, y); g.lineTo(-2, y - 4); g.lineTo(3, y - 6); g.lineTo(4, y - 9);
      g.moveTo(-2, y - 4); g.lineTo(-6, y - 8); g.lineTo(-10, y - 7); g.stroke();
    }
  }
}

function draw(g: Graphics, key: Control, radius: number) {
  g.clear();
  disc(g, radius, '#07264B85', -2);
  disc(g, radius, ink);
  disc(g, radius - 1.8, paper);
  const tint = key === 'move' ? '#2a708888' : key === 'interact' ? gold : key === 'ultimate' ? '#1979af' :
    key === 'pause' || key === 'inventory' ? '#DDF7FE' : '#A3EDDF';
  if (key === 'move') {
    // Keep the forest visible through both the plate and the surrounding ring.
    g.clear();
    disc(g, radius - 1, tint);
    arc(g, radius - 2, 0, Math.PI * 2, 3, '#FEFEFEBB');
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, cx = Math.cos(a), cy = Math.sin(a);
      const r = radius * .82, base = radius * .65, side = radius * .115;
      g.fillColor = new Color('#FEFEFECB');
      g.moveTo(cx * r, cy * r);
      g.lineTo(cx * base - cy * side, cy * base + cx * side);
      g.lineTo(cx * base + cy * side, cy * base - cx * side); g.close(); g.fill();
    }
    return;
  }
  disc(g, radius - 4, tint);
  if (key === 'interact') arc(g, radius - 9, 1.3, .34, 2.5, '#FEFEFEBB');
  glyph(g, key, radius);
}

type ButtonView = { node: Node; paint: Graphics; text?: Label; opacity: UIOpacity };

export class NativeTouchControls {
  private readonly gestures: TouchGestures;
  private readonly layer: Node;
  private readonly visibility: UIOpacity;
  private readonly buttons = new Map<Control, ButtonView>();
  private readonly nub: Node;
  private readonly ring?: Graphics;
  private readonly world = new Vec3();
  private lastCharge = 0;
  private available = false;

  constructor(private readonly parent: Node, private readonly camera: Camera, words: Record<string, string>,
    private readonly action: (key: TouchAction) => void,
    private readonly orbit: (dx: number, dy: number, zoom: number) => void, private readonly moveOnly = false) {
    this.gestures = new TouchGestures(touchLayout(800, 400, true), moveOnly);
    this.layer = element(parent, 'NativeTouch', 0, 0, 800, 400);
    this.layer.setSiblingIndex(0);
    this.visibility = this.layer.addComponent(UIOpacity);
    for (const key of Object.keys(this.gestures.layout) as Control[]) {
      if (moveOnly && key !== 'move') continue;
      const n = element(this.layer, 'Touch-' + key, 0, 0, 1, 1);
      const paint = n.addComponent(Graphics);
      const opacity = n.addComponent(UIOpacity);
      const text = key !== 'move' && key !== 'pause' && key !== 'inventory' ?
        label(n, words[captions[key]], 0, 0, 90, 16, key === 'ultimate' ? paper : ink) : undefined;
      if (text) text.isBold = true;
      this.buttons.set(key, { node: n, paint, opacity, text });
    }
    this.nub = element(this.buttons.get('move')!.node, 'Thumb', 0, 0, 40, 40);
    this.nub.addComponent(Graphics);
    if (!moveOnly) this.ring = element(this.buttons.get('ultimate')!.node, 'ChargeRing', 0, 0, 1, 1).addComponent(Graphics);
    this.parent.on('touch-ultimate-charge', this.setCharge, this);
    this.layer.on(Node.EventType.TOUCH_START, this.down, this);
    this.layer.on(Node.EventType.TOUCH_MOVE, this.move, this);
    this.layer.on(Node.EventType.TOUCH_END, this.up, this);
    this.layer.on(Node.EventType.TOUCH_CANCEL, this.cancel, this);
  }

  get side() { return this.gestures.stick.side; }
  get forward() { return this.gestures.stick.forward; }
  get running() {
    if (this.moveOnly) return Math.hypot(this.gestures.stick.x, this.gestures.stick.y) > this.gestures.layout.move.radius * .58;
    return this.gestures.held('run');
  }

  layout(width: number, height: number, compact: boolean) {
    this.clear();
    this.layer.getComponent(UITransform)!.setContentSize(width, height);
    this.gestures.layout = touchLayout(width, height, compact);
    for (const [key, button] of this.buttons) {
      const { x, y, radius } = this.gestures.layout[key];
      const diameter = radius * 2;
      button.node.setPosition(x, y, 0);
      button.node.getComponent(UITransform)!.setContentSize(diameter, diameter);
      draw(button.paint, key, radius);
      if (button.text) {
        const size = key === 'interact' ? (compact ? 28 : 27) : key === 'ultimate' ? 15 : 18;
        button.text.fontSize = size;
        button.text.lineHeight = size * 1.2;
        button.text.node.getComponent(UITransform)!.setContentSize(diameter - 6, size * 1.65);
        button.text.node.setPosition(0, key === 'run' || key === 'jump' ? -radius * .36 : 0, 0);
      }
    }
    const g = this.nub.getComponent(Graphics)!, r = this.gestures.layout.move.radius * .36;
    g.clear(); disc(g, r, '#FEFEFEE6'); disc(g, r - 2.5, '#CDE6F1C9');
    this.drawRing();
  }

  private setCharge(charge: number, available: boolean) {
    this.lastCharge = charge;
    this.available = available;
    this.drawRing();
  }
  private drawRing() {
    if (!this.ring) return;
    const r = this.gestures.layout.ultimate.radius - 7, top = Math.PI * .5;
    this.ring.clear();
    arc(this.ring, r, 0, Math.PI * 2, 3.5, '#082c53');
    if (this.available && this.lastCharge > 0) arc(this.ring, r, top, top - this.lastCharge * Math.PI * 2, 3.5, gold);
  }
  private point(e: EventTouch) {
    const p = e.getLocation();
    this.world.set(p.x, p.y, 0);
    this.camera.screenToWorld(this.world, this.world);
    return this.layer.getComponent(UITransform)!.convertToNodeSpaceAR(this.world);
  }
  private down(e: EventTouch) {
    this.gestures.begin(e.getID()!, this.point(e));
    this.updatePressed();
  }
  private move(e: EventTouch) {
    const camera = this.gestures.move(e.getID()!, this.point(e));
    if (camera) this.orbit(camera.dx, camera.dy, camera.zoom);
    this.positionNub();
  }
  private cancel(e: EventTouch) {
    this.gestures.end(e.getID()!);
    this.updatePressed();
  }
  private up(e: EventTouch) {
    const key = this.gestures.end(e.getID()!, this.point(e));
    this.updatePressed();
    if (key) this.action(key);
  }
  private positionNub() {
    this.nub.setPosition(this.gestures.stick.x, this.gestures.stick.y, 0);
  }
  private updatePressed() {
    this.positionNub();
    for (const [key, button] of this.buttons) button.opacity.opacity = this.gestures.held(key) ? 195 : 255;
  }
  setBlocked(blocked: boolean) {
    // UIRenderer.onDisable clears native draw infos. Keep the Graphics models
    // mounted while a modal is open so JSB can reuse their uploaded geometry.
    if (blocked) {
      this.clear();
      this.layer.pauseSystemEvents(false);
    } else {
      this.layer.resumeSystemEvents(false);
    }
    this.visibility.opacity = blocked ? 0 : 255;
  }
  clear() { this.gestures.clear(); this.updatePressed(); }
  destroy() {
    this.parent.off('touch-ultimate-charge', this.setCharge, this);
    if (isValid(this.layer, true)) this.layer.destroy();
  }
}
