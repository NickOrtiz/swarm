import { loadVault, type LoadedVault } from '../knowledge';

/**
 * The synthetic fixture vault (fixtures/vault), bundled at build time.
 * Clearly labeled: these are not the owner's notes. A read-only real vault
 * (folder picker or local service) arrives in M6.
 */
const raw = import.meta.glob('/fixtures/vault/**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

export function loadFixtureVault(): LoadedVault {
  const files = Object.entries(raw).map(([path, text]) => ({ path: path.replace(/^\/fixtures\/vault\//, ''), text }));
  return loadVault(files, 'Synthetic fixture vault (not your notes)', true);
}
