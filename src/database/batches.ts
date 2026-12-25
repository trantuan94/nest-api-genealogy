/**
 * `items` a thousand at a time, for a multi-row INSERT or an id list: one
 * statement takes at most 65,535 parameters.
 */
export function* inBatches<T>(items: T[], size = 1000): Generator<T[]> {
  for (let start = 0; start < items.length; start += size) {
    yield items.slice(start, start + size);
  }
}
