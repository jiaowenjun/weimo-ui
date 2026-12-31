import { Outlet, useMatch, useNavigate } from 'react-router'
import { ChevronLeft } from 'lucide-react'

import { FrostedIconButton } from 'weimo-ui-core/components/frosted-icon-button'
import {
  SiteTemplate,
  type SiteNavigationGroup,
  type SiteNavigationItem,
} from 'weimo-ui-template/components/site-template'
import {
  componentDocPackages,
  componentDocs,
} from '../catalog/component-docs'
import { componentHref, componentPath } from '../routes'
import { RegistryInstall } from '../pages/registry-install'
import { type DocsOutletContext } from './docs-outlet-context'

const homePageUrl = 'https://jiaowenjun.github.io/weimo-ui/'

const navigationGroups: SiteNavigationGroup[] = componentDocPackages.map(
  (docPackage) => ({
    id: docPackage.id,
    title: docPackage.title,
    items: docPackage.items.map((doc) => ({
      id: doc.id,
      href: componentHref(doc.id),
      label: doc.name,
    })),
  }),
)

export function DocsShell() {
  const navigate = useNavigate()
  const componentMatch = useMatch('/components/:componentId')
  const activeComponentId = componentMatch?.params.componentId
  const selected = activeComponentId
    ? componentDocs.find((doc) => doc.id === activeComponentId)
    : undefined
  const outletContext: DocsOutletContext = { docs: componentDocs }
  const openComponent = (item: SiteNavigationItem) => {
    navigate(componentPath(item.id))
  }

  return (
    <SiteTemplate
      activeItemId={activeComponentId}
      navigationGroups={navigationGroups}
      onNavigate={openComponent}
      pageTitle={selected?.name}
      siteName="weimo-ui-core"
      topBarLeading={
        <FrostedIconButton
          aria-label="返回主页"
          onClick={() => window.location.assign(homePageUrl)}
          tooltip="返回主页"
        >
          <ChevronLeft />
        </FrostedIconButton>
      }
    >
      {selected && <RegistryInstall key={selected.id} page={selected.id} />}
      <Outlet context={outletContext} />
    </SiteTemplate>
  )
}
