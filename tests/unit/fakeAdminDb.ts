/** Just enough of the Admin SDK's Firestore, in memory, to run `GET /api/tick` in a unit test. */
import { Timestamp } from "firebase-admin/firestore";

type Data = Record<string, unknown>;

const isServerTime = (v: unknown) => (v as { constructor?: { name?: string } } | null)?.constructor?.name === "ServerTimestampTransform";
const comparable = (v: unknown) => (v instanceof Timestamp ? v.toMillis() : v) as string | number | boolean | null;

export class FakeDb {
  readonly docs = new Map<string, Data>();
  /** Throws inside reads of this collection or document path: a job that fails. */
  failOn: string | null = null;
  private nextId = 0;
  private version = 0;

  private write(path: string, data: Data, merge: boolean) {
    this.version += 1;
    const next: Data = merge ? { ...this.docs.get(path) } : {};
    for (const [key, raw] of Object.entries(data)) {
      const value = isServerTime(raw) ? Timestamp.now() : raw;
      const [head, tail] = key.split(".") as [string, string | undefined];
      if (merge && tail) next[head] = { ...(next[head] as Data | undefined), [tail]: value };
      else next[key] = value;
    }
    this.docs.set(path, next);
  }

  doc(path: string) {
    const snapshot = () => ({ exists: this.docs.has(path), id: path.split("/").pop()!, ref, data: () => this.docs.get(path) });
    const ref = {
      path,
      id: path.split("/").pop()!,
      get: async () => {
        if (this.failOn === path) throw new Error(`unavailable: ${path}`);
        const snap = snapshot();
        await Promise.resolve(); // a real read takes a moment: overlapping ticks interleave here
        return snap;
      },
      create: async (data: Data) => {
        if (this.docs.has(path)) throw Object.assign(new Error("already exists"), { code: 6 });
        this.write(path, data, false);
      },
      set: async (data: Data) => this.write(path, data, false),
      update: async (data: Data) => this.write(path, data, true),
      delete: async () => {
        this.version += 1;
        this.docs.delete(path);
      },
      collection: (name: string) => this.collection(`${path}/${name}`),
    };
    return ref;
  }

  collection(name: string) {
    const depth = name.split("/").length + 1;
    type Filter = (d: Data) => boolean;
    const query = (filters: Filter[], order: string | null, desc: boolean, after: unknown, max: number) => {
      const rows = () => {
        let out = [...this.docs.entries()].filter(([p, d]) => p.startsWith(`${name}/`) && p.split("/").length === depth && filters.every((f) => f(d)));
        if (order) out = out.sort(([, a], [, b]) => (comparable(a[order])! < comparable(b[order])! ? -1 : 1) * (desc ? -1 : 1));
        if (order && after !== undefined) out = out.filter(([, d]) => comparable(d[order])! > comparable(after)!);
        return out.slice(0, max);
      };
      return {
        where: (field: string, op: string, value: unknown) =>
          query(
            [
              ...filters,
              (d) => {
                const a = comparable(d[field] ?? null);
                const b = comparable(value);
                if (op === "==") return a === b;
                if (a === null || b === null) return false;
                return op === "<" ? a < b : op === "<=" ? a <= b : op === ">=" ? a >= b : a > b;
              },
            ],
            order,
            desc,
            after,
            max,
          ),
        orderBy: (field: string, dir?: string) => query(filters, field, dir === "desc", after, max),
        startAfter: (value: unknown) => query(filters, order, desc, value, max),
        limit: (n: number) => query(filters, order, desc, after, n),
        offset: () => query(filters, order, desc, after, 0),
        count: () => ({ get: async () => ({ data: () => ({ count: rows().length }) }) }),
        get: async () => {
          if (this.failOn === name) throw new Error(`unavailable: ${name}`);
          const docs = rows().map(([p, d]) => ({ id: p.split("/").pop()!, ref: this.doc(p), data: () => d }));
          return { docs, size: docs.length, empty: docs.length === 0 };
        },
      };
    };
    return {
      ...query([], null, false, undefined, Infinity),
      doc: (id = `auto${(this.nextId += 1)}`) => this.doc(`${name}/${id}`),
      add: async (data: Data) => {
        const ref = this.doc(`${name}/auto${(this.nextId += 1)}`);
        await ref.set(data);
        return ref;
      },
    };
  }

  /** Reads, then commits all writes at once; runs again when anything changed in between. */
  async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
    for (;;) {
      const read = this.version;
      const writes: Array<() => void> = [];
      const result = await fn({
        get: (ref: { get: () => Promise<unknown> }) => ref.get(),
        create: (ref: { path: string }, data: Data) => void writes.push(() => this.write(ref.path, data, false)),
        update: (ref: { path: string }, data: Data) => void writes.push(() => this.write(ref.path, data, true)),
      });
      await Promise.resolve();
      if (this.version !== read) continue;
      writes.forEach((w) => w());
      return result;
    }
  }

  ids(collection: string) {
    return [...this.docs.keys()].filter((p) => p.startsWith(`${collection}/`) && p.split("/").length === collection.split("/").length + 1).map((p) => p.split("/").pop()!);
  }
}
