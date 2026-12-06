'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

let previousPath: string | null = null;

/** Path halaman sebelumnya dalam sesi ini (null bila dibuka langsung). */
export const getPreviousPath = () => previousPath;

export function RouteTracker() {
  const pathname = usePathname();
  const currentRef = useRef<string | null>(null);
  useEffect(() => {
    if (currentRef.current && currentRef.current !== pathname) previousPath = currentRef.current;
    currentRef.current = pathname;
  }, [pathname]);
  return null;
}
