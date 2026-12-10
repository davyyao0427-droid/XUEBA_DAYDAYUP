// Coordinates are dp relative to the centre of the safe area, with +Y pointing up.
export type Point = { x: number; y: number };
type Circle = Point & { radius: number };
export type TouchAction = 'jump' | 'interact' | 'ultimate' | 'inventory' | 'pause';
export type Control = TouchAction | 'move' | 'run';
export type TouchLayout = Record<Control, Circle>;

export function touchLayout(width: number, height: number, compact: boolean): TouchLayout {
  const right = width / 2, top = height / 2;
  const stick = compact ? 58 : 72;
  const action = compact ? 44 : 50;
  const inset = compact ? 14 : 24;
  return {
    move: { x: -right + inset + stick, y: -top + inset + stick, radius: stick },
    interact: { x: right - inset - action, y: -top + inset + action, radius: action },
    jump: { x: right - inset - action * 2.25, y: -top + inset + action * 2.55, radius: compact ? 27 : 30 },
    run: { x: right - inset - action * 3, y: -top + inset + action * .7, radius: compact ? 27 : 30 },
    ultimate: { x: right - inset - action * 4.1, y: -top + inset + action * 2, radius: compact ? 30 : 34 },
    pause: { x: right - 28, y: top - 28, radius: 22 },
    inventory: { x: right - 28, y: top - 78, radius: 22 },
  };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function contains(c: Circle, p: Point) { return distance(c, p) <= c.radius; }

export function joystick(center: Circle, p: Point) {
  const dx = p.x - center.x, dy = p.y - center.y;
  const length = Math.hypot(dx, dy), reach = center.radius * .68;
  const scale = length > reach ? reach / length : 1;
  const active = length > reach * .16;
  return { side: active ? dx / length : 0, forward: active ? dy / length : 0, x: dx * scale, y: dy * scale };
}

type Finger = { control: Control | 'look'; point: Point };
export class TouchGestures {
  private fingers = new Map<number, Finger>();
  private readonly rest = { side: 0, forward: 0, x: 0, y: 0 };
  stick = this.rest;
  layout: TouchLayout;

  private readonly moveOnly: boolean;
  constructor(layout: TouchLayout, moveOnly = false) { this.layout = layout; this.moveOnly = moveOnly; }

  held(control: Control) {
    for (const finger of this.fingers.values()) if (finger.control === control) return true;
    return false;
  }

  begin(id: number, point: Point) {
    if (this.fingers.has(id)) return;
    const control = (Object.keys(this.layout) as Control[]).find(key => (!this.moveOnly || key === 'move') && contains(this.layout[key], point)) ?? 'look';
    if (control !== 'look' && this.held(control)) return;
    if (control === 'look' && Array.from(this.fingers.values()).filter(f => f.control === 'look').length >= 2) return;
    this.fingers.set(id, { control, point });
    if (control === 'move') this.stick = joystick(this.layout.move, point);
  }

  move(id: number, point: Point) {
    const finger = this.fingers.get(id);
    if (!finger) return;
    const previous = finger.point;
    finger.point = point;
    if (finger.control === 'move') this.stick = joystick(this.layout.move, point);
    if (finger.control !== 'look') return;
    const partner = Array.from(this.fingers.values()).find(f => f !== finger && f.control === 'look');
    if (partner) {
      const delta = distance(previous, partner.point) - distance(point, partner.point);
      return { dx: 0, dy: 0, zoom: delta / 28 };
    }
    return { dx: point.x - previous.x, dy: previous.y - point.y, zoom: 0 };
  }

  end(id: number, point?: Point): TouchAction | undefined {
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.fingers.delete(id);
    const key = finger.control;
    if (key === 'move') this.stick = this.rest;
    if (point && key !== 'move' && key !== 'look' && key !== 'run' && contains(this.layout[key], point)) return key;
  }

  clear() {
    this.fingers.clear();
    this.stick = this.rest;
  }
}
