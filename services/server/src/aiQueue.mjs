/**
 * Lightweight in-memory FIFO semaphore for upstream AI concurrency control.
 * Supports aborting queued waiters immediately on client disconnect so cancelled
 * requests never consume a concurrency slot or call upstream.
 */
export class FifoConcurrencyQueue {
  constructor({ maxConcurrent = 4, maxQueue = 16 } = {}) {
    this.maxConcurrent = Math.max(1, Number(maxConcurrent) || 4);
    this.maxQueue = Math.max(0, Number(maxQueue) || 0);
    this.active = 0;
    this.waiters = [];
  }

  get stats() {
    return {
      active: this.active,
      queued: this.waiters.length,
      maxConcurrent: this.maxConcurrent,
      maxQueue: this.maxQueue,
    };
  }

  async acquire(signal) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return this.#createRelease();
    }
    if (this.waiters.length >= this.maxQueue) {
      const error = new Error("AI 请求队列已满，请稍后重试");
      error.code = "QUEUE_FULL";
      throw error;
    }

    return new Promise((resolve, reject) => {
      const entry = {
        settled: false,
        resolve: () => {
          if (entry.settled) return;
          entry.settled = true;
          signal?.removeEventListener("abort", onAbort);
          this.active += 1;
          resolve(this.#createRelease());
        },
        reject: (err) => {
          if (entry.settled) return;
          entry.settled = true;
          signal?.removeEventListener("abort", onAbort);
          reject(err);
        },
      };

      const onAbort = () => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        entry.reject(new DOMException("Aborted", "AbortError"));
      };

      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(entry);
    });
  }

  abortAll() {
    while (this.waiters.length > 0) {
      const next = this.waiters.shift();
      next.reject(new DOMException("Server closing", "AbortError"));
    }
  }

  #createRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active = Math.max(0, this.active - 1);
      while (this.waiters.length > 0 && this.active < this.maxConcurrent) {
        const next = this.waiters.shift();
        if (!next.settled) {
          next.resolve();
          return;
        }
      }
    };
  }
}

/**
 * Global in-flight image byte budget across all active multipart AI requests.
 * Rejects uploads that would exceed the configured memory ceiling with HTTP 503
 * (error.code === "IMAGE_BUDGET_EXCEEDED") before buffering into heap memory.
 */
export class ImageByteBudget {
  constructor({ maxBytes = 36 * 1024 * 1024 } = {}) {
    this.maxBytes = Math.max(1, Number(maxBytes) || 36 * 1024 * 1024);
    this.activeBytes = 0;
  }

  get stats() {
    return {
      activeBytes: this.activeBytes,
      maxBytes: this.maxBytes,
      availableBytes: Math.max(0, this.maxBytes - this.activeBytes),
    };
  }

  canFit(bytes) {
    const needed = Math.max(0, Number(bytes) || 0);
    return this.activeBytes + needed <= this.maxBytes;
  }

  createTracker() {
    let reserved = 0;
    let released = false;
    return {
      get reservedBytes() {
        return reserved;
      },
      reserve: (bytes) => {
        if (released) return;
        const needed = Math.max(0, Number(bytes) || 0);
        if (needed === 0) return;
        if (this.activeBytes + needed > this.maxBytes) {
          const err = new Error("当前图片处理并发内存已达上限，请稍后重试");
          err.code = "IMAGE_BUDGET_EXCEEDED";
          err.statusCode = 503;
          throw err;
        }
        this.activeBytes += needed;
        reserved += needed;
      },
      release: () => {
        if (released) return;
        released = true;
        if (reserved > 0) {
          this.activeBytes = Math.max(0, this.activeBytes - reserved);
          reserved = 0;
        }
      },
    };
  }
}
