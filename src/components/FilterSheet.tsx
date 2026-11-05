import { useState, type ReactNode } from "react";

import { PrimaryButton, SecondaryButton, Sheet } from "@/components/ui";

/** The filter button's label: "Filters", or "Filters · 2" with two filters on. */
export function filterButtonLabel(activeCount: number): string {
  return activeCount === 0 ? "Filters" : `Filters · ${activeCount}`;
}

/**
 * A "Filters" button that opens a slide-up sheet (D-108) holding the screen's filter controls
 * (`children`). `activeCount` is how many filters are on, i.e. set away from "all"/their default.
 * The filters apply as they change; Done closes the sheet.
 */
export function FilterSheet({
  activeCount,
  children,
  title = "Filters",
}: {
  activeCount: number;
  children: ReactNode;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <SecondaryButton
        label={filterButtonLabel(activeCount)}
        onPress={() => setOpen(true)}
      />
      {open ? (
        <Sheet visible title={title} onClose={close}>
          {children}
          <PrimaryButton label="Done" onPress={close} />
        </Sheet>
      ) : null}
    </>
  );
}
