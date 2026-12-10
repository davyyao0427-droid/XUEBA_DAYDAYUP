import { _decorator, Camera, Color, Component, Material, Node, Vec3 } from 'cc';
import { CAMERA } from '../core/Constants';
import { CameraRig } from '../core/CameraRig';
import { Collision } from '../core/Collision';
import { PlazaMotion } from '../core/PlazaMotion';
import { PLAZA, plazaDirection, plazaFacing, plazaSpawn, type PlazaPose } from '../core/PlazaState';
import { PlayerMotor } from '../core/PlayerMotor';
import { ForestMeshView } from './ForestMeshView';
import { InputState } from './InputState';

const { ccclass, executionOrder } = _decorator;
const half = PLAZA.halfSizeCm / 100;
type Point = [number, number];

function paving() {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  function vertex(x: number, y: number, z: number, rgb: number, brightness = 1) {
    positions.push(x, y, z);
    colors.push((rgb >> 16) / 255 * brightness, ((rgb >> 8) & 255) / 255 * brightness,
      (rgb & 255) / 255 * brightness, 1);
  }
  // Positive turns in X/Z face down in Cocos. Reverse the fan for top-facing tiles.
  function tile(points: Point[], y: number, rgb: number) {
    const first = positions.length / 3;
    for (const [x, z] of points) vertex(x, y, z, rgb);
    for (let i = 1; i < points.length - 1; i++) indices.push(first, first + i + 1, first + i);
  }
  function rect(x: number, z: number, w: number, h: number, y: number, rgb: number) {
    tile([[x-w,z-h], [x+w,z-h], [x+w,z+h], [x-w,z+h]], y, rgb);
  }
  function circle(x: number, z: number, r: number, sides: number, y: number, rgb: number) {
    tile(Array.from({ length: sides }, (_, i) => {
      const a = 2 * Math.PI * i / sides;
      return [x + r * Math.cos(a), z + r * Math.sin(a)];
    }), y, rgb);
  }
  function post(x: number, z: number, w: number, h: number, top: number, rgb: number) {
    const corners: Point[] = [[x-w,z-h],[x+w,z-h],[x+w,z+h],[x-w,z+h]];
    tile(corners, top, rgb);
    corners.forEach(([ax, az], i) => {
      const [bx, bz] = corners[(i+1)%4];
      const first = positions.length / 3, shade = [.75,.9,.81,.68][i];
      vertex(ax,top,az,rgb,shade); vertex(bx,top,bz,rgb,shade);
      vertex(bx,0,bz,rgb,shade); vertex(ax,0,az,rgb,shade);
      indices.push(first, first+1, first+2, first, first+2, first+3);
    });
  }
  const grout = 0xc9bea8, ivory = 0xf9edce, teal = 0x4e938b, ochre = 0xe4ac63, clay = 0xc58060;
  rect(0,0,half+2,half+2,-.08,0x477f79);
  rect(0,0,half,half,0,grout);
  const stone = [0xe6d9be,0xe9ddc4,0xe3d6bd,0xe8dbc0,0xe5d8c0];
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    rect((x+.5)*2.5-half, (z+.5)*2.5-half, 1.235,1.235,.006,stone[(x*7+z*3)%stone.length]);
  }
  // An inlaid octagonal compass and twenty brass markers mark the central court.
  for (const [radius, lift, rgb] of [[6.6,.018,clay],[6.45,.027,ivory],[6.15,.035,teal],[5.98,.043,0xa9c9b2]]) {
    circle(0,0,radius,8,lift,rgb);
  }
  for (let i=0; i<8; i++) {
    const a = i*Math.PI/4, r = i%2 ? 3.5 : 5.45;
    const dx = Math.cos(a), dz = Math.sin(a);
    tile([[0,0],[dz*.7,-dx*.7],[dx*r,dz*r]],.052,ivory);
    tile([[0,0],[dx*r,dz*r],[-dz*.7,dx*.7]],.052,i%2 ? teal : ochre);
  }
  circle(0,0,.85,8,.064,clay); circle(0,0,.57,8,.071,ivory);
  for (let i=0; i<PLAZA.capacity; i++) {
    const spawn = plazaSpawn(i), x = spawn.x/100, z = spawn.z/100;
    circle(x,z,.6,8,.022,grout); circle(x,z,.51,8,.029,ivory);
    circle(x,z,.37,4,.037,teal); circle(x,z,.17,4,.043,ochre);
  }
  for (const side of [-1,1]) {
    rect(0,side*(half-.58),half,.42,.02,clay);
    rect(side*(half-.58),0,.42,half,.022,clay);
    rect(0,side*(half-1.28),half-1.2,.07,.025,ochre);
    rect(side*(half-1.28),0,.07,half-1.2,.026,ochre);
    for (let t=-18; t<=18; t+=4) {
      const edge=side*(half+.36);
      post(t,edge,1.96,.22,.42,0xa3c0a9); post(edge,t,.22,1.96,.42,0xa3c0a9);
      post(t,edge,.32,.33,.81,0xf1d9a9); post(edge,t,.33,.32,.81,0xf1d9a9);
    }
  }
  return { positions, colors, indices };
}

