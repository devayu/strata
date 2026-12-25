import { useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Container,
  KeyRound,
  Lock,
  ShieldAlert,
} from 'lucide-react';

interface DualCompileExample {
  id: string;
  query: string;
  postgresSql: string;
  postgresParams: string;
  mongoBson: string;
}

const DUAL_COMPILE_EXAMPLES: DualCompileExample[] = [
  {
    id: 'orders',
    query: 'status:Pending amount:>=500 has:phone',
    postgresSql: 'WHERE status = $1 AND amount >= $2 AND phone IS NOT NULL',
    postgresParams: '["Pending", 500]',
    mongoBson: '{ status: "Pending", amount: { $gte: 500 }, phone: { $exists: true, $ne: null } }',
  },
  {
    id: 'roles',
    query: 'role:EDITOR -status:Denied',
    postgresSql: 'WHERE role = $1 AND status != $2',
    postgresParams: '["EDITOR", "Denied"]',
    mongoBson: '{ role: "EDITOR", status: { $ne: "Denied" } }',
  },
  {
    id: 'dates',
    query: 'created:>2026-01-01 country:JP',
    postgresSql: 'WHERE created > $1 AND country = $2',
    postgresParams: '["2026-01-01T00:00:00Z", "JP"]',
    mongoBson: '{ created: { $gt: ISODate("2026-01-01") }, country: "JP" }',
  },
];

