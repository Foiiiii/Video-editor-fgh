import React, { useState } from 'react';
import { Copy, Edit3, Film, Plus, Search, Trash2 } from 'lucide-react';
import type { AspectRatio, VideoProject } from '../types/editor';
import { formatDurationShort, getProjectDuration } from '../lib/mediaUtils';

interface ProjectsViewProps {
  projects: VideoProject[];
  onOpenProject: (id: string) => void;
  onRenameProject: (id: string, title: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onCreateEmpty: (ratio: AspectRatio) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  onOpenProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onCreateEmpty,
}) => {
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = projects.filter((p) =>
    p.title.toLowerCase().includes(query.trim().toLowerCase())
  );

  const commitRename = (id: string) => {
    const clean = draftTitle.trim();
    if (clean) {
      onRenameProject(id, clean);
    }
    setEditingId(null);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">My Projects</h1>
          <p className="mt-1 text-sm text-zinc-400 tabular-nums">
            {projects.length} local projects saved offline in IndexedDB
          </p>
        </div>

        <button
          type="button"
          onClick={() => onCreateEmpty('9:16')}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#00C2B8] px-4 py-2.5 text-sm font-semibold text-[#061214] hover:bg-[#19D4CA]"
        >
          <Plus className="h-4 w-4" />
          <span>New Project</span>
        </button>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search projects by name..."
          className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#12141A] pl-10 pr-4 text-sm text-white placeholder:text-zinc-500 focus:border-[#00C2B8] focus:outline-none"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-[#12141A] p-10 text-center">
          <Film className="mx-auto h-8 w-8 text-zinc-500" />
          <p className="mt-3 text-sm font-medium text-zinc-200">
            {query ? 'No matching projects found' : 'Your project library is empty'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((proj) => (
            <div
              key={proj.id}
              className="overflow-hidden rounded-2xl border border-white/8 bg-[#12141A]"
            >
              <button
                type="button"
                onClick={() => onOpenProject(proj.id)}
                className="relative block aspect-video w-full bg-[#181B23]"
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
                    <Film className="h-7 w-7 text-zinc-600" />
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/80 to-transparent" />
                <div className="absolute bottom-2.5 right-3 font-mono-tabular text-xs font-medium text-white">
                  {formatDurationShort(getProjectDuration(proj))}
                </div>
              </button>

              <div className="p-4">
                {editingId === proj.id ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(proj.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      autoFocus
                      className="min-w-0 flex-1 rounded-lg border border-[#00C2B8] bg-[#181B23] px-2.5 py-1.5 text-sm text-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => commitRename(proj.id)}
                      className="rounded-lg bg-[#00C2B8] px-3 py-1.5 text-xs font-semibold text-[#061214]"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-sm font-semibold text-white">{proj.title}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-400 tabular-nums">
                        <span>{proj.aspectRatio}</span>
                        <span aria-hidden="true">·</span>
                        <span>{proj.clips.length} video</span>
                        <span aria-hidden="true">·</span>
                        <span>{proj.textOverlays.length} text</span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(proj.id);
                          setDraftTitle(proj.title);
                        }}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                        aria-label={`Rename ${proj.title}`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(proj.id)}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-white/10 hover:text-white"
                        aria-label={`Duplicate ${proj.title}`}
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(confirmDeleteId === proj.id ? null : proj.id)}
                        className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-red-500/15 hover:text-red-300"
                        aria-label={`Delete ${proj.title}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}

                {confirmDeleteId === proj.id && (
                  <div className="mt-3 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs">
                    <span className="text-red-200">Delete permanently?</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteProject(proj.id);
                          setConfirmDeleteId(null);
                        }}
                        className="font-semibold text-red-300 hover:underline"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-zinc-300 hover:underline"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
