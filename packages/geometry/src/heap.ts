/** Prioritní fronta stavů pro Dijkstrův algoritmus; při stejné ceně rozhoduje nižší číslo stavu. */
export class Heap {
  private readonly a: { s: number; cost: number }[] = [];
  get size() {
    return this.a.length;
  }
  private less(i: number, j: number) {
    const x = this.a[i]!;
    const y = this.a[j]!;
    return x.cost < y.cost || (x.cost === y.cost && x.s < y.s);
  }
  private swap(i: number, j: number) {
    [this.a[i], this.a[j]] = [this.a[j]!, this.a[i]!];
  }
  push(s: number, cost: number) {
    this.a.push({ s, cost });
    let i = this.a.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (!this.less(i, j)) break;
      this.swap(i, j);
      i = j;
    }
  }
  pop() {
    const top = this.a[0]!;
    const last = this.a.pop()!;
    if (!this.a.length) return top;
    this.a[0] = last;
    for (let i = 0; ;) {
      let m = i;
      for (const c of [2 * i + 1, 2 * i + 2]) if (c < this.a.length && this.less(c, m)) m = c;
      if (m === i) return top;
      this.swap(i, m);
      i = m;
    }
  }
}
