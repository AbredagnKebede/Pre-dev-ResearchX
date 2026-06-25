import { NavLink, Outlet } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';

interface NavItem {
  to: string;
  label: string;
}

const navItems: NavItem[] = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/research/new', label: 'New Research' },
  { to: '/settings/account', label: 'Account' },
  { to: '/settings/billing', label: 'Billing' },
];

const adminNavItems: NavItem[] = [
  { to: '/admin/dead-letter', label: 'Dead Letter' },
  { to: '/admin/llm-keys', label: 'LLM Keys' },
];

const getInitials = (name?: string): string => {
  if (!name) {
    return 'RX';
  }

  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
};

export function AppLayout() {
  const user = useAuthStore((state) => state.user);

  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label="Primary navigation">
        <div className="app-brand">
          <span className="app-brand-mark">RX</span>
          <span>ResearchX</span>
        </div>
        <nav className="app-nav">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/dashboard'}
              className={({ isActive }) => `app-nav-link${isActive ? ' is-active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
          {user?.role === 'admin'
            ? adminNavItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => `app-nav-link${isActive ? ' is-active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))
            : null}
        </nav>
      </aside>
      <div className="app-content">
        <header className="app-topbar">
          <div className="app-brand">
            <span className="app-brand-mark">RX</span>
            <span>ResearchX</span>
          </div>
          <div className="app-topbar-actions">
            <span className={`badge badge-${user?.tier ?? 'free'}`}>{user?.tier ?? 'free'}</span>
            <span className="avatar" aria-label={user?.name ?? 'ResearchX user'}>
              {getInitials(user?.name)}
            </span>
            <NavLink to="/settings/account" className="btn btn-sm btn-ghost">
              Settings
            </NavLink>
          </div>
        </header>
        <main className="app-main">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
