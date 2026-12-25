import type { DatabaseEngine } from './types.js';

export interface InferredMongoReference {
  field: string;
  targetCollection: string;
  targetField: '_id';
  oid: string;
}

export interface DiscoveredDatabase {
  id: string;
  name: string;
  engine: DatabaseEngine;
  host: string;
  port: number;
  source: 'docker' | 'local-port';
  containerName?: string;
  image?: string;
  database?: string;
  username?: string;
  password?: string;
  authSource?: string;
  uri?: string;
}

const OID_REGEX = /^[0-9a-fA-F]{24}$/;

export function extractObjectIdHex(value: unknown): string | null {
  if (typeof value === 'string' && OID_REGEX.test(value)) {
    return value;
  }
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (typeof rec.$oid === 'string' && OID_REGEX.test(rec.$oid)) {
      return rec.$oid;
    }
  }
  return null;
}

function normalizeName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function generateCandidateCollectionKeys(stem: string): string[] {
  const base = normalizeName(stem);
  if (!base || base.length < 2) return [];

  const keys = new Set<string>([base]);
  // Standard English plurals
  keys.add(`${base}s`);
  keys.add(`${base}es`);
  if (base.endsWith('y') && base.length > 2) {
    keys.add(`${base.slice(0, -1)}ies`);
  }
  if (base.endsWith('s')) {
    keys.add(base.slice(0, -1));
  }
  // Common shorthands
  const aliases: Record<string, string[]> = {
    org: ['organizations', 'orgs'],
    organization: ['organizations', 'orgs'],
    user: ['users', 'accounts'],
    author: ['users'],
    owner: ['users'],
    creator: ['users'],
    createdby: ['users'],
    updatedby: ['users'],
    customer: ['customers', 'users'],
    acct: ['accounts'],
    company: ['companies', 'organizations'],
    cat: ['categories'],
    category: ['categories'],
    msg: ['messages'],
    doc: ['documents'],
    tx: ['transactions'],
    txn: ['transactions'],
    payment: ['payments'],
    booking: ['bookings'],
    trip: ['trips'],
    order: ['orders'],
    product: ['products', 'catalog'],
    item: ['items'],
    session: ['sessions', 'checkoutsessions'],
    checkoutsession: ['checkoutsessions'],
    invite: ['invitations', 'invites'],
    invitation: ['invitations'],
    file: ['files'],
    import: ['imports'],
    promo: ['promos', 'promousages'],
  };
  const extra = aliases[base];
  if (extra) {
    for (const a of extra) keys.add(a);
  }
  return Array.from(keys);
}

/**
 * Infers an implicit MongoDB reference for ObjectId fields like `userId`,
 * `tripId`, `organization_id`, `meta.bookingId`, or `createdBy` against the
 * actual collection names present in the active database.
 */
export function inferMongoReference(
  fieldPath: string,
  value: unknown,
  collectionNames: readonly string[],
): InferredMongoReference | null {
  if (!fieldPath || fieldPath === '_id' || collectionNames.length === 0) {
    return null;
  }

  const oid = extractObjectIdHex(value);
  if (!oid) return null;

  // Use the leaf segment of nested paths (e.g. `meta.tripId` -> `tripId`)
  const leaf = fieldPath.split('.').pop() ?? fieldPath;
  if (leaf === '_id') return null;

  // Extract stem from common naming patterns: tripId, trip_id, tripIds, createdByUserId, createdBy
  let stem = leaf
    .replace(/_?ids$/i, '')
    .replace(/_?id$/i, '');

  const normalizedMap = new Map<string, string>();
  for (const col of collectionNames) {
    normalizedMap.set(normalizeName(col), col);
  }

  const tryStem = (candidateStem: string): string | null => {
    const keys = generateCandidateCollectionKeys(candidateStem);
    for (const k of keys) {
      const hit = normalizedMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  // 1. Direct stem match (`tripId` -> `trip` -> `trips`)
  const direct = tryStem(stem);
  if (direct) {
    return { field: fieldPath, targetCollection: direct, targetField: '_id', oid };
  }

  // 2. Suffix camelCase/snake_case word match (`createdByUserId` -> `User` -> `users`, `primary_org_id` -> `org` -> `organizations`)
  const parts = stem
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .split(/[_\-\s]+/)
    .filter(Boolean);

  if (parts.length > 1) {
    for (let i = 1; i < parts.length; i += 1) {
      const tail = parts.slice(i).join('');
      const hit = tryStem(tail);
      if (hit) {
        return { field: fieldPath, targetCollection: hit, targetField: '_id', oid };
      }
    }
  }

  return null;
}
