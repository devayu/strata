import type { CreateConnectionInput } from '@strata/shared';

export const DEMO_POSTGRES_PRESET: CreateConnectionInput = {
  name: 'Local Demo Postgres',
  engine: 'postgres',
  environment: 'local',
  color: '#0284c7',
  readOnly: false,
  host: 'localhost',
  port: 5439,
  database: 'commerce_demo',
  username: 'studio',
  password: 'studio_dev',
  ssl: false,
};

export const DEMO_MONGODB_PRESET: CreateConnectionInput = {
  name: 'Local Demo MongoDB',
  engine: 'mongodb',
  environment: 'local',
  color: '#059669',
  readOnly: false,
  host: 'localhost',
  port: 27019,
  database: 'analytics_demo',
  username: 'studio',
  password: 'studio_dev',
  authSource: 'admin',
  ssl: false,
};

export const CONNECTION_COLORS = [
  { label: 'Amber', value: '#d97706' },
  { label: 'Emerald', value: '#10b981' },
  { label: 'Sky', value: '#0284c7' },
  { label: 'Indigo', value: '#6366f1' },
  { label: 'Rose', value: '#e11d48' },
  { label: 'Slate', value: '#64748b' },
];
