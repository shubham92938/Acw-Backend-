/**
 * TEST-ONLY in-memory query shim.
 *
 * Mongo is not always available in CI or in a review sandbox, and the project's
 * automated tests must run without external services. This module implements
 * the small subset of the Mongo query language the API actually uses.
 *
 * It is NOT a database:
 *   - no transactions, no indexes, no durability, single-process only
 *   - it is only ever active when ACW_MEMORY_DB=1 (tests) or NODE_ENV=test
 *
 * Production code must always run against MongoDB. See `src/db/index.js`.
 */

const isOidLike = value =>
  value && typeof value === 'object' && (value._bsontype === 'ObjectId' || value.constructor?.name === 'ObjectId');

const canonical = value => {
  if (value == null) return value;
  if (isOidLike(value)) return String(value);
  if (value instanceof Date) return value.getTime();
  if (Array.isArray(value)) return value.map(canonical);
  return value;
};

export const valuesEqual = (a, b) => {
  if (b instanceof RegExp) return typeof a === 'string' && b.test(a);
  if (a instanceof RegExp) return typeof b === 'string' && a.test(b);
  const left = canonical(a);
  const right = canonical(b);
  if (Array.isArray(left) && !Array.isArray(right)) return left.some(item => valuesEqual(item, right));
  if (left instanceof Object && right instanceof Object && !Array.isArray(left) && !Array.isArray(right)) {
    return String(left) === String(right);
  }
  return left === right;
};

const getPath = (doc, path) =>
  String(path)
    .split('.')
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), doc);

const clone = value => {
  if (value == null) return value;
  if (isOidLike(value)) return value; // immutable
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) out[key] = clone(item);
    return out;
  }
  return value;
};

const compare = (left, right) => {
  const a = canonical(left);
  const b = canonical(right);
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
};

function matchOperators(value, operators, doc) {
  for (const [operator, expected] of Object.entries(operators)) {
    switch (operator) {
      case '$eq':
        if (!valuesEqual(value, expected)) return false;
        break;
      case '$ne':
        if (valuesEqual(value, expected)) return false;
        break;
      case '$in':
        if (!Array.isArray(expected) || !expected.some(item => valuesEqual(value, item))) return false;
        break;
      case '$nin':
        if (Array.isArray(expected) && expected.some(item => valuesEqual(value, item))) return false;
        break;
      case '$gt':
        if (!(value != null && compare(value, expected) > 0)) return false;
        break;
      case '$gte':
        if (!(value != null && compare(value, expected) >= 0)) return false;
        break;
      case '$lt':
        if (!(value != null && compare(value, expected) < 0)) return false;
        break;
      case '$lte':
        if (!(value != null && compare(value, expected) <= 0)) return false;
        break;
      case '$exists':
        if ((value !== undefined) !== Boolean(expected)) return false;
        break;
      case '$regex': {
        const pattern = expected instanceof RegExp ? expected : new RegExp(String(expected), operators.$options || 'i');
        if (typeof value !== 'string' || !pattern.test(value)) return false;
        break;
      }
      case '$options':
        break;
      case '$size':
        if (!Array.isArray(value) || value.length !== expected) return false;
        break;
      case '$all':
        if (!Array.isArray(value) || !expected.every(item => value.some(entry => valuesEqual(entry, item)))) return false;
        break;
      case '$not':
        if (matchOperators(value, expected)) return false;
        break;
      case '$elemMatch':
        if (!Array.isArray(value) || !value.some(entry => matches(entry, expected))) return false;
        break;
      default:
        throw new Error(`memory-db: unsupported operator ${operator}`);
    }
  }
  return true;
}

export function matches(doc, filter = {}) {
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$and') {
      if (!expected.every(part => matches(doc, part))) return false;
      continue;
    }
    if (key === '$or') {
      if (!expected.some(part => matches(doc, part))) return false;
      continue;
    }
    if (key === '$nor') {
      if (expected.some(part => matches(doc, part))) return false;
      continue;
    }
    const value = getPath(doc, key);
    const isOperatorObject =
      expected && typeof expected === 'object' && !isOidLike(expected) && !Array.isArray(expected) && !(expected instanceof Date) && Object.keys(expected).some(k => k.startsWith('$'));
    if (isOperatorObject) {
      if (!matchOperators(value, expected, doc)) return false;
    } else if (!valuesEqual(value, expected)) {
      return false;
    }
  }
  return true;
}

const setPath = (doc, path, value) => {
  const parts = String(path).split('.');
  let cursor = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cursor[parts[i]] == null || typeof cursor[parts[i]] !== 'object') cursor[parts[i]] = {};
    cursor = cursor[parts[i]];
  }
  cursor[parts.at(-1)] = value;
};

const unsetPath = (doc, path) => {
  const parts = String(path).split('.');
  let cursor = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (cursor[parts[i]] == null) return;
    cursor = cursor[parts[i]];
  }
  delete cursor[parts.at(-1)];
};

export function applyUpdate(doc, update = {}) {
  for (const [operator, payload] of Object.entries(update)) {
    switch (operator) {
      case '$set':
        for (const [path, value] of Object.entries(payload)) setPath(doc, path, clone(value));
        break;
      case '$setOnInsert':
        break;
      case '$unset':
        for (const path of Object.keys(payload)) unsetPath(doc, path);
        break;
      case '$inc':
        for (const [path, value] of Object.entries(payload)) setPath(doc, path, (Number(getPath(doc, path)) || 0) + Number(value));
        break;
      case '$push':
        for (const [path, value] of Object.entries(payload)) {
          const current = getPath(doc, path);
          const list = Array.isArray(current) ? current : [];
          if (value && typeof value === 'object' && '$each' in value) list.push(...value.$each.map(clone));
          else list.push(clone(value));
          setPath(doc, path, list);
        }
        break;
      case '$addToSet':
        for (const [path, value] of Object.entries(payload)) {
          const current = getPath(doc, path);
          const list = Array.isArray(current) ? current : [];
          if (!list.some(item => valuesEqual(item, value))) list.push(clone(value));
          setPath(doc, path, list);
        }
        break;
      case '$pull':
        for (const [path, value] of Object.entries(payload)) {
          const current = getPath(doc, path);
          if (Array.isArray(current)) setPath(doc, path, current.filter(item => !valuesEqual(item, value)));
        }
        break;
      default:
        throw new Error(`memory-db: unsupported update operator ${operator}`);
    }
  }
  return doc;
}

export class MemoryCollection {
  constructor(name) {
    this.name = name;
    this.docs = new Map();
  }

  insert(doc) {
    this.docs.set(String(doc._id), doc);
    return doc;
  }

  remove(id) {
    this.docs.delete(String(id));
  }

  all() {
    return [...this.docs.values()];
  }
}

export const memoryStore = new Map();

export function memoryCollection(name) {
  if (!memoryStore.has(name)) memoryStore.set(name, new MemoryCollection(name));
  return memoryStore.get(name);
}

export function clearMemoryStore() {
  for (const collection of memoryStore.values()) collection.docs.clear();
}

export { clone, getPath };
