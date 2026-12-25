import { describe, expect, test } from 'bun:test';
import {
  analyzeMongoSafety,
  analyzeSqlSafety,
  exportToCsv,
  exportToJson,
  extractUriFromInput,
  flattenDocumentForTable,
  inferMongoReference,
  parseConnectionUri,
  parseHumanFilter,
  redactConnectionUri,
} from '../index.js';

describe('parseConnectionUri', () => {
  test('parses PostgreSQL URI with credentials and sslmode', () => {
    const parsed = parseConnectionUri(
      'postgresql://studio:s3cr%40t@db.example.com:5439/commerce_demo?sslmode=require',
    );
    expect(parsed.engine).toBe('postgres');
    expect(parsed.host).toBe('db.example.com');
    expect(parsed.port).toBe(5439);
    expect(parsed.username).toBe('studio');
    expect(parsed.password).toBe('s3cr@t');
    expect(parsed.database).toBe('commerce_demo');
    expect(parsed.ssl).toBe(true);
    expect(parsed.isSrv).toBe(false);
  });

  test('parses MongoDB SRV URI with authSource', () => {
    const parsed = parseConnectionUri(
      'mongodb+srv://admin:pass123@cluster0.abc.mongodb.net/analytics?authSource=admin',
    );
    expect(parsed.engine).toBe('mongodb');
    expect(parsed.host).toBe('cluster0.abc.mongodb.net');
    expect(parsed.port).toBe(27017);
    expect(parsed.database).toBe('analytics');
    expect(parsed.authSource).toBe('admin');
    expect(parsed.ssl).toBe(true);
    expect(parsed.isSrv).toBe(true);
  });

  test('redacts passwords in URIs', () => {
    expect(
      redactConnectionUri('postgres://studio:supersecret@localhost:5439/demo'),
    ).toBe('postgres://studio:••••••@localhost:5439/demo');
  });
});

describe('safety analysis', () => {
  test('detects destructive SQL statements', () => {
    expect(analyzeSqlSafety('SELECT * FROM users').level).toBe('safe');
    expect(analyzeSqlSafety("INSERT INTO users (email) VALUES ('a@b.com')").level).toBe('write');
    expect(analyzeSqlSafety('DELETE FROM users WHERE id = 1').level).toBe('write');
    expect(analyzeSqlSafety('DELETE FROM users').level).toBe('destructive');
    expect(analyzeSqlSafety('UPDATE users SET active = false').level).toBe('destructive');
    expect(analyzeSqlSafety('DROP TABLE users').level).toBe('destructive');
    expect(analyzeSqlSafety('TRUNCATE TABLE orders').level).toBe('destructive');
  });

  test('detects destructive Mongo operations', () => {
    expect(analyzeMongoSafety('find', {}).level).toBe('safe');
    expect(analyzeMongoSafety('deleteMany', {}).level).toBe('destructive');
    expect(analyzeMongoSafety('updateMany', {}).level).toBe('destructive');
    expect(analyzeMongoSafety('updateMany', { active: false }).level).toBe('write');
    expect(
      analyzeMongoSafety('aggregate', undefined, [{ $match: {} }, { $out: 'backup' }]).level,
    ).toBe('destructive');
  });
});

describe('export helpers', () => {
  test('exports CSV with escaping and flattens nested docs', () => {
    const csv = exportToCsv([
      { id: 1, note: 'hello, "world"', meta: { a: 1 } },
      { id: 2, note: null, meta: undefined },
    ]);
    expect(csv).toBe('id,note,meta\n1,"hello, ""world""","{""a"":1}"\n2,,');

    const json = exportToJson([{ ok: true }], false);
    expect(json).toBe('[{"ok":true}]');

    const flat = flattenDocumentForTable({
      _id: { $oid: '65a1' },
      session: { country: 'US', device: 'macOS' },
      tags: ['vip'],
    });
    expect(flat._id).toEqual({ $oid: '65a1' });
    expect(flat['session.country']).toBe('US');
    expect(flat['session.device']).toBe('macOS');
    expect(flat.tags).toEqual(['vip']);
  });
});

describe('extractUriFromInput', () => {
  test('strips .env variable prefixes and quotes', () => {
    expect(
      extractUriFromInput('DATABASE_URL="postgres://studio:pass@localhost:5439/commerce_demo"'),
    ).toBe('postgres://studio:pass@localhost:5439/commerce_demo');
    expect(
      extractUriFromInput("export MONGO_URI='mongodb://localhost:27017/pilot';"),
    ).toBe('mongodb://localhost:27017/pilot');
  });
});

describe('inferMongoReference', () => {
  const collections = [
    'accessrequests',
    'bookings',
    'checkoutsessions',
    'trips',
    'users',
    'organizations',
    'companies',
  ];

  test('matches camelCase, snake_case, nested, and alias ObjectId fields', () => {
    const oid = '6adb3e029569a012a852abcd';
    expect(inferMongoReference('tripId', { $oid: oid }, collections)).toEqual({
      field: 'tripId',
      targetCollection: 'trips',
      targetField: '_id',
      oid,
    });
    expect(inferMongoReference('user_id', oid, collections)?.targetCollection).toBe('users');
    expect(inferMongoReference('createdByUserId', { $oid: oid }, collections)?.targetCollection).toBe('users');
    expect(inferMongoReference('meta.orgId', { $oid: oid }, collections)?.targetCollection).toBe('organizations');
    expect(inferMongoReference('companyId', { $oid: oid }, collections)?.targetCollection).toBe('companies');
    expect(inferMongoReference('_id', { $oid: oid }, collections)).toBeNull();
    expect(inferMongoReference('tripId', 'not-an-oid', collections)).toBeNull();
  });
});

describe('parseHumanFilter', () => {
  const fields = ['status', 'role', 'amount', 'email', 'createdAt', 'phone'];

  test('parses structured filter tokens and free-text search', () => {
    const res = parseHumanFilter(
      'status:Pending -role:VIEWER amount:>=500 email:~gmail.com has:phone alice',
      fields,
    );
    expect(res.search).toBe('alice');
    expect(res.filters.combinator).toBe('and');
    expect(res.filters.rules.map((r) => [r.field, r.operator, r.value])).toEqual([
      ['status', 'eq', 'Pending'],
      ['role', 'neq', 'VIEWER'],
      ['amount', 'gte', '500'],
      ['email', 'contains', 'gmail.com'],
      ['phone', 'isNotNull', undefined],
    ]);
  });

  test('supports OR combinator, comma lists, and quoted values', () => {
    const res = parseHumanFilter(
      'status:Pending,Accepted OR email:"alice@example.com"',
      fields,
    );
    expect(res.filters.combinator).toBe('or');
    expect(res.filters.rules[0]).toMatchObject({
      field: 'status',
      operator: 'in',
      value: 'Pending,Accepted',
    });
    expect(res.filters.rules[1]).toMatchObject({
      field: 'email',
      operator: 'eq',
      value: 'alice@example.com',
    });
  });
});
