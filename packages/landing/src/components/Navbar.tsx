import { ArrowUpRight } from 'lucide-react';
import { StrataMark } from './StrataMark';
import { LINKS } from '../utils/platform';

export function Navbar() {
  return (
    <header className="sticky top-0 z-40 border-b border-[#EAE6E1] bg-white/92 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1120px] items-center justify-between px-4 sm:h-16 sm:border-x sm:border-[#EAE6E1] sm:px-8">
        {/* Left: Pure sheared Strata mark + wordmark */}
        <a
          href="#"
          className="group inline-flex items-center gap-2 text-[#141210] transition-opacity hover:opacity-80 sm:gap-2.5"
          aria-label="Strata home"
        >
          <StrataMark variant="light" className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" />
          <span className="text-[16px] font-semibold tracking-[-0.02em] sm:text-[17px]">Strata</span>
        </a>

        {/* Center: Navigation links */}
        <nav aria-label="Primary" className="hidden items-center gap-7 md:flex">
          <a
            href="#features"
            className="text-[14px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
          >
            Features
          </a>
          <a
            href="#compare"
            className="text-[14px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
          >
            Compare
          </a>
          <a
            href="#download"
            className="text-[14px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
          >
            Download
          </a>
          <a
            href={LINKS.repo}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[14px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
          >
            GitHub
            <ArrowUpRight className="h-3.5 w-3.5 text-[#9E9790]" strokeWidth={1.65} />
          </a>
        </nav>

        {/* Right: Self-host / GitHub + jet-black Download CTA */}
        <div className="flex items-center gap-2.5 sm:gap-4">
          <a
            href={LINKS.repo}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[13.5px] font-medium text-[#5C5650] transition-colors hover:text-[#141210] md:hidden"
          >
            GitHub
            <ArrowUpRight className="h-3 w-3 text-[#9E9790]" strokeWidth={1.65} />
          </a>
          <a
            href="#self-host"
            className="hidden text-[14px] font-medium text-[#5C5650] transition-colors hover:text-[#141210] sm:inline-block"
          >
            Self-host
          </a>
          <a
            href="#download"
            className="inline-flex h-9 items-center justify-center rounded-md bg-[#141210] px-3.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2A2623] active:scale-[0.99] sm:px-4 sm:text-[13.5px]"
          >
            Download
          </a>
        </div>
      </div>
    </header>
  );
}
