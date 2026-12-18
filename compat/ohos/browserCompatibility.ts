export function installBrowserCompatibility() {
  if (typeof Map.groupBy !== "function") {
    Object.defineProperty(Map, "groupBy", {
      configurable: true,
      writable: true,
      enumerable: false,
      value: {
        groupBy(items: Iterable<unknown>, callback: (value: unknown, index: number) => unknown) {
          if (items == null || typeof callback !== "function") throw new TypeError("Map.groupBy requires an iterable and a callback");
          const groups = new Map<unknown, unknown[]>();
          let index = 0;
          for (const value of items) {
            if (index >= Number.MAX_SAFE_INTEGER) throw new TypeError("Map.groupBy input is too large");
            const key = callback(value, index++);
            const group = groups.get(key);
            if (group) group.push(value);
            else groups.set(key, [value]);
          }
          return groups;
        },
      }.groupBy,
    });
  }

  if (typeof URL.canParse !== "function") {
    Object.defineProperty(URL, "canParse", {
      configurable: true,
      writable: true,
      enumerable: true,
      value: {
        canParse(input: unknown, base: unknown = undefined) {
          if (!arguments.length) throw new TypeError("URL.canParse requires a URL");
          // Web IDL 的字符串转换错误必须抛出；只有 URL 解析失败返回 false。
          const url = `${input}`;
          const baseUrl = base === undefined ? undefined : `${base}`;
          try { new URL(url, baseUrl); return true; }
          catch { return false; }
        },
      }.canParse,
    });
  }

  if (typeof Promise.withResolvers !== "function") {
    Object.defineProperty(Promise, "withResolvers", {
      configurable: true,
      writable: true,
      enumerable: false,
      value: {
        withResolvers(this: new (executor: (resolve: unknown, reject: unknown) => void) => unknown) {
          let resolve: unknown, reject: unknown;
          const promise = new this((resolveValue, rejectValue) => {
            if (resolve !== undefined || reject !== undefined) throw new TypeError("Promise executor was called more than once");
            resolve = resolveValue;
            reject = rejectValue;
          });
          if (typeof resolve !== "function" || typeof reject !== "function") throw new TypeError("Promise constructor did not provide resolver functions");
          return { promise, resolve, reject };
        },
      }.withResolvers,
    });
  }
}
