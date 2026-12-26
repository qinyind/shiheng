afterEach(() => {
  if (typeof globalThis.__resetMealStoreTimers === "function") {
    globalThis.__resetMealStoreTimers();
  }
});
