import { notFound } from "next/navigation";
import { getPlatformPermissions } from "@/features/platform/lib/platform-access";
import { getAdminMetaAction } from "@/features/dashboard/actions";
import { AdminMetaProvider } from "@/features/dashboard/hooks/useAdminMeta";

// Phone hit regions for the family list, item and create screens: links, buttons and
// fields are 44px; a Radix checkbox becomes a 44px target that still draws a 16px box.
const touch = [
  "records-touch contents",
  "max-md:[&_a]:inline-flex max-md:[&_a]:items-center max-md:[&_a]:min-h-11 max-md:[&_a]:min-w-11",
  "max-md:[&_button]:min-h-11 max-md:[&_button]:min-w-11 max-md:[&_[role=combobox]]:min-h-11",
  "max-md:[&_input:not([type=checkbox],[type=radio],[type=hidden])]:min-h-11",
  "max-md:[&_button[role=checkbox]]:size-11 max-md:[&_button[role=checkbox]]:rounded-md max-md:[&_button[role=checkbox]]:border-0",
  "max-md:[&_button[role=checkbox]]:shadow-[inset_0_0_0_14px_var(--background),inset_0_0_0_15px_var(--input)]",
  "max-md:[&_button[role=checkbox][data-state=checked]]:shadow-[inset_0_0_0_14px_var(--background),inset_0_0_0_15px_var(--primary)]",
].join(" ");

/** Raw record lists (Administration > All records) are for store administrators; everyone else works from the platform pages. */
export default async function RawRecordsLayout({ children }: { children: React.ReactNode }) {
  if (!(await getPlatformPermissions()).includes("canManageSettings")) notFound();
  // Field definitions for the record screens (relationship pickers read them). Only these pages need them.
  const meta = await getAdminMetaAction();
  return (
    <AdminMetaProvider initialData={meta.success ? meta.data : undefined}>
      <div className={touch}>{children}</div>
    </AdminMetaProvider>
  );
}
