import React from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Download,
  Code2,
  RefreshCw,
} from 'lucide-react';
import { Config, STAGES, StageId } from '../engine/config';

interface StudioControlsProps {
  config: Config;
  onConfigChange: (next: Config) => void;
  stage: StageId;
  onStageChange: (stage: StageId) => void;
  time: number;
  duration: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (t: number) => void;
  muted: boolean;
  onToggleMute: () => void;
  enableBloom: boolean;
  onToggleBloom: () => void;
  enableDotTexture: boolean;
  onToggleDotTexture: () => void;
  onSaveSnapshot: () => void;
  onDownloadPython: () => void;
  onResetOrbit: () => void;
}

function getPhaseLabel(stage: StageId, t: number): string {
  if (stage === 'single_lily') return 'Static lily preview';
  if (stage === 'lily_build') {
    if (t < 1.8) return 'Tepal wireframe drawing';
    if (t < 3.4) return 'Spiral point-cloud arrival';
    if (t < 4.9) return 'Colour wash and freckles';
    return 'Stamens extending and bloom';
  }
  if (t < 3.0) return 'Stems growing and leaves unfurling';
  if (t < 5.0) return 'Golden satin ribbon tying';
  if (t < 7.0) return 'Lily buds swelling';
  if (t < 14.0) return 'Lilies constructing and blooming';
  if (t < 17.0) return 'Bouquet turning and warm light sweep';
  if (t < 19.0) return 'Petals and sparkles lifting off';
  if (t < 22.0) return 'Sparkles gathering into message';
  return 'Shimmer hold and code fade';
}

