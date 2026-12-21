/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import {
  AUDIO_SRC,
  Config,
  DEFAULT_CONFIG,
  RENDER_SETTINGS,
  STAGES,
  StageId,
} from './engine/config';
import { BouquetScene, buildBouquetScene } from './engine/geometry';
import { InteractiveBurst, SoftwarePointRenderer } from './engine/render';
import { buildDownloadablePythonScript } from './engine/pythonSource';
import { CodePanel } from './components/CodePanel';
import { StudioControls } from './components/StudioControls';

export default function App() {
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [stage, setStage] = useState<StageId>('full_film');
  const [time, setTime] = useState<number>(0.0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [hasStartedOnce, setHasStartedOnce] = useState<boolean>(false);
  const [muted, setMuted] = useState<boolean>(false);
  const [enableBloom, setEnableBloom] = useState<boolean>(true);
  const [enableDotTexture, setEnableDotTexture] = useState<boolean>(true);
  const [fontsLoaded, setFontsLoaded] = useState<boolean>(false);

  // Interactive camera & physics state (smooth hover spotlight, drag inertia, zoom, tap bursts)
  const orbitRef = useRef({
    yaw: 0,
    pitch: 0.12,
    velYaw: 0,
    velPitch: 0,
    dragging: false,
    movedDist: 0,
    lastX: 0,
    lastY: 0,
    zoom: 1.0,
    targetZoom: 1.0,
    pointerX: 0,
    pointerY: 0,
    targetPointerX: 0,
    targetPointerY: 0,
    swayImpulse: 0,
    swayVel: 0,
  });
  const burstsRef = useRef<InteractiveBurst[]>([]);
  const continuousTimeRef = useRef<number>(0.0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rendererRef = useRef<SoftwarePointRenderer | null>(null);
  const timeRef = useRef<number>(0.0);
  const playingRef = useRef<boolean>(false);
  const previewRef = useRef<boolean>(true);
  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef<number>(0);

  const stageDef = useMemo(
    () => STAGES.find((s) => s.id === stage) ?? STAGES[4],
    [stage]
  );

  // Wait for Cormorant Garamond so text sparkle glyph sampling is razor-sharp
  useEffect(() => {
    let active = true;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (active) setFontsLoaded(true);
      });
    } else {
      setFontsLoaded(true);
    }
    return () => {
      active = false;
    };
  }, []);

  // Deterministic bouquet scene regenerated only when seed, message, name, or font readiness changes
  const scene: BouquetScene = useMemo(() => {
    return buildBouquetScene(config.seed, config.message, config.name);
  }, [config.seed, config.message, config.name, fontsLoaded]);

  // Keep refs synced with state for smooth zero-allocation animation loop
  useEffect(() => {
    playingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
  }, [muted]);

  // Initialize software point-cloud renderer once
  const getRenderer = useCallback(() => {
    if (!rendererRef.current) {
      rendererRef.current = new SoftwarePointRenderer(
        RENDER_SETTINGS.WIDTH,
        RENDER_SETTINGS.HEIGHT
      );
    }
    return rendererRef.current;
  }, []);

  const drawFrame = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const renderer = getRenderer();
      const o = orbitRef.current;
      renderer.render(ctx, canvas.width, canvas.height, scene, {
        enableBloom,
        enableDotTexture,
        orbitYaw: o.yaw,
        orbitPitch: o.pitch,
        stage,
        time: t,
        continuousTime: continuousTimeRef.current,
        pointerX: o.pointerX,
        pointerY: o.pointerY,
        zoom: o.zoom,
        swayImpulse: o.swayImpulse,
        bursts: burstsRef.current,
      });
    },
    [scene, enableBloom, enableDotTexture, stage, getRenderer]
  );

  // Sync audio playback with animation start/pause
  const startAudio = useCallback((seekTime?: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (typeof seekTime === 'number' && Number.isFinite(seekTime)) {
      try {
        audio.currentTime = Math.max(0, Math.min(audio.duration || 180, seekTime));
      } catch {
        // Ignore if metadata not loaded yet
      }
    }
    audio.volume = 0.85;
    audio.muted = muted;
    audio.play().catch(() => {
      // Browser autoplay guard — will succeed on next user gesture
    });
  }, [muted]);

  const pauseAudio = useCallback(() => {
    audioRef.current?.pause();
  }, []);

  // Main continuous animation loop (keeps breathing, swaying, petals & sparkles alive forever)
  useEffect(() => {
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.06, (now - lastFrameRef.current) / 1000);
      lastFrameRef.current = now;
      continuousTimeRef.current += dt;

      // Smooth spring damping for interactive hover parallax, zoom, drag inertia, and tap sway
      const o = orbitRef.current;
      o.pointerX += (o.targetPointerX - o.pointerX) * Math.min(1, dt * 6.0);
      o.pointerY += (o.targetPointerY - o.pointerY) * Math.min(1, dt * 6.0);
      o.zoom += (o.targetZoom - o.zoom) * Math.min(1, dt * 8.0);

      if (!o.dragging) {
        o.yaw += o.velYaw * dt;
        o.pitch = Math.max(-0.85, Math.min(0.85, o.pitch + o.velPitch * dt));
        const damp = Math.exp(-dt * 4.5);
        o.velYaw *= damp;
        o.velPitch *= damp;
      }

      // Elastic damped harmonic sway impulse from clicking/tapping the bouquet
      const springForce = -22.0 * o.swayImpulse - 5.2 * o.swayVel;
      o.swayVel += springForce * dt;
      o.swayImpulse += o.swayVel * dt;

      // Prune expired interactive sparkle bursts
      if (burstsRef.current.length > 0) {
        const ct = continuousTimeRef.current;
        burstsRef.current = burstsRef.current.filter((b) => ct - b.bornAt < b.life);
      }

      if (playingRef.current) {
        let nextT = timeRef.current + dt;
        if (stage === 'single_lily') {
          nextT = nextT % 1000;
        } else if (nextT >= stageDef.duration) {
          // Hold at completed bloom state while continuous animation & music keep flowing!
          nextT = stageDef.duration;
          if (stage !== 'full_film' && stage !== 'particles_text') {
            playingRef.current = false;
            setIsPlaying(false);
          }
        }
        timeRef.current = nextT;
        setTime(nextT);
      }

      drawFrame(previewRef.current ? 22.8 : timeRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [drawFrame, stage, stageDef.duration]);

  // Draw immediately when paused props change
  useEffect(() => {
    drawFrame(previewRef.current ? 22.8 : timeRef.current);
  }, [drawFrame]);

  const handleTogglePlay = useCallback(() => {
    setHasStartedOnce(true);
    if (isPlaying) {
      setIsPlaying(false);
      pauseAudio();
    } else {
      let startAt = timeRef.current;
      if (stage !== 'single_lily' && startAt >= stageDef.duration - 0.15) {
        startAt = 0;
        timeRef.current = 0;
        setTime(0);
      }
      setIsPlaying(true);
      startAudio(startAt);
    }
  }, [isPlaying, pauseAudio, startAudio, stage, stageDef.duration]);

  const handleRestart = useCallback(() => {
    setHasStartedOnce(true);
    const t0 = stage === 'single_lily' ? 15.0 : 0.0;
    timeRef.current = t0;
    setTime(t0);
    setIsPlaying(true);
    startAudio(0);
  }, [stage, startAudio]);

  const handleSeek = useCallback(
    (t: number) => {
      timeRef.current = t;
      setTime(t);
      if (audioRef.current && isPlaying) {
        try {
          audioRef.current.currentTime = Math.max(0, t);
        } catch {
          // Ignore seek errors before audio loads
        }
      }
      drawFrame(t);
    },
    [drawFrame, isPlaying]
  );

  const handleStageChange = useCallback(
    (nextStage: StageId) => {
      const def = STAGES.find((s) => s.id === nextStage) ?? STAGES[4];
      setStage(nextStage);
      timeRef.current = def.defaultTime;
      setTime(def.defaultTime);
      orbitRef.current.yaw = 0;
      orbitRef.current.pitch = nextStage === 'single_lily' ? 0.18 : 0.08;
      if (nextStage === 'single_lily') {
        setIsPlaying(false);
        pauseAudio();
      } else {
        // Keep ready for playback
        setIsPlaying(false);
        pauseAudio();
      }
    },
    [pauseAudio]
  );

  const handleResetOrbit = useCallback(() => {
    const o = orbitRef.current;
    o.yaw = 0;
    o.pitch = stage === 'single_lily' ? 0.18 : 0.08;
    o.velYaw = 0;
    o.velPitch = 0;
    o.targetZoom = 1.0;
    drawFrame(previewRef.current ? 22.8 : timeRef.current);
  }, [stage, drawFrame]);

  // Keyboard shortcuts: Space play/pause, R restart
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'r' || e.key === 'R') {
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleRestart]);

  // Spawn an interactive burst of golden & blush sparkles where the user clicks/taps
  const spawnSparkleBurst = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((clientY - rect.top) / rect.height) * 2;
    const worldX = nx * 2.1;
    const worldY = ny * 2.5 + 0.25;
    const ct = continuousTimeRef.current;

    const count = 42;
    const next: InteractiveBurst[] = [];
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const spd = 0.65 + Math.random() * 1.45;
      const isGold = Math.random() > 0.35;
      next.push({
        origin: [worldX, worldY, 0.35 + (Math.random() - 0.5) * 0.4],
        vel: [
          Math.cos(ang) * spd,
          Math.sin(ang) * spd + 0.45,
          (Math.random() - 0.5) * 0.9,
        ],
        bornAt: ct,
        life: 1.3 + Math.random() * 0.9,
        color: isGold ? [1.0, 0.85, 0.48] : [0.98, 0.72, 0.82],
        size: 1.25 + Math.random() * 1.0,
        phase: Math.random() * Math.PI * 2,
      });
    }
    burstsRef.current = [...burstsRef.current.slice(-140), ...next];
    orbitRef.current.swayVel += (nx >= 0 ? 1 : -1) * 2.8;
  }, []);

  // Pointer drag-to-orbit, hover spotlight parallax, and click/tap sparkle bursts
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const o = orbitRef.current;
    o.dragging = true;
    o.movedDist = 0;
    o.lastX = e.clientX;
    o.lastY = e.clientY;
    o.velYaw = 0;
    o.velPitch = 0;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const o = orbitRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      o.targetPointerX = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
      o.targetPointerY = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
    }
    if (!o.dragging) return;
    const dx = e.clientX - o.lastX;
    const dy = e.clientY - o.lastY;
    o.movedDist += Math.hypot(dx, dy);
    o.lastX = e.clientX;
    o.lastY = e.clientY;
    o.yaw += dx * 0.009;
    o.pitch = Math.max(-0.85, Math.min(0.85, o.pitch + dy * 0.008));
    o.velYaw = dx * 0.12;
    o.velPitch = dy * 0.08;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const o = orbitRef.current;
    if (o.dragging && o.movedDist < 6) {
      spawnSparkleBurst(e.clientX, e.clientY);
    }
    o.dragging = false;
  };

  const handlePointerLeave = () => {
    orbitRef.current.dragging = false;
    orbitRef.current.targetPointerX = 0;
    orbitRef.current.targetPointerY = 0;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const o = orbitRef.current;
    o.targetZoom = Math.max(0.72, Math.min(1.65, o.targetZoom - e.deltaY * 0.0012));
  };

  const handleSaveSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `lily_bouquet_${stage}_${time.toFixed(1)}s.png`;
    a.click();
  }, [stage, time]);

  const handleDownloadPython = useCallback(() => {
    const script = buildDownloadablePythonScript(config);
    const blob = new Blob([script], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lily_birthday.py';
    a.click();
    URL.revokeObjectURL(url);
  }, [config]);

  const showCodePanel = stage === 'full_film';

  // Preview frame shown cleanly on landing (full bloom + shimmering happy birthday until Start is pressed)
  const displayCanvasHint =
    !hasStartedOnce && stage === 'full_film' && time < 0.05;

  useEffect(() => {
    previewRef.current = displayCanvasHint;
    if (displayCanvasHint) {
      drawFrame(22.8);
    }
  }, [displayCanvasHint, drawFrame]);

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#050507] text-[#f4f1ea] lg:h-screen lg:flex-row lg:overflow-hidden">
      {/* Hidden audio element playing the uploaded song in sync when Start is clicked */}
      <audio ref={audioRef} src={AUDIO_SRC} preload="auto" loop />

      {/* Center Stage: Portrait 9:16 Cinema Frame */}
      <main className="relative flex flex-1 flex-col items-center justify-center p-4 sm:p-6 lg:p-8">
        <div
          className="relative flex w-full max-w-[430px] flex-col overflow-hidden rounded-[12px] border border-white/[0.11] bg-[#040406] shadow-[0_32px_90px_-24px_rgba(0,0,0,0.95)]"
          style={{ aspectRatio: '9 / 16', maxHeight: 'calc(100vh - 48px)' }}
        >
          {/* Top 70% (or full when code panel hidden): Pure-math point-cloud bouquet canvas */}
          <div
            className={`relative w-full overflow-hidden ${
              showCodePanel ? 'h-[70%]' : 'h-[93%]'
            }`}
          >
            <canvas
              ref={canvasRef}
              width={540}
              height={672}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={handlePointerLeave}
              onWheel={handleWheel}
              className="h-full w-full cursor-grab object-cover active:cursor-grabbing touch-none"
              aria-label="Interactive point-cloud lily bouquet canvas — drag to orbit, click for sparkles, scroll to zoom"
            />

            {/* Subtle opening Start overlay before first play (lets the bouquet breathe underneath) */}
            {displayCanvasHint && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-end bg-gradient-to-t from-black/65 via-transparent to-transparent pb-8">
                <button
                  type="button"
                  onClick={handleRestart}
                  className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-[#e5be6e] px-6 py-2.5 text-[13.5px] font-semibold text-[#11100d] shadow-lg transition-transform hover:scale-[1.03] hover:bg-[#f0d292] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e5be6e]"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Start Animation &amp; Song</span>
                </button>
              </div>
            )}

            {/* Quiet interaction hint */}
            {!displayCanvasHint && (
              <div className="pointer-events-none absolute right-3 top-3 font-mono-code text-[10px] text-white/40">
                Drag · Tap · Scroll
              </div>
            )}
          </div>

          {/* Middle 5%: SIGNATURE in small crisp monospace */}
          <div
            className={`flex items-center justify-center border-t border-white/[0.05] bg-[#040406] px-4 ${
              showCodePanel ? 'h-[5%]' : 'h-[7%]'
            }`}
          >
            <span className="truncate font-mono-code text-[11px] tracking-[0.14em] text-[#b9ab8d]">
              {config.signature || 'vadubada<3'}
            </span>
          </div>

          {/* Bottom 25%: Live synced Python source code panel */}
          {showCodePanel && (
            <div className="h-[25%] w-full">
              <CodePanel config={config} time={displayCanvasHint ? 22.8 : time} />
            </div>
          )}
        </div>
      </main>

      {/* Right Studio Inspector Panel */}
      <StudioControls
        config={config}
        onConfigChange={setConfig}
        stage={stage}
        onStageChange={handleStageChange}
        time={displayCanvasHint ? 22.8 : time}
        duration={stageDef.duration}
        isPlaying={isPlaying}
        onTogglePlay={handleTogglePlay}
        onRestart={handleRestart}
        onSeek={handleSeek}
        muted={muted}
        onToggleMute={() => setMuted((m) => !m)}
        enableBloom={enableBloom}
        onToggleBloom={() => setEnableBloom((b) => !b)}
        enableDotTexture={enableDotTexture}
        onToggleDotTexture={() => setEnableDotTexture((d) => !d)}
        onSaveSnapshot={handleSaveSnapshot}
        onDownloadPython={handleDownloadPython}
        onResetOrbit={handleResetOrbit}
      />
    </div>
  );
}
