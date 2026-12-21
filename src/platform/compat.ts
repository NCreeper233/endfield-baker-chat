// Android WebViews at the project's Chrome 87 build target lack these APIs.
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value(this: unknown[], index: number) {
      const offset = Math.trunc(index) || 0;
      const i = offset < 0 ? this.length + offset : offset;
      return i < 0 || i >= this.length ? undefined : this[i];
    },
  });
}
if (!AbortSignal.prototype.throwIfAborted) {
  Object.defineProperty(AbortSignal.prototype, "throwIfAborted", {
    configurable: true,
    writable: true,
    value(this: AbortSignal) {
      if (this.aborted)
        throw this.reason ?? new DOMException("已停止", "AbortError");
    },
  });
}
