import { useEffect } from "react";
import { collection, getDocs, type Firestore } from "firebase/firestore";
import type {
  ReservationPaymentTerm,
  ReservationTourPackage,
} from "../state/useReservationCatalogState";
import {
  mapPaymentTermDoc,
  mapTourPackageDoc,
  sortPaymentTerms,
} from "@/lib/reservation-catalog";

type UseReservationCatalogSubscriptionsOptions = {
  db: Firestore;
  debug?: boolean;
  setTourPackages: React.Dispatch<React.SetStateAction<ReservationTourPackage[]>>;
  setIsLoadingPackages: React.Dispatch<React.SetStateAction<boolean>>;
  setPaymentTerms: React.Dispatch<React.SetStateAction<ReservationPaymentTerm[]>>;
};

type Catalog = {
  tourPackages: ReservationTourPackage[];
  paymentTerms: ReservationPaymentTerm[];
};

/** The trimmed, edge-cached catalog (a few dozen KB instead of ~700 KB). */
async function fetchCatalog(): Promise<Catalog> {
  const res = await fetch("/api/public/catalog");
  if (!res.ok) throw new Error(`catalog ${res.status}`);
  const body = (await res.json()) as Partial<Catalog>;
  if (!Array.isArray(body.tourPackages) || !Array.isArray(body.paymentTerms)) {
    throw new Error("catalog malformed");
  }
  return body as Catalog;
}

/** Fallback when the endpoint is down: read Firestore directly, as before. */
async function readCatalogFromFirestore(db: Firestore): Promise<Catalog> {
  const [tourSnap, termSnap] = await Promise.all([
    getDocs(collection(db, "tourPackages")),
    getDocs(collection(db, "paymentTerms")),
  ]);
  return {
    tourPackages: tourSnap.docs.map((d) => mapTourPackageDoc(d.id, d.data())),
    paymentTerms: sortPaymentTerms(termSnap.docs.map((d) => mapPaymentTermDoc(d.id, d.data()))),
  };
}

export const useReservationCatalogSubscriptions = ({
  db,
  debug = false,
  setTourPackages,
  setIsLoadingPackages,
  setPaymentTerms,
}: UseReservationCatalogSubscriptionsOptions) => {
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let catalog: Catalog | null = null;
      try {
        catalog = await fetchCatalog();
      } catch (e) {
        console.warn("Catalog endpoint failed, reading Firestore directly:", e);
        try {
          catalog = await readCatalogFromFirestore(db);
        } catch (err) {
          console.error("tourPackages read error", err);
        }
      }
      if (cancelled) return;
      if (catalog) {
        if (debug) console.log("Loaded tour packages:", catalog.tourPackages.length);
        setTourPackages(catalog.tourPackages);
        setPaymentTerms(catalog.paymentTerms);
      }
      setIsLoadingPackages(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [db, debug, setTourPackages, setIsLoadingPackages, setPaymentTerms]);
};
