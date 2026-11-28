/**
 * The desktop app's installer, offered on the landing page. The page links to a stable address
 * on this site, and vercel.json redirects it to the latest release of the public repo
 * mentaiportugal-eng/ardiground-desktop (asset Ardiground-Setup.exe). A new release only needs
 * these numbers updated.
 */
export const WINDOWS_DOWNLOAD = {
  url: '/download/windows',
  version: '0.2.0',
  /** The installer's size, rounded: Ardiground Setup 0.2.0.exe is 135,696,244 bytes. */
  sizeMb: 130,
} as const;
