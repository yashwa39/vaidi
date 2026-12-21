import React, { useMemo } from 'react';
import { Config, TIMELINE } from '../engine/config';
import { buildPythonLines } from '../engine/pythonSource';
import { clamp, smoothstep } from '../engine/math';

interface CodePanelProps {
  config: Config;
  time: number;
  visible?: boolean;
}

const KEYWORDS = new Set([
  'def',
  'return',
  'for',
  'in',
  'if',
  'else',
  'import',
  'from',
  'np',
]);

function highlightLine(text: string): React.ReactNode {
  if (!text) return ' ';
  const trimmed = text.trimStart();
  if (trimmed.startsWith('#')) {
    return <span className="text-[#727a72] italic">{text}</span>;
  }

  // Lightweight tokenizer for clean syntax colors (strings, numbers, comments, keywords)
  const tokens = text.split(/("[^"]*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g);
  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (tok.startsWith('"') && tok.endsWith('"')) {
      return (
        <span key={i} className="text-[#e7c580]">
          {tok}
        </span>
      );
    }
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      return (
        <span key={i} className="text-[#d9a4b8]">
          {tok}
        </span>
      );
    }
    if (KEYWORDS.has(tok)) {
      return (
        <span key={i} className="text-[#e69db2]">
          {tok}
        </span>
      );
    }
    if (/^[A-Z][A-Z0-9_]+$/.test(tok)) {
      return (
        <span key={i} className="text-[#d5d8c8]">
          {tok}
        </span>
      );
    }
    if (/^[a-z_][a-z0-9_]*$/.test(tok) && tokens[i + 1]?.startsWith('(')) {
      return (
        <span key={i} className="text-[#a5c6a3]">
          {tok}
        </span>
      );
    }
    return (
      <span key={i} className="text-[#b8b5ae]">
        {tok}
      </span>
    );
  });
}

export const CodePanel: React.FC<CodePanelProps> = ({ config, time, visible = true }) => {
  const lines = useMemo(() => buildPythonLines(config), [config]);

  // Map animation time -> typed character cursor cleanly synced to each construction phase
  const sectionWindows: Record<string, [number, number]> = {
    config: [0.0, 0.45],
    stems: [0.35, 3.0],
    ribbon: [3.0, 5.0],
    buds: [5.0, 7.0],
    lily: [7.0, 14.0],
    turn: [14.0, 17.0],
    petals: [17.0, 19.0],
    text: [19.0, 22.0],
    hold: [22.0, 23.4],
  };

  // Determine how many lines & chars of the final visible line are typed out at `time`
  const { visibleCount, partialChars } = useMemo(() => {
    const t = clamp(time, 0, TIMELINE.DURATION);
    let lastActive = 0;
    let partial = 0;
    const grouped: Record<string, number[]> = {};
    lines.forEach((l, i) => {
      if (!grouped[l.section]) grouped[l.section] = [];
      grouped[l.section].push(i);
    });

    for (const [sec, idxs] of Object.entries(grouped)) {
      const [start, end] = sectionWindows[sec] ?? [0, 24];
      if (t >= end) {
        lastActive = idxs[idxs.length - 1] + 1;
        partial = 0;
      } else if (t >= start) {
        const p = (t - start) / Math.max(0.01, end - start);
        const f = p * idxs.length;
        const fullIdx = Math.floor(f);
        const frac = f - fullIdx;
        if (fullIdx < idxs.length) {
          const lineIdx = idxs[fullIdx];
          lastActive = lineIdx + 1;
          partial = Math.max(1, Math.ceil(lines[lineIdx].text.length * frac));
        } else {
          lastActive = idxs[idxs.length - 1] + 1;
          partial = 0;
        }
        break;
      }
    }
    return {
      visibleCount: Math.max(1, lastActive),
      partialChars: partial,
    };
  }, [lines, time]);

  // Smooth fade-out during 22-24s hold
  const fadeOut = 1.0 - smoothstep(22.4, 23.95, time);

  // Show a crisp rolling window of ~9 lines that scrolls smoothly as new lines type
  const windowSize = 9;
  const startIdx = Math.max(0, visibleCount - windowSize);
  const shownLines = lines.slice(startIdx, visibleCount);

  if (!visible) return null;

  return (
    <div
      className="relative h-full w-full overflow-hidden border-t border-white/[0.08] bg-[#070709]/95 px-4 py-2.5 transition-opacity duration-300"
      style={{ opacity: fadeOut }}
      aria-label="Live synced Python source code"
    >
      <div className="flex h-full flex-col justify-end gap-[2px] font-mono-code text-[10.5px] leading-[1.42] sm:text-[11px]">
        {shownLines.map((line, i) => {
          const isLast = i === shownLines.length - 1;
          const displayText =
            isLast && partialChars > 0 ? line.text.slice(0, partialChars) : line.text;
          return (
            <div key={line.num} className="flex items-baseline gap-2.5 whitespace-pre overflow-hidden">
              <span className="w-5 shrink-0 select-none text-right text-[9.5px] text-white/25 tabular-nums">
                {String(line.num).padStart(2, '0')}
              </span>
              <span className="truncate">
                {highlightLine(displayText)}
                {isLast && (
                  <span className="ml-[1px] inline-block h-[10px] w-[5px] translate-y-[1px] bg-[#e5be6e] animate-cursor-blink" />
                )}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
