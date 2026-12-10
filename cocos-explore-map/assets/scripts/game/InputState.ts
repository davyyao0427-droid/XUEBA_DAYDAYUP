import { androidForest } from '../net/AndroidForest';
import { _decorator, Component, EventKeyboard, EventMouse, game, Game, input, Input, KeyCode } from 'cc';
import { NativeTouchControls } from './NativeTouchControls';
import type { TouchAction } from './TouchGestures';
import type { Camera, Node } from 'cc';
import { CameraRig } from '../core/CameraRig';
import { CAMERA } from '../core/Constants';
import { cameraMove } from '../core/Direction';

const { ccclass } = _decorator;

type TouchControl = TouchAction | 'move' | 'look';
type Finger = { control: TouchControl; element: HTMLElement; x: number; y: number };

class ForestTouchControls {
  side = 0;
  forward = 0;
  running = false;
  private readonly fingers = new Map<number, Finger>();
  private readonly events = new AbortController();
  private readonly coarse = window.matchMedia('(any-pointer: coarse)');
  private blocked = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly act: (action: TouchAction) => void,
    private readonly orbit: (dx: number, dy: number) => void,
    zoom: (steps: number) => void,
  ) {
    const options = { signal: this.events.signal };
    root.addEventListener('pointerdown', this.down, options);
    root.addEventListener('pointermove', this.move, options);
    root.addEventListener('pointerup', this.up, options);
    root.addEventListener('pointercancel', this.cancel, options);
    root.addEventListener('lostpointercapture', this.cancel, options);
    root.addEventListener('wheel', event => {
      if (this.blocked || root.hidden) return;
      event.preventDefault();
      zoom(Math.sign(event.deltaY));
    }, { ...options, passive: false });
    root.addEventListener('contextmenu', event => event.preventDefault(), options);
    for (const type of ['keydown', 'keyup'] as const) {
      root.addEventListener(type, event => {
        if (event.code === 'Enter' || event.code === 'Space') event.stopPropagation();
      }, options);
    }
    // A mouse drag started on the canvas keeps its original recipient when it crosses the touch UI.
    const canvas = document.getElementById('GameCanvas');
    canvas?.addEventListener('pointerdown', event => {
      if (!root.hidden && event.pointerType === 'mouse' && (event.button === 0 || event.button === 2)) {
        canvas.setPointerCapture(event.pointerId);
      }
    }, options);
    root.addEventListener('click', event => {
      // Keyboard and assistive activation of the native buttons has no pointer sequence.
      const button = event.target instanceof Element ? event.target.closest('button[data-control]') : null;
      // Android WebView can emit detail=0 even for a real tap already handled by pointerup.
      const fromPointer = event instanceof PointerEvent && Boolean(event.pointerType);
      if (button instanceof HTMLButtonElement && event.detail === 0 && !fromPointer && !this.blocked) {
        this.act(button.dataset.control as TouchAction);
      }
    }, options);
    this.coarse.addEventListener('change', this.refresh, options);
    window.addEventListener('resize', this.clear, options);
    this.refresh();
  }

  setBlocked(value: boolean) {
    this.blocked = value;
    this.refresh();
  }

  private refresh = () => {
    this.root.hidden = this.blocked || !(this.coarse.matches || navigator.maxTouchPoints > 0);
    if (this.root.hidden) this.clear();
  };

  private down = (event: PointerEvent) => {
    if (this.blocked || this.root.hidden) return;
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-control]') : null;
    if (!element) return;
    const control = element.dataset.control as TouchControl;
    if (event.pointerType === 'mouse' && event.button !== 0 && !(control === 'look' && event.button === 2)) return;
    event.preventDefault();
    if ([...this.fingers.values()].some(finger => finger.control === control)) return;
    element.setPointerCapture(event.pointerId);
    this.fingers.set(event.pointerId, { control, element, x: event.clientX, y: event.clientY });
    element.classList.add('pressed');
    if (control === 'move') this.stick(element, event);
  };

  private move = (event: PointerEvent) => {
    const finger = this.fingers.get(event.pointerId);
    if (!finger) return;
    event.preventDefault();
    if (finger.control === 'move') this.stick(finger.element, event);
    if (finger.control === 'look') this.orbit(event.clientX - finger.x, event.clientY - finger.y);
    finger.x = event.clientX;
    finger.y = event.clientY;
  };

  private stick(element: HTMLElement, event: PointerEvent) {
    const rect = element.getBoundingClientRect();
    const dx = event.clientX - rect.left - rect.width / 2;
    const dy = event.clientY - rect.top - rect.height / 2;
    const distance = Math.hypot(dx, dy);
    const radius = rect.width * .36;
    const scale = distance > radius ? radius / distance : 1;
    element.style.setProperty('--stick-x', dx * scale + 'px');
    element.style.setProperty('--stick-y', dy * scale + 'px');
    this.side = distance > radius * .16 ? dx / distance : 0;
    this.forward = distance > radius * .16 ? -dy / distance : 0;
    this.running = distance >= radius * .8;
    element.classList.toggle('running', this.running);
  }

  private release(id: number) {
    const finger = this.fingers.get(id);
    if (!finger) return;
    this.fingers.delete(id);
    const element = finger.element;
    if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    element.classList.remove('pressed');
    if (finger.control === 'move') {
      this.side = this.forward = 0;
      this.running = false;
      element.style.removeProperty('--stick-x');
      element.style.removeProperty('--stick-y');
      element.classList.remove('running');
    }
    return finger;
  }

  private up = (event: PointerEvent) => {
    const finger = this.release(event.pointerId);
    if (!finger) return;
    event.preventDefault();
    if (this.blocked || finger.control === 'move' || finger.control === 'look') return;
    const rect = finger.element.getBoundingClientRect();
    if (event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom) this.act(finger.control);
  };
  private cancel = (event: PointerEvent) => { this.release(event.pointerId); };
  clear = () => { for (const id of this.fingers.keys()) this.release(id); };
  destroy() {
    this.events.abort();
    this.clear();
    this.root.hidden = true;
  }
}

