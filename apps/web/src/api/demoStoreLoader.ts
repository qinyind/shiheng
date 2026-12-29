import type { demoStore as DemoStoreInstance } from "./mockServer";

export type DemoStore = typeof DemoStoreInstance;

let cachedDemoStore: DemoStore | null = null;
let demoStorePromise: Promise<DemoStore> | null = null;

export function getLoadedDemoStore(): DemoStore | null {
  return cachedDemoStore;
}

export function loadDemoStore(): Promise<DemoStore> {
  if (cachedDemoStore) {
    return Promise.resolve(cachedDemoStore);
  }
  if (!demoStorePromise) {
    demoStorePromise = import("./mockServer").then((m) => {
      cachedDemoStore = m.demoStore;
      return m.demoStore;
    });
  }
  return demoStorePromise;
}
