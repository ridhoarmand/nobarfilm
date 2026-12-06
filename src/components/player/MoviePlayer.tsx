'use client';

import React, { useEffect, useRef, forwardRef, useSyncExternalStore, useState, useCallback } from 'react';
import Hls from 'hls.js';
import toast from 'react-hot-toast';
import { usePlaybackSpeed } from './hooks/usePlaybackSpeed';
import { PlayerOverlay } from './PlayerOverlay';
import type { OtherSubtitleContext, OtherSubtitleResult } from '@/types/other-subtitles';
import { applyAudioEnhanceParams } from '@/lib/audioProcessing';

declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext;
  }
}

const STANDARD_HEIGHTS = [240, 360, 480, 720, 1080, 1440, 2160];

/** 1920×800 (sinemaskop) tetap disebut 1080p: tinggi diukur dari lebar 16:9, lalu dibulatkan ke tangga standar. */
function qualityLabelHeight(width: number, height: number): number | null {
  if (!width || !height) return null;
  const h = Math.max(height, Math.round((width * 9) / 16));
  return STANDARD_HEIGHTS.reduce((best, cur) => (Math.abs(cur - h) < Math.abs(best - h) ? cur : best));
}

interface MoviePlayerProps {
  mediaId: string;
  src: string;
  title?: string;
  subtitles?: Array<{
    kind: string;
    label: string;
    srcLang: string;
    src: string;
    default?: boolean;
  }>;
  activeSubtitleIndex?: number | null;
  onSubtitleSelect?: (index: number | null) => void;
  subtitleDelay?: number;
  onSubtitleDelayChange?: (delay: number) => void;
  subtitlePosition?: number;
  onSubtitlePositionChange?: (pos: number) => void;
  onCustomSubtitleUpload?: (file: File) => Promise<void>;
  otherSubtitleContext?: OtherSubtitleContext;
  onOtherSubtitleSelect?: (result: OtherSubtitleResult, signal: AbortSignal) => Promise<void>;
  poster?: string;
  onEnded?: () => void;
  onProgress?: (time: number, duration: number) => void;
  /** Ambil link sumber baru (lewati cache); dipakai saat muat ulang yang sama gagal lagi. */
  onReloadSource?: () => void;
  onNextEpisode?: () => void;
  hasNextEpisode?: boolean;
  initialTime?: number;
  autoPlay?: boolean;
  // Qualities
  qualities?: number[];
  activeQualityIndex?: number;
  onQualityChange?: (index: number) => void;
  // Audio
  audioOptions?: Array<{ code: string; label: string }>;
  activeAudioCode?: string;
  onAudioChange?: (code: string) => void;
  // Series
  isSeries?: boolean;
  seasons?: number[];
  episodes?: number[];
  activeSeason?: number;
  activeEpisode?: number;
  onSeasonChange?: (season: number) => void;
  onEpisodeChange?: (episode: number) => void;
  onBack?: () => void;
  // Watch Party
  isInParty?: boolean;
  onPartyPlay?: () => void;
  onPartyPause?: () => void;
  onPartySeek?: (time: number) => void;
  onPartyBuffering?: (isBuffering: boolean) => void;
  partySlot?: React.ReactNode;
  children?: React.ReactNode;
}

const INDONESIAN_HLS_SUBTITLE = /indonesia|bahasa|\bid\b|\bin\b/i;

