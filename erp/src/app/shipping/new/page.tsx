"use client";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { NewShipment } from "./NewShipment";
import { PageStatus } from "@/components/PageStatus";

// `useSearchParams` must sit inside a Suspense boundary (the order hub's wrapper, orders/[id]/page.tsx):
// Ship's handoff key arrives as `?shipIntent=` (#1146), and the form takes it once.
export default function NewShipmentPage() {
  return (
    <Suspense fallback={<PageStatus />}>
      <NewShipmentRoute />
    </Suspense>
  );
}

function NewShipmentRoute() {
  return <NewShipment shipIntentKey={useSearchParams().get("shipIntent")} />;
}
