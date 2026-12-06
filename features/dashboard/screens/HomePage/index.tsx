/**
 * HomePage for Dashboard 2 - Server Component
 * Follows Dashboard1's server-side rendering approach
 */

import React from 'react'
import Link from 'next/link'
import { PlusIcon, Database } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { DisclosurePanel } from '@/features/platform/components/kit'
import { HomeOverview } from '@/features/platform/home/screens/HomeOverview'
import { getAdminMetaAction, getListCounts } from '../../actions'
import { getPlatformPermissions } from '@/features/platform/lib/platform-access'
import { cn } from '@/lib/utils'

interface ListCardProps {
  list: any
  count?: number | null
  hideCreate?: boolean
}

function ListCard({ list, count, hideCreate = false }: ListCardProps) {
  const isSingleton = list.isSingleton || false
  const href = `/dashboard/${list.path}${isSingleton ? '/1' : ''}`

  return (
    <Card className={cn(
      'relative bg-gradient-to-bl from-background to-muted/80 shadow-xs hover:bg-muted transition-colors'
    )}>
      <Link href={href}>
        <CardContent className="p-4">
          <h3 className="text-sm font-semibold text-foreground">
            {list.label}
          </h3>
          <p className="mt-1 min-h-4 text-xs text-muted-foreground">
            {isSingleton 
              ? 'Singleton' 
              : typeof count === 'number'
                ? `${count} item${count !== 1 ? 's' : ''}`
                : null
            }
          </p>
        </CardContent>
      </Link>
      
      {!hideCreate && !isSingleton && (
        <Link 
          href={`/dashboard/${list.path}/create`}
          className="absolute top-3 right-3"
        >
          <Button
            variant="outline" 
            size="icon"
            className="h-7 w-7 max-md:h-11 max-md:w-11"
            title={`Add ${list.singular?.toLowerCase() || 'item'}`}
          >
            <PlusIcon className="h-4 w-4" />
            <span className="sr-only">Create new {list.label}</span>
          </Button>
        </Link>
      )}
    </Card>
  )
}

/** All records: an administrator's index of every list, with counts. */
async function RecordIndex() {
  const adminMetaResponse = await getAdminMetaAction()
  if (!adminMetaResponse.success) {
    console.error('Failed to fetch admin meta:', adminMetaResponse.error)
    return null
  }
  const lists = (adminMetaResponse.data?.lists || []).filter((list: any) => !list.isHidden)
  if (lists.length === 0) return null
  let countData: Record<string, number> = {}
  const countResponse = await getListCounts(lists)
  if (countResponse.success && countResponse.data) countData = countResponse.data

  return (
    <DisclosurePanel title="All records" meta={`${lists.length} lists`} icon={Database}>
      <div className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2 md:gap-3 xl:grid-cols-4">
        {lists.map((list: any) => (
          <ListCard key={list.key} list={list} count={countData[list.key] ?? null} hideCreate={list.hideCreate ?? false} />
        ))}
      </div>
    </DisclosurePanel>
  )
}

export async function HomePage() {
  const permissions = await getPlatformPermissions()
  // Everyone starts on their work; the record index is an administrator's tool, folded below it.
  return <HomeOverview permissions={permissions} records={permissions.includes('canManageSettings') ? <RecordIndex /> : undefined} />
}

export default HomePage
