// /share/<id>: decide the brand and kind from the shared library before the
// page renders (plan R6-04, D-16). The library's kind is public (anon read,
// R5-01); everything else is PublicProfile's.
import { useEffect, useState } from "react";
import supabase from "../lib/supabase.js";
import PublicProfile from "./PublicProfile.jsx";
import { BrandProvider } from "../kinds/BrandContext.jsx";
import { KindProvider } from "../kinds/KindContext.jsx";
import { shareDecision } from "../brand/index.js";

export default function SharePage({ profileId, hostBrand }) {
  const [decision, setDecision] = useState(null);

  useEffect(() => {
    let cancelled = false;
    supabase.from("profiles").select("kind").eq("id", profileId).maybeSingle()
      .then(({ data }) => {
        if (cancelled) return;
        // Unknown library: let PublicProfile show its own not-found state.
        const d = shareDecision({
          hostname: window.location.hostname, pathname: window.location.pathname,
          hostBrand, kind: data?.kind ?? null,
        });
        if (d.redirect) window.location.replace(d.redirect);
        else setDecision(d);
      })
      .catch(() => !cancelled && setDecision({ render: hostBrand }));
    return () => { cancelled = true; };
  }, [profileId, hostBrand]);

  if (!decision) return null;
  // The other brand's library on a production host it can't move to yet.
  const brand = decision.render ?? hostBrand;
  const missing = decision.notFound ? "00000000-0000-0000-0000-000000000000" : profileId;
  if (decision.render && decision.render.id !== hostBrand.id) {
    document.documentElement.classList.remove(`brand-${hostBrand.id}`);
    document.documentElement.classList.add(`brand-${brand.id}`);
  }
  return (
    <BrandProvider brand={brand}>
      <KindProvider kind={brand.defaultKind}>
        <PublicProfile profileId={missing} />
      </KindProvider>
    </BrandProvider>
  );
}
