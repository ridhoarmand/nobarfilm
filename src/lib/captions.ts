type CaptionLike = { lan?: string; lanName?: string };

export const isIndonesianCaption = (c: CaptionLike) =>
  /^(in_id|id|ind)$/i.test(c.lan || '') || /indonesia/i.test(c.lanName || '');

export const isEnglishCaption = (c: CaptionLike) =>
  /^en([_-]|$)/i.test(c.lan || '') || /english/i.test(c.lanName || '');

/** Indonesia, English, lalu bahasa lain urut nama. */
export function sortCaptions<T extends CaptionLike>(captions: T[]): T[] {
  const rank = (c: CaptionLike) => (isIndonesianCaption(c) ? 0 : isEnglishCaption(c) ? 1 : 2);
  return [...captions].sort((a, b) => rank(a) - rank(b) || (a.lanName || a.lan || '').localeCompare(b.lanName || b.lan || ''));
}

/** Kode bahasa pendek untuk nama file subtitle pendamping (mis. "Film.id.srt"). */
export const captionFileLang = (c: CaptionLike) =>
  isIndonesianCaption(c) ? 'id' : isEnglishCaption(c) ? 'en' : (c.lan || 'sub').split(/[_-]/)[0].toLowerCase();
