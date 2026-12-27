/** Share one result between consumers of immutable editor snapshots.
 * Retaining only the last input avoids caching a routing graph per undo step. */
export function lastResult<A extends unknown[], R>(calculate: (...args: A) => R) {
  let last: { args: A; value: R } | undefined;
  return (...args: A): R => {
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
}
