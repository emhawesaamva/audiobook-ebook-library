import { BookOpen, Headphones } from "lucide-react";
import { useBrand } from "../kinds/BrandContext.jsx";
import { siblingBrand } from "../brand/index.js";

const ICONS = { audiolib: Headphones, storylib: BookOpen };

// Header link to the other product (AudioLib <-> StoryLib). Same account on
// both, so it is a plain link to the sibling's domain. Renders nothing while
// the sibling isn't live. The name hides below sm to keep 320px headers clean.
export default function SiblingLink({ expand = false }) {
  const brand = useBrand();
  const sibling = siblingBrand(brand);
  if (!sibling) return null;
  const Icon = ICONS[sibling.id] ?? BookOpen;
  if (expand) {
    // Same look and hover-expand as the toolbar's ToolbarButton in App.jsx.
    return (
      <a
        data-sibling-link
        href={`https://${sibling.domain}`}
        aria-label={`Go to ${sibling.name}`}
        className="group flex cursor-pointer items-center rounded-lg p-2 text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <Icon className="h-4 w-4 shrink-0" />
        <span className="max-w-0 overflow-hidden whitespace-nowrap text-sm font-medium transition-[max-width,margin] duration-300 ease-out sm:[@media(hover:hover)]:group-hover:ml-1.5 sm:[@media(hover:hover)]:group-hover:max-w-[8rem]">
          {sibling.name}{sibling.tld}
        </span>
      </a>
    );
  }
  return (
    <a
      data-sibling-link
      href={`https://${sibling.domain}`}
      aria-label={`Go to ${sibling.name}`}
      title={`Go to ${sibling.name}`}
      className="flex items-center gap-1.5 rounded-lg p-2 text-sm font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 sm:px-2.5"
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="hidden sm:inline">{sibling.name}<span className="text-accent-600">{sibling.tld}</span></span>
    </a>
  );
}
