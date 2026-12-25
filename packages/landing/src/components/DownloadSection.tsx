import { useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Laptop,
  Monitor,
  Terminal,
} from 'lucide-react';
import { copyToClipboard, type DetectedPlatform, LINKS } from '../utils/platform';

interface DownloadSectionProps {
  platform: DetectedPlatform;
}

const MAC_GATEKEEPER_CMD = 'xattr -dr com.apple.quarantine /Applications/Strata.app';
const MAC_BUILD_CMD =
  'git clone https://github.com/devayu/strata && cd strata && bun install && bun run build:desktop && bun --filter @strata/desktop package:mac';
const WIN_BUILD_CMD = 'bun --filter @strata/desktop package:win';
const DOCKER_CMD = 'docker compose --profile app up --build';
const LOCAL_WEB_CMD = 'bun run start:web';

function CommandSnippet({
  label,
  command,
}: {
  label: string;
  command: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await copyToClipboard(command);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[11px] text-[#7D756D]">{label}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
          aria-label={`Copy ${label} command`}
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#D63F18]" strokeWidth={1.85} />
              <span className="text-[#D63F18]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" strokeWidth={1.65} />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <div className="strata-scroll overflow-x-auto rounded border border-[#E2DDD7] bg-[#F7F5F2] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-[#141210]">
        <code className="whitespace-nowrap">{command}</code>
      </div>
    </div>
  );
}

export function DownloadSection({ platform }: DownloadSectionProps) {
  return (
    <section id="download" aria-label="Download and self-host Strata" className="border-t border-[#EAE6E1]">
      {/* Header */}
      <div className="border-b border-[#EAE6E1] px-5 py-12 sm:px-8 sm:py-16">
        <div className="grid gap-6 md:grid-cols-12 md:items-end">
          <h2 className="text-[28px] leading-[1.15] font-semibold tracking-[-0.025em] text-[#141210] [text-wrap:balance] sm:text-[34px] md:col-span-7">
            Install on desktop or run locally in seconds.
          </h2>
          <p className="max-w-[44ch] text-[15px] leading-[1.6] text-[#5C5650] [text-wrap:pretty] md:col-span-5">
            Desktop previews for macOS and Windows ship from GitHub Releases while we prepare signed
            installers and a faster native Rust shell, or self-host the web workbench on port{' '}
            <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[13px] text-[#141210]">
              3456
            </code>
            .
          </p>
        </div>
      </div>

      {/* 3-column architectural hairline layout */}
      <div className="grid divide-y divide-[#EAE6E1] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        {/* Column 1: macOS Desktop */}
        <div
          className={`flex flex-col justify-between p-6 sm:p-8 ${
            platform === 'macos' ? 'bg-[#FFFBF9]' : 'bg-white'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#141210]">
                <Laptop className="h-4 w-4 text-[#5C5650]" strokeWidth={1.65} />
                <h3 className="text-[18px] font-semibold tracking-[-0.015em]">macOS Desktop</h3>
              </div>
              {platform === 'macos' && (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#D63F18]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D63F18]" />
                  This Mac
                </span>
              )}
            </div>

            <p className="mt-2.5 text-[14px] leading-[1.55] text-[#5C5650]">
              Disk images and zip archives for Apple Silicon and Intel Macs. Unsigned preview while
              Apple notarization is in progress.
            </p>

            {/* Download links */}
            <div className="mt-6 space-y-2">
              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center justify-between rounded-md px-3.5 py-2.5 text-[13.5px] font-medium transition-colors ${
                  platform === 'macos'
                    ? 'bg-[#141210] text-white hover:bg-[#2A2623]'
                    : 'border border-[#E2DDD7] bg-white text-[#141210] hover:border-[#141210]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                  Apple Silicon
                </span>
                <span className="font-mono text-[11.5px] opacity-75">arm64 .dmg</span>
              </a>

              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-md border border-[#E2DDD7] bg-white px-3.5 py-2 text-[13.5px] font-medium text-[#141210] transition-colors hover:border-[#141210]"
              >
                <span>Intel Mac</span>
                <span className="font-mono text-[11.5px] text-[#7D756D]">x64 .dmg</span>
              </a>

              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-md border border-[#E2DDD7] bg-white px-3.5 py-2 text-[13.5px] font-medium text-[#141210] transition-colors hover:border-[#141210]"
              >
                <span>Archive</span>
                <span className="font-mono text-[11.5px] text-[#7D756D]">Universal .zip</span>
              </a>
            </div>
          </div>

          <div className="mt-7 space-y-4 border-t border-[#EFECE8] pt-5">
            <CommandSnippet
              label="First launch on macOS (clears unsigned quarantine)"
              command={MAC_GATEKEEPER_CMD}
            />
            <CommandSnippet label="Build from source (macOS)" command={MAC_BUILD_CMD} />
          </div>
        </div>

        {/* Column 2: Windows Desktop */}
        <div
          className={`flex flex-col justify-between p-6 sm:p-8 ${
            platform === 'windows' ? 'bg-[#FFFBF9]' : 'bg-white'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#141210]">
                <Monitor className="h-4 w-4 text-[#5C5650]" strokeWidth={1.65} />
                <h3 className="text-[18px] font-semibold tracking-[-0.015em]">Windows Desktop</h3>
              </div>
              {platform === 'windows' && (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#D63F18]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D63F18]" />
                  This PC
                </span>
              )}
            </div>

            <p className="mt-2.5 text-[14px] leading-[1.55] text-[#5C5650]">
              Standard NSIS installer with Start Menu shortcut or a standalone portable binary.
            </p>

            <div className="mt-6 space-y-2">
              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className={`flex items-center justify-between rounded-md px-3.5 py-2.5 text-[13.5px] font-medium transition-colors ${
                  platform === 'windows'
                    ? 'bg-[#141210] text-white hover:bg-[#2A2623]'
                    : 'border border-[#E2DDD7] bg-white text-[#141210] hover:border-[#141210]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Download className="h-3.5 w-3.5" strokeWidth={1.7} />
                  Windows x64 Installer
                </span>
                <span className="font-mono text-[11.5px] opacity-75">NSIS .exe</span>
              </a>

              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-md border border-[#E2DDD7] bg-white px-3.5 py-2 text-[13.5px] font-medium text-[#141210] transition-colors hover:border-[#141210]"
              >
                <span>Portable Executable</span>
                <span className="font-mono text-[11.5px] text-[#7D756D]">x64 .exe</span>
              </a>

              <a
                href={LINKS.releases}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-md border border-transparent px-3.5 py-2 text-[13px] font-medium text-[#5C5650] transition-colors hover:text-[#141210]"
              >
                <span>All GitHub Releases</span>
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.65} />
              </a>
            </div>
          </div>

          <div className="mt-7 border-t border-[#EFECE8] pt-5">
            <CommandSnippet label="Package Windows installer" command={WIN_BUILD_CMD} />
          </div>
        </div>

        {/* Column 3: Web & Self-Hosted */}
        <div
          id="self-host"
          className={`flex flex-col justify-between p-6 sm:p-8 ${
            platform === 'web' ? 'bg-[#FFFBF9]' : 'bg-white'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[#141210]">
                <Terminal className="h-4 w-4 text-[#5C5650]" strokeWidth={1.65} />
                <h3 className="text-[18px] font-semibold tracking-[-0.015em]">
                  Web &amp; Self-Hosted
                </h3>
              </div>
              {platform === 'web' && (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-[#D63F18]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#D63F18]" />
                  Recommended
                </span>
              )}
            </div>

            <p className="mt-2.5 text-[14px] leading-[1.55] text-[#5C5650]">
              Run the full browser workbench via Docker Compose (with sample Postgres &amp; MongoDB)
              or directly with Bun. Opens at{' '}
              <code className="rounded bg-[#F7F5F2] px-1.5 py-0.5 font-mono text-[12px] text-[#141210]">
                http://localhost:3456
              </code>
              .
            </p>

            <div className="mt-6 space-y-4">
              <CommandSnippet label="Docker Compose (full stack)" command={DOCKER_CMD} />
              <CommandSnippet label="Local Node / Bun web server" command={LOCAL_WEB_CMD} />
            </div>
          </div>

          <div className="mt-7 flex items-center justify-between border-t border-[#EFECE8] pt-5 font-mono text-[11.5px] text-[#7D756D]">
            <span>Default endpoint</span>
            <span className="text-[#141210]">http://localhost:3456</span>
          </div>
        </div>
      </div>
    </section>
  );
}
