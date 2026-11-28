/**
 * Workspace persistence: a shareable link (workspace encoded in the URL hash)
 * and an autosaved copy in this browser's localStorage. Nothing leaves the
 * device unless the user shares the link themselves.
 */
import { defaultWorkspace, deserialize, serialize, type Workspace } from './workspace';

const STORAGE_KEY = 'financemc.workspace.v3';
/** Older single-scenario autosave, migrated on first load. */
const LEGACY_KEY = 'financemc.scenario.v2';
const HASH_PREFIX = '#s=';

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Fill in fields missing from an older saved scenario with defaults, and drop type mismatches. */
export function mergeDefaults<T>(base: T, saved: unknown): T {
  if (Array.isArray(base)) {
    return (Array.isArray(saved) && saved.length === base.length ? saved : base) as T;
  }
  if (typeof base !== 'object' || base === null) {
    return (saved === undefined || typeof saved !== typeof base ? base : saved) as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  const s = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  for (const k of Object.keys(out)) out[k] = mergeDefaults(out[k], s[k]);
  return out as T;
}

export function shareLink(w: Workspace): string {
  return `${location.origin}${location.pathname}${HASH_PREFIX}${toBase64Url(JSON.stringify(serialize(w)))}`;
}

let initial: Workspace | null = null;

/** Workspace to start with: from a shared link, else this browser's autosave, else defaults. Computed once per page load. */
export function loadInitialWorkspace(): Workspace {
  if (!initial) {
    initial = readInitial();
    // Seeds are four digits; map any older long seed into range (shared, so same for all strategies).
    for (const st of initial.strategies) {
      // Contributions are annual only now: convert an older monthly amount to its yearly total.
      const c = st.scenario.contributions;
      if (c.frequency !== 'annual') {
        c.amount *= 12;
        c.frequency = 'annual';
      }
      const seed = st.scenario.settings.seed;
      if (!Number.isInteger(seed) || seed < 1000 || seed > 9999) st.scenario.settings.seed = 1000 + (Math.abs(Math.trunc(seed)) % 9000);
    }
  }
  return structuredClone(initial);
}

function readInitial(): Workspace {
  try {
    if (location.hash.startsWith(HASH_PREFIX)) {
      const parsed = JSON.parse(fromBase64Url(location.hash.slice(HASH_PREFIX.length)));
      // Opened from a shared link: load it, then clear the hash so later edits aren't confused with the link.
      history.replaceState(null, '', location.pathname);
      return deserialize(parsed, mergeDefaults);
    }
    const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY);
    if (saved) return deserialize(JSON.parse(saved), mergeDefaults);
  } catch {
    // Corrupt link or storage: fall back to defaults.
  }
  return defaultWorkspace();
}

export function saveWorkspace(w: Workspace): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(serialize(w)));
  } catch {
    // Storage full or disabled: ignore.
  }
}
