// Icons by role, per kind (plan R2-04). Client-only: lucide components.
// Components take the icon for a role from here instead of importing an
// audio-specific one, so a kind can swap them (D-20).
import { Headphones, ListMusic, Mic, BookOpenText, ListOrdered, Tablet } from "lucide-react";

export const KIND_ICONS = {
  audiobook: {
    brand: Headphones,            // the brand mark
    drawer: Headphones,           // "Reading" in the Up Next drawer
    queue: ListMusic,             // "Up Next"
    storeLink: Headphones,        // the Audible link
    secondaryCreator: Mic,        // narrator
  },
  // D-20
  ebook: {
    brand: BookOpenText,
    drawer: BookOpenText,
    queue: ListOrdered,
    storeLink: Tablet,
    secondaryCreator: Mic,        // unused: ebooks have no secondary creator
  },
};

export function kindIcons(kind) {
  const icons = KIND_ICONS[kind];
  if (!icons) throw new Error(`Unknown kind: ${kind}`);
  return icons;
}
