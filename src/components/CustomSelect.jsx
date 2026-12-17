import React from 'react'
import { createPortal } from 'react-dom'

export function CustomSelect({ value = '', onChange, options = [], placeholder = '请选择', ariaLabel, ariaLabelledBy, id, disabled = false, error = '', className = '', size = 'md', portalContainer = null }) {
  const triggerRef = React.useRef(null)
  const listRef = React.useRef(null)
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const [position, setPosition] = React.useState(null)
  const generatedId = React.useId()
  const baseId = id || `custom-select-${generatedId.replace(/:/g, '')}`
  const listId = `${baseId}-listbox`
  const errorId = `${baseId}-error`
  const enabled = React.useMemo(() => options.map((o, i) => (!o.disabled ? i : -1)).filter(i => i >= 0), [options])
  const selected = options.find(o => o.value === value)
  const first = enabled[0] ?? -1
  const selectActive = i => { if (i >= 0 && !options[i]?.disabled) { setActive(i); requestAnimationFrame(() => document.getElementById(`${listId}-${i}`)?.scrollIntoView({ block: 'nearest' })) } }
  const measure = React.useCallback(() => {
    const r = triggerRef.current?.getBoundingClientRect(); if (!r) return
    const spaceBelow = window.innerHeight - r.bottom - 8; const spaceAbove = r.top - 8
    const down = spaceBelow >= Math.min(280, options.length * 64 + 12) || spaceBelow >= spaceAbove
    const maxHeight = Math.max(96, Math.min(280, down ? spaceBelow : spaceAbove))
    const left = Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - r.width - 8))
    setPosition({ left, top: down ? r.bottom + 6 : undefined, bottom: down ? undefined : window.innerHeight - r.top + 6, width: r.width, maxHeight, down })
  }, [options.length])
  const openMenu = () => { if (disabled) return; setOpen(true); selectActive(value ? options.findIndex(o => o.value === value) : first) }
  React.useEffect(() => { if (!open) return; measure(); const close = e => { if (!triggerRef.current?.contains(e.target) && !listRef.current?.contains(e.target)) setOpen(false) }; window.addEventListener('resize', measure); window.addEventListener('scroll', measure, true); document.addEventListener('mousedown', close); return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); document.removeEventListener('mousedown', close) } }, [open, measure])
  const move = delta => { const at = enabled.indexOf(active); selectActive(enabled[(at + delta + enabled.length) % enabled.length] ?? first) }
  const onKeyDown = e => {
    if (!open && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); openMenu(); return }
    if (!open) return
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); triggerRef.current?.focus(); return }
    if (e.key === 'Tab') { setOpen(false); return }
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Home') { e.preventDefault(); selectActive(first) }
    else if (e.key === 'End') { e.preventDefault(); selectActive(enabled[enabled.length - 1] ?? first) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (active >= 0) { onChange?.(options[active].value); setOpen(false); triggerRef.current?.focus() } }
    else if (e.key.length === 1) { const q = e.key.toLocaleLowerCase(); const found = enabled.find(i => String(options[i].label).toLocaleLowerCase().startsWith(q)); if (found !== undefined) selectActive(found) }
  }
  const menu = open && position && createPortal(<div ref={listRef} id={listId} role="listbox" className="fixed z-[1300] overflow-y-auto bg-white rounded-[14px] p-[6px] border shadow-xl" style={{ left: position.left, top: position.top, bottom: position.bottom, width: position.width, maxHeight: position.maxHeight, borderColor: 'rgba(106,75,208,0.12)', boxShadow: '0 12px 32px rgba(64,40,112,0.14), 0 2px 8px rgba(64,40,112,0.06)' }}>{options.map((o, i) => <div key={o.value} id={`${listId}-${i}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled || undefined} onMouseEnter={() => !o.disabled && selectActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => { if (!o.disabled) { onChange?.(o.value); setOpen(false); triggerRef.current?.focus() } }} className={`min-h-[44px] rounded-lg px-3 py-2 flex items-center justify-between gap-3 text-sm ${o.disabled ? 'text-[#a7a1af] cursor-not-allowed' : 'cursor-pointer hover:bg-[#f6f4fc]'} ${o.value === value ? 'bg-[#ece8fa] font-semibold' : ''} ${i === active && o.value !== value ? 'bg-[#f6f4fc]' : ''}`}><span><span className="block">{o.label}</span>{o.description && <span className="block text-xs font-normal text-obsidian/55 mt-0.5">{o.description}</span>}</span>{o.value === value && <span aria-hidden="true" className="text-[#6a4bd0] text-lg">✓</span>}</div>)}</div>, portalContainer || document.body)
  return <div className={`relative ${className}`}><button ref={triggerRef} id={baseId} type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined} aria-label={ariaLabel} aria-labelledby={ariaLabelledBy} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} disabled={disabled} onClick={() => open ? setOpen(false) : openMenu()} onKeyDown={onKeyDown} title={selected?.label || placeholder} className={`w-full min-h-[44px] rounded-xl bg-white px-[14px] text-left text-sm flex items-center justify-between gap-2 border transition ${size === 'sm' ? 'text-sm' : ''} ${disabled ? 'bg-[#f4f3f7] text-[#97929f] border-[#e4e1e9]' : error ? 'border-[#c44260]' : open ? 'border-[#6a4bd0] shadow-[0_0_0_3px_rgba(106,75,208,0.16)]' : 'border-[rgba(8,9,9,0.12)] hover:border-[#b5a3e8]'} focus-visible:outline-none focus-visible:border-[#6a4bd0] focus-visible:shadow-[0_0_0_3px_rgba(106,75,208,0.16)]`}><span className={`truncate ${selected ? 'text-[#080909]' : 'text-[#76717f]'}`}>{selected?.label || placeholder}</span><span className={`w-8 shrink-0 grid place-items-center transition-transform duration-150 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true"><svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="m4 6.5 5 5 5-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg></span></button>{error && <div id={errorId} className="mt-1 text-[12px] leading-[18px] text-[#c44260]">{error}</div>}{menu}</div>
}

export default CustomSelect
