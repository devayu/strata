import { useMemo } from 'react';
import { ArrowRight, Container } from 'lucide-react';
import { Navbar } from './components/Navbar';
import { InteractiveWorkbench } from './components/InteractiveWorkbench';
import { FeatureDeepDives } from './components/FeatureDeepDives';
import { ComparisonTable } from './components/ComparisonTable';
import { DownloadSection } from './components/DownloadSection';
import { Footer } from './components/Footer';
import { detectPlatform } from './utils/platform';

export function App() {
  const platform = useMemo(() => detectPlatform(), []);

  const primaryCtaLabel =
    platform === 'windows'
      ? 'Download for Windows'
      : platform === 'macos'
        ? 'Download for macOS'
        : 'Download Strata';

  return (
    <div id="top" className="min-h-screen bg-white text-[#141210]">
      <Navbar />

      <main className="mx-auto max-w-[1120px] sm:border-x sm:border-[#EAE6E1]">
        {/* Editorial Hero Section */}
        <section className="px-4 pt-10 pb-12 sm:px-8 sm:pt-20 sm:pb-20">
          {/* Asymmetric Swiss Editorial Grid */}
          <div className="grid gap-6 sm:gap-8 md:grid-cols-12 md:items-end">
            {/* Left: Two-tone headline + OS-detected primary CTA */}
            <div className="min-w-0 md:col-span-7">
              <h1 className="text-[34px] leading-[1.08] font-semibold tracking-[-0.035em] [text-wrap:balance] sm:text-[54px] sm:leading-[1.06] lg:text-[62px]">
                <span className="block text-[#9E9790]">One quiet workbench.</span>
                <span className="block text-[#141210]">Postgres &amp; MongoDB.</span>
              </h1>

              <div className="mt-6 flex flex-col gap-2.5 sm:mt-8 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
                <a
                  href="#download"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#141210] px-5 text-[14.5px] font-medium text-white transition-colors hover:bg-[#2A2623] active:scale-[0.99] sm:w-auto"
                >
                  <span>{primaryCtaLabel}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </a>

                <a
                  href="#self-host"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md border border-[#E2DDD7] bg-[#F7F5F2] px-4 text-[14px] font-medium text-[#141210] transition-colors hover:border-[#CFC9C1] hover:bg-[#EFECE8] sm:w-auto"
                >
                  <Container className="h-4 w-4 text-[#5C5650]" strokeWidth={1.65} />
                  <span>Self-host with Docker</span>
                </a>
              </div>
            </div>

            {/* Right: Concise honest copy */}
            <div className="min-w-0 md:col-span-5 md:pb-1">
              <p className="max-w-[44ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty] sm:text-[15.5px]">
                A calm, free, open-source database client built to replace pgAdmin&apos;s lag,
                Compass&apos;s raw JSON boxes, and Studio 3T&apos;s paywall. Inspect schemas, follow
                implicit MongoDB references, build aggregations visually, and stage inline edits
                before they touch production.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11.5px] text-[#8E867E] sm:gap-x-4 sm:text-[12px]">
                <span>MIT License</span>
                <span aria-hidden="true">·</span>
                <span>Rust Desktop &amp; Web</span>
                <span aria-hidden="true">·</span>
                <span>Local-first</span>
              </div>
            </div>
          </div>

          {/* Live Interactive Strata Preview inside signature Oxblood-to-Vermilion diagonal beam stage */}
          <div id="preview" className="mt-9 sm:mt-14 scroll-mt-16">
            <InteractiveWorkbench />
          </div>
        </section>

        {/* 4 Editorial Feature Deep-Dives */}
        <FeatureDeepDives />

        {/* Honest Side-by-Side Comparison Table */}
        <ComparisonTable />

        {/* Download & Self-Host Section */}
        <DownloadSection platform={platform} />
      </main>

      <Footer />
    </div>
  );
}
