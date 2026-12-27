import { atom } from 'nanostores';

/**
 * Collapsed/expanded state for the main app sidebar, persisted to localStorage so
 * the user's choice sticks across pages and reloads. Collapsed shows an icon-only
 * rail; expanded shows the full sidebar.
 */
export const kSidebarCollapsed = 'nova_arc_sidebar_collapsed';

function initCollapsed(): boolean {
  if (import.meta.env.SSR) return false;
  try {
    return localStorage.getItem(kSidebarCollapsed) === '1';
  } catch {
    return false;
  }
}

export const sidebarCollapsedStore = atom<boolean>(initCollapsed());

export function toggleSidebar() {
  const next = !sidebarCollapsedStore.get();
  sidebarCollapsedStore.set(next);
  try {
    localStorage.setItem(kSidebarCollapsed, next ? '1' : '0');
  } catch {
    /* non-critical */
  }
}

export function setSidebarCollapsed(collapsed: boolean) {
  sidebarCollapsedStore.set(collapsed);
  try {
    localStorage.setItem(kSidebarCollapsed, collapsed ? '1' : '0');
  } catch {
    /* non-critical */
  }
}
