import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import {
  cn,
  InitialsAvatar,
  Logo,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from '@crm/design-system';
import { Menu, LogOut, Moon, Sun } from 'lucide-react';
import { motion } from 'motion/react';
import { spring, useTheme } from '@crm/design-system';
import { usePublicConfig } from '../config';

export interface NavItem {
  label: string;
  icon: ReactNode;
  path: string;
  category?: string;
  position?: 'bottom';
}

interface SidebarContentProps {
  navItems: NavItem[];
  currentPath: string;
  onNavigate: (path: string) => void;
  onItemClick?: () => void;
  userName?: string;
  userEmail?: string;
  onLogout?: () => void;
  /** What sits beside the logo: the notifications bell. */
  headerActions?: ReactNode;
}

function NavItemButton({
  item,
  currentPath,
  onNavigate,
  onItemClick,
}: {
  item: NavItem;
  currentPath: string;
  onNavigate: (path: string) => void;
  onItemClick?: () => void;
}) {
  const active = currentPath === item.path;
  return (
    <li>
      <a
        href={item.path}
        aria-current={active ? 'page' : undefined}
        onClick={(event) => {
          // A plain click stays in the app; a modified one (new tab, new window) is the browser's.
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          event.preventDefault();
          onNavigate(item.path);
          onItemClick?.();
        }}
        className={cn(
          'relative flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2 text-left text-sm font-medium transition-colors duration-200 [&_svg]:size-[18px] [&_svg]:shrink-0',
          active
            ? 'text-primary-foreground after:size-1.5 after:shrink-0 after:rounded-full after:bg-brand-point'
            : 'text-body hover:bg-accent hover:text-ink',
        )}
      >
        {/* One pill for the whole list: it slides from the item left to the item reached. */}
        {active && (
          <motion.span
            layoutId="sidebar-active"
            transition={spring.smooth}
            aria-hidden="true"
            className="absolute inset-0 -z-10 rounded-[10px] bg-primary shadow-[0_4px_12px_color-mix(in_oklab,var(--primary)_30%,transparent)]"
          />
        )}
        {item.icon}
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
      </a>
    </li>
  );
}

/** Light or dark, remembered on this device. */
function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const dark = theme === 'dark';
  const label = dark ? 'Apparence claire' : 'Apparence sombre';
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      aria-label={label}
      title={label}
      className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-faint transition-colors hover:bg-accent hover:text-ink"
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

function SidebarContent({
  navItems,
  currentPath,
  onNavigate,
  onItemClick,
  userName,
  userEmail,
  onLogout,
  headerActions,
}: SidebarContentProps) {
  const topItems = navItems.filter((item) => item.position !== 'bottom');
  const bottomItems = navItems.filter((item) => item.position === 'bottom');
  const { config } = usePublicConfig();

  return (
    <div className="isolate flex h-full flex-col px-3 py-5">
      <div className="flex items-center justify-between gap-2 px-1">
        <Logo src={config?.logoUrl} label={config?.organizationName} />
        {headerActions}
      </div>

      <nav className="mt-6 flex min-h-0 flex-1 flex-col">
        <h3 className="mb-1.5 px-3 text-[11px] font-semibold text-faint">Espace de travail</h3>
        <ul className="space-y-0.5">
          {topItems.map((item) => (
            <NavItemButton
              key={item.path}
              item={item}
              currentPath={currentPath}
              onNavigate={onNavigate}
              onItemClick={onItemClick}
            />
          ))}
        </ul>

        <div className="mt-auto">
          {bottomItems.length > 0 && (
            <>
              <div className="my-3 h-px bg-border" />
              <ul className="space-y-0.5">
                {bottomItems.map((item) => (
                  <NavItemButton
                    key={item.path}
                    item={item}
                    currentPath={currentPath}
                    onNavigate={onNavigate}
                    onItemClick={onItemClick}
                  />
                ))}
              </ul>
            </>
          )}
        </div>
      </nav>

      {userName && (
        <div className="mt-4 flex items-center gap-2.5 rounded-[14px] border border-border bg-card/60 px-2.5 py-2.5">
          <InitialsAvatar name={userName} size={32} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold text-ink">{userName}</div>
            {userEmail && <div className="truncate text-[11.5px] text-faint">{userEmail}</div>}
          </div>
          <ThemeToggle />
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Déconnexion"
              title="Déconnexion"
              className="flex size-[30px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-faint transition-colors hover:bg-accent hover:text-destructive"
            >
              <LogOut className="size-4" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

interface DashboardLayoutProps {
  children: ReactNode;
  navItems: NavItem[];
  onNavigate: (path: string) => void;
  currentPath: string;
  userName?: string;
  userAvatar?: string;
  userEmail?: string;
  onLogout?: () => void;
  /** Shown beside the logo on desktop and in the mobile top bar: the notifications bell. */
  headerActions?: ReactNode;
}

export function DashboardLayout({
  children,
  navItems,
  onNavigate,
  currentPath,
  userName,
  userEmail,
  onLogout,
  headerActions,
}: DashboardLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { config } = usePublicConfig();

  // Swipe-to-dismiss for mobile sheet
  const sheetRef = useRef<HTMLDivElement>(null);
  const touchStart = useRef({ x: 0, y: 0 });
  const touchDelta = useRef(0);
  const isSwiping = useRef(false);

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    touchDelta.current = 0;
    isSwiping.current = false;
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const dx = e.touches[0].clientX - touchStart.current.x;
    const dy = e.touches[0].clientY - touchStart.current.y;

    if (!isSwiping.current && Math.abs(dx) > 10) {
      isSwiping.current = Math.abs(dx) > Math.abs(dy);
    }

    if (!isSwiping.current) return;

    touchDelta.current = Math.max(0, dx);
    if (sheetRef.current) {
      sheetRef.current.style.transform = `translateX(${touchDelta.current}px)`;
      sheetRef.current.style.transition = 'none';
    }
  }, []);

  const handleTouchEnd = useCallback(() => {
    const shouldClose = touchDelta.current > 80;
    if (sheetRef.current) {
      sheetRef.current.style.transition = '';
      sheetRef.current.style.transform = '';
    }
    if (shouldClose) {
      setMobileOpen(false);
    }
    touchDelta.current = 0;
    isSwiping.current = false;
  }, []);

  // Expose layout dimensions as CSS variables for positioned components
  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-width', '248px');
    return () => {
      document.documentElement.style.removeProperty('--sidebar-width');
    };
  }, []);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* Desktop sidebar */}
      <aside className="glass-bar hidden w-[248px] shrink-0 border-r lg:block">
        <SidebarContent
          navItems={navItems}
          currentPath={currentPath}
          onNavigate={onNavigate}
          userName={userName}
          userEmail={userEmail}
          onLogout={onLogout}
          headerActions={headerActions}
        />
      </aside>

      {/* Mobile drawer */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="right"
          className="w-[260px] p-0"
          ref={sheetRef}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SidebarContent
            navItems={navItems}
            currentPath={currentPath}
            onNavigate={onNavigate}
            onItemClick={() => setMobileOpen(false)}
            userName={userName}
            userEmail={userEmail}
            onLogout={onLogout}
          />
        </SheetContent>

        {/* Main column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Slim mobile topbar — the only Sheet trigger */}
          <header className="glass-bar flex h-14 shrink-0 items-center justify-between border-b px-4 lg:hidden">
            <Logo src={config?.logoUrl} label={config?.organizationName} />
            <div className="flex shrink-0 items-center gap-1">
              {headerActions}
              <SheetTrigger asChild>
                <button
                  type="button"
                  aria-label="Ouvrir la navigation"
                  className="flex size-9 cursor-pointer items-center justify-center rounded-lg text-soft hover:bg-accent"
                >
                  <Menu className="size-5" />
                </button>
              </SheetTrigger>
            </div>
          </header>

          {/* Page content — pages own their headers */}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
            {children}
          </main>
        </div>
      </Sheet>
    </div>
  );
}
