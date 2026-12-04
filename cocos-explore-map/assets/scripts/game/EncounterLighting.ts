import { Camera, Color, DirectionalLight } from 'cc';
import { ENCOUNTER_LOOK as LOOK } from '../core/Constants';
import type { EnemyWorld } from '../core/EnemyWorld';

export class EncounterLighting {
  private readonly camera: Camera;
  private readonly light: DirectionalLight;
  private readonly haze: Color;
  private readonly sun: Color;
  private readonly near: number;
  private readonly far: number;
  private readonly illuminance: number;
  private kind?: 'fog' | 'storm' | 'eclipse';
  private fogTarget = new Color();
  private sunTarget = new Color();
  private mixed = new Color();
  private strength = 0;

  constructor(camera: Camera, light: DirectionalLight) {
    this.camera = camera;
    this.light = light;
    const fog = camera.node.scene!.globals.fog;
    this.haze = fog.fogColor.clone();
    this.sun = light.color.clone();
    this.near = fog.fogStart;
    this.far = fog.fogEnd;
    this.illuminance = light.illuminance;
  }

  update(weather: EnemyWorld['weather']) {
    const key = weather?.kind ?? this.kind;
    if (!key) return;
    const look = LOOK[key];
    if (this.kind !== key) {
      this.fogTarget.fromHEX(look.haze);
      this.sunTarget.fromHEX(look.sun);
    }
    this.kind = weather?.kind;
    const k = weather
      ? Math.max(0, Math.min(1, (weather.duration - weather.left) / LOOK.fade, weather.left / LOOK.fade))
      : 0;
    if (k === this.strength) return;
    this.strength = k;
    const fog = this.camera.node.scene!.globals.fog;
    fog.fogStart = this.near + k * (look.near - this.near);
    fog.fogEnd = this.far + k * (look.far - this.far);
    Color.lerp(this.mixed, this.haze, this.fogTarget, k);
    fog.fogColor = this.mixed;
    this.camera.clearColor = this.mixed;
    Color.lerp(this.mixed, this.sun, this.sunTarget, k);
    this.light.color = this.mixed;
    this.light.illuminance = this.illuminance * (1 - k * (1 - look.light));
  }
}
