/**
 * Cursor-like query builder with a chainable API that is the same for MongoDB
 * and the test-only memory adapter:
 *
 *   await db.collection('customers').find(filter).sort({ createdAt: -1 }).limit(10).toArray()
 *   const one = await db.collection('customers').findOne(filter)
 *
 * Mongoose was deliberately not used: see docs/ARCHITECTURE.md § "Why raw
 * MongoDB driver + zod". In short — zod already owns validation, we want real
 * transactions and `$expr` atomic guards, and the driver keeps the surface small.
 */
import { clone } from './memoryStore.js';

export class RealCursor {
  constructor(collection, filter) {
    this.collection = collection;
    this.filter = filter || {};
    this.options = { projection: undefined, sort: undefined, skip: 0, limit: 0 };
  }

  sort(spec) {
    this.options.sort = spec;
    return this;
  }

  skip(count) {
    this.options.skip = Math.max(0, Number(count) || 0);
    return this;
  }

  limit(count) {
    this.options.limit = Math.max(0, Number(count) || 0);
    return this;
  }

  project(spec) {
    this.options.projection = spec;
    return this;
  }

  async toArray() {
    let cursor = this.collection.native.find(this.filter, { projection: this.options.projection });
    if (this.options.sort) cursor = cursor.sort(this.options.sort);
    if (this.options.skip) cursor = cursor.skip(this.options.skip);
    if (this.options.limit) cursor = cursor.limit(this.options.limit);
    return cursor.toArray();
  }

  then(resolve, reject) {
    return this.toArray().then(resolve, reject);
  }
}

/** Minimal Mongo-like surface used by the memory adapter. */
export class MemoryCursor {
  constructor(collection, filter) {
    this.collection = collection;
    this.filter = filter || {};
    this.options = { sort: undefined, skip: 0, limit: 0 };
  }

  sort(spec) {
    this.options.sort = spec;
    return this;
  }

  skip(count) {
    this.options.skip = Math.max(0, Number(count) || 0);
    return this;
  }

  limit(count) {
    this.options.limit = Math.max(0, Number(count) || 0);
    return this;
  }

  project() {
    return this;
  }

  async toArray() {
    const { matches } = await import('./memoryStore.js');
    let rows = this.collection.all().filter(doc => matches(doc, this.filter));
    if (this.options.sort) {
      const entries = Object.entries(this.options.sort);
      rows = [...rows].sort((a, b) => {
        for (const [key, direction] of entries) {
          const left = a[key] == null ? '' : a[key];
          const right = b[key] == null ? '' : b[key];
          if (left < right) return direction >= 0 ? -1 : 1;
          if (left > right) return direction >= 0 ? 1 : -1;
        }
        return 0;
      });
    }
    if (this.options.skip) rows = rows.slice(this.options.skip);
    if (this.options.limit) rows = rows.slice(0, this.options.limit);
    return rows.map(clone);
  }

  then(resolve, reject) {
    return this.toArray().then(resolve, reject);
  }
}