export function FeatureDeepDives() {
  const [selectedQueryId, setSelectedQueryId] = useState<string>(DUAL_COMPILE_EXAMPLES[0].id);
  const activeQuery =
    DUAL_COMPILE_EXAMPLES.find((ex) => ex.id === selectedQueryId) ?? DUAL_COMPILE_EXAMPLES[0];

  return (
    <section id="features" aria-label="Core capabilities" className="border-t border-[#EAE6E1]">
      {/* Section Header Strip */}
      <div className="border-b border-[#EAE6E1] px-5 py-12 sm:px-8 sm:py-16">
        <div className="grid gap-6 md:grid-cols-12 md:items-end">
          <h2 className="text-[28px] leading-[1.15] font-semibold tracking-[-0.025em] text-[#141210] [text-wrap:balance] sm:text-[34px] md:col-span-7">
            Built around the friction other database tools ignore.
          </h2>
          <p className="max-w-[44ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty] md:col-span-5">
            Four focused capabilities that remove context switching between Postgres tables, MongoDB
            collections, and local environment files.
          </p>
        </div>
      </div>

      {/* 01 — Implicit MongoDB References */}
      <article className="grid border-b border-[#EAE6E1] md:grid-cols-12">
        <div className="flex flex-col justify-between border-b border-[#EAE6E1] p-6 sm:p-10 md:col-span-5 md:border-r md:border-b-0">
          <div>
            <span className="font-mono text-[12px] font-medium text-[#D63F18] tabular-nums">
              01
            </span>
            <h3 className="mt-4 text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-[#141210] [text-wrap:balance] sm:text-[24px]">
              Implicit MongoDB References
            </h3>
            <p className="mt-3.5 max-w-[46ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty]">
              MongoDB has no foreign-key constraint metadata, so tools leave you copying 24-character
              hex strings into new tabs. Strata inspects naming conventions like{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                userId
              </code>
              ,{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                tripId
              </code>
              , and{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                org_id
              </code>{' '}
              against sibling collections, letting you hover-peek or jump straight to the linked
              document.
            </p>
          </div>
          <p className="mt-8 border-t border-[#EFECE8] pt-4 font-mono text-[12px] text-[#7D756D]">
            Works automatically alongside declared PostgreSQL foreign keys.
          </p>
        </div>

        <div className="bg-[#FAF9F7] p-6 sm:p-10 md:col-span-7">
          <div className="rounded-lg border border-[#E2DDD7] bg-white">
            <div className="flex items-center justify-between border-b border-[#EFECE8] px-4 py-2.5 font-mono text-[11.5px] text-[#7D756D]">
              <span>pilot.accessrequests</span>
              <span className="text-[#D63F18]">3 inferred refs</span>
            </div>

            <div className="divide-y divide-[#EFECE8] font-mono text-[12px]">
              {[
                { field: 'tripId', value: '67a4e108f92c1b00148d9c2b', target: 'trips' },
                { field: 'userId', value: '679c04ab11e8f00019b201e4', target: 'users' },
                { field: 'org_id', value: '6781f90c33a2d400081c4401', target: 'organizations' },
              ].map((row, idx) => (
                <div
                  key={row.field}
                  className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 ${
                    idx === 0 ? 'bg-[#FFF8F5]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="w-16 text-[#8E867E]">{row.field}</span>
                    <span className="text-[#141210]">
                      {row.value.slice(0, 10)}…{row.value.slice(-4)}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                      idx === 0
                        ? 'border-[#D63F18] bg-[#D63F18] text-white'
                        : 'border-[#E6DCD6] bg-[#FFF8F5] text-[#D63F18]'
                    }`}
                  >
                    <ArrowUpRight className="h-3 w-3" strokeWidth={1.8} />
                    {row.target}
                  </span>
                </div>
              ))}
            </div>

            {/* Linked Document Peek Specimen */}
            <div className="border-t border-[#EAE6E1] bg-[#FAF9F7] p-4">
              <div className="rounded-md border border-[#DCD5CD] bg-white p-3.5 shadow-xs">
                <div className="flex items-center justify-between border-b border-[#EFECE8] pb-2 font-mono text-[11px]">
                  <span className="font-medium text-[#141210]">pilot.trips · inline peek</span>
                  <span className="text-[#8E867E]">67a4e1…9c2b</span>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono text-[11.5px]">
                  <span className="text-[#8E867E]">title</span>
                  <span className="text-right font-sans text-[12.5px] font-medium text-[#141210]">
                    Kyoto Autumn Fieldwork
                  </span>
                  <span className="text-[#8E867E]">ownerEmail</span>
                  <span className="text-right text-[#5C5650]">mira@pilotplans.io</span>
                  <span className="text-[#8E867E]">collaborators</span>
                  <span className="text-right text-[#141210] tabular-nums">6 members</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </article>

      {/* 02 — Visual Aggregation Without Curly Braces */}
      <article className="grid border-b border-[#EAE6E1] md:grid-cols-12">
        <div className="order-2 bg-[#FAF9F7] p-6 sm:p-10 md:order-1 md:col-span-7 md:border-r md:border-[#EAE6E1]">
          <div className="rounded-lg border border-[#E2DDD7] bg-white">
            <div className="flex items-center justify-between border-b border-[#EFECE8] px-4 py-2.5 font-mono text-[11.5px] text-[#7D756D]">
              <span>Pipeline · 4 stages</span>
              <span>Visual → MQL</span>
            </div>

            <div className="divide-y divide-[#EFECE8] p-4">
              {[
                { stage: '$match', summary: 'status == "Pending" AND role == "EDITOR"', accent: false },
                { stage: '$lookup', summary: 'join pilot.trips on tripId → _id as trip', accent: true },
                { stage: '$group', summary: 'by $trip.destination → count: $sum(1)', accent: false },
                { stage: '$sort', summary: 'count descending (-1)', accent: false },
              ].map((step, index) => (
                <div key={step.stage} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-[#9E9790] tabular-nums">
                      0{index + 1}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-mono text-[11.5px] font-medium ${
                        step.accent
                          ? 'bg-[#FFF3EE] text-[#D63F18]'
                          : 'bg-[#F4F1EC] text-[#141210]'
                      }`}
                    >
                      {step.stage}
                    </span>
                    <span className="font-mono text-[12px] text-[#5C5650]">{step.summary}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[#EAE6E1] bg-[#141210] px-4 py-3 font-mono text-[11.5px] leading-relaxed text-[#E5E0DA]">
              <span className="text-[#9E9790]">// 1-click JSON export</span>
              <div className="mt-1 overflow-x-auto whitespace-nowrap">
                {'[{ "$match": { "status": "Pending" } }, { "$lookup": { "from": "trips", "localField": "tripId", "foreignField": "_id", "as": "trip" } }]'}
              </div>
            </div>
          </div>
        </div>

        <div className="order-1 flex flex-col justify-between border-b border-[#EAE6E1] p-6 sm:p-10 md:order-2 md:col-span-5 md:border-b-0">
          <div>
            <span className="font-mono text-[12px] font-medium text-[#D63F18] tabular-nums">
              02
            </span>
            <h3 className="mt-4 text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-[#141210] [text-wrap:balance] sm:text-[24px]">
              Visual Aggregation Without Curly Braces
            </h3>
            <p className="mt-3.5 max-w-[46ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty]">
              Assemble{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $match
              </code>
              ,{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $group
              </code>
              ,{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $sort
              </code>
              ,{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $project
              </code>
              , and{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $lookup
              </code>{' '}
              collection joins with real controls instead of fighting nested JSON syntax errors.
              Switch to raw JSON or copy the compiled MQL pipeline whenever you are ready to drop it
              into application code.
            </p>
          </div>
          <p className="mt-8 border-t border-[#EFECE8] pt-4 font-mono text-[12px] text-[#7D756D]">
            Reorder or toggle stages without losing your intermediate output.
          </p>
        </div>
      </article>

      {/* 03 — One Filter Language for Both Engines (Interactive Dual-Compiler Specimen) */}
      <article className="grid border-b border-[#EAE6E1] md:grid-cols-12">
        <div className="flex flex-col justify-between border-b border-[#EAE6E1] p-6 sm:p-10 md:col-span-5 md:border-r md:border-b-0">
          <div>
            <span className="font-mono text-[12px] font-medium text-[#D63F18] tabular-nums">
              03
            </span>
            <h3 className="mt-4 text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-[#141210] [text-wrap:balance] sm:text-[24px]">
              One Filter Language for Both Engines
            </h3>
            <p className="mt-3.5 max-w-[46ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty]">
              Write human-readable queries once—like{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#D63F18]">
                status:Pending amount:&gt;=500 has:phone
              </code>
              —and Strata compiles them to parameterized{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                WHERE
              </code>{' '}
              clauses on PostgreSQL and native BSON{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                $match
              </code>{' '}
              documents on MongoDB.
            </p>
          </div>
          <p className="mt-8 border-t border-[#EFECE8] pt-4 font-mono text-[12px] text-[#7D756D]">
            Parameterized by default to keep ad-hoc lookups injection-safe.
          </p>
        </div>

        <div className="bg-[#FAF9F7] p-6 sm:p-10 md:col-span-7">
          <div className="rounded-lg border border-[#E2DDD7] bg-white">
            {/* Clickable query switcher */}
            <div className="border-b border-[#EFECE8] p-4">
              <div className="flex flex-wrap gap-1.5">
                {DUAL_COMPILE_EXAMPLES.map((example) => {
                  const active = example.id === activeQuery.id;
                  return (
                    <button
                      key={example.id}
                      type="button"
                      onClick={() => setSelectedQueryId(example.id)}
                      className={`rounded border px-2.5 py-1 font-mono text-[11.5px] transition-colors ${
                        active
                          ? 'border-[#141210] bg-[#141210] text-white'
                          : 'border-[#E2DDD7] bg-[#FAF9F7] text-[#5C5650] hover:border-[#CFC9C1] hover:text-[#141210]'
                      }`}
                    >
                      {example.query}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dual compiled outputs */}
            <div className="divide-y divide-[#EFECE8]">
              <div className="p-4">
                <div className="flex items-center justify-between font-mono text-[11px] text-[#7D756D]">
                  <span className="font-medium text-[#141210]">PostgreSQL · Parameterized SQL</span>
                  <span>params {activeQuery.postgresParams}</span>
                </div>
                <pre className="strata-scroll mt-2 overflow-x-auto rounded bg-[#FAF9F7] px-3 py-2.5 font-mono text-[12px] text-[#141210]">
                  <code>{activeQuery.postgresSql}</code>
                </pre>
              </div>

              <div className="p-4">
                <div className="flex items-center justify-between font-mono text-[11px] text-[#7D756D]">
                  <span className="font-medium text-[#141210]">MongoDB · BSON $match</span>
                  <span className="text-[#D63F18]">typed operators</span>
                </div>
                <pre className="strata-scroll mt-2 overflow-x-auto rounded bg-[#FAF9F7] px-3 py-2.5 font-mono text-[12px] text-[#D63F18]">
                  <code>{activeQuery.mongoBson}</code>
                </pre>
              </div>
            </div>
          </div>
        </div>
      </article>

      {/* 04 — Built for Production Safety */}
      <article className="grid md:grid-cols-12">
        <div className="order-2 bg-[#FAF9F7] p-6 sm:p-10 md:order-1 md:col-span-7 md:border-r md:border-[#EAE6E1]">
          <div className="rounded-lg border border-[#E2DDD7] bg-white">
            {/* Raw .env paste */}
            <div className="border-b border-[#EFECE8] p-4">
              <div className="flex items-center justify-between font-mono text-[11px] text-[#7D756D]">
                <span>Paste raw .env lines</span>
                <span className="inline-flex items-center gap-1 text-[#141210]">
                  <KeyRound className="h-3 w-3 text-[#D63F18]" strokeWidth={1.7} />
                  AES-256-GCM local vault
                </span>
              </div>
              <div className="mt-2 rounded bg-[#FAF9F7] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[#5C5650]">
                <div>
                  <span className="text-[#141210]">DATABASE_URL</span>=&quot;postgresql://studio:••••@prod-db:5432/commerce&quot;
                </div>
                <div>
                  <span className="text-[#141210]">MONGO_URI</span>=&quot;mongodb+srv://pilot:••••@cluster0.internal/pilot&quot;
                </div>
              </div>
            </div>

            {/* Guardrails list */}
            <div className="divide-y divide-[#EFECE8]">
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Container className="h-4 w-4 shrink-0 text-[#5C5650]" strokeWidth={1.65} />
                  <span className="text-[13px] font-medium text-[#141210]">
                    Docker &amp; local port discovery
                  </span>
                </div>
                <span className="font-mono text-[11.5px] text-[#7D756D]">
                  pg:5439 · mongo:27019 detected
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <Lock className="h-4 w-4 shrink-0 text-[#D63F18]" strokeWidth={1.65} />
                  <span className="text-[13px] font-medium text-[#141210]">
                    Per-connection Read-Only lock
                  </span>
                </div>
                <span className="rounded bg-[#FFF4EF] px-2 py-0.5 font-mono text-[11px] font-medium text-[#D63F18]">
                  prod · locked
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="h-4 w-4 shrink-0 text-[#D63F18]" strokeWidth={1.65} />
                  <span className="text-[13px] font-medium text-[#141210]">
                    Destructive query confirmation gate
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7D756D]">
                  DROP / TRUNCATE / deleteMany
                  <ArrowRight className="h-3 w-3" strokeWidth={1.65} />
                  confirm
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="order-1 flex flex-col justify-between border-b border-[#EAE6E1] p-6 sm:p-10 md:order-2 md:col-span-5 md:border-b-0">
          <div>
            <span className="font-mono text-[12px] font-medium text-[#D63F18] tabular-nums">
              04
            </span>
            <h3 className="mt-4 text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] text-[#141210] [text-wrap:balance] sm:text-[24px]">
              Built for Production Safety
            </h3>
            <p className="mt-3.5 max-w-[46ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty]">
              Paste raw{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
                .env
              </code>{' '}
              lines directly into the connection drawer—credentials stay encrypted on disk with
              local AES-256-GCM, never synced to a cloud account. Auto-discovered Docker containers,
              one-click Read-Only locks, and explicit confirmation gates keep careless writes off
              production data.
            </p>
          </div>
          <p className="mt-8 border-t border-[#EFECE8] pt-4 font-mono text-[12px] text-[#7D756D]">
            Zero telemetry, zero cloud sign-in, MIT licensed.
          </p>
        </div>
      </article>
    </section>
  );
}