@ccclass('InputState')
export class InputState extends Component {
  moveOnly = false;
  paused = false;
  modal = false;
  cinematic = false;
  private usedE = false;
  get blocked() { return this.paused || this.modal || this.cinematic; }
  setCinematic(active: boolean) {
    if (active !== this.cinematic) this.clear();
    this.cinematic = active;
    this.touch?.setBlocked(this.blocked);
  }
  consumeInteract() { this.usedE = true; }
  setPaused(paused: boolean, background = false) {
    if (this.paused === paused || (paused && this.modal && !background)) return;
    this.clear();
    this.paused = paused;
    this.touch?.setBlocked(this.blocked);
    this.node.emit('pause-changed', paused);
  }
  setModal(open:boolean) {
    if (open !== this.modal) this.clear();
    this.modal = open;
    this.touch?.setBlocked(this.blocked);
  }
  private touch?: ForestTouchControls | NativeTouchControls;

  attachNativeTouch(parent: Node, camera: Camera, words: Record<string, string>, moveOnly = false) {
    this.touch?.destroy();
    this.touch = new NativeTouchControls(parent, camera, words, this.touchAction, (dx, dy, zoom) => {
      this.dragX += dx; this.dragY += dy; this.scroll += zoom;
    }, moveOnly);
    this.touch.setBlocked(this.blocked);
  }
  layoutNativeTouch(width: number, height: number, compact: boolean) {
    if (this.touch instanceof NativeTouchControls) this.touch.layout(width, height, compact);
  }
  private touchAction = (action: TouchAction) => {
    if (this.blocked) return;
    if (action === 'jump') this.jumpPressed = true;
    else if (action === 'pause') this.setPaused(true);
    else this.node.emit(action);
  };
  private keys = new Set<KeyCode>();
  private jumpPressed = false;
  private dragging = false;
  private dragX = 0;
  private dragY = 0;
  private scroll = 0;

  protected onEnable() {
    const root = androidForest || this.moveOnly ? null : document.getElementById('forest-touch');
    if (root) {
      this.touch = new ForestTouchControls(root, this.touchAction, (dx, dy) => { this.dragX += dx; this.dragY += dy; }, steps => { this.scroll += steps; });
      this.touch.setBlocked(this.blocked);
    }
    if (!androidForest) {
      window.addEventListener('pagehide', this.clear);
      document.addEventListener('visibilitychange', this.visibility);
      window.addEventListener('blur', this.clear);
    }
    input.on(Input.EventType.KEY_DOWN, this.keyDown, this);
    input.on(Input.EventType.KEY_UP, this.keyUp, this);
    input.on(Input.EventType.MOUSE_DOWN, this.mouseDown, this);
    input.on(Input.EventType.MOUSE_UP, this.mouseUp, this);
    input.on(Input.EventType.MOUSE_MOVE, this.mouseMove, this);
    input.on(Input.EventType.MOUSE_WHEEL, this.wheel, this);
    game.on(Game.EVENT_HIDE, this.background, this);
  }