export const StudioControls: React.FC<StudioControlsProps> = ({
  config,
  onConfigChange,
  stage,
  onStageChange,
  time,
  duration,
  isPlaying,
  onTogglePlay,
  onRestart,
  onSeek,
  muted,
  onToggleMute,
  enableBloom,
  onToggleBloom,
  enableDotTexture,
  onToggleDotTexture,
  onSaveSnapshot,
  onDownloadPython,
  onResetOrbit,
}) => {
  const phaseLabel = getPhaseLabel(stage, time);

  return (
    <aside className="flex w-full flex-col justify-between gap-6 border-t border-white/[0.08] bg-[#09090c] p-6 lg:h-full lg:w-[360px] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-t-0 studio-scroll">
      <div className="flex flex-col gap-6">
        {/* Title & Playback */}
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-3xl font-medium tracking-tight text-[#f6f2ea]">
            Lily Bouquet
          </h1>
          <p className="text-[13px] leading-relaxed text-[#9e9b94]">
            Procedural point-cloud render with z-buffer shading, bloom, and synced music.
          </p>
        </div>

        {/* Transport Controls */}
        <div className="flex flex-col gap-3 border-t border-white/[0.07] pt-5">
          <div className="flex items-center justify-between text-[12px] text-[#9e9b94]">
            <span className="truncate pr-2">{phaseLabel}</span>
            <span className="shrink-0 font-mono-code text-[#e5be6e]">
              {time.toFixed(1)}s / {duration.toFixed(1)}s
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={duration}
            step={0.05}
            value={Math.min(time, duration)}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            aria-label="Animation timeline"
            className="studio-range w-full"
          />

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onTogglePlay}
              className="flex flex-1 items-center justify-center gap-2 rounded-md bg-[#e5be6e] px-4 py-2 text-[13px] font-semibold text-[#11100d] transition-colors hover:bg-[#efd08e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5be6e]/70 whitespace-nowrap"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              <span>{isPlaying ? 'Pause' : time > 0.1 && time < duration - 0.1 ? 'Resume' : 'Start'}</span>
            </button>

            <button
              type="button"
              onClick={onRestart}
              aria-label="Restart animation and song"
              title="Restart"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.12] text-[#d6d3cc] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
              title={muted ? 'Unmute' : 'Mute'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.12] text-[#d6d3cc] transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-[11.5px] text-[#7c7972]">
            Track · beabadoobee — the perfect pair
          </p>
        </div>

        {/* Build Order Stage Selector */}
        <div className="flex flex-col gap-2.5 border-t border-white/[0.07] pt-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[12px] font-medium text-[#d4d0c7]">Build Stage</h2>
            <button
              type="button"
              onClick={onResetOrbit}
              className="text-[11.5px] text-[#8d8980] transition-colors hover:text-[#e5be6e] whitespace-nowrap"
            >
              Reset angle
            </button>
          </div>

          <div className="flex flex-col divide-y divide-white/[0.06] rounded-md border border-white/[0.09] bg-[#060608]">
            {STAGES.map((st) => {
              const active = st.id === stage;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onStageChange(st.id)}
                  className={`flex items-start gap-3 px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'bg-[#e5be6e]/[0.10] text-[#f6f2ea]'
                      : 'text-[#9e9b94] hover:bg-white/[0.03] hover:text-[#dfdcd5]'
                  }`}
                >
                  <span
                    className={`mt-0.5 shrink-0 font-mono-code text-[11px] ${
                      active ? 'text-[#e5be6e]' : 'text-[#6c6962]'
                    }`}
                  >
                    {st.index}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{st.label}</div>
                    <div className="truncate text-[11.5px] text-[#7b7871]">{st.description}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Personalization Constants */}
        <div className="flex flex-col gap-3 border-t border-white/[0.07] pt-5">
          <h2 className="text-[12px] font-medium text-[#d4d0c7]">Configuration</h2>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#8d8980]">Name (optional)</span>
              <input
                type="text"
                value={config.name}
                placeholder="Optional"
                maxLength={24}
                onChange={(e) => onConfigChange({ ...config, name: e.target.value })}
                className="rounded-md border border-white/[0.11] bg-[#050507] px-2.5 py-1.5 text-[13px] text-[#f4f1ea] placeholder:text-[#55524c] focus:border-[#e5be6e]/70 focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-[#8d8980]">Signature</span>
              <input
                type="text"
                value={config.signature}
                maxLength={28}
                onChange={(e) => onConfigChange({ ...config, signature: e.target.value })}
                className="rounded-md border border-white/[0.11] bg-[#050507] px-2.5 py-1.5 font-mono-code text-[12px] text-[#f4f1ea] focus:border-[#e5be6e]/70 focus:outline-none"
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#8d8980]">Message</span>
            <input
              type="text"
              value={config.message}
              maxLength={32}
              onChange={(e) => onConfigChange({ ...config, message: e.target.value })}
              className="rounded-md border border-white/[0.11] bg-[#050507] px-2.5 py-1.5 text-[13px] text-[#f4f1ea] focus:border-[#e5be6e]/70 focus:outline-none"
            />
          </label>

          <div className="flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1">
              <span className="text-[11px] text-[#8d8980]">Seed</span>
              <input
                type="number"
                value={config.seed}
                min={1}
                max={99999}
                onChange={(e) =>
                  onConfigChange({
                    ...config,
                    seed: Math.max(1, parseInt(e.target.value || '7', 10) || 7),
                  })
                }
                className="rounded-md border border-white/[0.11] bg-[#050507] px-2.5 py-1.5 font-mono-code text-[13px] text-[#f4f1ea] focus:border-[#e5be6e]/70 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onConfigChange({
                  ...config,
                  seed: Math.floor(1 + Math.random() * 999),
                })
              }
              title="Randomize seed"
              className="flex h-[34px] items-center gap-1.5 rounded-md border border-white/[0.11] px-3 text-[12px] text-[#c8c5be] transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Shuffle</span>
            </button>
          </div>
        </div>

        {/* Renderer Options */}
        <div className="flex flex-col gap-2 border-t border-white/[0.07] pt-5">
          <h2 className="text-[12px] font-medium text-[#d4d0c7]">Renderer</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleBloom}
              className={`flex-1 rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                enableBloom
                  ? 'border-[#e5be6e]/50 bg-[#e5be6e]/[0.12] text-[#f6e6bf]'
                  : 'border-white/[0.1] bg-transparent text-[#8c8982] hover:text-[#dfdcd5]'
              }`}
            >
              Soft bloom
            </button>
            <button
              type="button"
              onClick={onToggleDotTexture}
              className={`flex-1 rounded-md border px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                enableDotTexture
                  ? 'border-[#e5be6e]/50 bg-[#e5be6e]/[0.12] text-[#f6e6bf]'
                  : 'border-white/[0.1] bg-transparent text-[#8c8982] hover:text-[#dfdcd5]'
              }`}
            >
              Dot screen
            </button>
          </div>
        </div>
      </div>

      {/* Actions Footer */}
      <div className="flex flex-col gap-2 border-t border-white/[0.07] pt-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSaveSnapshot}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-2 text-[12px] font-medium text-[#d9d6cf] transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Save Frame</span>
          </button>
          <button
            type="button"
            onClick={onDownloadPython}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.12] px-3 py-2 text-[12px] font-medium text-[#d9d6cf] transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap"
          >
            <Code2 className="h-3.5 w-3.5" />
            <span>Export .py</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
