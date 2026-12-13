// One-time upsell shown after a user adds (or "wants") a book. Hidden entirely
// for self-identified Audible subscribers. The "grab it free" link carries the
// Amazon Associates affiliate tag so the site earns commission on trial signups.
import { Dialog, btnPrimary, btnSecondary } from "./shared.jsx";
import { useKind } from "../kinds/KindContext.jsx";

export default function AudiblePromo({ book, affiliateTag, onSubscriber, onClose }) {
  const { t, tRich, config, icons: { brand: BrandIcon, storeLink: StoreIcon } } = useKind();
  return (
    <Dialog title={t("promo.title")} onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-500 shadow-sm">
            <BrandIcon className="h-5 w-5 text-zinc-900" />
          </span>
          <p className="text-sm text-zinc-600 dark:text-zinc-300">
            {tRich("promo.body", { title: book.title }, { title: (txt) => <span className="font-semibold text-zinc-800 dark:text-zinc-100">{txt}</span> })}
          </p>
        </div>
        <a
          href={config.links.store(book, affiliateTag)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onClose}
          className={`${btnPrimary} w-full`}
        >
          <StoreIcon className="h-4 w-4" /> {t("promo.cta")}
        </a>
        <button onClick={onSubscriber} className={`${btnSecondary} w-full`}>
          {t("promo.subscriber")}
        </button>
      </div>
    </Dialog>
  );
}