export const MoviePlayer = forwardRef<HTMLVideoElement, MoviePlayerProps>(({
  mediaId,
  src,
  title,
  subtitles = [],
  activeSubtitleIndex,
  onSubtitleSelect,
  subtitleDelay = 0,
  onSubtitleDelayChange,
  subtitlePosition = 90,
  onSubtitlePositionChange,
  onCustomSubtitleUpload,
  otherSubtitleContext,
  onOtherSubtitleSelect,
  poster,
  onEnded,
  onProgress,
  onReloadSource,
  onNextEpisode,
  hasNextEpisode = false,
  initialTime = 0,
  autoPlay = false,
  qualities = [],
  activeQualityIndex = 0,
  onQualityChange,
  audioOptions = [],
  activeAudioCode,
  onAudioChange,
  isSeries = false,
  seasons = [],
  episodes = [],
  activeSeason = 1,
  activeEpisode = 1,
  onSeasonChange,
  onEpisodeChange,
  onBack,
  isInParty = false,
  onPartyPlay,
  onPartyPause,
  onPartySeek,
  onPartyBuffering,
  partySlot,
  children,
}, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const subtitlesRef = useRef(subtitles);
  subtitlesRef.current = subtitles;

  // Playback & player state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolumeState] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const lastAudibleVolumeRef = useRef(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Penuhi layar (object-cover) saat fullscreen, padanan cubit-zoom di aplikasi NontonYuk.
  const [fillScreen, setFillScreen] = useState(() => typeof window !== 'undefined' && localStorage.getItem('nobarfilm_pref_fill') === 'true');
  const toggleFillScreen = () => {
    setFillScreen((fill) => {
      localStorage.setItem('nobarfilm_pref_fill', String(!fill));
      return !fill;
    });
  };
  const [hasVideoError, setHasVideoError] = useState(false);
  // Naik = efek sumber dijalankan ulang (hls dibuat ulang) tanpa mengganti src.
  const [reloadKey, setReloadKey] = useState(0);
  const retryCountRef = useRef(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [autoNextEnabled, setAutoNextEnabled] = useState(true);
  const [stopAtEnd, setStopAtEnd] = useState(false);

  // Web Audio Clarity ("Suara Lebih Jelas")
  const audioCtxRef = useRef<AudioContext | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const sourceConnectedRef = useRef(false);
  const [isAudioEnhanced, setIsAudioEnhanced] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('nobarfilm_pref_audio_enhance') === 'true';
  });

  const ensureAudioGraph = useCallback((initialEnable = false) => {
    if (typeof window === 'undefined' || !videoRef.current) return null;
    if (!audioCtxRef.current) {
      try {
        const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtxClass) return null;
        const ctx = new AudioCtxClass();
        const compressor = ctx.createDynamicsCompressor();
        const gain = ctx.createGain();
        const source = ctx.createMediaElementSource(videoRef.current);
        source.connect(compressor);
        compressor.connect(gain);
        gain.connect(ctx.destination);
        audioCtxRef.current = ctx;
        compressorRef.current = compressor;
        gainRef.current = gain;
        sourceConnectedRef.current = true;
        applyAudioEnhanceParams(initialEnable, ctx, compressor, gain);
      } catch {
        return null;
      }
    }
    if (audioCtxRef.current?.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const toggleAudioEnhance = useCallback(() => {
    const next = !isAudioEnhanced;
    setIsAudioEnhanced(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('nobarfilm_pref_audio_enhance', String(next));
    }
    if (!audioCtxRef.current) {
      ensureAudioGraph(next);
    } else {
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      if (compressorRef.current && gainRef.current) {
        applyAudioEnhanceParams(next, audioCtxRef.current, compressorRef.current, gainRef.current);
      }
    }
  }, [isAudioEnhanced, ensureAudioGraph]);

  // Cleanup Web Audio graph on player unmount only
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
        compressorRef.current = null;
        gainRef.current = null;
        sourceConnectedRef.current = false;
      }
    };
  }, []);
  useEffect(() => {
    setAutoNextEnabled(true);
    setStopAtEnd(false);
  }, [mediaId, activeSeason, activeEpisode]);

  // Debounce timer for stall detection & instant seeking
  const waitingDebounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Helper to check if a specific playback timestamp is already in memory buffer (YouTube-grade instant seek)
  const isPositionBuffered = useCallback((targetTime: number): boolean => {
    const video = videoRef.current;
    if (!video || !video.buffered || video.buffered.length === 0) return false;
    for (let i = 0; i < video.buffered.length; i++) {
      const start = video.buffered.start(i);
      const end = video.buffered.end(i);
      // If target time is within buffered range with a 0.25s margin
      if (targetTime >= start - 0.1 && targetTime <= end - 0.25) {
        return true;
      }
    }
    return false;
  }, []);


  // Client-side detection without SSR mismatch
  const isClient = useSyncExternalStore(() => () => {}, () => true, () => false);

  // Speed persistence hook
  const { speed, setSpeed } = usePlaybackSpeed();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedVol = localStorage.getItem('nobarfilm_pref_volume');
      const savedMuted = localStorage.getItem('nobarfilm_pref_muted');
      if (savedVol !== null) {
        const parsedVolume = parseFloat(savedVol);
        const v = Number.isFinite(parsedVolume) ? Math.max(0, Math.min(1, parsedVolume)) : 1;
        if (v > 0) lastAudibleVolumeRef.current = v;
        setVolumeState(v);
        if (videoRef.current) videoRef.current.volume = v;
      }
      if (savedMuted !== null) {
        const m = savedMuted === 'true';
        setIsMuted(m);
        if (videoRef.current) videoRef.current.muted = m;
      }
    }
  }, []);

  const togglePictureInPicture = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        await video.requestPictureInPicture();
      }
    } catch (err) {
      console.warn('PiP error:', err);
    }
  };

  // Normalize source URL
  const currentSrc = typeof src === 'string' ? src : (src as { src: string }).src;

  // Preserve position when changing resolutions
  const savedTimeRef = useRef<number>(0);

  // Reset playback position when changing episodes or seasons
  const prevEpisodeRef = useRef({ season: activeSeason, episode: activeEpisode });
  useEffect(() => {
    if (
      prevEpisodeRef.current.season !== activeSeason ||
      prevEpisodeRef.current.episode !== activeEpisode
    ) {
      prevEpisodeRef.current = { season: activeSeason, episode: activeEpisode };
      savedTimeRef.current = 0;
      hasResumed.current = false;
      setCurrentTime(0);
      setDuration(0);
      setBuffered(0);
      if (videoRef.current) {
        videoRef.current.currentTime = 0;
      }
    }
  }, [activeSeason, activeEpisode]);

  // Handle native player setup & sync
  const hasResumed = useRef(false);
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
      // Muat sumber baru mereset playbackRate ke defaultPlaybackRate; samakan agar kecepatan tidak kembali ke 1x.
      videoRef.current.defaultPlaybackRate = speed;
      if (initialTime > 0 && !hasResumed.current) {
        videoRef.current.currentTime = initialTime;
        hasResumed.current = true;
      }
    }
  }, [speed, initialTime]);

  // Ref to hold current HLS instance for quality control
  const hlsRef = useRef<Hls | null>(null);
  const suspendedHlsSubtitlesRef = useRef<Hls | null>(null);

  // Handle HLS Quality Level Switching (Auto = -1, Manual = 0,1,2...)
  useEffect(() => {
    if (!hlsRef.current) return;
    if (activeQualityIndex === -1) {
      hlsRef.current.currentLevel = -1; // Auto ABR Mode
    } else if (activeQualityIndex >= 0 && activeQualityIndex < hlsRef.current.levels.length) {
      hlsRef.current.currentLevel = activeQualityIndex;
    }
  }, [activeQualityIndex]);

  const [activeHlsHeight, setActiveHlsHeight] = useState<number | null>(null);

  // Handle stream loading via hls.js (only for .m3u8) with native fallback
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Sumber episode berikutnya masih dimuat: hentikan video lama di tempat (player tidak di-unmount).
    if (!currentSrc) {
      video.pause();
      setIsBuffering(true);
      return;
    }
    // Event `waiting` tidak muncul selama manifest + segmen pertama dimuat; tampilkan spinner sejak awal.
    if (autoPlay) setIsBuffering(true);
    // Autoplay diblokir browser: video diam menunggu ketukan, jadi spinner harus hilang.
    // Hanya NotAllowedError; AbortError muncul saat ganti kualitas, setelah sumber baru menyalakan spinner.
    const onPlayRejected = (err: unknown) => {
      if (err instanceof DOMException && err.name === 'NotAllowedError') setIsBuffering(false);
    };

    const isEpisodeChanged = prevEpisodeRef.current.season !== activeSeason || prevEpisodeRef.current.episode !== activeEpisode;
    if (isEpisodeChanged) {
      savedTimeRef.current = 0;
      setCurrentTime(0);
      setDuration(0);
      setBuffered(0);
      if (video) video.currentTime = 0;
    } else if (video.currentTime > 0) {
      savedTimeRef.current = video.currentTime;
    }

    const restoreTimeAndPlay = () => {
      if (savedTimeRef.current > 0) {
        video.currentTime = savedTimeRef.current;
      }
      if (autoPlay) {
        video.play().catch(onPlayRejected);
      }
    };

    let hls: Hls | null = null;
    const lowerSrc = currentSrc.toLowerCase();
    const isHls = lowerSrc.includes('.m3u8') || lowerSrc.includes('format=m3u8');

    if (isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 120, // Keep 2 minutes of played video in memory for instant rewind
        maxBufferLength: 60,   // Buffer 60 seconds ahead for instant forward jump
        maxMaxBufferLength: 300, // Max 5 minutes forward buffer
        maxBufferSize: 128 * 1024 * 1024, // 128MB RAM buffer
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 2,
        nudgeOffset: 0.1,
        nudgeMaxRetry: 5,
        startFragPrefetch: true,
        progressive: true,
        capLevelToPlayerSize: true, // YouTube-like optimization: don't load 4K on small screens
      });

      hlsRef.current = hls;
      suspendedHlsSubtitlesRef.current = null;
      // Error fatal beruntun tanpa segmen yang berhasil = sumber mati; berhenti dan tampilkan layar error.
      let fatalRetries = 0;
      hls.on(Hls.Events.FRAG_BUFFERED, () => {
        fatalRetries = 0;
      });

      hls.loadSource(currentSrc);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (activeQualityIndex === -1) {
          hls!.currentLevel = -1;
        }
        // Prefer Indonesian subtitle track (EXT-X-MEDIA via proxy) when present.
        const tracks = hls!.subtitleTracks || [];
        if (tracks.length > 0) {
          const idx = tracks.findIndex((track) => INDONESIAN_HLS_SUBTITLE.test(`${track.name || ''} ${track.lang || ''} ${track.assocLang || ''}`));
          if (idx >= 0) hls!.subtitleTrack = idx;
        }
        if (subtitlesRef.current.length > 0) {
          suspendedHlsSubtitlesRef.current = hls!;
          hls!.subtitleDisplay = false;
          hls!.subtitleTrack = -1;
        }
        setSubtitleLoadCount((count) => count + 1);
        restoreTimeAndPlay();
      });

      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
        setSubtitleLoadCount((count) => count + 1);
      });


      hls.on(Hls.Events.ERROR, (_event: any, data: any) => {
        if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR) {
          const videoEl = videoRef.current;
          if (videoEl && !videoEl.paused) {
            const isBuffered = isPositionBuffered(videoEl.currentTime);
            if (!isBuffered) {
              setIsBuffering(true);
            }
          }
          return;
        }
        if (data.fatal) {
          if (data.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR || data.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
            console.warn('[HLS] Stream is not HLS manifest, falling back to native src load');
            hls?.destroy();
            hls = null;
            hlsRef.current = null;
            video.src = currentSrc;
            restoreTimeAndPlay();
            return;
          }
          if ((data.type === Hls.ErrorTypes.NETWORK_ERROR || data.type === Hls.ErrorTypes.MEDIA_ERROR) && ++fatalRetries > 3) {
            console.warn('[HLS] Recovery failed 3 times, giving up');
            hls?.destroy();
            hls = null;
            hlsRef.current = null;
            setIsBuffering(false);
            setHasVideoError(true);
            return;
          }
          switch (data.type) {
            case Hls.ErrorTypes.NETWORK_ERROR:
              console.warn('[HLS] Network error, attempting load restart...');
              hls?.startLoad();
              break;
            case Hls.ErrorTypes.MEDIA_ERROR:
              console.warn('[HLS] Media error, attempting recovery...');
              hls?.recoverMediaError();
              break;
            default:
              console.warn('[HLS] Fatal error, falling back to native video src');
              hls?.destroy();
              hls = null;
              hlsRef.current = null;
              video.src = currentSrc;
              restoreTimeAndPlay();
              break;
          }
        }
      });
    } else {
      const savedTime = video.currentTime > 0 ? video.currentTime : savedTimeRef.current;
      const wasPlaying = !video.paused;

      // Pause video to resolve any pending play() promises
      video.pause();

      let handled = false;
      const handleCanPlay = () => {
        if (handled) return;
        handled = true;

        video.removeEventListener('canplay', handleCanPlay);
        video.removeEventListener('loadedmetadata', handleCanPlay);

        if (savedTime > 0) {
          try {
            const targetTime = Math.min(savedTime, video.duration || savedTime);
            if (Number.isFinite(targetTime) && targetTime > 0) {
              video.currentTime = targetTime;
            }
          } catch (err) {
            console.warn('[Player] Restoring currentTime deferred safely:', err);
          }
        }

        if (wasPlaying || autoPlay) {
          video.play().catch((playErr) => {
            onPlayRejected(playErr);
            console.warn('[Player] Auto-resume after quality change handled safely:', playErr);
          });
        }
      };

      video.addEventListener('canplay', handleCanPlay);
      video.addEventListener('loadedmetadata', handleCanPlay);

      video.src = currentSrc;
      video.load();

      if (video.readyState >= 2) {
        handleCanPlay();
      }

      return () => {
        if (hls) {
          hls.destroy();
          hlsRef.current = null;
        }
        video.removeEventListener('canplay', handleCanPlay);
        video.removeEventListener('loadedmetadata', handleCanPlay);
      };
    }

    return () => {
      if (hls) {
        hls.destroy();
        hlsRef.current = null;
      }
    };
  }, [currentSrc, autoPlay, reloadKey]);

  const [subtitleFontSize, setSubtitleFontSize] = useState<'sm' | 'md' | 'lg' | 'xl'>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('nobarfilm_pref_sub_size') as 'sm' | 'md' | 'lg' | 'xl';
      if (saved) return saved;
    }
    return 'md';
  });

  const handleFontSizeChange = (size: 'sm' | 'md' | 'lg' | 'xl') => {
    setSubtitleFontSize(size);
    if (typeof window !== 'undefined') {
      localStorage.setItem('nobarfilm_pref_sub_size', size);
    }
  };

  // Ukuran subtitle mengikuti tinggi player, dibatasi per perangkat (lihat subtitleFontCss).
  const [playerHeight, setPlayerHeight] = useState(0);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const round = (h: number) => Math.round(h / 20) * 20;
    setPlayerHeight(round(el.clientHeight));
    const observer = new ResizeObserver(([entry]) => setPlayerHeight(round(entry.contentRect.height)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Seperti Netflix: saat bar kontrol tampil, subtitle naik secukupnya agar tidak tertimpa (dihitung di effect).
  const [controlsShown, setControlsShown] = useState(false);
  // Jarak tonton beda per perangkat: TV jauh (besar), HP/laptop dekat (lebih kecil).
  const device = typeof document === 'undefined' ? 'desktop'
    : document.documentElement.dataset.inputMode === 'remote' ? 'tv'
    : window.matchMedia('(pointer: coarse)').matches ? 'mobile' : 'desktop';
  const [ratio, minPx, maxPx] = { tv: [0.055, 24, 200], mobile: [0.05, 14, 26], desktop: [0.036, 15, 40] }[device] as [number, number, number];
  const sizeScale = { sm: 0.8, md: 1, lg: 1.2, xl: 1.45 }[subtitleFontSize] ?? 1;
  const subtitleFontCss = `${Math.round(Math.min(maxPx, Math.max(minPx, playerHeight * ratio)) * sizeScale)}px`;

  // Ref to preserve original VTTCue timing before delay offset
  const originalCueTimesRef = useRef<WeakMap<VTTCue, { start: number; end: number }>>(new WeakMap());
  const [subtitleLoadCount, setSubtitleLoadCount] = useState(0);
  const attachSubtitleTrack = useCallback((track: HTMLTrackElement | null) => {
    if (!track) return;
    const loaded = () => setSubtitleLoadCount((count) => count + 1);
    const failed = () => toast.error('Subtitle tidak dapat dimuat.');
    track.addEventListener('load', loaded);
    track.addEventListener('error', failed);
    return () => {
      track.removeEventListener('load', loaded);
      track.removeEventListener('error', failed);
    };
  }, []);

  // Handle active subtitle track selection, position styling & delay timing
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !video.textTracks) return;

    const hls = hlsRef.current;
    if (hls) {
      if (subtitles.length > 0) {
        suspendedHlsSubtitlesRef.current = hls;
        hls.subtitleDisplay = false;
        hls.subtitleTrack = -1;
      } else if (suspendedHlsSubtitlesRef.current === hls) {
        hls.subtitleDisplay = true;
        const tracks = hls.subtitleTracks;
        if (tracks.length > 0) {
          const idx = tracks.findIndex((track) => INDONESIAN_HLS_SUBTITLE.test(`${track.name || ''} ${track.lang || ''} ${track.assocLang || ''}`));
          hls.subtitleTrack = idx >= 0 ? idx : tracks.findIndex((track) => track.default);
          suspendedHlsSubtitlesRef.current = null;
        }
      }
    }

    let styleEl = document.getElementById('nobar-subtitle-style') as HTMLStyleElement;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'nobar-subtitle-style';
      document.head.appendChild(styleEl);
    }

    styleEl.innerHTML = `
      video::cue {
        font-size: ${subtitleFontCss} !important;
        line-height: 1.25 !important;
        background-color: transparent !important;
        background: transparent !important;
        color: #ffffff !important;
        font-weight: 600 !important;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
        text-shadow:
          -1.5px -1.5px 0 #000000,
           1.5px -1.5px 0 #000000,
          -1.5px  1.5px 0 #000000,
           1.5px  1.5px 0 #000000,
          -2px 0 0 #000000,
           2px 0 0 #000000,
           0 -2px 0 #000000,
           0  2px 0 #000000,
           0 2.5px 6px rgba(0, 0, 0, 0.95) !important;
        padding: 0 !important;
        border-radius: 0 !important;
        white-space: pre-line !important;
      }
    `;

    // Saat kontrol tampil, tepi bawah subtitle cukup di atas bar kontrol; posisi yang sudah lebih tinggi tidak diubah.
    // Diukur dari progress bar (anak pertama footer), bukan padding gradien transparan di atasnya.
    const bar = containerRef.current?.querySelector<HTMLElement>('.player-footer > *');
    const container = containerRef.current;
    const footerTop = controlsShown && bar && container && container.clientHeight > 0
      ? ((bar.getBoundingClientRect().top - container.getBoundingClientRect().top) / container.clientHeight) * 100 - 2
      : 100;
    const cueLine = Math.min(subtitlePosition, footerTop);

    // HLS tracks can precede React-owned tracks in video.textTracks.
    if (subtitles.length > 0) {
      const selectedTrack = activeSubtitleIndex == null
        ? null
        : video.querySelector<HTMLTrackElement>(`track[data-nobar-subtitle="${activeSubtitleIndex}"]`)?.track;
      for (let i = 0; i < video.textTracks.length; i++) {
        const track = video.textTracks[i];
        if (track === selectedTrack) {
          track.mode = 'showing';
          if (track.cues) {
            for (let c = 0; c < track.cues.length; c++) {
              const cue = track.cues[c] as VTTCue;
              if (cue) {
                cue.snapToLines = false;
                cue.line = cueLine;
                cue.lineAlign = 'end';

                if (!originalCueTimesRef.current.has(cue)) {
                  originalCueTimesRef.current.set(cue, { start: cue.startTime, end: cue.endTime });
                }
                const orig = originalCueTimesRef.current.get(cue)!;
                cue.startTime = Math.max(0, orig.start + subtitleDelay);
                cue.endTime = Math.max(0, orig.end + subtitleDelay);
              }
            }
          }
        } else {
          track.mode = 'disabled';
        }
      }
    }

    return () => {
      const styleElToRemove = document.getElementById('nobar-subtitle-style');
      if (styleElToRemove) {
        styleElToRemove.remove();
      }
    };
  }, [activeSubtitleIndex, subtitles, controlsShown, subtitlePosition, playerHeight, subtitleFontCss, subtitleDelay, subtitleLoadCount, currentSrc]);

  // Expose video DOM element to the ref
  useEffect(() => {
    if (ref) {
      if (typeof ref === 'function') {
        ref(videoRef.current);
      } else {
        (ref as React.MutableRefObject<any>).current = videoRef.current;
      }
    }
  }, [ref]);

  // Helper to check if currently in fullscreen across all browsers & devices
  const checkIsFullscreen = () => {
    const video = videoRef.current;
    return !!(
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement ||
      (video && (video as any).webkitDisplayingFullscreen)
    );
  };

  // Fullscreen state listener & synchronization
  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(checkIsFullscreen());
    };

    const video = videoRef.current;

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    if (video) {
      video.addEventListener('webkitbeginfullscreen', handleFullscreenChange);
      video.addEventListener('webkitendfullscreen', handleFullscreenChange);
    }

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
      if (video) {
        video.removeEventListener('webkitbeginfullscreen', handleFullscreenChange);
        video.removeEventListener('webkitendfullscreen', handleFullscreenChange);
      }
    };
  }, []);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      if (isAudioEnhanced && !audioCtxRef.current) {
        ensureAudioGraph(true);
      } else if (audioCtxRef.current?.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      video.play().catch(() => {});
      if (isInParty && onPartyPlay) onPartyPlay();
    } else {
      video.pause();
      if (isInParty && onPartyPause) onPartyPause();
    }
  }, [isInParty, onPartyPlay, onPartyPause, isAudioEnhanced, ensureAudioGraph]);

  const handleSeek = useCallback((targetTime: number) => {
    const video = videoRef.current;
    if (!video) return;

    const isBuffered = isPositionBuffered(targetTime);
    if (isBuffered) {
      if (waitingDebounceTimerRef.current) {
        clearTimeout(waitingDebounceTimerRef.current);
        waitingDebounceTimerRef.current = null;
      }
      setIsBuffering(false);
    }

    video.currentTime = targetTime;
    setCurrentTime(targetTime);
    if (isInParty && onPartySeek) onPartySeek(targetTime);
  }, [isInParty, onPartySeek, isPositionBuffered]);

  // Media Session: judul/poster + tombol di notifikasi, layar kunci, headset, dan tombol media keyboard.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    session.metadata = new MediaMetadata({ title: title || 'NobarFilm', artwork: poster ? [{ src: poster }] : [] });
    const seekBy = (delta: number) => {
      const video = videoRef.current;
      if (video) handleSeek(Math.max(0, Math.min(video.duration || Infinity, video.currentTime + delta)));
    };
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => { if (videoRef.current?.paused) togglePlay(); }],
      ['pause', () => { if (videoRef.current && !videoRef.current.paused) togglePlay(); }],
      ['seekbackward', (d) => seekBy(-(d.seekOffset || 10))],
      ['seekforward', (d) => seekBy(d.seekOffset || 10)],
      ['seekto', (d) => { if (d.seekTime != null) handleSeek(d.seekTime); }],
      ['nexttrack', hasNextEpisode && onNextEpisode ? () => onNextEpisode() : null],
    ];
    for (const [action, handler] of handlers) {
      try { session.setActionHandler(action, handler); } catch { /* aksi tidak didukung browser ini */ }
    }
    return () => {
      for (const [action] of handlers) {
        try { session.setActionHandler(action, null); } catch { /* idem */ }
      }
    };
  }, [title, poster, togglePlay, handleSeek, hasNextEpisode, onNextEpisode]);

  const handleVolumeChange = useCallback((newVol: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(1, newVol));
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolumeState(clamped);
    setIsMuted(clamped === 0);
    if (typeof window !== 'undefined') {
      localStorage.setItem('nobarfilm_pref_volume', clamped.toString());
      localStorage.setItem('nobarfilm_pref_muted', (clamped === 0).toString());
    }
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted || video.volume === 0) {
      if (video.volume === 0) video.volume = lastAudibleVolumeRef.current;
      video.muted = false;
    } else {
      video.muted = true;
    }
  }, []);

  const [brightness, setBrightness] = useState<number>(() => {
    if (typeof window === 'undefined') return 1.0;
    const saved = localStorage.getItem('nobarfilm_pref_brightness');
    if (saved !== null) {
      const val = parseFloat(saved);
      if (Number.isFinite(val)) {
        return Math.max(0.5, Math.min(1.5, Math.round(val * 100) / 100));
      }
    }
    return 1.0;
  });

  const handleBrightnessChange = useCallback((newVal: number) => {
    const clamped = Math.max(0.5, Math.min(1.5, Math.round(newVal * 100) / 100));
    setBrightness(clamped);
    if (typeof window !== 'undefined') {
      localStorage.setItem('nobarfilm_pref_brightness', String(clamped));
    }
  }, []);

  const handleResetBrightness = useCallback(() => {
    handleBrightnessChange(1.0);
  }, [handleBrightnessChange]);

  // Sekali per episode: kalau pengguna keluar dari layar penuh, jangan dipaksa lagi.
  const autoFullscreenDoneRef = useRef(false);
  useEffect(() => { autoFullscreenDoneRef.current = false; }, [currentSrc]);

  const toggleFullscreen = () => {
    const container = containerRef.current;
    const video = videoRef.current;
    if (!container || !video) return;

    const isFs = checkIsFullscreen();

    if (!isFs) {
      // Enter Fullscreen
      const requestFs =
        container.requestFullscreen ||
        (container as any).webkitRequestFullscreen ||
        (container as any).mozRequestFullScreen ||
        (container as any).msRequestFullscreen;

      if (requestFs) {
        const promise = requestFs.call(container, { navigationUI: 'hide' } as any);
        if (promise && typeof promise.then === 'function') {
          promise
            .then(() => {
              try {
                if ('orientation' in screen && (screen.orientation as any)?.lock) {
                  (screen.orientation as any).lock('landscape').catch(() => {});
                }
              } catch {}
            })
            .catch(() => {
              if ((video as any).webkitEnterFullscreen) {
                (video as any).webkitEnterFullscreen();
              }
            });
        }
      } else if ((video as any).webkitEnterFullscreen) {
        (video as any).webkitEnterFullscreen();
      }
    } else {
      // Exit Fullscreen
      const exitFs =
        document.exitFullscreen ||
        (document as any).webkitExitFullscreen ||
        (document as any).mozCancelFullScreen ||
        (document as any).msExitFullscreen;

      if (exitFs) {
        exitFs.call(document)?.catch?.(() => {});
      }
      if ((video as any).webkitExitFullscreen) {
        (video as any).webkitExitFullscreen();
      }
      try {
        if ('orientation' in screen && (screen.orientation as any)?.unlock) {
          (screen.orientation as any).unlock();
        }
      } catch {}
    }
  };


  // Percobaan pertama memuat ulang link yang sama; berikutnya minta link baru (link CDN bisa kedaluwarsa).
  const handleRetryVideo = () => {
    setHasVideoError(false);
    setIsBuffering(true);
    hasAttemptedProxy.current = false;
    retryCountRef.current += 1;
    if (retryCountRef.current > 1 && onReloadSource) onReloadSource();
    else setReloadKey((key) => key + 1);
  };

  const hasAttemptedProxy = useRef(false);

  useEffect(() => {
    hasAttemptedProxy.current = false;
    retryCountRef.current = 0;
  }, [currentSrc]);

  return (
    <div
      ref={containerRef}
      // HP tegak: sentuhan pertama di player langsung layar penuh landscape (seperti aplikasi streaming).
      // Browser hanya mengizinkan layar penuh dari gestur pengguna, jadi tidak bisa saat video mulai sendiri.
      onPointerUpCapture={(e) => {
        if (autoFullscreenDoneRef.current || e.pointerType !== 'touch' || checkIsFullscreen()) return;
        if (!window.matchMedia('(orientation: portrait)').matches) return;
        autoFullscreenDoneRef.current = true;
        toggleFullscreen();
      }}
      data-player-shortcuts
      className="player-shell relative w-full h-full min-w-0 bg-black group/player flex items-center justify-center [&_button]:min-h-11 [&_button]:min-w-11"
    >
      <video
        ref={videoRef}
        poster={poster || ''}
        playsInline
        crossOrigin="anonymous"
        {...({ referrerPolicy: 'no-referrer', 'webkit-playsinline': 'true', 'x5-playsinline': 'true' } as any)}
        style={{
          filter: brightness !== 1.0 ? `brightness(${brightness})` : undefined,
        }}
        className={`w-full h-full ${isFullscreen && fillScreen ? 'object-cover' : 'object-contain'} bg-black block`}
        onVolumeChange={(e) => {
          const video = e.currentTarget;
          const muted = video.muted || video.volume === 0;
          if (video.volume > 0) lastAudibleVolumeRef.current = video.volume;
          setVolumeState(video.volume);
          setIsMuted(muted);
          localStorage.setItem('nobarfilm_pref_volume', String(video.volume));
          localStorage.setItem('nobarfilm_pref_muted', String(muted));
        }}
        // Resolusi yang benar-benar diputar (HLS maupun MP4), untuk label "Otomatis · 720p".
        onResize={(e) => setActiveHlsHeight(qualityLabelHeight(e.currentTarget.videoWidth, e.currentTarget.videoHeight))}
        onPlay={() => {
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          setIsPlaying(true);
          setIsBuffering(false);
          setHasVideoError(false);
          // AudioContext di luar gestur (autoplay) mulai suspended dan membisukan video; tunggu gestur.
          const userActivation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
          if (isAudioEnhanced && !audioCtxRef.current && userActivation?.isActive) {
            ensureAudioGraph(true);
          } else if (audioCtxRef.current?.state === 'suspended') {
            audioCtxRef.current.resume().catch(() => {});
          }
        }}
        onPause={() => {
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          setIsPlaying(false);
          setIsBuffering(false);
          if (isInParty && onPartyBuffering) onPartyBuffering(false);
        }}
        onWaiting={() => {
          const video = videoRef.current;
          if (!video) return;
          const isBuffered = isPositionBuffered(video.currentTime);
          if (isBuffered) {
            // Already in buffer (instant micro-decode), do NOT show spinner or broadcast buffering
            return;
          }

          if (waitingDebounceTimerRef.current) clearTimeout(waitingDebounceTimerRef.current);
          waitingDebounceTimerRef.current = setTimeout(() => {
            const v = videoRef.current;
            if (v && !isPositionBuffered(v.currentTime) && !v.paused) {
              setIsBuffering(true);
              if (isInParty && onPartyBuffering) onPartyBuffering(true);
            }
          }, 250);
        }}
        onSeeking={() => {
          const video = videoRef.current;
          const isBuffered = isPositionBuffered(video ? video.currentTime : 0);
          if (isBuffered) {
            // Instant seek: chunk is already in buffer! Never show loading spinner
            if (waitingDebounceTimerRef.current) {
              clearTimeout(waitingDebounceTimerRef.current);
              waitingDebounceTimerRef.current = null;
            }
            setIsBuffering(false);
          } else {
            // Outside of buffered range: debounce before showing spinner
            if (waitingDebounceTimerRef.current) clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = setTimeout(() => {
              const v = videoRef.current;
              if (v && !isPositionBuffered(v.currentTime)) {
                setIsBuffering(true);
              }
            }, 250);
          }
        }}
        onSeeked={() => {
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          const video = videoRef.current;
          if (video && (video.readyState >= 2 || isPositionBuffered(video.currentTime))) {
            setIsBuffering(false);
            if (isInParty && onPartyBuffering) onPartyBuffering(false);
          }
        }}
        onCanPlay={() => {
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          setIsBuffering(false);
          if (isInParty && onPartyBuffering) onPartyBuffering(false);
        }}
        onPlaying={() => {
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          setIsPlaying(true);
          setIsBuffering(false);
          setHasVideoError(false);
          if (isInParty && onPartyBuffering) onPartyBuffering(false);
        }}
        onError={() => {
          // Attempt proxy fallback ONLY ONCE per stream URL to prevent infinite fallback loop
          if (videoRef.current && currentSrc && !hasAttemptedProxy.current && !currentSrc.includes('/api/proxy/video')) {
            hasAttemptedProxy.current = true;
            console.warn('[Player] Direct CDN load failed, falling back to proxy stream...');
            const proxyFallbackUrl = `/api/proxy/video?url=${encodeURIComponent(currentSrc)}&referer=${encodeURIComponent('https://lok-lok.cc/')}`;
            videoRef.current.src = proxyFallbackUrl;
            videoRef.current.load();
            videoRef.current.play().catch(() => {});
            return;
          }
          setHasVideoError(true);
          setIsBuffering(false);
        }}
        onTimeUpdate={(e) => {
          const video = e.currentTarget;
          // timeupdate ~4x/detik; render ulang player + overlay hanya saat detik berganti.
          const now = video.currentTime;
          setCurrentTime((prev) => (Math.floor(prev) === Math.floor(now) ? prev : now));
          setDuration(video.duration || 0);
          if (video.buffered.length > 0) {
            const end = Math.floor(video.buffered.end(video.buffered.length - 1));
            setBuffered((prev) => (Math.floor(prev) === end ? prev : end));
          }
          onProgress?.(video.currentTime, video.duration || 0);
        }}
        onLoadedMetadata={(e) => {
          const video = e.currentTarget;
          setDuration(video.duration || 0);
          setHasVideoError(false);
          video.playbackRate = speed;
        }}
        onEnded={() => {
          setIsPlaying(false);
          if (waitingDebounceTimerRef.current) {
            clearTimeout(waitingDebounceTimerRef.current);
            waitingDebounceTimerRef.current = null;
          }
          setIsBuffering(false);
          if (isInParty && onPartyBuffering) onPartyBuffering(false);
          if (autoNextEnabled && !stopAtEnd) onEnded?.();
        }}
        onRateChange={(e) => {
          setSpeed(e.currentTarget.playbackRate);
        }}
      >
        {subtitles.map((sub, idx) => (
          <track
            key={`${currentSrc}:${sub.src}`}
            data-nobar-subtitle={idx}
            kind="subtitles"
            label={sub.label}
            srcLang={sub.srcLang}
            src={sub.src}
            default={sub.default}
            ref={attachSubtitleTrack}
          />
        ))}
      </video>

      {isBuffering && !hasVideoError && (
        <div className="absolute inset-0 z-35 pointer-events-none flex items-center justify-center">
          <div role="status" aria-live="polite" className="flex items-center gap-3 rounded-lg bg-black/85 px-4 py-3 text-sm text-white">
            <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-zinc-500 border-t-white animate-spin" />
            <span>Memuat video…</span>
          </div>
        </div>
      )}

      {/* Error Recovery UI Overlay */}
      {hasVideoError && (
        <div className="absolute inset-0 z-40 bg-zinc-950/90 backdrop-blur-md flex flex-col items-center justify-center gap-3 p-6 text-center text-white">
          <div className="p-3 bg-red-600/20 text-red-500 rounded-full border border-red-500/30">
            <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h3 role="alert" className="text-base font-semibold text-zinc-100">Video tidak dapat dimuat</h3>
          <p className="text-sm text-zinc-300 max-w-md leading-relaxed">
            Sumber pemutaran video terputus atau koneksi mengalami masalah. Silakan coba muat ulang stream.
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              // Remote TV: OK langsung mencoba lagi. Jangan rebut fokus dari luar player (mis. chat nobar).
              ref={(button) => {
                const active = document.activeElement;
                if (button && (!active || active === document.body || containerRef.current?.contains(active))) button.focus();
              }}
              onClick={handleRetryVideo}
              className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl text-xs transition-all shadow-lg flex items-center gap-2"
            >
              <span>Coba putar lagi</span>
            </button>
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-white font-bold rounded-xl text-xs transition-all"
              >
                Kembali
              </button>
            )}
          </div>
        </div>
      )}

      <PlayerOverlay
        onControlsVisibleChange={setControlsShown}
        title={title}
        isPlaying={isPlaying}
        onTogglePlay={togglePlay}
        currentTime={currentTime}
        duration={duration}
        buffered={buffered}
        onSeek={handleSeek}
        volume={volume}
        isMuted={isMuted}
        onVolumeChange={handleVolumeChange}
        onToggleMute={toggleMute}
        brightness={brightness}
        onBrightnessChange={handleBrightnessChange}
        onResetBrightness={handleResetBrightness}
        isAudioEnhanced={isAudioEnhanced}
        onToggleAudioEnhance={toggleAudioEnhance}
        isFullscreen={isFullscreen}
        speed={speed}
        onSpeedChange={(rate: number) => {
          setSpeed(rate);
          if (videoRef.current) videoRef.current.playbackRate = rate;
        }}
        fillScreen={fillScreen}
        onToggleFillScreen={toggleFillScreen}
        onToggleFullscreen={toggleFullscreen}
        onBack={onBack}
        subtitles={subtitles}
        activeSubtitleIndex={activeSubtitleIndex}
        onSelectSubtitle={onSubtitleSelect}
        subtitleDelay={subtitleDelay}
        onDelayChange={onSubtitleDelayChange}
        subtitlePosition={subtitlePosition}
        onPositionChange={onSubtitlePositionChange}
        subtitleFontSize={subtitleFontSize}
        onFontSizeChange={handleFontSizeChange}
        onCustomSubtitleUpload={onCustomSubtitleUpload}
        otherSubtitleContext={otherSubtitleContext}
        onOtherSubtitleSelect={onOtherSubtitleSelect}
        qualities={qualities}
        activeQualityIndex={activeQualityIndex}
        activeHlsHeight={activeHlsHeight}
        onSelectQuality={onQualityChange}
        audioOptions={audioOptions}
        activeAudioCode={activeAudioCode}
        onSelectAudio={onAudioChange}
        isSeries={isSeries}
        seasons={seasons}
        episodes={episodes}
        activeSeason={activeSeason}
        activeEpisode={activeEpisode}
        onSeasonChange={onSeasonChange}
        onEpisodeChange={onEpisodeChange}
        hasNextEpisode={hasNextEpisode}
        onNextEpisode={onNextEpisode}
        autoNextEnabled={autoNextEnabled}
        onCancelAutoNext={() => setAutoNextEnabled(false)}
        stopAtEnd={stopAtEnd}
        onStopAtEndChange={setStopAtEnd}
        onTogglePiP={isClient && document.pictureInPictureEnabled && typeof videoRef.current?.requestPictureInPicture === 'function' ? togglePictureInPicture : undefined}
        partySlot={partySlot}
      />

      {/* Floating Overlays / Reactions */}
      {children}
    </div>
  );
});

MoviePlayer.displayName = 'MoviePlayer';


