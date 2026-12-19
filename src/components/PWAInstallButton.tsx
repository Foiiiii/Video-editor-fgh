import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#00C2B8] px-3.5 py-2 text-xs font-semibold text-[#061214] transition-colors hover:bg-[#19D4CA] whitespace-nowrap shrink-0"
      >
        <Download className="h-4 w-4" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/15 bg-white/[0.04] px-3 py-2 text-xs font-medium text-[#E4E7EC] transition-colors hover:bg-white/[0.08] whitespace-nowrap shrink-0"
      >
        <Smartphone className="h-4 w-4 text-[#00C2B8]" />
        <span>{compact ? 'Install' : isIOS ? 'Install iOS' : 'Install Guide'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#12141A] p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-white">Install Kinetix Studio</h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                aria-label="Close install instructions"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm text-zinc-300">
              <div className="rounded-xl border border-white/8 bg-[#181B23] p-4">
                <p className="font-semibold text-white">iPhone / iPad (Safari)</p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-zinc-300">
                  <li>
                    Open this page in <strong className="text-white">Safari</strong>.
                  </li>
                  <li className="flex items-center gap-1.5">
                    Tap the <Share className="inline h-4 w-4 text-[#00C2B8]" /> <strong className="text-white">Share</strong> button.
                  </li>
                  <li>
                    Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                  </li>
                </ol>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#181B23] p-4">
                <p className="font-semibold text-white">Android (Chrome / Edge)</p>
                <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-zinc-300">
                  <li>Open the browser menu (three dots at top-right).</li>
                  <li>
                    Tap <strong className="text-white">Install app</strong> or <strong className="text-white">Add to Home screen</strong>.
                  </li>
                </ol>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#00C2B8] py-2.5 text-sm font-semibold text-[#061214] hover:bg-[#19D4CA]"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
};
