import React, { useRef, useState } from 'react';
import {
  Captions,
  Copy,
  Film,
  Image as ImageIcon,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { AspectRatio, VideoProject } from '../types/editor';
import { formatDurationShort, getProjectDuration } from '../lib/mediaUtils';

export type AppRoute = 'home' | 'editor' | 'auto-edit' | 'ai' | 'photo' | 'projects' | 'settings';

interface HomeViewProps {
  projects: VideoProject[];
  onCreateNewProject: (aspectRatio: AspectRatio, initialFiles?: FileList | null) => void;
  onCreateSampleProject: (aspectRatio: AspectRatio) => Promise<void>;
  onOpenProject: (projectId: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
  onNavigate: (route: AppRoute) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  projects,
  onCreateNewProject,
  onCreateSampleProject,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onNavigate,
}) => {
  const [creatingSample, setCreatingSample] = useState(false);
  const [menuProjectId, setMenuProjectId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSample = async () => {
    setCreatingSample(true);
    try {
      await onCreateSampleProject('9:16');
    } finally {
      setCreatingSample(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 pb-24 lg:max-w-4xl lg:pb-12">
      {/* Clean Single Primary Banner (CapCut style) */}
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="flex w-full min-h-[116px] flex-col items-center justify-center gap-2 rounded-2xl bg-[#00C2B8] px-6 py-7 text-[#041416] transition-transform active:scale-[0.99] hover:bg-[#19D4CA]"
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#041416]/15">
          <Plus className="h-6 w-6 stroke-[2.5]" />
        </div>
        <span className="text-lg font-bold tracking-tight">New project</span>
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,image/*,audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          onCreateNewProject('9:16', e.target.files);
          e.target.value = '';
        }}
      />

      {/* Simple Quick Tools Row — AI Auto Edit right outside the editor */}
      <div className="grid grid-cols-5 gap-2 text-center">
        <button
          type="button"
          onClick={() => onNavigate('auto-edit')}
          className="flex flex-col items-center gap-2 rounded-2xl py-2 transition-colors hover:bg-white/[0.04]"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#00C2B8]/18 ring-1 ring-[#00C2B8]/40 text-[#00C2B8]">
            <Wand2 className="h-5 w-5" />
          </div>
          <span className="text-[11px] font-semibold text-[#00C2B8] whitespace-nowrap">AI Edit</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ai')}
          className="flex flex-col items-center gap-2 rounded-2xl py-2 transition-colors hover:bg-white/[0.04]"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181B22] text-[#00C2B8]">
            <Captions className="h-5 w-5" />
          </div>
          <span className="text-[11px] font-medium text-zinc-200 whitespace-nowrap">Captions</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('photo')}
          className="flex flex-col items-center gap-2 rounded-2xl py-2 transition-colors hover:bg-white/[0.04]"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181B22] text-[#00C2B8]">
            <ImageIcon className="h-5 w-5" />
          </div>
          <span className="text-xs font-medium text-zinc-200 whitespace-nowrap">Photo</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('ai')}
          className="flex flex-col items-center gap-2 rounded-2xl py-2 transition-colors hover:bg-white/[0.04]"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181B22] text-[#00C2B8]">
            <Sparkles className="h-5 w-5" />
          </div>
          <span className="text-xs font-medium text-zinc-200 whitespace-nowrap">AI Tools</span>
        </button>

        <button
          type="button"
          disabled={creatingSample}
          onClick={handleSample}
          className="flex flex-col items-center gap-2 rounded-2xl py-2 transition-colors hover:bg-white/[0.04] disabled:opacity-50"
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#181B22] text-[#00C2B8]">
            <Film className="h-5 w-5" />
          </div>
          <span className="text-[11px] font-medium text-zinc-200 whitespace-nowrap">
            {creatingSample ? 'Loading...' : 'Sample'}
          </span>
        </button>
      </div>

      {/* Simple Projects List */}
      <section className="space-y-3 pt-1">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-base font-semibold text-white">Projects</h2>
          <button
            type="button"
            onClick={() => onCreateNewProject('9:16', null)}
            className="text-xs font-medium text-zinc-400 hover:text-white"
          >
            Empty timeline
          </button>
        </div>

        {projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/8 bg-[#12141A] px-6 py-12 text-center">
            <Film className="h-8 w-8 text-zinc-600" />
            <p className="mt-3 text-sm font-medium text-zinc-300">No projects yet</p>
            <p className="mt-1 text-xs text-zinc-500">Tap New project to start editing.</p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/8 bg-[#12141A]">
            {projects.slice(0, 12).map((proj) => {
              const dur = getProjectDuration(proj);
              const menuOpen = menuProjectId === proj.id;
              return (
                <div key={proj.id} className="relative flex items-center gap-3.5 p-3 hover:bg-white/[0.025]">
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj.id)}
                    className="relative h-14 w-20 shrink-0 overflow-hidden rounded-xl bg-[#1A1D26]"
                  >
                    {proj.thumbnailDataUrl ? (
                      <img
                        src={proj.thumbnailDataUrl}
                        alt={proj.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <Film className="h-5 w-5 text-zinc-600" />
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenProject(proj.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="truncate text-sm font-semibold text-white">{proj.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400 tabular-nums">
                      <span>{new Date(proj.updatedAt).toLocaleDateString()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDurationShort(dur)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{proj.aspectRatio}</span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMenuProjectId(menuOpen ? null : proj.id)}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white"
                    aria-label={`Project options for ${proj.title}`}
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </button>

                  {menuOpen && (
                    <div className="absolute right-3 top-14 z-20 flex w-40 flex-col overflow-hidden rounded-xl border border-white/12 bg-[#1A1D26] p-1 shadow-2xl">
                      <button
                        type="button"
                        onClick={() => {
                          onDuplicateProject(proj.id);
                          setMenuProjectId(null);
                        }}
                        className="flex min-h-[38px] items-center gap-2 rounded-lg px-3 text-xs font-medium text-zinc-200 hover:bg-white/10"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteProject(proj.id);
                          setMenuProjectId(null);
                        }}
                        className="flex min-h-[38px] items-center gap-2 rounded-lg px-3 text-xs font-medium text-red-300 hover:bg-red-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
