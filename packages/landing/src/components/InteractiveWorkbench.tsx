import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowUpRight,
  ArrowUpWideNarrow,
  Check,
  Code2,
  Copy,
  Database,
  Filter,
  GitCommitHorizontal,
  Layers,
  Lock,
  LockOpen,
  RotateCcw,
  Search,
  Table2,
  X,
} from 'lucide-react';
import { StrataMark } from './StrataMark';
import { copyToClipboard } from '../utils/platform';

type WorkbenchTab = 'mongo' | 'postgres' | 'aggregation';
type MongoViewMode = 'table' | 'schema';
type OrderStatus = 'pending' | 'processing' | 'delivered' | 'refunded';

interface TripDoc {
  _id: string;
  title: string;
  destination: string;
  ownerEmail: string;
  dates: string;
  visibility: 'Private' | 'Team';
  collaborators: number;
}

interface AccessRequestDoc {
  _id: string;
  requester: string;
  role: 'EDITOR' | 'VIEWER' | 'ADMIN';
  status: 'Pending' | 'Accepted' | 'Denied';
  tripId: string;
  requestedAt: string;
  note?: string;
}

interface OrderRow {
  id: number;
  order_no: string;
  customer_email: string;
  total_cents: number;
  status: OrderStatus;
  updated_at: string;
}

const TRIPS_BY_ID: Record<string, TripDoc> = {
  '67a4e108f92c1b00148d9c2b': {
    _id: '67a4e108f92c1b00148d9c2b',
    title: 'Kyoto Autumn Fieldwork',
    destination: 'Kyoto, Japan',
    ownerEmail: 'mira@kestrel.app',
    dates: 'Oct 14 – Oct 22',
    visibility: 'Team',
    collaborators: 6,
  },
  '67a4e119f92c1b00148d9c4f': {
    _id: '67a4e119f92c1b00148d9c4f',
    title: 'Zurich Print Press Visit',
    destination: 'Zurich, Switzerland',
    ownerEmail: 'jonas@kestrel.app',
    dates: 'Nov 03 – Nov 07',
    visibility: 'Private',
    collaborators: 3,
  },
  '67a4e142f92c1b00148d9c81': {
    _id: '67a4e142f92c1b00148d9c81',
    title: 'Lisbon Offsite Sprint',
    destination: 'Lisbon, Portugal',
    ownerEmail: 'sara@kestrel.app',
    dates: 'Nov 18 – Nov 24',
    visibility: 'Team',
    collaborators: 11,
  },
  '67a4e18af92c1b00148d9d04': {
    _id: '67a4e18af92c1b00148d9d04',
    title: 'Copenhagen Studio Tour',
    destination: 'Copenhagen, Denmark',
    ownerEmail: 'mira@kestrel.app',
    dates: 'Dec 02 – Dec 05',
    visibility: 'Team',
    collaborators: 4,
  },
};

const ACCESS_REQUESTS: AccessRequestDoc[] = [
  {
    _id: '67b109c1e0449a0021f011a2',
    requester: 'elena.k@studio.co',
    role: 'EDITOR',
    status: 'Pending',
    tripId: '67a4e108f92c1b00148d9c2b',
    requestedAt: '2026-04-12 09:14',
    note: 'Adding rail itinerary',
  },
  {
    _id: '67b109d4e0449a0021f011b9',
    requester: 'tomas.h@nordic.dk',
    role: 'VIEWER',
    status: 'Accepted',
    tripId: '67a4e119f92c1b00148d9c4f',
    requestedAt: '2026-04-12 08:42',
  },
  {
    _id: '67b10a02e0449a0021f011c8',
    requester: 'priya.n@offspace.studio',
    role: 'EDITOR',
    status: 'Pending',
    tripId: '67a4e142f92c1b00148d9c81',
    requestedAt: '2026-04-11 21:09',
    note: 'Needs budget sheet access',
  },
  {
    _id: '67b10a1fe0449a0021f011df',
    requester: 'marcus.v@atelier.ch',
    role: 'EDITOR',
    status: 'Accepted',
    tripId: '67a4e108f92c1b00148d9c2b',
    requestedAt: '2026-04-11 17:30',
    note: 'Hotel confirmation sync',
  },
  {
    _id: '67b10a4ce0449a0021f011e6',
    requester: 'claire.d@foundry.io',
    role: 'VIEWER',
    status: 'Denied',
    tripId: '67a4e18af92c1b00148d9d04',
    requestedAt: '2026-04-10 14:22',
  },
  {
    _id: '67b10a77e0449a0021f011f1',
    requester: 'kenji.s@kyotopress.jp',
    role: 'EDITOR',
    status: 'Pending',
    tripId: '67a4e18af92c1b00148d9d04',
    requestedAt: '2026-04-10 11:05',
    note: 'Local vendor contacts',
  },
];

const SCHEMA_FIELDS = [
  { field: '_id', type: 'ObjectId', presence: 100, ref: null },
  { field: 'requester', type: 'String', presence: 100, ref: null },
  { field: 'role', type: 'String (enum: 3)', presence: 100, ref: null },
  { field: 'status', type: 'String (enum: 3)', presence: 100, ref: null },
  { field: 'tripId', type: 'ObjectId', presence: 100, ref: 'fieldwork.trips._id' },
  { field: 'requestedAt', type: 'Date', presence: 100, ref: null },
  { field: 'note', type: 'String | null', presence: 67, ref: null },
];

const INITIAL_ORDERS: OrderRow[] = [
  {
    id: 1048,
    order_no: 'ORD-4821',
    customer_email: 'hannah.l@mono.design',
    total_cents: 24800,
    status: 'pending',
    updated_at: '2026-04-12 09:41',
  },
  {
    id: 1049,
    order_no: 'ORD-4822',
    customer_email: 'devon.r@kestrel.dev',
    total_cents: 61500,
    status: 'processing',
    updated_at: '2026-04-12 09:18',
  },
  {
    id: 1050,
    order_no: 'ORD-4823',
    customer_email: 'linnea@krono.se',
    total_cents: 12900,
    status: 'delivered',
    updated_at: '2026-04-11 19:52',
  },
  {
    id: 1051,
    order_no: 'ORD-4824',
    customer_email: 'rafael.m@verve.es',
    total_cents: 89000,
    status: 'pending',
    updated_at: '2026-04-11 16:07',
  },
  {
    id: 1052,
    order_no: 'ORD-4825',
    customer_email: 'yuna.t@parcel.jp',
    total_cents: 34200,
    status: 'refunded',
    updated_at: '2026-04-10 13:29',
  },
];

