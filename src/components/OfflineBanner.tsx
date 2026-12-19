import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 right-4 z-40 flex items-center gap-2.5 rounded-xl border border-amber-500/35 bg-[#1B160C]/95 px-3.5 py-2.5 text-xs font-medium text-amber-100 shadow-lg backdrop-blur-md lg:bottom-5 lg:left-auto lg:right-5 lg:w-auto">
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
      <span>
        Offline Mode — Video editing, Color Grade, HD Enhance, Photo Studio, Smart Auto Edit &amp; MP4 Export all work without internet.
      </span>
    </div>
  );
};
