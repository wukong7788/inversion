import { Link, useNavigate, useLocation } from "react-router";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import {
  AgentIcon,
  ReportsIcon,
  ScheduleIcon,
  ScreenerIcon,
  SkillsIcon,
  SettingsIcon,
  type IconProps,
} from "~/components/ui/icons";

type NavItem = {
  path: string;
  icon: React.ComponentType<IconProps>;
  label: string;
};

const navItems: NavItem[] = [
  { path: "/", icon: AgentIcon, label: "Agent Alpha" },
  { path: "/screener", icon: ScreenerIcon, label: "Screener" },
  { path: "/graph", icon: ReportsIcon, label: "Ticker Graph" },
  { path: "/schedule", icon: ScheduleIcon, label: "Schedule" },
  { path: "/skills", icon: SkillsIcon, label: "Playbooks & Skills" },
];

const SIDEBAR_STORAGE_KEY = "inversion-sidebar-open";
let memoryIsOpen: boolean | null = null;

function getInitialIsOpen(): boolean {
  if (memoryIsOpen !== null) {
    return memoryIsOpen;
  }
  return true;
}

export const Sidebar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isSettingsPage = location.pathname === "/settings";
  const [isOpen, setIsOpenState] = useState<boolean>(getInitialIsOpen);
  const hasHydratedRef = useRef(false);

  const setIsOpen = (valueOrUpdater: boolean | ((prev: boolean) => boolean)) => {
    setIsOpenState((prev) =>
      typeof valueOrUpdater === "function" ? valueOrUpdater(prev) : valueOrUpdater,
    );
  };

  const [isMounted, setIsMounted] = useState(false);
  const [hoveredNav, setHoveredNav] = useState<{
    label: string;
    path?: string;
    icon?: React.ComponentType<IconProps>;
    isActive?: boolean;
    rect: DOMRect;
  } | null>(null);

  useEffect(() => {
    if (!hasHydratedRef.current) {
      hasHydratedRef.current = true;
      setIsMounted(true);
      try {
        if (memoryIsOpen === null) {
          const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
          if (saved !== null) {
            const val = saved === "true";
            memoryIsOpen = val;
            setIsOpenState(val);
            return;
          }
        }
      } catch {
        // Ignore storage access errors.
      }
      return;
    }
    memoryIsOpen = isOpen;
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(isOpen));
    } catch {
      // Ignore storage access errors.
    }
  }, [isOpen]);

  useEffect(() => {
    setHoveredNav(null);
  }, [isOpen, location.pathname]);

  const isActive = (path: string) => {
    if (path === "/") return location.pathname === "/";
    return location.pathname.startsWith(path);
  };

  return (
    <aside
      className={`${isOpen ? "w-56" : "w-16"} transition-all duration-300 border-r flex flex-col z-30 shrink-0 backdrop-blur-xl`}
      style={{ background: "var(--shell-card)", borderColor: "var(--shell-border)" }}
    >
      {/* Header / Toggle */}
      <div
        className={`px-4 py-3 flex ${isOpen ? "items-center justify-between" : "items-center justify-center"} border-b min-h-16 shrink-0`}
        style={{ borderColor: "var(--shell-border)" }}
      >
        {isOpen && (
          <div className="min-w-0 flex-1 flex items-center gap-3">
            <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_16px_rgba(56,189,248,.9)] shrink-0" />
            <div className="min-w-0">
              <h1 className="text-base font-semibold title-gradient tracking-wide truncate">
                Inversion
              </h1>
              <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500 dark:text-slate-400 truncate">
                Research Harness
              </p>
            </div>
          </div>
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => {
            setIsOpen((prev) => !prev);
            setHoveredNav(null);
          }}
          onMouseEnter={(e) => {
            if (!isOpen) {
              setHoveredNav({
                label: "展开侧边栏",
                rect: e.currentTarget.getBoundingClientRect(),
              });
            }
          }}
          onMouseLeave={() => {
            if (!isOpen) setHoveredNav(null);
          }}
          aria-label={isOpen ? "Collapse sidebar" : "Expand sidebar"}
          className="shrink-0 border-slate-200/80 bg-white/50 text-slate-500 dark:border-slate-700/80 dark:bg-slate-900/50 dark:hover:text-white"
        >
          {isOpen ? "←" : "→"}
        </Button>
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 overflow-y-auto p-3.5 space-y-2">
        {navItems.map((item) => {
          const IconComponent = item.icon;
          const itemActive = isActive(item.path);
          return (
            <Link
              key={item.path}
              to={item.path}
              prefetch="intent"
              title={isOpen ? item.label : undefined}
              onClick={() => setHoveredNav(null)}
              onMouseEnter={(e) => {
                if (!isOpen) {
                  setHoveredNav({
                    label: item.label,
                    path: item.path,
                    icon: item.icon,
                    isActive: itemActive,
                    rect: e.currentTarget.getBoundingClientRect(),
                  });
                }
              }}
              onMouseLeave={() => {
                if (!isOpen) {
                  setHoveredNav(null);
                }
              }}
              className={`group relative flex items-center ${isOpen ? "gap-3 px-3" : "justify-center px-0"} py-2.5 rounded-xl font-medium cursor-pointer transition-all border ${
                itemActive
                  ? "text-cyan-600 dark:text-cyan-300 bg-cyan-50/70 dark:bg-cyan-500/15 border-cyan-200/80 dark:border-cyan-500/40 shadow-[inset_0_1px_0_rgba(255,255,255,.5),0_14px_28px_-20px_rgba(6,182,212,.75)]"
                  : "text-slate-600 dark:text-slate-300 border-transparent hover:bg-slate-100/75 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100"
              }`}
            >
              <IconComponent
                size={18}
                className="shrink-0 transition-transform duration-200 group-hover:scale-105"
              />
              {isOpen && <span className="truncate text-sm">{item.label}</span>}
            </Link>
          );
        })}
      </nav>

      {/* Settings & Connectors Footer */}
      <div className="p-3.5 border-t shrink-0" style={{ borderColor: "var(--shell-border)" }}>
        <div className={`flex items-center ${isOpen ? "justify-between gap-2" : "justify-center"}`}>
          {isOpen && (
            <Link
              to="/settings"
              aria-label="Settings"
              className={cn(
                "flex-1 flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium border transition-all",
                isSettingsPage
                  ? "text-cyan-600 dark:text-cyan-300 bg-cyan-50/70 dark:bg-cyan-500/15 border-cyan-200/80 dark:border-cyan-500/40"
                  : "text-slate-600 dark:text-slate-300 border-transparent hover:bg-slate-100/75 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100",
              )}
            >
              <SettingsIcon size={15} />
              <span className="truncate">Settings & Connectors</span>
            </Link>
          )}
          {!isOpen && (
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => {
                setHoveredNav(null);
                void navigate("/settings");
              }}
              onMouseEnter={(e) => {
                if (!isOpen) {
                  setHoveredNav({
                    label: "Settings & Connectors",
                    path: "/settings",
                    icon: SettingsIcon,
                    isActive: isSettingsPage,
                    rect: e.currentTarget.getBoundingClientRect(),
                  });
                }
              }}
              onMouseLeave={() => {
                if (!isOpen) setHoveredNav(null);
              }}
              aria-label="Settings"
              title="Settings & Connectors"
              className={`transition-all duration-200 hover:scale-105 ${
                isSettingsPage
                  ? "border-cyan-200/80 bg-cyan-50/70 text-cyan-600 dark:border-cyan-500/40 dark:bg-cyan-500/15 dark:text-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.25)]"
                  : "bg-slate-100/70 text-slate-600 hover:bg-slate-200 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
              }`}
            >
              <SettingsIcon size={16} />
            </Button>
          )}
        </div>
      </div>

      {/* Floating Popout Navigation on Hover (when sidebar is collapsed) */}
      {isMounted &&
        !isOpen &&
        hoveredNav &&
        createPortal(
          <div
            role="tooltip"
            className="fixed z-[9999] pointer-events-auto flex items-center transition-all animate-in fade-in zoom-in-95 slide-in-from-left-2 duration-150 cursor-pointer select-none"
            style={{
              left: `${hoveredNav.rect.right + 10}px`,
              top: `${hoveredNav.rect.top + hoveredNav.rect.height / 2}px`,
              transform: "translateY(-50%)",
            }}
            onClick={() => {
              if (hoveredNav.path) {
                void navigate(hoveredNav.path);
                setHoveredNav(null);
              }
            }}
            onMouseLeave={() => {
              setHoveredNav(null);
            }}
          >
            <div
              className="absolute -left-1.5 top-1/2 -translate-y-1/2 size-2.5 rotate-45 border-b border-l pointer-events-none"
              style={{
                background: "#090d16",
                borderColor: hoveredNav.isActive
                  ? "rgba(6, 182, 212, 0.6)"
                  : "rgba(71, 85, 105, 0.9)",
              }}
            />
            <div
              className={cn(
                "flex items-center gap-2.5 rounded-xl border px-3.5 py-2 text-xs font-medium shadow-2xl whitespace-nowrap",
                hoveredNav.isActive
                  ? "bg-[#090d16] border-cyan-500/60 text-cyan-300 shadow-[0_12px_32px_rgba(6,182,212,0.35)] ring-1 ring-cyan-500/20"
                  : "bg-[#090d16] border-slate-700/90 text-slate-100 shadow-[0_12px_32px_rgba(0,0,0,0.85)]",
              )}
            >
              {hoveredNav.icon && (
                <hoveredNav.icon
                  size={16}
                  className={hoveredNav.isActive ? "text-cyan-400" : "text-slate-400"}
                />
              )}
              <span className="font-semibold tracking-wide">{hoveredNav.label}</span>
            </div>
          </div>,
          document.body,
        )}
    </aside>
  );
};
