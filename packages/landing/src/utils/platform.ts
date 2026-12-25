export type DetectedPlatform = 'macos' | 'windows' | 'web';

export function detectPlatform(): DetectedPlatform {
  if (typeof navigator === 'undefined') return 'macos';

  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const platform = (nav.userAgentData?.platform || navigator.platform || '').toLowerCase();
  const ua = (navigator.userAgent || '').toLowerCase();

  if (platform.includes('win') || ua.includes('windows')) {
    return 'windows';
  }
  if (platform.includes('mac') || ua.includes('mac os') || ua.includes('macintosh')) {
    return 'macos';
  }
  return 'web';
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const LINKS = {
  domain: 'https://strata.offspace.studio',
  repo: 'https://github.com/devayu/db-studio',
  releases: 'https://github.com/devayu/db-studio/releases/latest',
  license: 'https://github.com/devayu/db-studio/blob/main/LICENSE',
} as const;
