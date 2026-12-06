'use client';

import React from 'react';
import { Check, X } from 'lucide-react';

interface EpisodeListProps {
  seasons: number[];
  episodes: number[];
  activeSeason?: number;
  activeEpisode?: number;
  onSeasonChange: (season: number) => void;
  onEpisodeChange: (episode: number) => void;
  onClose?: () => void;
}

/** Pilihan musim + grid episode; dipakai di panel player dan di bawah player halaman tonton. */
export function EpisodeList({
  seasons = [],
  episodes = [],
  activeSeason = 1,
  activeEpisode = 1,
  onSeasonChange,
  onEpisodeChange,
  onClose,
}: EpisodeListProps) {
  return (
    <div className="space-y-3">
      {seasons.length > 1 && (
        <select
          value={activeSeason}
          aria-label="Musim"
          onChange={(e) => onSeasonChange(parseInt(e.target.value, 10))}
          className="min-h-11 w-full bg-zinc-950 border border-zinc-500 text-white rounded-lg px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          {seasons.map((s) => (
            <option key={s} value={s}>
              Musim {s}
            </option>
          ))}
        </select>
      )}
      <p className="text-xs text-zinc-400">Musim {activeSeason} · {episodes.length} episode</p>
      {episodes.length === 0 && <p className="text-zinc-400">Episode untuk musim ini tidak tersedia.</p>}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(64px,1fr))] gap-2">
        {episodes.map((ep) => {
          const isSelected = ep === activeEpisode;
          return (
            <button
              key={ep}
              type="button"
              aria-label={`Episode ${ep}`}
              aria-pressed={isSelected}
              onClick={() => {
                if (!isSelected) onEpisodeChange(ep);
                onClose?.();
              }}
              className={`flex min-h-11 items-center justify-center gap-1 rounded-lg px-1 text-sm font-semibold tabular-nums transition-colors ${
                isSelected ? 'bg-red-600 text-white' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
              }`}
            >
              {isSelected && <Check className="size-4 shrink-0" aria-hidden="true" />}
              <span>Ep {ep}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface EpisodePopoverProps extends EpisodeListProps {
  isOpen: boolean;
  onClose: () => void;
}

export function EpisodePopover({ isOpen, onClose, ...listProps }: EpisodePopoverProps) {
  if (!isOpen) return null;

  return (
    <div
      data-interactive="true"
      data-popover="true"
      role="dialog"
      aria-label="Pilihan episode dan musim"
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      className="player-panel text-white text-sm"
    >
      <div className="player-panel-header">
        <h2 className="font-semibold">Episode dan musim</h2>
        <button type="button" onClick={onClose} aria-label="Tutup pilihan episode" className="ml-auto min-h-11 min-w-11 rounded-lg hover:bg-white/10 flex items-center justify-center"><X className="w-4 h-4" aria-hidden="true" /></button>
      </div>
      <EpisodeList {...listProps} onClose={onClose} />
    </div>
  );
}
