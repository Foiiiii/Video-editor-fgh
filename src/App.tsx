import { useCallback, useEffect, useState } from 'react';
import { FolderOpen, Home, Image as ImageIcon, Settings, Sparkles } from 'lucide-react';
import {
  createDefaultClip,
  createDefaultTextOverlay,
  createEmptyProject,
  type AspectRatio,
  type AudioTrackClip,
  type FilterPreset,
  type MediaAsset,
  type TextOverlay,
  type TimelineClip,
  type VideoProject,
} from './types/editor';
import {
  createSampleClipBlob,
  probeAudioFile,
  probeImageFile,
  probeVideoFile,
} from './lib/mediaUtils';
import {
  deleteProject,
  duplicateProject,
  listProjects,
  loadProject,
  saveMediaBlob,
  saveProject,
} from './lib/storage';
import { HomeView, type AppRoute } from './components/HomeView';
import { ProjectsView } from './components/ProjectsView';
import { EditorView } from './components/EditorView';
import { AIAutoEditView } from './components/AIAutoEditView';
import { AIToolsView } from './components/AIToolsView';
import { PhotoEditorView } from './components/PhotoEditorView';
import { SettingsView } from './components/SettingsView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineBanner } from './components/OfflineBanner';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('home');
  const [projects, setProjects] = useState<VideoProject[]>([]);
  const [activeProject, setActiveProject] = useState<VideoProject | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshProjects = useCallback(async () => {
    const items = await listProjects();
    setProjects(items);
  }, []);

  useEffect(() => {
    refreshProjects().finally(() => setLoading(false));
  }, [refreshProjects]);

  const buildClipsFromFiles = async (project: VideoProject, files: FileList | File[]): Promise<VideoProject> => {
    const newAssets: MediaAsset[] = [];
    const newClips: TimelineClip[] = [];
    const newAudio: AudioTrackClip[] = [];
    let vCursor = 0;
    let aCursor = 0;
    let firstThumb = project.thumbnailDataUrl;

    for (const file of Array.from(files)) {
      const mediaId = `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveMediaBlob(mediaId, file);

      if (file.type.startsWith('video/')) {
        const meta = await probeVideoFile(file);
        if (!firstThumb) firstThumb = meta.thumbnailDataUrl;
        newAssets.push({
          id: mediaId,
          name: file.name,
          kind: 'video',
          mimeType: file.type,
          duration: meta.duration,
          width: meta.width,
          height: meta.height,
          thumbnailDataUrl: meta.thumbnailDataUrl,
          createdAt: Date.now(),
        });
        newClips.push(
          createDefaultClip({
            id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            mediaId,
            kind: 'video',
            trackIndex: 0,
            name: file.name.replace(/\.[^/.]+$/, ''),
            startTime: Number(vCursor.toFixed(2)),
            duration: Number(meta.duration.toFixed(2)),
            sourceDuration: meta.duration,
          })
        );
        vCursor += meta.duration;
      } else if (file.type.startsWith('image/')) {
        const meta = await probeImageFile(file);
        if (!firstThumb) firstThumb = meta.thumbnailDataUrl;
        newAssets.push({
          id: mediaId,
          name: file.name,
          kind: 'image',
          mimeType: file.type,
          duration: 4,
          width: meta.width,
          height: meta.height,
          thumbnailDataUrl: meta.thumbnailDataUrl,
          createdAt: Date.now(),
        });
        newClips.push(
          createDefaultClip({
            id: `clip_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            mediaId,
            kind: 'image',
            trackIndex: 0,
            name: file.name.replace(/\.[^/.]+$/, ''),
            startTime: Number(vCursor.toFixed(2)),
            duration: 4,
            sourceDuration: 120,
          })
        );
        vCursor += 4;
      } else if (file.type.startsWith('audio/')) {
        const meta = await probeAudioFile(file);
        newAssets.push({
          id: mediaId,
          name: file.name,
          kind: 'audio',
          mimeType: file.type,
          duration: meta.duration,
          waveform: meta.waveform,
          createdAt: Date.now(),
        });
        newAudio.push({
          id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          mediaId,
          trackIndex: 0,
          name: file.name.replace(/\.[^/.]+$/, ''),
          startTime: Number(aCursor.toFixed(2)),
          duration: Number(meta.duration.toFixed(2)),
          trimStart: 0,
          sourceDuration: meta.duration,
          speed: 1,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
          waveform: meta.waveform,
        });
        aCursor += meta.duration;
      }
    }

    return {
      ...project,
      thumbnailDataUrl: firstThumb,
      mediaAssets: [...project.mediaAssets, ...newAssets],
      clips: [...project.clips, ...newClips],
      audioClips: [...project.audioClips, ...newAudio],
    };
  };

  const handleCreateNewProject = async (aspectRatio: AspectRatio, initialFiles?: FileList | null) => {
    const count = projects.length + 1;
    let proj = createEmptyProject(`Project ${count}`, aspectRatio);
    if (initialFiles && initialFiles.length > 0) {
      proj = await buildClipsFromFiles(proj, initialFiles);
    }
    await saveProject(proj);
    await refreshProjects();
    setActiveProject(proj);
    setRoute('editor');
  };

  const handleCreateSampleProject = async (aspectRatio: AspectRatio) => {
    const blob = await createSampleClipBlob();
    const sampleFile = new File([blob], 'sample-studio-clip.webm', { type: blob.type || 'video/webm' });
    let proj = createEmptyProject(`Sample Studio ${projects.length + 1}`, aspectRatio);
    proj = await buildClipsFromFiles(proj, [sampleFile]);
    proj.textOverlays.push(
      createDefaultTextOverlay({
        id: `txt_sample_${Date.now()}`,
        text: 'Kinetix Studio',
        startTime: 0.4,
        duration: 3.2,
        fontSize: 60,
        y: 0.78,
      })
    );
    await saveProject(proj);
    await refreshProjects();
    setActiveProject(proj);
    setRoute('editor');
  };

  const handleOpenProject = async (id: string) => {
    const proj = await loadProject(id);
    if (!proj) return;
    setActiveProject(proj);
    setRoute('editor');
  };

  const handleSaveProject = useCallback(
    async (proj: VideoProject) => {
      await saveProject(proj);
      setActiveProject(proj);
      await refreshProjects();
    },
    [refreshProjects]
  );

  const handleRenameProject = async (id: string, title: string) => {
    const proj = await loadProject(id);
    if (!proj) return;
    await saveProject({ ...proj, title });
    await refreshProjects();
  };

  const handleDuplicateProject = async (id: string) => {
    await duplicateProject(id);
    await refreshProjects();
  };

  const handleDeleteProject = async (id: string) => {
    await deleteProject(id);
    if (activeProject?.id === id) setActiveProject(null);
    await refreshProjects();
  };

  const handleSendImageToVideo = async (blob: Blob, name: string) => {
    const file = new File([blob], name, { type: 'image/png' });
    let proj = createEmptyProject(`Photo Clip ${projects.length + 1}`, '9:16');
    proj = await buildClipsFromFiles(proj, [file]);
    await saveProject(proj);
    await refreshProjects();
    setActiveProject(proj);
    setRoute('editor');
  };

  const handleApplyCaptionsToProject = async (projectId: string, overlays: TextOverlay[]) => {
    const proj = await loadProject(projectId);
    if (!proj) return;
    const updated: VideoProject = {
      ...proj,
      textOverlays: [...proj.textOverlays.filter((t) => !t.isCaption), ...overlays],
    };
    await saveProject(updated);
    await refreshProjects();
    setActiveProject(updated);
    setRoute('editor');
  };

  const handleApplyAssistToProject = async (
    projectId: string,
    hookTitle: string,
    filterPreset: FilterPreset
  ) => {
    const proj = await loadProject(projectId);
    if (!proj) return;
    const hookOverlay: TextOverlay = {
      ...createDefaultTextOverlay({
        id: `txt_hook_${Date.now()}`,
        text: hookTitle,
        startTime: 0,
        duration: 3,
        fontSize: 64,
        y: 0.24,
      }),
      bgColor: '#00C2B8',
      bgOpacity: 0.85,
      outline: false,
    };
    const updated: VideoProject = {
      ...proj,
      clips: proj.clips.map((c) => ({
        ...c,
        color: { ...c.color, preset: filterPreset },
      })),
      textOverlays: [...proj.textOverlays, hookOverlay],
    };
    await saveProject(updated);
    await refreshProjects();
    setActiveProject(updated);
    setRoute('editor');
  };

  if (route === 'editor' && activeProject) {
    return (
      <>
        <EditorView
          initialProject={activeProject}
          onSaveProject={handleSaveProject}
          onBack={() => {
            setRoute('home');
            refreshProjects();
          }}
        />
        <OfflineBanner />
      </>
    );
  }

  const navItems: Array<{ id: AppRoute; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Studio', icon: Home },
    { id: 'projects', label: 'Projects', icon: FolderOpen },
    { id: 'ai', label: 'AI Tools', icon: Sparkles },
    { id: 'photo', label: 'Photo', icon: ImageIcon },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  return (
    <div className="min-h-screen bg-[#0A0B0E] text-[#F4F5F7]">
      {/* Top Bar Contract: Brand wordmark — 5 nav links — 1 primary action */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#0A0B0E]/90 backdrop-blur-md">
        <div className="mx-auto flex h-13 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => setRoute('home')}
            className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Kinetix Studio
          </button>

          <nav className="hidden items-center gap-6 md:flex">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRoute(item.id)}
                className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  route === item.id ? 'text-[#00C2B8]' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center shrink-0">
            <PWAInstallButton compact />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="px-4 pt-6 sm:px-6">
        {loading ? (
          <div className="mx-auto max-w-6xl py-16 text-center text-sm text-zinc-400">
            Loading workspace...
          </div>
        ) : (
          <>
            {route === 'home' && (
              <HomeView
                projects={projects}
                onCreateNewProject={handleCreateNewProject}
                onCreateSampleProject={handleCreateSampleProject}
                onOpenProject={handleOpenProject}
                onDuplicateProject={handleDuplicateProject}
                onDeleteProject={handleDeleteProject}
                onNavigate={setRoute}
              />
            )}
            {route === 'projects' && (
              <ProjectsView
                projects={projects}
                onOpenProject={handleOpenProject}
                onRenameProject={handleRenameProject}
                onDuplicateProject={handleDuplicateProject}
                onDeleteProject={handleDeleteProject}
                onCreateEmpty={(ratio) => handleCreateNewProject(ratio, null)}
              />
            )}
            {route === 'auto-edit' && (
              <AIAutoEditView
                existingProjects={projects}
                onBack={() => setRoute('home')}
                onSendImageToVideo={handleSendImageToVideo}
                onProjectCreated={async (proj) => {
                  await saveProject(proj);
                  await refreshProjects();
                  setActiveProject(proj);
                  setRoute('editor');
                }}
              />
            )}
            {route === 'ai' && (
              <AIToolsView
                projects={projects}
                activeProjectId={activeProject?.id ?? null}
                onApplyCaptionsToProject={handleApplyCaptionsToProject}
                onApplyAssistToProject={handleApplyAssistToProject}
              />
            )}
            {route === 'photo' && <PhotoEditorView onSendImageToVideo={handleSendImageToVideo} />}
            {route === 'settings' && (
              <SettingsView
                onDataCleared={() => {
                  setActiveProject(null);
                  refreshProjects();
                }}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile Bottom Thumb-Zone Nav (<= 15% sticky height combined with header) */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-white/10 bg-[#12141A]/95 backdrop-blur-md md:hidden pb-safe">
        <div className="grid h-15 grid-cols-5 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setRoute(item.id)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  active ? 'text-[#00C2B8]' : 'text-zinc-400'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineBanner />
    </div>
  );
}