  protected onDisable() {
    if (!androidForest) {
      window.removeEventListener('pagehide', this.clear);
      document.removeEventListener('visibilitychange', this.visibility);
      window.removeEventListener('blur', this.clear);
    }
    this.touch?.destroy();
    this.touch = undefined;
    input.off(Input.EventType.KEY_DOWN, this.keyDown, this);
    input.off(Input.EventType.KEY_UP, this.keyUp, this);
    input.off(Input.EventType.MOUSE_DOWN, this.mouseDown, this);
    input.off(Input.EventType.MOUSE_UP, this.mouseUp, this);
    input.off(Input.EventType.MOUSE_MOVE, this.mouseMove, this);
    input.off(Input.EventType.MOUSE_WHEEL, this.wheel, this);
    game.off(Game.EVENT_HIDE, this.background, this);
    this.clear();
  }

  private background = () => {
    this.clear();
    // Returning from another app requires explicit resume, including mid-question.
    if (androidForest && !this.moveOnly) this.setPaused(true, true);
  };
  private visibility = () => { if (document.hidden) this.clear(); };
  private clear = () => {
    this.touch?.clear();
    this.keys.clear();
    this.jumpPressed = this.dragging = false;
    this.dragX = this.dragY = this.scroll = 0;
  };

  private keyDown(event: EventKeyboard) {
    const code = event.keyCode;
    if (this.keys.has(code)) return;
    this.keys.add(code);
    if (this.moveOnly) return;
    if (this.modal && !this.paused) { this.node.emit('interface-key',code); return; }
    if (code === KeyCode.ESCAPE) {
      if (this.paused) this.node.emit('pause-back');
      else this.setPaused(true);
      this.keys.add(code);
      return;
    }
    if (this.blocked) return;
    if (code === KeyCode.SPACE) this.jumpPressed = true;
    if (code === KeyCode.KEY_E) { this.usedE=false; this.node.emit('interact'); }
    if (code === KeyCode.KEY_B) this.node.emit('inventory');
    if (code === KeyCode.KEY_R) this.node.emit('ultimate');
  }

  private keyUp(event: EventKeyboard) { this.keys.delete(event.keyCode); }
  private mouseDown(event: EventMouse) {
    this.dragging = !this.blocked && (event.getButton() === EventMouse.BUTTON_LEFT || event.getButton() === EventMouse.BUTTON_RIGHT);
  }
  private mouseUp() { this.dragging = false; }
  private mouseMove(event: EventMouse) {
    if (!this.dragging || this.blocked) return;
    this.dragX += event.movementX;
    this.dragY += event.movementY;
  }
  private wheel(event: EventMouse) { if (!this.blocked) this.scroll -= Math.sign(event.getScrollY()); }

  private held(a: KeyCode, b: KeyCode = a) { return Number(this.keys.has(a) || this.keys.has(b)); }

  orbit(rig: CameraRig, dt: number) {
    rig.drag(this.dragX, this.dragY);
    rig.zoom(this.scroll);
    rig.yaw += (this.held(KeyCode.KEY_Q) - (this.usedE ? 0 : this.held(KeyCode.KEY_E))) * CAMERA.keyboardOrbit * dt;
    this.dragX = this.dragY = this.scroll = 0;
  }

  movement(yaw: number) {
    const side = this.held(KeyCode.KEY_D, KeyCode.ARROW_RIGHT) - this.held(KeyCode.KEY_A, KeyCode.ARROW_LEFT) + (this.touch?.side ?? 0);
    const forward = this.held(KeyCode.KEY_W, KeyCode.ARROW_UP) - this.held(KeyCode.KEY_S, KeyCode.ARROW_DOWN) + (this.touch?.forward ?? 0);
    const jump = this.jumpPressed;
    this.jumpPressed = false;
    return { ...cameraMove(side, forward, yaw), jump, run: !!this.touch?.running || !!this.held(KeyCode.SHIFT_LEFT, KeyCode.SHIFT_RIGHT) };
  }
}
