// Bundles are shared with the forest. Each plaza owns one reference to each asset it loads.
interface CountedAsset { addRef(): unknown; decRef(): unknown }

export class PlazaActorCache {
  private requests = new Map<string, Promise<CountedAsset>>();
  private held = new Set<CountedAsset>();
  private closed = false;

  load<T extends CountedAsset>(key: string, fetch: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Plaza assets disposed'));
    const existing = this.requests.get(key);
    if (existing) return existing as Promise<T>;
    const request = fetch().then(asset => {
      if (!this.held.has(asset)) {
        asset.addRef();
        if (this.closed) asset.decRef();
        else this.held.add(asset);
      }
      return asset;
    });
    this.requests.set(key, request);
    return request;
  }

  dispose() {
    this.closed = true;
    for (const asset of this.held) asset.decRef();
    this.held.clear();
    this.requests.clear();
  }
}
