'use client';

import { Subject } from '@/types/api';
import Image from 'next/image';
import Link from 'next/link';
import { Star, Play } from 'lucide-react';

interface MovieCardProps {
  movie: Subject;
  priority?: boolean;
  rank?: number;
}

export function MovieCard({ movie, priority = false, rank }: MovieCardProps) {

  return (
    <div className="group/card relative min-w-0 w-full">
      <Link href={`/${movie.subjectId}`} className="block rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500">
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/10 bg-zinc-900 shadow-md transition-colors group-hover/card:border-white/30 group-focus-within/card:border-white/30">
          {rank && <div className="absolute left-1.5 top-1.5 z-20 flex h-6 min-w-6 items-center justify-center rounded bg-red-600 px-1 text-xs font-black text-white">#{rank}</div>}
          {movie.cover?.url ? <Image src={movie.cover.url} alt="" fill sizes="(max-width: 640px) 112px, (max-width: 1280px) 176px, 208px" className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover/card:scale-105" priority={priority} loading={priority ? 'eager' : 'lazy'} /> : <div className="flex h-full items-center justify-center p-4 text-center text-sm text-zinc-500">Poster belum tersedia</div>}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/75 via-black/10 to-transparent opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100">
            <span className="flex size-10 items-center justify-center rounded-full bg-red-600 text-white"><Play className="ml-0.5 size-4 fill-current" aria-hidden="true" /></span>
          </div>
        </div>
        <div className="mt-1.5 px-0.5">
          <h3 className="truncate text-[13px] font-semibold leading-5 text-zinc-100 group-hover/card:text-white sm:text-sm 2xl:text-base 2xl:leading-6" title={movie.title}>{movie.title}</h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-400 sm:text-xs 2xl:text-sm">
            <span>{movie.subjectType === 1 ? 'Film' : 'Series'}</span>
            {movie.releaseDate && <span>{new Date(movie.releaseDate).getFullYear()}</span>}
            {movie.imdbRatingValue && <span className="inline-flex items-center gap-1 text-zinc-300"><Star className="size-3 fill-yellow-500 text-yellow-500" aria-hidden="true" /><span className="sr-only">IMDb </span>{movie.imdbRatingValue}</span>}
          </div>
        </div>
      </Link>
    </div>
  );
}
