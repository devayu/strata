import { useEffect, useRef } from 'react';
import { ArrowRight, ArrowUp, ArrowUpRight } from 'lucide-react';
import { StrataMark } from './StrataMark';
import { LINKS } from '../utils/platform';

const PRODUCT_LINKS = [
  { label: 'Interactive preview', href: '#preview' },
  { label: 'Features', href: '#features' },
  { label: 'Compare', href: '#compare' },
  { label: 'Download', href: '#download' },
];

const SUITE_LINKS = [
  { label: 'hush', sub: 'Secrets manager', href: 'https://hush.offspace.studio' },
  { label: 'beacon', sub: 'Accessibility', href: 'https://beacon.offspace.studio' },
  { label: 'Offspace Studio', sub: 'offspace.studio', href: 'https://www.offspace.studio' },
];

const OSS_LINKS = [
  { label: 'GitHub', href: LINKS.repo },
  { label: 'Releases', href: LINKS.releases },
  { label: 'MIT License', href: LINKS.repo },
];

function StrataLightCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    let rafId = 0;
    let width = 0;
    let height = 0;

    // Deterministic warm floating dust particles
    const particles = Array.from({ length: 34 }, (_, i) => ({
      x: ((i * 73.13) % 100) / 100,
      y: ((i * 41.77) % 100) / 100,
      r: 0.7 + ((i * 19) % 10) * 0.14,
      speed: 0.004 + ((i * 7) % 10) * 0.0009,
      alpha: 0.14 + ((i * 13) % 10) * 0.032,
    }));

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (timeMs: number) => {
      const t = reducedMotion ? 0 : timeMs * 0.00022;
      ctx.clearRect(0, 0, width, height);

      // Deep oxblood base wash
      const baseGrad = ctx.createLinearGradient(0, 0, width, height);
      baseGrad.addColorStop(0, '#120402');
      baseGrad.addColorStop(0.55, '#1d0704');
      baseGrad.addColorStop(1, '#2b0904');
      ctx.fillStyle = baseGrad;
      ctx.fillRect(0, 0, width, height);

      // 3 sweeping sheared geological strata light beams across the lower-right
      const drawBeam = (
        offsetX: number,
        bandWidth: number,
        coreAlpha: number,
        tint: 'ember' | 'bone',
      ) => {
        ctx.save();
        ctx.translate(width * 0.5 + offsetX, height * 0.52);
        ctx.rotate(-0.52); // ~30deg sheared strata angle matching the mark

        const grad = ctx.createLinearGradient(0, -bandWidth, 0, bandWidth);
        if (tint === 'bone') {
          grad.addColorStop(0, 'rgba(214, 63, 24, 0)');
          grad.addColorStop(0.32, `rgba(214, 63, 24, ${coreAlpha * 0.55})`);
          grad.addColorStop(0.54, `rgba(255, 224, 206, ${coreAlpha})`);
          grad.addColorStop(0.68, `rgba(229, 72, 31, ${coreAlpha * 0.48})`);
          grad.addColorStop(1, 'rgba(26, 7, 4, 0)');
        } else {
          grad.addColorStop(0, 'rgba(180, 42, 14, 0)');
          grad.addColorStop(0.42, `rgba(214, 63, 24, ${coreAlpha})`);
          grad.addColorStop(0.7, `rgba(110, 22, 8, ${coreAlpha * 0.45})`);
          grad.addColorStop(1, 'rgba(26, 7, 4, 0)');
        }

        ctx.fillStyle = grad;
        ctx.fillRect(-width * 1.4, -bandWidth, width * 2.8, bandWidth * 2);
        ctx.restore();
      };

      const drift1 = Math.sin(t) * 28;
      const drift2 = Math.cos(t * 0.8 + 1.1) * 22;
      const drift3 = Math.sin(t * 0.6 + 2.4) * 18;

      drawBeam(width * 0.14 + drift1, height * 0.34, 0.36, 'ember');
      drawBeam(width * 0.32 + drift2, height * 0.19, 0.42, 'bone');
      drawBeam(width * 0.46 + drift3, height * 0.14, 0.28, 'ember');

      // Subtle rising embers in the light path
      for (const p of particles) {
        const py = (p.y - (reducedMotion ? 0 : (timeMs * p.speed) / 1000)) % 1;
        const y = (py < 0 ? py + 1 : py) * height;
        const x = (p.x + Math.sin(t * 1.4 + p.y * 8) * 0.012) * width;
        ctx.beginPath();
        ctx.arc(x, y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255, 228, 212, ${p.alpha})`;
        ctx.fill();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    resize();
    if (reducedMotion) {
      draw(0);
    } else {
      rafId = window.requestAnimationFrame(draw);
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}

export function Footer() {
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="strata-footer-surface relative isolate flex min-h-0 flex-col overflow-hidden border-t border-[#380B05] text-[#FAF6F2] sm:min-h-[max(46rem,96svh)]">
      <StrataLightCanvas />
      <div className="strata-grain" aria-hidden="true" />

      {/* Main closing scene framed by Swiss vertical hairlines */}
      <div className="relative z-10 mx-auto flex w-full max-w-[1120px] flex-1 flex-col px-4 sm:border-x sm:border-white/[0.1] sm:px-10">
        {/* Top act: Cinematic headline + structured nav columns */}
        <div className="grid gap-10 pt-14 pb-10 sm:gap-14 sm:pt-32 sm:pb-16 lg:grid-cols-12 lg:gap-10">
          {/* Left: Closing statement + single pure-white inverse CTA */}
          <div className="flex min-w-0 flex-col items-start gap-6 sm:gap-8 lg:col-span-7">
            <h2 className="max-w-[14ch] text-[36px] font-medium leading-[1.04] tracking-[-0.038em] text-balance sm:text-[56px] lg:text-[66px]">
              <span className="block text-[#FAF6F2]/50">Every layer.</span>
              <span className="block text-[#FAF6F2]">Finally quiet.</span>
            </h2>

            <p className="max-w-[44ch] text-[15px] leading-[1.6] text-[#DFCCC3]">
              Stop juggling paid GUIs, raw JSON boxes, and sluggish Electron shells.
              Inspect PostgreSQL and MongoDB in one fast, native, open-source workbench.
            </p>

            <div className="flex w-full flex-col gap-2.5 pt-1 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
              <a
                href="#download"
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#FAF6F2] px-5 text-[14px] font-medium text-[#140604] transition-all hover:bg-white active:scale-[0.98] sm:w-auto"
              >
                <span>Download Strata</span>
                <ArrowRight className="h-4 w-4" strokeWidth={1.85} />
              </a>

              <a
                href={LINKS.repo}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-md border border-white/15 bg-white/[0.04] px-4 text-[13.5px] font-medium text-[#FAF6F2] transition-colors hover:border-white/30 hover:bg-white/[0.09] sm:w-auto"
              >
                <span>Star on GitHub</span>
                <ArrowUpRight className="h-3.5 w-3.5 text-[#F2B7A0]" strokeWidth={1.7} />
              </a>
            </div>
          </div>

          {/* Right: Calm multi-column navigation */}
          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-5 lg:pt-3"
          >
            <div>
              <h3 className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#B89A8E]">
                Product
              </h3>
              <ul className="mt-4 space-y-2.5 text-[14px]">
                {PRODUCT_LINKS.map((item) => (
                  <li key={item.label}>
                    <a
                      href={item.href}
                      className="inline-flex min-h-8 items-center text-[#EADBD4] transition-colors hover:text-white hover:underline underline-offset-4"
                    >
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#B89A8E]">
                Offspace
              </h3>
              <ul className="mt-4 space-y-2.5 text-[14px]">
                {SUITE_LINKS.map((item) => (
                  <li key={item.label}>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      className="group inline-flex min-h-8 items-center gap-1 text-[#EADBD4] transition-colors hover:text-white hover:underline underline-offset-4"
                    >
                      <span>{item.label}</span>
                      <ArrowUpRight
                        className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100"
                        strokeWidth={1.7}
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#B89A8E]">
                Open Source
              </h3>
              <ul className="mt-4 space-y-2.5 text-[14px]">
                {OSS_LINKS.map((item) => (
                  <li key={item.label}>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      className="group inline-flex min-h-8 items-center gap-1 text-[#EADBD4] transition-colors hover:text-white hover:underline underline-offset-4"
                    >
                      <span>{item.label}</span>
                      <ArrowUpRight
                        className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100"
                        strokeWidth={1.7}
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </nav>
        </div>

        {/* Lower act: Monumental full-bleed Strata architectural wordmark */}
        <div className="mt-auto pt-6 select-none pointer-events-none" aria-hidden="true">
          <div className="strata-wordmark-giant -mx-2 overflow-hidden whitespace-nowrap font-semibold leading-[0.82] tracking-[-0.055em]">
            Strata
          </div>
        </div>

        {/* Baseline credits bar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.12] py-5 text-[13px] text-[#D4BEB4]">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                scrollToTop();
              }}
              className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.02em] text-[#FAF6F2]"
            >
              <StrataMark variant="dark" className="h-5 w-5" />
              <span>Strata</span>
            </a>
            <span className="text-white/25" aria-hidden="true">
              ·
            </span>
            <span>
              © 2026 Strata, by{' '}
              <a
                href="https://www.offspace.studio"
                target="_blank"
                rel="noreferrer"
                className="text-[#FAF6F2] underline decoration-white/30 underline-offset-4 transition-colors hover:decoration-[#E5481F]"
              >
                Offspace Studio
              </a>
            </span>
          </div>

          <div className="flex items-center gap-5">
            <a
              href={LINKS.domain}
              className="hidden font-mono text-[12px] text-[#E6B8A5] transition-colors hover:text-white sm:inline"
            >
              strata.offspace.studio
            </a>
            <button
              type="button"
              onClick={scrollToTop}
              className="inline-flex items-center gap-1.5 text-[13px] text-[#FAF6F2]/85 transition-colors hover:text-white"
            >
              <span>Back to top</span>
              <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
