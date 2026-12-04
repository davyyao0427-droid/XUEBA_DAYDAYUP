// The camera orbits from +Z. Row zero faces it; the next row is screen-right and towards it.
export function dirRow(x: number, z: number, yaw: number): number {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const right = x * cos - z * sin, toward = x * sin + z * cos;
  return (Math.round(Math.atan2(right, toward) / (Math.PI / 4)) + 8) % 8;
}

export function cameraMove(side: number, forward: number, yaw: number) {
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  return { x: cos * side - sin * forward, z: -sin * side - cos * forward };
}
