/**
 * Database facade.
 *
 * `getDb()` returns a tiny, uniform interface:
 *
 *   collection.findOne(filter)
 *   collection.find(filter) -> chainable cursor
 *   collection.countDocuments(filter)
 *   collection.insertOne(doc)
 *   collection.findOneAndUpdate(filter, update, { returnDocument: 'after' })
 *   collection.updateOne(filter, update)
 *   collection.deleteOne(filter)
 *   withTransaction(fn)
 *
 * Two adapters: MongoDB (production & integration) and an in-memory shim used
 * ONLY by automated tests so the suite runs without an external service.
 */
import { MongoClient, ObjectId } from 'mongodb';
import { MemoryCollection, memoryCollection, applyUpdate, matches, clone } from './memoryStore.js';
import { RealCursor, MemoryCursor } from './cursor.js';

let state = { mode: null, client: null, db: null, uri: null };

export const isMemoryMode = () => state.mode === 'memory';

class MongoCollectionAdapter {
  constructor(native) {
    this.native = native;
  }
  async findOne(filter = {}, options = {}) {
    return this.native.findOne(filter, options);
  }
  find(filter = {}) {
    return new RealCursor(this, filter);
  }
  async countDocuments(filter = {}) {
    return this.native.countDocuments(filter);
  }
  async insertOne(doc) {
    const result = await this.native.insertOne(doc);
    return { insertedId: result.insertedId, acknowledged: result.acknowledged };
  }
  async findOneAndUpdate(filter, update, options = {}) {
    return this.native.findOneAndUpdate(filter, update, { ...options, includeResultMetadata: false });
  }
  async updateOne(filter, update) {
    return this.native.updateOne(filter, update);
  }
  async deleteOne(filter) {
    return this.native.deleteOne(filter);
  }
  async distinct(field, filter = {}) {
    return this.native.distinct(field, filter);
  }
  async createIndexes(specs) {
    return this.native.createIndexes(specs);
  }
}

class MemoryCollectionAdapter {
  constructor(name) {
    this.collection = memoryCollection(name);
  }
  all() {
    return this.collection.all();
  }
  async findOne(filter = {}) {
    return clone(this.collection.all().find(doc => matches(doc, filter)) ?? null);
  }
  find(filter = {}) {
    return new MemoryCursor(this.collection, filter);
  }
  async countDocuments(filter = {}) {
    return this.collection.all().filter(doc => matches(doc, filter)).length;
  }
  async insertOne(doc) {
    this.collection.insert(clone(doc));
    return { insertedId: doc._id, acknowledged: true };
  }
  async findOneAndUpdate(filter, update, options = {}) {
    const existing = this.collection.all().find(doc => matches(doc, filter));
    if (!existing) return null;
    const before = clone(existing);
    if (update.$setOnInsert) {
      // no upsert support: insert-only filters are never used with upsert here
    }
    applyUpdate(existing, update);
    if (options.upsert) {
      // mutation of existing doc is enough
    }
    return options.returnDocument === 'before' ? before : clone(existing);
  }
  async updateOne(filter, update) {
    const existing = this.collection.all().find(doc => matches(doc, filter));
    if (!existing) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(existing, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
  async deleteOne(filter) {
    const existing = this.collection.all().find(doc => matches(doc, filter));
    if (!existing) return { deletedCount: 0 };
    this.collection.remove(existing._id);
    return { deletedCount: 1 };
  }
  async distinct(field, filter = {}) {
    const values = this.collection
      .all()
      .filter(doc => matches(doc, filter))
      .map(doc => doc[field]);
    return [...new Set(values.map(String))];
  }
  async createIndexes() {
    return [];
  }
}

/**
 * Default metadata every document carries. Kept here so both adapters agree.
 * @returns {{createdAt: Date, updatedAt: Date}}
 */
export const timestamps = (now = new Date()) => ({ createdAt: now, updatedAt: now });

export async function connect(config) {
  if (state.mode) return state;
  const { env } = config;
  if (process.env.ACW_MEMORY_DB === '1' || config.isTest) {
    state = { mode: 'memory', client: null, db: null, uri: 'memory://' };
    return state;
  }
  const client = new MongoClient(env.MONGODB_URI, {
    serverSelectionTimeoutMS: env.MONGODB_SERVER_SELECTION_TIMEOUT_MS,
    retryWrites: true
  });
  await client.connect();

  // Prefer MONGODB_DB_NAME; otherwise the path component of the URI. Never let
  // the driver silently fall back to its "test" database.
  const fromUri = (() => {
    const match = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?/]+)/.exec(env.MONGODB_URI);
    return match ? decodeURIComponent(match[1]) : '';
  })();
  const dbName = (env.MONGODB_DB_NAME || fromUri || '').trim();
  if (!dbName) {
    await client.close();
    throw new Error(
      'No MongoDB database name configured. Set MONGODB_DB_NAME, or include it in MONGODB_URI (…mongodb.net/acw?retryWrites=true).'
    );
  }
  const db = client.db(dbName);
  state = {
    mode: 'mongo',
    client,
    db,
    dbName,
    uri: env.MONGODB_URI.replace(/\/\/([^@/]+)@/, '//***@')
  };
  return state;
}

export async function disconnect({ resetMemory = false } = {}) {
  if (state.mode === 'mongo' && state.client) await state.client.close();
  if (resetMemory) {
    const { clearMemoryStore } = await import('./memoryStore.js');
    clearMemoryStore();
  }
  state = { mode: null, client: null, db: null, uri: null };
}

const ensureConnected = () => {
  if (!state.mode) throw new Error('Database not connected. Call connect() during startup.');
};

export function collection(name) {
  ensureConnected();
  if (state.mode === 'memory') return new MemoryCollectionAdapter(name);
  return new MongoCollectionAdapter(state.db.collection(name));
}

/**
 * Runs `fn(session)` inside a transaction when MongoDB supports it.
 * In memory mode it just runs the function (documented limitation).
 */
export async function withTransaction(fn) {
  ensureConnected();
  if (state.mode === 'memory') return fn(null);
  const session = state.client.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

export const databaseName = () => state.dbName || null;

export async function ping() {
  ensureConnected();
  if (state.mode === 'memory') return { ok: true, mode: 'memory' };
  await state.db.command({ ping: 1 });
  return { ok: true, mode: 'mongo' };
}

export { ObjectId, MemoryCollection, timestamps as newTimestamps };
