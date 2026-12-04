import { Director, director, native, sys } from 'cc';
import { NATIVE } from 'cc/env';
import { createForestBridge, decodeLaunch, type ForestLaunch } from './ForestBridge';

export const androidForest = NATIVE && sys.os === sys.OS.ANDROID;
const hostClass = 'cn/xueba/client/game/ForestBridge';
const hosted = androidForest && native.fileUtils.isFileExist('xueba-forest-host');

export const forestHost = hosted ? createForestBridge(message =>
  native.reflection.callStaticMethod(hostClass, 'dispatch', '(Ljava/lang/String;)Ljava/lang/String;', message) as string) : null;

let launch: ForestLaunch | undefined;
export function forestLaunch() {
  if (!hosted) return undefined;
  launch ??= decodeLaunch(native.reflection.callStaticMethod(hostClass, 'consumeLaunch', '()Ljava/lang/String;') as string);
  return launch;
}

export function forestFirstFrame() {
  if (!androidForest) return;
  director.once(Director.EVENT_AFTER_DRAW, () => {
    console.info('F06_FOREST_FIRST_FRAME');
    if (hosted) native.reflection.callStaticMethod(hostClass, 'sceneReady', '()V');
  });
}

export function forestStartupFailed() {
  if (hosted) native.reflection.callStaticMethod(hostClass, 'sceneFailed', '()V');
}