@ccclass('PlazaWorld')
@executionOrder(-20)
export class PlazaWorld extends Component {
  readonly collision = new Collision(() => 0, [], [], half);
  private controls!: InputState;
  private camera!: Camera;
  private rig!: CameraRig;
  private motor!: PlayerMotor;
  private readonly look = new Vec3();
  private readonly motion = new PlazaMotion();

  get yaw() { return this.rig.yaw; }
  private get motorPose(): PlazaPose {
    return { x: Math.round(this.motor.x * 100), z: Math.round(this.motor.z * 100),
      d: plazaDirection(this.motor.fx, this.motor.fz), m: Number(this.motor.speed > 1e-5) };
  }
  get pose() { return this.motion.display(this.motorPose, performance.now()); }
  nextMove(now: number) { return this.motion.nextMove(this.motorPose, now); }

  correct(x: number, z: number) {
    const now = performance.now();
    const displayed = this.motion.display(this.motorPose, now);
    this.motor.teleport(x / 100, z / 100);
    const target = this.motorPose;
    this.motion.correct(displayed, target.x, target.z, now);
  }

  open(controls: InputState, camera: Camera) {
    this.controls = controls;
    this.camera = camera;
    camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new Color('#bad9cc');
    camera.fov = CAMERA.fov; camera.near = CAMERA.near; camera.far = CAMERA.far;
    this.node.scene.globals.fog.enabled = false;
    this.node.scene.globals.skybox.enabled = false;
    const ground = new Node('PlazaPaving');
    this.node.addChild(ground);
    const material = new Material();
    material.initialize({ effectName: 'builtin-unlit', defines: { USE_VERTEX_COLOR: true } });
    ground.addComponent(ForestMeshView).draw(paving(), material);
    this.motor = new PlayerMotor(this.collision, 0, 0);
    this.spawn(plazaSpawn(0));
  }
  spawn(pose: PlazaPose) {
    this.motor.teleport(pose.x / 100, pose.z / 100);
    const facing = plazaFacing(pose.d);
    this.motor.fx = facing.x; this.motor.fz = facing.z;
    this.motion.reset(this.motorPose, performance.now());
    this.rig = new CameraRig(this.motor);
    this.rig.yaw = Math.atan2(pose.x, pose.z);
    this.rig.pitch = .7; this.rig.distance = 15;
    this.positionCamera(0);
  }
  protected update(dt: number) {
    if (!this.rig || this.controls.blocked) return;
    this.controls.orbit(this.rig, dt);
    const { x, z, run } = this.controls.movement(this.rig.yaw);
    this.motor.update(dt, { x, z, run });
    this.positionCamera(dt);
  }
  private positionCamera(dt: number) {
    const pose = this.pose;
    const { eye, look } = this.rig.update({ x: pose.x / 100, y: this.motor.y, z: pose.z / 100 }, dt, this.collision.height);
    this.camera.node.setWorldPosition(eye.x, eye.y, eye.z);
    this.camera.node.lookAt(this.look.set(look.x, look.y, look.z));
  }
}
