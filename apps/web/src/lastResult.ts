/** Share one result between consumers of immutable editor snapshots.
 * Retaining only the last input avoids caching a routing graph per undo step. */
export function lastResult<A extends unknown[], R>(
  calculate: (...args: A) => R,
): ((...args: A) => R) & { prime: (value: R, ...args: A) => void } {
  let last: { args: A; value: R } | undefined;
  const get = (...args: A): R => {
    if (
      last &&
      args.length === last.args.length &&
      last.args.every((v, i) => Object.is(v, args[i]))
    )
      return last.value;
    const value = calculate(...args);
    last = { args, value };
    return value;
  };
  /** Výsledek spočítaný jinde (Web Worker) pro stejné vstupy. */
  const prime = (value: R, ...args: A) => {
    last = { args, value };
  };
  return Object.assign(get, { prime });
}
