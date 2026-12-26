import { Suspense, useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { Spinner, spring } from '@crm/design-system';
import { DashboardLayout, ShellFrame, useAuth, usePublicConfig } from '@crm/widgets';
import type { RoleAccess } from '@crm/lib/backend';
import { PRODUCT_NAME } from '@crm/lib/brand';
import { canAccessModule, moduleOfPath } from '../features/access/lib/constants';
import { frontendExtensions } from '../lib/frontendExtensions';
import { NAV_ITEMS, type ShellNavItem } from '../lib/navigation';
import { NotificationsMenu } from '../features/notifications/components/NotificationsMenu';
import { pluginAllows, sidebarEntries } from '../lib/settingsTabs';

// One empty list while the public config loads, so nothing downstream re-renders for a new array each time.
const NO_PLUGINS: readonly string[] = [];

/** Declarative: a page sets the document title by calling this hook. */
export function usePageTitle(title: string) {
  const { config } = usePublicConfig();
  const name = config?.organizationName || PRODUCT_NAME;
  useEffect(() => {
    document.title = title ? `${name} — ${title}` : name;
    return () => {
      document.title = name;
    };
  }, [name, title]);
}

/** Module pages follow the role's access matrix; `requires: 'settings'` follows its settings switch; a plugin's entry, its installation. */
function canSee(
  item: ShellNavItem,
  access: RoleAccess | undefined,
  installedPlugins: readonly string[],
): boolean {
  if (!pluginAllows(item, installedPlugins)) return false;
  if (item.requires === 'settings' && !access?.settings) return false;
  const module = moduleOfPath(item.path);
  return !module || canAccessModule(access, module);
}

export function DashboardShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const { config } = usePublicConfig();
  const installedPlugins = config?.plugins ?? NO_PLUGINS;

  // Highlight the top-level nav item even on nested/detail routes
  const currentPath = `/${location.pathname.split('/')[1] ?? ''}`;

  // One list for everyone, built-in and overlay items alike; visibility is per item. An overlay's settings entries are tabs of the settings page.
  const navItems = [...NAV_ITEMS, ...sidebarEntries(frontendExtensions().navItems)].filter((item) =>
    canSee(item, user?.access, installedPlugins),
  );

  const Guard = frontendExtensions().ShellGuard;
  const shell = (
    <DashboardLayout
      navItems={navItems}
      currentPath={currentPath}
      onNavigate={navigate}
      userName={user?.name}
      userEmail={user?.email}
      onLogout={logout}
      headerActions={<NotificationsMenu />}
    >
      {/* Each section rises into place when reached. Enter only: an exit would need the leaving route frozen, which nested layouts (settings) do not survive. */}
      <motion.div
        key={currentPath}
        className="flex min-h-0 flex-1 flex-col"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={spring.gentle}
      >
        {/* The shell stays while the page of the route is being loaded. */}
        <Suspense
          fallback={
            <div className="flex justify-center py-24">
              <Spinner size="lg" />
            </div>
          }
        >
          <Outlet />
        </Suspense>
      </motion.div>
    </DashboardLayout>
  );
  // The frame owns the viewport's height: what a guard renders above the shell takes its own height, the shell takes the rest.
  return <ShellFrame>{Guard ? <Guard>{shell}</Guard> : shell}</ShellFrame>;
}
