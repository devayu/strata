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

      <main className="mx-auto max-w-[1120px] border-x border-[#EAE6E1]">
        {/* Editorial Hero Section */}
        <section className="px-5 pt-14 pb-14 sm:px-8 sm:pt-20 sm:pb-20">
          {/* Asymmetric Swiss Editorial Grid */}
          <div className="grid gap-8 md:grid-cols-12 md:items-end">
            {/* Left: Two-tone headline + OS-detected primary CTA */}
            <div className="md:col-span-7">
              <h1 className="text-[40px] leading-[1.06] font-semibold tracking-[-0.035em] [text-wrap:balance] sm:text-[54px] lg:text-[62px]">
                <span className="block text-[#9E9790]">One quiet workbench.</span>
                <span className="block text-[#141210]">Postgres &amp; MongoDB.</span>
              </h1>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a
                  href="#download"
                  className="inline-flex h-11 items-center gap-2 rounded-md bg-[#141210] px-5 text-[14.5px] font-medium text-white transition-colors hover:bg-[#2A2623] active:scale-[0.99]"
                >
                  <span>{primaryCtaLabel}</span>
                  <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
                </a>

                <a
                  href="#self-host"
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-[#E2DDD7] bg-[#F7F5F2] px-4 text-[14px] font-medium text-[#141210] transition-colors hover:border-[#CFC9C1] hover:bg-[#EFECE8]"
                >
                  <Container className="h-4 w-4 text-[#5C5650]" strokeWidth={1.65} />
                  <span>Self-host with Docker</span>
                </a>
              </div>
            </div>

            {/* Right: Concise honest copy */}
            <div className="md:col-span-5 md:pb-1">
              <p className="max-w-[44ch] text-[15.5px] leading-[1.6] text-[#5C5650] [text-wrap:pretty]">
                A calm, free, open-source database client built to replace pgAdmin&apos;s lag,
                Compass&apos;s raw JSON boxes, and Studio 3T&apos;s paywall. Inspect schemas, follow
                implicit MongoDB references, build aggregations visually, and stage inline edits
                before they touch production.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] text-[#8E867E]">
                <span>MIT License</span>
                <span aria-hidden="true">·</span>
                <span>macOS · Windows · Web</span>
                <span aria-hidden="true">·</span>
                <span>Local-first</span>
              </div>
            </div>
          </div>

          {/* Live Interactive Strata Preview inside signature Oxblood-to-Vermilion diagonal beam stage */}
          <div id="preview" className="mt-12 sm:mt-14 scroll-mt-16">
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
