export const dynamic = 'force-dynamic';

import { DashboardLayout } from '@/features/dashboard/components/DashboardLayout';
import { getNavListsAction, getAuthenticatedUser } from '@/features/dashboard/actions';
import { getPlatformPermissions } from '@/features/platform/lib/platform-access';

export default async function ListLayout({ children }: { children: React.ReactNode }) {
  // Sidebar lists and user data, fetched server-side. Field definitions are loaded only by
  // the record pages (see [listKey]/layout.tsx), not by every page under this layout.
  const [adminMetaResponse, userResponse, platformPermissions] = await Promise.all([
    getNavListsAction(),
    getAuthenticatedUser(),
    getPlatformPermissions(),
  ]);
  
  const adminMeta = adminMetaResponse.success ? adminMetaResponse.data : null;
  const authenticatedItem = userResponse.success ? userResponse.data?.authenticatedItem : null;
  // The sidebar hides platform links by the same permissions the pages 404 on.
  const user = authenticatedItem ? { ...authenticatedItem, platformPermissions } : null;

  return (
    <DashboardLayout adminMeta={adminMeta} authenticatedItem={user}>
      {children}
    </DashboardLayout>
  );
}