const ORDER_STATUSES: OrderStatus[] = ['pending', 'processing', 'delivered', 'refunded'];

// Dataset of 18 access requests backing the Visual Aggregation tab
// Full totals: Pending: 8, Accepted: 6, Denied: 4
const AGGREGATION_DATASET: Array<{ status: 'Pending' | 'Accepted' | 'Denied'; role: 'EDITOR' | 'VIEWER' | 'ADMIN' }> = [
  { status: 'Pending', role: 'EDITOR' },
  { status: 'Pending', role: 'EDITOR' },
  { status: 'Pending', role: 'EDITOR' },
  { status: 'Pending', role: 'EDITOR' },
  { status: 'Pending', role: 'EDITOR' },
  { status: 'Pending', role: 'VIEWER' },
  { status: 'Pending', role: 'VIEWER' },
  { status: 'Pending', role: 'ADMIN' },
  { status: 'Accepted', role: 'EDITOR' },
  { status: 'Accepted', role: 'EDITOR' },
  { status: 'Accepted', role: 'EDITOR' },
  { status: 'Accepted', role: 'EDITOR' },
  { status: 'Accepted', role: 'VIEWER' },
  { status: 'Accepted', role: 'ADMIN' },
  { status: 'Denied', role: 'EDITOR' },
  { status: 'Denied', role: 'VIEWER' },
  { status: 'Denied', role: 'VIEWER' },
  { status: 'Denied', role: 'VIEWER' },
];

function shortId(id: string): string {
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function parseMongoFilter(query: string): {
  filterFn: (doc: AccessRequestDoc) => boolean;
  compiled: string;
} {
  const trimmed = query.trim();
  if (!trimmed) {
    return { filterFn: () => true, compiled: '{}' };
  }

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const clauses: Array<(doc: AccessRequestDoc) => boolean> = [];
  const bsonParts: string[] = [];

  for (const token of tokens) {
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0) {
      const key = token.slice(0, colonIdx).toLowerCase();
      const value = token.slice(colonIdx + 1);
      if (!value) continue;

      if (key === 'has') {
        const field = value as keyof AccessRequestDoc;
        clauses.push((doc) => doc[field] !== undefined && doc[field] !== '');
        bsonParts.push(`${value}: { $exists: true }`);
      } else if (key === 'status') {
        const vLower = value.toLowerCase();
        clauses.push((doc) => doc.status.toLowerCase() === vLower);
        bsonParts.push(`status: "${value}"`);
      } else if (key === 'role') {
        const vLower = value.toLowerCase();
        clauses.push((doc) => doc.role.toLowerCase() === vLower);
        bsonParts.push(`role: "${value.toUpperCase()}"`);
      } else if (key === 'requester') {
        const vLower = value.toLowerCase();
        clauses.push((doc) => doc.requester.toLowerCase().includes(vLower));
        bsonParts.push(`requester: /${value}/i`);
      } else {
        const vLower = value.toLowerCase();
        clauses.push((doc) => JSON.stringify(doc).toLowerCase().includes(vLower));
        bsonParts.push(`${key}: "${value}"`);
      }
    } else {
      const qLower = token.toLowerCase();
      clauses.push(
        (doc) =>
          doc.requester.toLowerCase().includes(qLower) ||
          doc.status.toLowerCase().includes(qLower) ||
          doc.role.toLowerCase().includes(qLower) ||
          (doc.note?.toLowerCase().includes(qLower) ?? false)
      );
      bsonParts.push(`$text: "${token}"`);
    }
  }

  return {
    filterFn: (doc) => clauses.every((fn) => fn(doc)),
    compiled: bsonParts.length ? `{ ${bsonParts.join(', ')} }` : '{}',
  };
}

