import React from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import AppIcon from './icons/AppIcon'

export function Ambient() {
  return (
    <div className="ambient">
      <div className="blob blob-1" />
      <div className="blob blob-2" />
      <div className="blob blob-3" />
    </div>
  )
}

const appNav = [
  { to: '/app', label: '发现', icon: 'compass', end: true },
  { to: '/app/market', label: '市场', icon: 'shop' },
  { to: '/app/workshop', label: '创作', icon: 'edit' },
  { to: '/app/mine', label: '我的', icon: 'me' },
]

export function AppShell({ children }) {
  const loc = useLocation()
  const [open, setOpen] = React.useState(false)
  return (
    <div className="min-h-screen text-obsidian">
      <Ambient />
      {/* top bar */}
      <header
        className="sticky top-0 z-40 backdrop-blur-xl border-b"
        style={{ background: 'rgba(240, 238, 250, 0.85)', borderColor: 'rgba(8, 9, 9, 0.07)' }}
      >
        <div className="max-w-6xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2 font-black text-xl tracking-tight text-obsidian">
            <span className="font-display">管我一下</span>
          </Link>
          <nav className="hidden md:flex items-center gap-1.5">
            {appNav.map(n => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) =>
                  `px-4 py-2 rounded-full text-sm font-semibold transition ${
                    isActive
                      ? 'bg-obsidian text-white'
                      : 'text-obsidian/60 hover:text-obsidian hover:bg-white/70'
                  }`
                }
              >
                {n.label}
              </NavLink>
            ))}
            <Link to="/admin" className="ml-2 px-4 py-2 rounded-full text-sm btn-ghost">后台</Link>
          </nav>
          <button
            className="md:hidden min-w-[44px] min-h-[44px] grid place-items-center text-obsidian"
            onClick={() => setOpen(!open)}
            aria-label="菜单"
          >
            {open ? <AppIcon name="delete" size={22} /> : <AppIcon name="classification" size={22} />}
          </button>
        </div>
        {open && (
          <div className="md:hidden px-4 pb-4 pt-2 flex flex-col gap-1 popin bg-white/95 border-t border-black/[0.06]">
            {appNav.map(n => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `px-4 py-3 rounded-xl text-sm font-semibold ${
                    isActive ? 'bg-obsidian text-white' : 'text-obsidian/65 hover:bg-surface'
                  }`
                }
              >
                {n.label}
              </NavLink>
            ))}
            <Link
              to="/admin"
              onClick={() => setOpen(false)}
              className="px-4 py-3 rounded-xl text-sm font-semibold text-obsidian/65 hover:bg-surface"
            >
              后台
            </Link>
          </div>
        )}
      </header>

      <main className="max-w-6xl mx-auto px-4 md:px-6 pb-28 md:pb-16">{children}</main>

      {/* bottom tab on mobile */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 backdrop-blur-xl border-t"
        style={{ background: 'rgba(255, 255, 255, 0.9)', borderColor: 'rgba(8, 9, 9, 0.08)' }}
      >
        <div className="grid grid-cols-4">
          {appNav.map(n => {
            const active = n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)
            return (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={`flex flex-col items-center justify-center gap-1 py-2.5 min-h-[54px] transition ${
                  active ? 'text-plum' : 'text-obsidian/45'
                }`}
              >
                <AppIcon name={n.icon} size={20} />
                <span className="text-[11px] font-semibold">{n.label}</span>
              </NavLink>
            )
          })}
        </div>
      </nav>
    </div>
  )
}

export function PageHead({ title, subtitle, back }) {
  return (
    <div className="pt-7 pb-5">
      {back && (
        <Link to={back} className="inline-flex items-center gap-1 text-sm font-semibold text-obsidian/55 mb-3 hover:text-obsidian">
          <AppIcon name="left" size={16} />返回
        </Link>
      )}
      {title && <h1 className="text-3xl md:text-4xl font-black tracking-tight text-obsidian font-display">{title}</h1>}
      {subtitle && <p className="text-obsidian/55 text-sm mt-1.5">{subtitle}</p>}
    </div>
  )
}

export function CharAvatar({ c, size = 'md' }) {
  const dims = size === 'lg' ? 'w-full h-64 md:h-80 text-7xl rounded-3xl' : size === 'sm' ? 'w-12 h-12 text-lg rounded-xl' : 'w-full h-44 text-5xl'
  return (
    <div className={`avatar ${dims} font-display font-black text-white/90 tracking-tight`} style={{ background: c.grad }}>
      <span className="relative z-10 select-none">{c.name.slice(0, 1)}</span>
    </div>
  )
}

export function Stat({ icon, value }) {
  return <span className="inline-flex items-center gap-1 text-obsidian/50 text-xs font-medium"><AppIcon name={icon} size={13} />{value}</span>
}

export function SectionTitle({ children, action }) {
  return (
    <div className="flex items-end justify-between mb-4">
      <h2 className="text-lg md:text-xl font-bold text-obsidian">{children}</h2>
      {action && <span className="text-xs font-semibold text-plum hover:opacity-80 cursor-pointer">{action}</span>}
    </div>
  )
}

// 搜索框：柔紫浅色风格，带清除按钮，受控输入。
export function SearchBar({ value, onChange, placeholder = '搜索角色名、关系、标签…' }) {
  return (
    <div className="relative w-full">
      <AppIcon name="search" size={17} className="absolute left-4 top-1/2 -translate-y-1/2 text-obsidian/35 pointer-events-none" />
      <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-2xl bg-white border border-black/[0.08] pl-11 pr-10 py-3.5 text-sm text-obsidian outline-none focus:border-plum/50 placeholder:text-obsidian/35 shadow-sm transition"
      />
      {value && (
        <button
          onClick={() => onChange('')}
          aria-label="清除搜索"
          className="absolute right-3 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full grid place-items-center text-obsidian/45 hover:text-obsidian hover:bg-lavender transition"
        >
          <AppIcon name="close_circle" size={14} />
        </button>
      )}
    </div>
  )
}
