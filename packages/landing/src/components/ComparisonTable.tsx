import { Check, Minus } from 'lucide-react';

interface ComparisonRow {
  criterion: string;
  strata: string;
  compass: string;
  studio3t: string;
  tableplus: string;
  beekeeper: string;
  pgadmin: string;
}

const ROWS: ComparisonRow[] = [
  {
    criterion: 'Engines',
    strata: 'PostgreSQL & MongoDB',
    compass: 'MongoDB only',
    studio3t: 'MongoDB only',
    tableplus: 'SQL + MongoDB',
    beekeeper: 'SQL (+ paid Mongo)',
    pgadmin: 'PostgreSQL only',
  },
  {
    criterion: 'Price / Tab Limits',
    strata: 'Free · MIT · Unlimited',
    compass: 'Free · Unlimited',
    studio3t: 'Paid ($199+/yr)',
    tableplus: 'Free capped at 2 tabs',
    beekeeper: 'Community · Pro for Mongo',
    pgadmin: 'Free · Unlimited',
  },
  {
    criterion: 'Visual Mongo Aggregation',
    strata: 'Visual + 1-click JSON',
    compass: 'JSON text stage boxes',
    studio3t: 'Paid tier',
    tableplus: 'No',
    beekeeper: 'No',
    pgadmin: 'No',
  },
  {
    criterion: 'Implicit Refs & FK Jump',
    strata: 'Auto-detected + Peek',
    compass: 'No',
    studio3t: 'Manual lookup',
    tableplus: 'SQL FKs only',
    beekeeper: 'SQL FKs only',
    pgadmin: 'No',
  },
  {
    criterion: 'Inline Redline Edits',
    strata: 'Staged diff + ⌘S',
    compass: 'Immediate write',
    studio3t: 'Immediate write',
    tableplus: 'Staged SQL edits',
    beekeeper: 'Staged SQL edits',
    pgadmin: 'Grid commit',
  },
  {
    criterion: 'Web + Desktop',
    strata: 'macOS, Windows & Docker Web',
    compass: 'Desktop only',
    studio3t: 'Desktop only',
    tableplus: 'Desktop only',
    beekeeper: 'Desktop only',
    pgadmin: 'Web & Desktop',
  },
];

function CellContent({ value, highlight = false }: { value: string; highlight?: boolean }) {
  if (value === 'No') {
    return (
      <span className="relative inline-flex items-center gap-1 text-[#A69F97]">
        <Minus className="h-3.5 w-3.5" strokeWidth={1.65} />
        <span className="sr-only">Not supported</span>
      </span>
    );
  }

  return (
    <span className={`inline-flex items-start gap-1.5 ${highlight ? 'font-medium text-[#141210]' : 'text-[#5C5650]'}`}>
      {highlight && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D63F18]" strokeWidth={1.9} />}
      <span>{value}</span>
    </span>
  );
}

export function ComparisonTable() {
  return (
    <section id="compare" aria-label="Comparison with other database clients" className="border-t border-[#EAE6E1]">
      <div className="border-b border-[#EAE6E1] px-4 py-10 sm:px-8 sm:py-16">
        <div className="grid gap-4 sm:gap-6 md:grid-cols-12 md:items-end">
          <h2 className="min-w-0 text-[26px] leading-[1.15] font-semibold tracking-[-0.025em] text-[#141210] [text-wrap:balance] sm:text-[34px] md:col-span-7">
            Where Strata fits beside the tools you already know.
          </h2>
          <p className="min-w-0 max-w-[44ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty] md:col-span-5">
            An honest trade-off matrix. Strata does not try to support forty engines—it focuses on
            making Postgres and MongoDB feel coherent under one roof.
          </p>
        </div>
        <p className="mt-4 font-mono text-[11px] text-[#8E867E] md:hidden">
          Swipe horizontally to compare clients →
        </p>
      </div>

      <div className="strata-scroll overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-[13px] sm:min-w-[840px] sm:text-[13.5px]">
          <thead>
            <tr className="border-b border-[#EAE6E1] bg-[#FAF9F7]">
              <th className="sticky left-0 z-10 w-[124px] border-r border-[#EAE6E1] bg-[#FAF9F7] px-3 py-3 text-[11.5px] font-medium text-[#7D756D] sm:w-[180px] sm:px-5 sm:py-3.5 sm:text-[12px]">
                Capability
              </th>
              <th className="w-[170px] border-r border-[#EAE6E1] bg-[#FFF8F5] px-3.5 py-3 text-[12.5px] font-semibold text-[#141210] sm:w-[180px] sm:px-4 sm:py-3.5 sm:text-[13px]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D63F18]" />
                  Strata
                </span>
              </th>
              <th className="border-r border-[#EAE6E1] px-3.5 py-3 text-[12px] font-medium text-[#5C5650] sm:px-4 sm:py-3.5 sm:text-[12.5px]">
                MongoDB Compass
              </th>
              <th className="border-r border-[#EAE6E1] px-3.5 py-3 text-[12px] font-medium text-[#5C5650] sm:px-4 sm:py-3.5 sm:text-[12.5px]">
                Studio 3T
              </th>
              <th className="border-r border-[#EAE6E1] px-3.5 py-3 text-[12px] font-medium text-[#5C5650] sm:px-4 sm:py-3.5 sm:text-[12.5px]">
                TablePlus (Free)
              </th>
              <th className="border-r border-[#EAE6E1] px-3.5 py-3 text-[12px] font-medium text-[#5C5650] sm:px-4 sm:py-3.5 sm:text-[12.5px]">
                Beekeeper Studio
              </th>
              <th className="px-3.5 py-3 text-[12px] font-medium text-[#5C5650] sm:px-4 sm:py-3.5 sm:text-[12.5px]">pgAdmin 4</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EAE6E1]">
            {ROWS.map((row) => (
              <tr key={row.criterion} className="transition-colors hover:bg-[#FCFBFA]">
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-r border-[#EAE6E1] bg-white px-3 py-3.5 text-[12px] font-medium text-[#141210] sm:px-5 sm:py-4 sm:text-[13px]"
                >
                  {row.criterion}
                </th>
                <td className="border-r border-[#EAE6E1] bg-[#FFFBF9] px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.strata} highlight />
                </td>
                <td className="border-r border-[#EAE6E1] px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.compass} />
                </td>
                <td className="border-r border-[#EAE6E1] px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.studio3t} />
                </td>
                <td className="border-r border-[#EAE6E1] px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.tableplus} />
                </td>
                <td className="border-r border-[#EAE6E1] px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.beekeeper} />
                </td>
                <td className="px-3.5 py-3.5 sm:px-4 sm:py-4">
                  <CellContent value={row.pgadmin} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