export function InteractiveWorkbench() {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('mongo');
  const [readOnly, setReadOnly] = useState(false);

  // Tab 1: MongoDB state
  const [mongoFilter, setMongoFilter] = useState('');
  const [mongoView, setMongoView] = useState<MongoViewMode>('table');
  const [peekTripId, setPeekTripId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  // Tab 2: PostgreSQL state (pre-stage one Fairhand-style redline edit on row 1048 so visitors see it immediately)
  const [orders, setOrders] = useState<OrderRow[]>(INITIAL_ORDERS);
  const [selectedOrderId, setSelectedOrderId] = useState<number>(1048);
  const [stagedEdits, setStagedEdits] = useState<Record<number, OrderStatus>>({
    1048: 'delivered',
  });
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [showSqlPreview, setShowSqlPreview] = useState(false);
  const [commitNotice, setCommitNotice] = useState<string | null>(null);
  const [readOnlyWarning, setReadOnlyWarning] = useState(false);

  // Tab 3: Visual Aggregation state
  const [aggMode, setAggMode] = useState<'visual' | 'json'>('visual');
  const [aggMatchEditor, setAggMatchEditor] = useState(false);
  const [aggGroupBy, setAggGroupBy] = useState<'status' | 'role'>('status');
  const [aggSortDir, setAggSortDir] = useState<-1 | 1>(-1);
  const [copiedMql, setCopiedMql] = useState(false);

  // Close peek popover or inline menu on Escape
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPeekTripId(null);
        setEditingOrderId(null);
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        if (activeTab === 'postgres' && Object.keys(stagedEdits).length > 0) {
          event.preventDefault();
          handleCommitEdits();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Mongo derived rows
  const { filteredDocs, compiledBson } = useMemo(() => {
    const { filterFn, compiled } = parseMongoFilter(mongoFilter);
    return {
      filteredDocs: ACCESS_REQUESTS.filter(filterFn),
      compiledBson: compiled,
    };
  }, [mongoFilter]);

  const peekTrip = peekTripId ? TRIPS_BY_ID[peekTripId] : null;

  // Postgres staged edits helpers
  const stagedCount = Object.keys(stagedEdits).length;

  function stageStatus(orderId: number, nextStatus: OrderStatus) {
    const original = orders.find((row) => row.id === orderId);
    if (!original) return;

    setStagedEdits((prev) => {
      const next = { ...prev };
      if (original.status === nextStatus) {
        delete next[orderId];
      } else {
        next[orderId] = nextStatus;
      }
      return next;
    });
    setEditingOrderId(null);
    setCommitNotice(null);
  }

  function handleCommitEdits() {
    if (stagedCount === 0) return;
    if (readOnly) {
      setReadOnlyWarning(true);
      window.setTimeout(() => setReadOnlyWarning(false), 2600);
      return;
    }

    const committedCount = stagedCount;
    setOrders((prev) =>
      prev.map((row) =>
        stagedEdits[row.id]
          ? { ...row, status: stagedEdits[row.id], updated_at: '2026-04-12 09:58' }
          : row
      )
    );
    setStagedEdits({});
    setEditingOrderId(null);
    setCommitNotice(`Committed ${committedCount} ${committedCount === 1 ? 'row' : 'rows'} in 4ms`);
    window.setTimeout(() => setCommitNotice(null), 3200);
  }

  function handleDiscardEdits() {
    setStagedEdits({});
    setEditingOrderId(null);
  }

  // Visual Aggregation derived results
  const aggResults = useMemo(() => {
    const source = aggMatchEditor
      ? AGGREGATION_DATASET.filter((d) => d.role === 'EDITOR')
      : AGGREGATION_DATASET;

    const counts = new Map<string, number>();
    for (const item of source) {
      const key = item[aggGroupBy];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const rows = Array.from(counts.entries()).map(([key, count]) => ({
      _id: key,
      count,
    }));

    rows.sort((a, b) => (a.count - b.count) * aggSortDir || a._id.localeCompare(b._id));
    const maxCount = Math.max(1, ...rows.map((r) => r.count));
    return { rows, total: source.length, maxCount };
  }, [aggMatchEditor, aggGroupBy, aggSortDir]);

  const compiledPipelineJson = useMemo(() => {
    const stages: Record<string, unknown>[] = [];
    if (aggMatchEditor) {
      stages.push({ $match: { role: 'EDITOR' } });
    }
    stages.push({
      $group: {
        _id: `$${aggGroupBy}`,
        count: { $sum: 1 },
      },
    });
    stages.push({
      $sort: { count: aggSortDir },
    });
    return JSON.stringify(stages, null, 2);
  }, [aggMatchEditor, aggGroupBy, aggSortDir]);

  const stagedSqlLines = useMemo(() => {
    return Object.entries(stagedEdits).map(
      ([id, status]) => `UPDATE orders SET status = '${status}' WHERE id = ${id};`
    );
  }, [stagedEdits]);

  return (
    <div className="strata-beam-stage rounded-xl border border-[#380B05]/80 p-2 sm:p-6 md:p-9">
      <div className="strata-grain" aria-hidden="true" />

      {/* Workbench Window */}
      <div className="relative z-10 overflow-hidden rounded-lg border border-[#EAE6E1]/90 bg-white shadow-[0_28px_72px_-16px_rgba(12,3,1,0.68),0_0_0_1px_rgba(255,255,255,0.22)]">
        {/* Window Top Chrome */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE6E1] bg-[#F7F5F2] px-3 py-2 sm:px-3.5 sm:py-2.5">
          {/* Left: Traffic lights & workspace label */}
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#DF5B53]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#E5A94C]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#5CA865]" />
            </div>
            <div className="hidden h-3.5 w-px bg-[#DFDAD3] sm:block" />
            <div className="hidden items-center gap-1.5 sm:flex">
              <StrataMark variant="light" className="h-3.5 w-3.5" />
              <span className="font-mono text-[11.5px] font-medium text-[#5C5650]">
                {activeTab === 'postgres' ? 'commerce_demo · pg:5439' : 'fieldwork · mongo:27019'}
              </span>
            </div>
          </div>

          {/* Right: Read-Only lock control */}
          <button
            type="button"
            onClick={() => {
              setReadOnly((prev) => !prev);
              setEditingOrderId(null);
            }}
            aria-pressed={readOnly}
            className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
              readOnly
                ? 'border-[#D63F18]/40 bg-[#D63F18]/8 text-[#D63F18]'
                : 'border-[#E2DDD7] bg-white text-[#5C5650] hover:border-[#CFC9C1] hover:text-[#141210]'
            }`}
            title="Toggle Read-Only safety lock"
          >
            {readOnly ? (
              <Lock className="h-3 w-3" strokeWidth={1.65} />
            ) : (
              <LockOpen className="h-3 w-3" strokeWidth={1.65} />
            )}
            <span>{readOnly ? 'Read-Only Locked' : 'Read / Write'}</span>
          </button>
        </div>

        {/* Workbench Tabs */}
        <div
          role="tablist"
          aria-label="Interactive workbench views"
          className="strata-scroll flex items-center overflow-x-auto border-b border-[#EAE6E1] bg-[#FAF9F7] px-2 pt-1.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mongo'}
            onClick={() => setActiveTab('mongo')}
            className={`group relative flex shrink-0 items-center gap-2 rounded-t-md border-x border-t px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
              activeTab === 'mongo'
                ? 'border-[#EAE6E1] bg-white text-[#141210] after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-white'
                : 'border-transparent text-[#6E6760] hover:text-[#141210]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                activeTab === 'mongo' ? 'bg-[#D63F18]' : 'bg-[#C7C0B8]'
              }`}
            />
            <span className="font-mono text-[12px]">fieldwork.access_requests</span>
            <span className="rounded bg-[#EFECE8] px-1.5 py-0.5 font-mono text-[10px] text-[#5C5650]">
              MongoDB
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'postgres'}
            onClick={() => setActiveTab('postgres')}
            className={`group relative flex shrink-0 items-center gap-2 rounded-t-md border-x border-t px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
              activeTab === 'postgres'
                ? 'border-[#EAE6E1] bg-white text-[#141210] after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-white'
                : 'border-transparent text-[#6E6760] hover:text-[#141210]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                activeTab === 'postgres' ? 'bg-[#D63F18]' : 'bg-[#C7C0B8]'
              }`}
            />
            <span className="font-mono text-[12px]">commerce_demo.orders</span>
            <span className="rounded bg-[#EFECE8] px-1.5 py-0.5 font-mono text-[10px] text-[#5C5650]">
              Postgres
            </span>
            {stagedCount > 0 && (
              <span className="rounded-full bg-[#D63F18] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white tabular-nums">
                {stagedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'aggregation'}
            onClick={() => setActiveTab('aggregation')}
            className={`group relative flex shrink-0 items-center gap-2 rounded-t-md border-x border-t px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
              activeTab === 'aggregation'
                ? 'border-[#EAE6E1] bg-white text-[#141210] after:absolute after:inset-x-0 after:-bottom-px after:h-px after:bg-white'
                : 'border-transparent text-[#6E6760] hover:text-[#141210]'
            }`}
          >
            <Layers
              className={`h-3.5 w-3.5 ${
                activeTab === 'aggregation' ? 'text-[#D63F18]' : 'text-[#9E9790]'
              }`}
              strokeWidth={1.65}
            />
            <span>Visual Aggregation</span>
          </button>
        </div>

        {/* TAB 1: MongoDB Collection & Implicit Reference Peek */}
        {activeTab === 'mongo' && (
          <div className="relative flex h-[500px] flex-col overflow-hidden sm:h-[448px]">
            {/* Unified Human Filter Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE6E1] bg-white px-3 py-2 sm:gap-2.5 sm:px-3.5 sm:py-2.5">
              <div className="flex min-w-0 w-full items-center gap-2 rounded-md border border-[#E2DDD7] bg-[#FAF9F7] px-2.5 py-1.5 focus-within:border-[#141210] focus-within:bg-white sm:w-auto sm:flex-1">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#9E9790]" strokeWidth={1.65} />
                <input
                  type="text"
                  value={mongoFilter}
                  onChange={(e) => setMongoFilter(e.target.value)}
                  placeholder="Filter: status:Pending role:EDITOR has:note"
                  aria-label="Filter fieldwork.access_requests documents"
                  className="w-full min-w-0 bg-transparent font-mono text-[16px] text-[#141210] placeholder:text-[#9E9790] focus:outline-none sm:text-[12.5px]"
                />
                {mongoFilter && (
                  <button
                    type="button"
                    onClick={() => setMongoFilter('')}
                    aria-label="Clear filter"
                    className="rounded p-0.5 text-[#9E9790] hover:bg-[#EFECE8] hover:text-[#141210]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.65} />
                  </button>
                )}
              </div>

              {/* View switcher: Table / Schema */}
              <div className="inline-flex rounded-md border border-[#E2DDD7] bg-[#F7F5F2] p-0.5">
                <button
                  type="button"
                  onClick={() => setMongoView('table')}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    mongoView === 'table'
                      ? 'bg-white text-[#141210] shadow-xs'
                      : 'text-[#6E6760] hover:text-[#141210]'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" strokeWidth={1.65} />
                  Table
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMongoView('schema');
                    setPeekTripId(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors ${
                    mongoView === 'schema'
                      ? 'bg-white text-[#141210] shadow-xs'
                      : 'text-[#6E6760] hover:text-[#141210]'
                  }`}
                >
                  <Database className="h-3.5 w-3.5" strokeWidth={1.65} />
                  Schema
                </button>
              </div>
            </div>

            {/* Quick filter presets + Compiled BSON strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE6E1] bg-[#FAF9F7] px-3.5 py-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { label: 'All (6)', value: '' },
                  { label: 'status:Pending', value: 'status:Pending' },
                  { label: 'status:Accepted', value: 'status:Accepted' },
                  { label: 'role:EDITOR', value: 'role:EDITOR' },
                ].map((preset) => {
                  const active = mongoFilter.trim() === preset.value;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setMongoFilter(preset.value)}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                        active
                          ? 'border-[#141210] bg-[#141210] text-white'
                          : 'border-[#E2DDD7] bg-white text-[#5C5650] hover:border-[#CFC9C1] hover:text-[#141210]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="hidden items-center gap-1.5 font-mono text-[11px] text-[#6E6760] sm:flex">
                <span className="text-[#9E9790]">$match</span>
                <code className="rounded bg-[#EFECE8] px-1.5 py-0.5 text-[#D63F18]">
                  {compiledBson}
                </code>
              </div>
            </div>

            {/* Main Content Area: Table or Schema */}
            {mongoView === 'table' ? (
              <div className="strata-scroll relative min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[660px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#EAE6E1] bg-[#FAF9F7] text-[11px] font-medium uppercase tracking-[0.04em] text-[#7D756D]">
                      <th className="px-3.5 py-2 font-mono font-medium">_id</th>
                      <th className="px-3.5 py-2 font-mono font-medium">requester</th>
                      <th className="px-3.5 py-2 font-mono font-medium">role</th>
                      <th className="px-3.5 py-2 font-mono font-medium">status</th>
                      <th className="px-3.5 py-2 font-mono font-medium">
                        tripId <span className="normal-case text-[#D63F18]">· ref</span>
                      </th>
                      <th className="px-3.5 py-2 font-mono font-medium">requestedAt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE8] text-[12.5px]">
                    {filteredDocs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-12 text-center text-[#7D756D]">
                          No documents match{' '}
                          <code className="font-mono text-[#D63F18]">{mongoFilter}</code>.{' '}
                          <button
                            type="button"
                            onClick={() => setMongoFilter('')}
                            className="font-medium text-[#141210] underline"
                          >
                            Reset filter
                          </button>
                        </td>
                      </tr>
                    ) : (
                      filteredDocs.map((doc) => {
                        const isPeeking = peekTripId === doc.tripId;
                        return (
                          <tr
                            key={doc._id}
                            className={`transition-colors hover:bg-[#FAF8F5] ${
                              isPeeking ? 'bg-[#FDF6F3]' : ''
                            }`}
                          >
                            <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-[#8E867E]">
                              {shortId(doc._id)}
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-[12px] text-[#141210]">
                              {doc.requester}
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span className="rounded bg-[#F4F1EC] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#5C5650]">
                                {doc.role}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-[11.5px] font-medium ${
                                  doc.status === 'Pending'
                                    ? 'text-[#D63F18]'
                                    : doc.status === 'Accepted'
                                      ? 'text-[#141210]'
                                      : 'text-[#8E867E]'
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    doc.status === 'Pending'
                                      ? 'bg-[#D63F18]'
                                      : doc.status === 'Accepted'
                                        ? 'bg-[#141210]'
                                        : 'bg-[#C4BDB5]'
                                  }`}
                                />
                                {doc.status}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[11.5px] text-[#6E6760]">
                                  {shortId(doc.tripId)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPeekTripId((curr) => (curr === doc.tripId ? null : doc.tripId))
                                  }
                                  className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                                    isPeeking
                                      ? 'border-[#D63F18] bg-[#D63F18] text-white'
                                      : 'border-[#E6DCD6] bg-[#FFF8F5] text-[#D63F18] hover:border-[#D63F18]'
                                  }`}
                                >
                                  <ArrowUpRight className="h-3 w-3" strokeWidth={1.8} />
                                  trips
                                </button>
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-[#7D756D] tabular-nums">
                              {doc.requestedAt}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {/* Inline Referenced Document Peek Card */}
                {peekTrip && (
                  <div
                    role="dialog"
                    aria-label="Referenced trip document preview"
                    className="animate-peek-enter absolute right-3 bottom-3 z-20 w-[calc(100%-1.5rem)] max-w-[330px] rounded-lg border border-[#D8D0C8] bg-white p-3.5 shadow-[0_18px_40px_-10px_rgba(20,18,16,0.28)]"
                  >
                    <div className="flex items-center justify-between border-b border-[#EFECE8] pb-2">
                      <div className="flex items-center gap-1.5">
                        <ArrowUpRight className="h-3.5 w-3.5 text-[#D63F18]" strokeWidth={1.8} />
                        <span className="font-mono text-[11.5px] font-medium text-[#141210]">
                          fieldwork.trips
                        </span>
                        <span className="rounded bg-[#FFF4EF] px-1.5 py-0.5 font-mono text-[10px] text-[#D63F18]">
                          inferred ref
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPeekTripId(null)}
                        aria-label="Close referenced document preview"
                        className="rounded p-0.5 text-[#8E867E] hover:bg-[#F7F5F2] hover:text-[#141210]"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.65} />
                      </button>
                    </div>

                    <dl className="mt-2.5 space-y-1.5 font-mono text-[11.5px]">
                      <div className="flex items-center justify-between gap-3">
                        <dt className="text-[#8E867E]">_id</dt>
                        <dd className="flex items-center gap-1.5 text-[#5C5650]">
                          <span>{shortId(peekTrip._id)}</span>
                          <button
                            type="button"
                            onClick={async () => {
                              await copyToClipboard(peekTrip._id);
                              setCopiedId(true);
                              window.setTimeout(() => setCopiedId(false), 1600);
                            }}
                            aria-label="Copy trip ObjectId"
                            className="text-[#8E867E] hover:text-[#141210]"
                          >
                            {copiedId ? (
                              <Check className="h-3 w-3 text-[#D63F18]" strokeWidth={1.8} />
                            ) : (
                              <Copy className="h-3 w-3" strokeWidth={1.65} />
                            )}
                          </button>
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[#8E867E]">title</dt>
                        <dd className="text-right font-sans text-[12.5px] font-medium text-[#141210]">
                          {peekTrip.title}
                        </dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[#8E867E]">destination</dt>
                        <dd className="text-right text-[#141210]">{peekTrip.destination}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[#8E867E]">ownerEmail</dt>
                        <dd className="text-right text-[#5C5650]">{peekTrip.ownerEmail}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[#8E867E]">dates</dt>
                        <dd className="text-right text-[#5C5650] tabular-nums">{peekTrip.dates}</dd>
                      </div>
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-[#8E867E]">collaborators</dt>
                        <dd className="text-right text-[#141210] tabular-nums">
                          {peekTrip.collaborators} · {peekTrip.visibility}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            ) : (
              /* Compact Schema View */
              <div className="strata-scroll min-h-0 flex-1 overflow-auto">
                <table className="w-full min-w-[540px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#EAE6E1] bg-[#FAF9F7] text-[11px] font-medium uppercase tracking-[0.04em] text-[#7D756D]">
                      <th className="px-4 py-2 font-mono font-medium">Field</th>
                      <th className="px-4 py-2 font-mono font-medium">Inferred Type</th>
                      <th className="px-4 py-2 font-mono font-medium">Presence</th>
                      <th className="px-4 py-2 font-mono font-medium">Implicit Relation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFECE8] text-[12.5px]">
                    {SCHEMA_FIELDS.map((item) => (
                      <tr key={item.field} className="hover:bg-[#FAF8F5]">
                        <td className="px-4 py-2.5 font-mono text-[12px] font-medium text-[#141210]">
                          {item.field}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11.5px] text-[#5C5650]">
                          {item.type}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#EFECE8]">
                              <div
                                className="h-full rounded-full bg-[#141210]"
                                style={{ width: `${item.presence}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] text-[#7D756D] tabular-nums">
                              {item.presence}%
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11.5px]">
                          {item.ref ? (
                            <span className="inline-flex items-center gap-1 rounded border border-[#E6DCD6] bg-[#FFF8F5] px-1.5 py-0.5 text-[#D63F18]">
                              <ArrowUpRight className="h-3 w-3" strokeWidth={1.8} />
                              {item.ref}
                            </span>
                          ) : (
                            <span className="text-[#BEB7AF]">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Status Footer Bar */}
            <div className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-t border-[#EAE6E1] bg-[#FAF9F7] px-3.5 font-mono text-[11px] text-[#7D756D]">
              <span className="truncate tabular-nums">
                Showing {filteredDocs.length} of {ACCESS_REQUESTS.length} docs · 3.1ms
              </span>
              <span className="hidden truncate sm:inline">
                {mongoView === 'table'
                  ? 'Click ↗ trips on any tripId to peek the linked document'
                  : 'Sampled 18 documents · 1 implicit ObjectId ref detected'}
              </span>
            </div>
          </div>
        )}

        {/* TAB 2: PostgreSQL Table & Fairhand Inline Redline Staged Edits */}
        {activeTab === 'postgres' && (
          <div className="relative flex h-[500px] flex-col overflow-hidden sm:h-[448px]">
            {/* Query Strip */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#EAE6E1] bg-[#FAF9F7] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2 font-mono text-[11.5px] text-[#5C5650]">
                <span className="shrink-0 rounded bg-[#EFECE8] px-1.5 py-0.5 text-[10.5px] text-[#141210]">
                  SQL
                </span>
                <span className="truncate">
                  SELECT id, order_no, customer_email, total_cents, status FROM{' '}
                  <span className="text-[#141210]">orders</span> ORDER BY id ASC LIMIT 50;
                </span>
              </div>
              <span className="hidden shrink-0 font-mono text-[11px] text-[#8E867E] lg:inline">
                Click any <span className="text-[#D63F18]">status</span> cell to stage an inline
                edit
              </span>
            </div>

            {readOnlyWarning && (
              <div className="animate-peek-enter absolute inset-x-3 top-12 z-30 rounded-md border border-[#D63F18]/35 bg-[#FFF6F2] px-3.5 py-2 text-[12px] text-[#D63F18] shadow-sm">
                Read-Only lock is active. Unlock in the top-right chrome to edit or commit changes.
              </div>
            )}

            {/* Data Grid */}
            <div className="strata-scroll min-h-0 flex-1 overflow-auto">
              <table className="w-full min-w-[680px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-[#EAE6E1] bg-[#FAF9F7] text-[11px] font-medium uppercase tracking-[0.04em] text-[#7D756D]">
                    <th className="w-[64px] px-3.5 py-2 font-mono font-medium">id</th>
                    <th className="w-[104px] px-3.5 py-2 font-mono font-medium">order_no</th>
                    <th className="px-3.5 py-2 font-mono font-medium">customer_email</th>
                    <th className="w-[96px] px-3.5 py-2 text-right font-mono font-medium">total</th>
                    <th className="w-[205px] px-3.5 py-2 font-mono font-medium">
                      status <span className="normal-case text-[#D63F18]">· editable</span>
                    </th>
                    <th className="w-[138px] px-3.5 py-2 font-mono font-medium">updated_at</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE8] text-[12.5px]">
                  {orders.map((order, rowIdx) => {
                    const staged = stagedEdits[order.id];
                    const isSelected = selectedOrderId === order.id;
                    const isEditing = editingOrderId === order.id;
                    const openUpward = rowIdx >= orders.length - 2;

                    return (
                      <tr
                        key={order.id}
                        onClick={() => setSelectedOrderId(order.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#FAF8F5]' : 'hover:bg-[#FCFBFA]'
                        }`}
                      >
                        <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-[#8E867E] tabular-nums">
                          {order.id}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[12px] font-medium text-[#141210]">
                          {order.order_no}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[12px] text-[#5C5650]">
                          {order.customer_email}
                        </td>
                        <td className="px-3.5 py-2.5 text-right font-mono text-[12px] text-[#141210] tabular-nums">
                          {formatCents(order.total_cents)}
                        </td>
                        <td
                          className={`relative px-3.5 py-2 ${
                            staged ? 'bg-[#FFF5F1]' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedOrderId(order.id);
                              if (readOnly) {
                                setReadOnlyWarning(true);
                                window.setTimeout(() => setReadOnlyWarning(false), 2600);
                                return;
                              }
                              setEditingOrderId(isEditing ? null : order.id);
                            }}
                            className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-left font-mono text-[12px] transition-colors hover:bg-[#EFECE8]"
                            aria-label={`Edit status for ${order.order_no}`}
                          >
                            {staged ? (
                              <>
                                <span className="text-[#9E9790] line-through decoration-[#9E9790]">
                                  {order.status}
                                </span>
                                <span className="text-[#9E9790]" aria-hidden="true">
                                  →
                                </span>
                                <span className="font-medium text-[#D63F18]">{staged}</span>
                              </>
                            ) : (
                              <span
                                className={
                                  order.status === 'delivered'
                                    ? 'text-[#141210]'
                                    : order.status === 'pending'
                                      ? 'text-[#6E6760]'
                                      : 'text-[#5C5650]'
                                }
                              >
                                {order.status}
                              </span>
                            )}
                          </button>

                          {isEditing && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`animate-peek-enter absolute left-3 z-20 w-36 rounded-md border border-[#D8D0C8] bg-white p-1 shadow-[0_14px_30px_-8px_rgba(20,18,16,0.22)] ${
                                openUpward ? 'bottom-full mb-1' : 'top-full mt-1'
                              }`}
                            >
                              {ORDER_STATUSES.map((statusOption) => {
                                const currentDisplay = staged ?? order.status;
                                const isCurrent = currentDisplay === statusOption;
                                return (
                                  <button
                                    key={statusOption}
                                    type="button"
                                    onClick={() => stageStatus(order.id, statusOption)}
                                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-left font-mono text-[11.5px] transition-colors ${
                                      isCurrent
                                        ? 'bg-[#FFF5F1] font-medium text-[#D63F18]'
                                        : 'text-[#141210] hover:bg-[#F7F5F2]'
                                    }`}
                                  >
                                    <span>{statusOption}</span>
                                    {statusOption === order.status && (
                                      <span className="text-[10px] text-[#9E9790]">orig</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[11.5px] text-[#7D756D] tabular-nums">
                          {order.updated_at}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Optional SQL Preview Overlay Drawer (zero layout shift) */}
            {showSqlPreview && stagedSqlLines.length > 0 && (
              <div className="animate-peek-enter absolute inset-x-0 bottom-[42px] z-20 max-h-[140px] overflow-y-auto border-t border-[#38332E] bg-[#141210] px-3.5 py-2.5 font-mono text-[11.5px] text-[#EAE6E1] shadow-[0_-12px_28px_rgba(0,0,0,0.22)]">
                {stagedSqlLines.map((line) => (
                  <div key={line} className="leading-relaxed">
                    {line}
                  </div>
                ))}
              </div>
            )}

            {/* Live Staging Bar (locked 42px height on sm+) */}
            <div className="flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[#EAE6E1] bg-[#FAF9F7] px-3 py-1.5 sm:h-[42px] sm:flex-nowrap sm:px-3.5 sm:py-0">
              {stagedCount > 0 ? (
                <>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#D63F18] sm:text-[11.5px]">
                      <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                      {stagedCount} staged
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSqlPreview((prev) => !prev)}
                      className="font-mono text-[11px] text-[#5C5650] underline decoration-[#CFC9C1] hover:text-[#141210]"
                    >
                      {showSqlPreview ? 'Hide SQL' : 'SQL'}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      onClick={handleDiscardEdits}
                      className="inline-flex items-center gap-1 rounded border border-[#E2DDD7] bg-white px-2 py-1 text-[11.5px] font-medium text-[#5C5650] transition-colors hover:border-[#CFC9C1] hover:text-[#141210] sm:px-2.5 sm:text-[12px]"
                    >
                      <RotateCcw className="h-3 w-3" strokeWidth={1.65} />
                      Discard
                    </button>
                    <button
                      type="button"
                      onClick={handleCommitEdits}
                      className="inline-flex items-center gap-1.5 rounded bg-[#141210] px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-[#2A2623] sm:px-3 sm:text-[12px]"
                    >
                      <span>Commit</span>
                      <kbd className="hidden rounded bg-white/15 px-1 py-0.5 font-mono text-[10px] text-white/90 sm:inline">
                        ⌘S
                      </kbd>
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="truncate font-mono text-[11.5px] text-[#5C5650]">
                    {commitNotice ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#141210]">
                        <Check className="h-3.5 w-3.5 text-[#D63F18]" strokeWidth={1.8} />
                        {commitNotice}
                      </span>
                    ) : (
                      '5 rows loaded · 0 staged edits'
                    )}
                  </span>
                  <span className="hidden font-mono text-[11px] text-[#8E867E] sm:inline">
                    Click any status cell to test inline redline staging
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: Visual Aggregation Builder */}
        {activeTab === 'aggregation' && (
          <div className="flex h-[500px] flex-col overflow-hidden sm:h-[448px]">
            {/* Aggregation Toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#EAE6E1] bg-white px-3 py-2 sm:px-3.5 sm:py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12px] font-medium text-[#141210]">
                  fieldwork.access_requests
                </span>
                <span className="hidden text-[#CFC9C1] sm:inline">/</span>
                <span className="hidden font-mono text-[11.5px] text-[#7D756D] tabular-nums sm:inline">
                  {aggResults.total} input docs · {aggMatchEditor ? '3' : '2'} active stages
                </span>
              </div>

              <div className="flex items-center gap-2">
                {aggMode === 'json' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await copyToClipboard(compiledPipelineJson);
                      setCopiedMql(true);
                      window.setTimeout(() => setCopiedMql(false), 1600);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[#E2DDD7] bg-white px-2.5 py-1 font-mono text-[11px] text-[#5C5650] hover:border-[#CFC9C1] hover:text-[#141210]"
                  >
                    {copiedMql ? (
                      <>
                        <Check className="h-3 w-3 text-[#D63F18]" strokeWidth={1.8} />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" strokeWidth={1.65} />
                        Copy MQL
                      </>
                    )}
                  </button>
                )}

                <div className="inline-flex rounded-md border border-[#E2DDD7] bg-[#F7F5F2] p-0.5">
                  <button
                    type="button"
                    onClick={() => setAggMode('visual')}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      aggMode === 'visual'
                        ? 'bg-white text-[#141210] shadow-xs'
                        : 'text-[#6E6760] hover:text-[#141210]'
                    }`}
                  >
                    <Layers className="h-3.5 w-3.5" strokeWidth={1.65} />
                    Visual
                  </button>
                  <button
                    type="button"
                    onClick={() => setAggMode('json')}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[12px] font-medium transition-colors ${
                      aggMode === 'json'
                        ? 'bg-white text-[#141210] shadow-xs'
                        : 'text-[#6E6760] hover:text-[#141210]'
                    }`}
                  >
                    <Code2 className="h-3.5 w-3.5" strokeWidth={1.65} />
                    JSON
                  </button>
                </div>
              </div>
            </div>

            {aggMode === 'visual' ? (
              <div className="grid min-h-0 flex-1 divide-y divide-[#EAE6E1] overflow-y-auto md:grid-cols-12 md:divide-x md:divide-y-0 md:overflow-hidden">
                {/* Left: Pipeline Stage Cards */}
                <div className="strata-scroll space-y-3 bg-[#FAF9F7] p-4 md:col-span-6 md:overflow-y-auto">
                  {/* Stage 1: Optional $match */}
                  <div
                    className={`rounded-md border p-3 transition-colors ${
                      aggMatchEditor
                        ? 'border-[#D63F18]/40 bg-white'
                        : 'border-dashed border-[#DAD4CC] bg-white/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Filter
                          className={`h-3.5 w-3.5 ${
                            aggMatchEditor ? 'text-[#D63F18]' : 'text-[#9E9790]'
                          }`}
                          strokeWidth={1.65}
                        />
                        <span className="font-mono text-[12px] font-medium text-[#141210]">
                          $match
                        </span>
                        <span className="font-mono text-[11px] text-[#7D756D]">
                          role = &quot;EDITOR&quot;
                        </span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={aggMatchEditor}
                        onClick={() => setAggMatchEditor((prev) => !prev)}
                        className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-medium transition-colors ${
                          aggMatchEditor
                            ? 'bg-[#D63F18] text-white'
                            : 'bg-[#EFECE8] text-[#5C5650] hover:bg-[#E4DFD9]'
                        }`}
                      >
                        {aggMatchEditor ? 'Enabled' : 'Enable'}
                      </button>
                    </div>
                  </div>

                  {/* Stage 2: $group */}
                  <div className="rounded-md border border-[#E2DDD7] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] font-medium text-[#D63F18]">
                        $group
                      </span>
                      <div className="inline-flex rounded border border-[#E2DDD7] bg-[#F7F5F2] p-0.5 font-mono text-[11px]">
                        <button
                          type="button"
                          onClick={() => setAggGroupBy('status')}
                          className={`rounded px-2 py-0.5 transition-colors ${
                            aggGroupBy === 'status'
                              ? 'bg-white font-medium text-[#141210]'
                              : 'text-[#6E6760] hover:text-[#141210]'
                          }`}
                        >
                          by status
                        </button>
                        <button
                          type="button"
                          onClick={() => setAggGroupBy('role')}
                          className={`rounded px-2 py-0.5 transition-colors ${
                            aggGroupBy === 'role'
                              ? 'bg-white font-medium text-[#141210]'
                              : 'text-[#6E6760] hover:text-[#141210]'
                          }`}
                        >
                          by role
                        </button>
                      </div>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between rounded bg-[#FAF9F7] px-2.5 py-1.5 font-mono text-[11.5px]">
                      <span className="text-[#7D756D]">accumulator</span>
                      <span className="text-[#141210]">
                        count <span className="text-[#9E9790]">=</span> $sum(1)
                      </span>
                    </div>
                  </div>

                  {/* Stage 3: $sort */}
                  <div className="rounded-md border border-[#E2DDD7] bg-white p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12px] font-medium text-[#141210]">
                        $sort
                      </span>
                      <button
                        type="button"
                        onClick={() => setAggSortDir((prev) => (prev === -1 ? 1 : -1))}
                        className="inline-flex items-center gap-1.5 rounded border border-[#E2DDD7] bg-[#FAF9F7] px-2.5 py-1 font-mono text-[11px] text-[#141210] transition-colors hover:border-[#CFC9C1]"
                      >
                        {aggSortDir === -1 ? (
                          <>
                            <ArrowDownWideNarrow className="h-3 w-3 text-[#D63F18]" strokeWidth={1.7} />
                            count: -1 (desc)
                          </>
                        ) : (
                          <>
                            <ArrowUpWideNarrow className="h-3 w-3 text-[#D63F18]" strokeWidth={1.7} />
                            count: 1 (asc)
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right: Live Computed Group Counts */}
                <div className="strata-scroll flex flex-col justify-between bg-white p-4 md:col-span-6 md:overflow-y-auto">
                  <div>
                    <div className="flex items-center justify-between border-b border-[#EFECE8] pb-2">
                      <span className="font-mono text-[11px] uppercase tracking-[0.04em] text-[#7D756D]">
                        Live Output · grouped by {aggGroupBy}
                      </span>
                      <span className="font-mono text-[11px] text-[#8E867E] tabular-nums">
                        {aggResults.rows.length} buckets · 2.4ms
                      </span>
                    </div>

                    <div className="mt-4 space-y-3.5">
                      {aggResults.rows.map((row, idx) => {
                        const widthPct = Math.round((row.count / aggResults.maxCount) * 100);
                        return (
                          <div key={row._id} className="space-y-1.5">
                            <div className="flex items-baseline justify-between">
                              <span className="font-mono text-[12.5px] font-medium text-[#141210]">
                                {row._id}
                              </span>
                              <span className="font-mono text-[12.5px] font-medium text-[#141210] tabular-nums">
                                {row.count}
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-[#F4F1EC]">
                              <div
                                className={`h-full rounded-full transition-all duration-200 ${
                                  idx === 0 ? 'bg-[#D63F18]' : 'bg-[#141210]'
                                }`}
                                style={{ width: `${widthPct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-6 flex items-center justify-between border-t border-[#EFECE8] pt-3 font-mono text-[11px] text-[#7D756D]">
                    <span>Zero curly braces written</span>
                    <button
                      type="button"
                      onClick={() => setAggMode('json')}
                      className="font-medium text-[#D63F18] hover:underline"
                    >
                      Inspect compiled MQL →
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* JSON Mode: Compiled MQL */
              <div className="strata-scroll min-h-0 flex-1 overflow-auto bg-[#141210] p-4 sm:p-5">
                <div className="mb-2 flex items-center justify-between font-mono text-[11px] text-[#9E9790]">
                  <span>db.getCollection(&quot;accessrequests&quot;).aggregate(</span>
                  <span>MongoDB MQL</span>
                </div>
                <pre className="strata-scroll overflow-x-auto font-mono text-[12.5px] leading-relaxed text-[#F5F2EE]">
                  <code>{compiledPipelineJson}</code>
                </pre>
                <div className="mt-2 font-mono text-[11px] text-[#9E9790]">)</div>
              </div>
            )}

            <div className="flex h-[42px] shrink-0 items-center justify-between gap-2 border-t border-[#EAE6E1] bg-[#FAF9F7] px-3.5 font-mono text-[11px] text-[#7D756D]">
              <span className="hidden truncate sm:inline">Toggle $match, group field, or sort direction to recompute live</span>
              <span className="truncate sm:hidden">Interactive pipeline · {aggMatchEditor ? '3' : '2'} stages</span>
              <span className="shrink-0 tabular-nums">Total: {aggResults.total} docs</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
