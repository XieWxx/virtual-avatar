import React from 'react'
import { ALIPAY_ICONS } from './alipay-data'

// 支付宝图标库组件（iconfont cid=27）：按 name 取内联 SVG，尺寸用 size(px) 控制，颜色继承 currentColor。
// 用法：<AppIcon name="good" size={18} />
export default function AppIcon({ name, size = 18, className = '', style = {}, title }) {
  const item = ALIPAY_ICONS[name] || ALIPAY_ICONS['me']
  return (
    <span
      className={`app-icon ${className}`}
      role="img"
      aria-label={title || name}
      style={{ display: 'inline-flex', width: size, height: size, lineHeight: 0, flexShrink: 0, ...style }}
    >
      <svg
        viewBox={item.vb}
        xmlns="http://www.w3.org/2000/svg"
        width="100%"
        height="100%"
        fill="currentColor"
        style={{ display: 'block' }}
        dangerouslySetInnerHTML={{ __html: item.body }}
      />
    </span>
  )
}
