import { Asset, assetManager, AssetManager, JsonAsset, resources, Texture2D } from 'cc';
import { companionSheet, trainerSheet, type TrainerManifest, type CompanionManifest } from '../core/ActorAnimation';

export function load<T extends Asset>(path: string, type: new () => T, bundle: AssetManager.Bundle = resources): Promise<T> {
  return new Promise((resolve, reject) => bundle.load(path, type, (error, asset) =>
    error ? reject(error) : resolve(asset)));
}

export function loadBundle(name: string): Promise<AssetManager.Bundle> {
  return new Promise((resolve, reject) => assetManager.loadBundle(name, (error, bundle) =>
    error ? reject(error) : resolve(bundle)));
}

// The forest also needs the portrait. Both worlds resolve the same manifest and atlas.
export async function trainerArt(skin: string, id: string, bundle: AssetManager.Bundle, read = load) {
  const manifest = await read(skin + '/manifest', JsonAsset, bundle);
  const sheet = trainerSheet(manifest.json as TrainerManifest, id);
  const profiles = manifest.json!.characters as { id: string; label: string; portrait: string }[];
  const profile = profiles.find(c => c.id === id)!;
  const resourcePath = (png: string) => skin + '/' + png.replace(/\.png$/, '/texture');
  const texture = await read(resourcePath(sheet.atlas), Texture2D, bundle);
  return { sheet, texture, portraitPath: resourcePath(profile.portrait), name: profile.label };
}

export async function loadCompanionArt(no: number, bundle: AssetManager.Bundle, read = load) {
  const [manifest, texture] = await Promise.all([
    read(no + '/animations', JsonAsset, bundle), read(no + '/all_128/texture', Texture2D, bundle),
  ]);
  return { sheet: companionSheet(manifest.json as CompanionManifest, no), texture };
}
