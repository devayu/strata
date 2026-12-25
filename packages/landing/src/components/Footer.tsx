import { ArrowUpRight } from 'lucide-react';
import { StrataMark } from './StrataMark';
import { LINKS } from '../utils/platform';

const SUITE_ITEMS = [
  { name: 'hush', href: 'https://offspace.studio', current: false },
  { name: 'beacon', href: 'https://offspace.studio', current: false },
  { name: 'logbase', href: 'https://offspace.studio', current: false },
  { name: 'strata', href: LINKS.domain, current: true },
];

export function Footer() {
  return (
    <footer className="strata-footer-surface border-t border-[#380B05] text-[#FAF6F2]">
      <div className="strata-grain" aria-hidden="true" />

      <div className="relative z-10 mx-auto max-w-[1120px] border-x border-white/10 px-5 py-14 sm:px-8 sm:py-16">
        <div className="grid gap-10 md:grid-cols-12 md:items-end">
          {/* Left: Inverted Strata Mark + identity */}
          <div className="md:col-span-6">
            <div className="inline-flex items-center gap-2.5">
              <StrataMark variant="dark" className="h-7 w-7 shrink-0" />
              <span className="text-[20px] font-semibold tracking-[-0.02em] text-[#FAF6F2]">
                Strata
              </span>
            </div>
            <p className="mt-4 max-w-[42ch] text-[14.5px] leading-[1.6] text-[#D8C5BC]">
              A quiet, open-source desktop and self-hosted workbench for PostgreSQL and MongoDB.
            </p>
            <a
              href={LINKS.domain}
              className="mt-3 inline-block font-mono text-[12.5px] text-[#F2B7A0] transition-colors hover:text-white"
            >
              strata.offspace.studio
            </a>
          </div>

          {/* Right: Suite + Repo + License */}
          <div className="flex flex-col gap-5 md:col-span-6 md:items-end">
            {/* Offspace suite family */}
            <div className="flex flex-wrap items-center gap-2 font-mono text-[12.5px] text-[#C8B2A7]">
              <span className="mr-1 text-[#9E8479]">offspace</span>
              {SUITE_ITEMS.map((item, idx) => (
                <span key={item.name} className="inline-flex items-center gap-2">
                  {idx > 0 && (
                    <span className="text-[#785C52]" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <a
                    href={item.href}
                    target={item.current ? undefined : '_blank'}
                    rel={item.current ? undefined : 'noreferrer'}
                    className={
                      item.current
                        ? 'font-medium text-white underline decoration-[#E5481F] underline-offset-4'
                        : 'transition-colors hover:text-white'
                    }
                  >
                    {item.name}
                  </a>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-5 text-[13.5px] text-[#D8C5BC]">
              <a
                href={LINKS.repo}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-white"
              >
                GitHub
                <ArrowUpRight className="h-3.5 w-3.5 text-[#F2B7A0]" strokeWidth={1.65} />
              </a>
              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 transition-colors hover:text-white"
              >
                Releases
                <ArrowUpRight className="h-3.5 w-3.5 text-[#F2B7A0]" strokeWidth={1.65} />
              </a>
              <span className="font-mono text-[12px] text-[#B89F94]">MIT License</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
