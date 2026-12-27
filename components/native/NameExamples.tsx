"use client";

import type { PageSection } from "@/lib/content";
import { inline } from "../Layout";

/**
 * The homepage's editable cursive name examples: one button per real classic
 * name, loaded straight into the workbench input above when pressed, with the
 * name's own note beside it. Rendered where the home copy places its
 * "name-examples" section.
 */
export default function NameExamples({ section }: { section: PageSection }) {
  const items = section.items ?? [];
  return (
    <ul className="name-examples">
      {items.map((item) => (
        <li key={item.title}>
          <button
            type="button"
            className="name-examples__load"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent("workbench-set-text", { detail: item.title })
              );
              document
                .getElementById("workbench")
                ?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
          >
            <span className="name-examples__name">{item.title}</span>
            <span className="name-examples__hint">Try this name</span>
          </button>
          <p className="name-examples__note">{inline(item.body)}</p>
        </li>
      ))}
    </ul>
  );
}
