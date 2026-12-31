import { useState } from 'react'

import { getCardSurfaceClassName } from 'weimo-ui-core/components/card-surface'
import { TextButton } from 'weimo-ui-core/components/text-button'
import { componentManifest, type ComponentId } from '../catalog/manifest'
import { routerBasename } from '../routes'

export function RegistryInstall({ page }: { page: ComponentId }) {
  const entries = componentManifest.filter(item => item.page === page)
  const [name, setName] = useState(entries[0].registryName)
  const [copyState, setCopyState] = useState<'ready' | 'copied' | 'failed'>('ready')
  const url = `${window.location.origin}${routerBasename}/r/${name}.json`
  const command = `npx shadcn@4.24.1 add ${url}`

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <details className={getCardSurfaceClassName('registry-install')}>
      <summary>按需安装 <code>shadcn</code></summary>
      <div className="registry-install__body">
        <p>在已初始化 shadcn 的 React 19 项目中运行，仅添加所选源码、样式和必要依赖。</p>
        <div className="registry-install__actions">
          {entries.length > 1 ? (
            <select
              aria-label="选择安装入口"
              value={name}
              onChange={event => {
                setName(event.target.value)
                setCopyState('ready')
              }}
            >
              {entries.map(item => (
                <option key={item.registryName} value={item.registryName}>
                  {item.registryName}
                </option>
              ))}
            </select>
          ) : <code>{name}</code>}
          <TextButton onClick={copyCommand}>
            {copyState === 'copied' ? '已复制' : '复制命令'}
          </TextButton>
        </div>
        <code className="registry-install__command">{command}</code>
        {copyState === 'failed' && <p role="status">请选中上方命令手动复制。</p>}
        <p>默认导入路径 <code>@/components/weimo/{name}</code></p>
      </div>
    </details>
  )
}
