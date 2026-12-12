import { ObjectId as MongoObjectId } from 'mongodb';
import { randomUUID } from 'node:crypto';

/** Re-exported under a distinct local name so barrel files cannot shadow it. */
export const ObjectId = MongoObjectId;
export { randomUUID };

/** Converts a validated id string into an ObjectId. */
export const oid = value => (value instanceof ObjectId ? value : new ObjectId(String(value)));

/** String form for responses. */
export const str = value => (value == null ? null : String(value));

/** Sets only the provided keys (undefined values are skipped). */
export function definedOnly(input) {
  const out = {};
  for (const [key, value] of Object.entries(input)) if (value !== undefined) out[key] = value;
  return out;
}
