/** Multi-part videos are titled "<course> p04 <part>"; show the part first and the course as context. */
export function splitTitle(title: string): { main: string; course: string | null; part: number | null } {
  const match = title.match(/^(.*?)\s+p(\d{1,4})\s+(.+)$/i);
  if (!match || !match[1].trim() || !match[3].trim()) return { main: title, course: null, part: null };
  return { main: 'P' + Number(match[2]) + ' · ' + match[3].trim(), course: match[1].trim(), part: Number(match[2]) };
}
