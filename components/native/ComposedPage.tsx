import type { ReactNode } from "react";
import Link from "next/link";

import { Container, Faq, Footer, Header, inline, Points, Section } from "../Layout";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { PageContent, PageSection, PageTable } from "@/lib/content";
import { ContactForm } from "./ContactForm";
import NameExamples from "./NameExamples";
import TattooWorkbench from "./TattooWorkbench";
import { uiStringsFor } from "@/lib/ui-strings";
import type { Route, SiteConfig } from "@/lib/site-config";

/**
 * One composed page: the chrome, the hero (h1, hero text, one primary action),
 * then the approved copy's sections in their order. Sections read only from
 * the frozen content; the lettering workbench renders where the home copy
 * places its "tool" section, and the contact form renders on the pages whose
 * copy promises a message form (support and contact).
 */

function DataTable({ table }: { table: PageTable }) {
  return (
    <div className="ss-scroll">
      <table>
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column} scope="col">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.cells.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const toPoint = ({ title, body, key }: { title?: string; body?: string; key?: string }) => ({
  title: title ?? "",
  text: body ?? "",
  key,
});
const itemsToPoint = (items: readonly { title?: string; body?: string; key?: string }[]) =>
  items.map(toPoint);

function SectionBody({ section }: { section: PageSection }) {
  return (
    <>
      {section.items?.length ? <Points items={itemsToPoint(section.items)} /> : null}
      {section.steps?.length ? <Points items={itemsToPoint(section.steps)} ordered /> : null}
      {section.table ? <DataTable table={section.table} /> : null}
    </>
  );
}

export function ComposedPage({
  route,
  content,
  config,
  form,
}: {
  route: Route;
  content: PageContent;
  config: SiteConfig;
  form?: boolean;
  children?: ReactNode;
}) {
  const strings = uiStringsFor("en");
  const primaryCta = content.ctas.find((cta) => cta.primary) ?? content.ctas[0];
  const lastModified = config.routes?.find((entry) => entry.path === route.path)?.lastModified;
  const lastUpdated = lastModified
    ? new Date(lastModified).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
    : undefined;

  return (
    <div className="site-page">
      <a className="ss-skip" href="#main">Skip to content</a>
      <SiteHeader config={config} />
      <main id="main">
        <Section id="page-hero" title={content.h1} level={1}>
          <p className="ss-lead">{inline(content.heroText)}</p>
          {primaryCta && primaryCta.href !== "/" ? (
            <p className="ss-cta-row">
              <Link className="ss-btn ss-btn-primary" href={primaryCta.href}>
                {primaryCta.label}
              </Link>
            </p>
          ) : null}
          {lastUpdated ? (
            <p className="ss-meta">Last updated: <time dateTime={lastModified}>{lastUpdated}</time></p>
          ) : null}
        </Section>

        {(content.sections ?? []).map((section) =>
          section.id === "tool" ? (
            <Section key={section.id} id={section.id} title={section.title}>
              <div id="workbench">
                <TattooWorkbench s={strings} />
              </div>
              {section.body ? <p className="ss-tool-intro">{inline(section.body)}</p> : null}
              <SectionBody section={section} />
            </Section>
          ) : section.id === "names-and-quotes" ? (
            <Section key={section.id} id={section.id} title={section.title} lead={section.body}>
              <NameExamples section={section} />
            </Section>
          ) : section.id === "faq" ? (
            <Section key={section.id} id={section.id} title={section.title} lead={section.body}>
              {content.faq?.length ? <Faq items={content.faq} /> : null}
            </Section>
          ) : (
            <Section key={section.id} id={section.id} title={section.title} lead={section.body}>
              <SectionBody section={section} />
            </Section>
          )
        )}

        {content.faq?.length && !(content.sections ?? []).some((section) => section.id === "faq") ? (
          <Section id="faq" title="Common lettering questions">
            <Faq items={content.faq} />
          </Section>
        ) : null}

        {form ? (
          <Section id="message-form" title="Send a message">
            <ContactForm />
          </Section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </div>
  );
}

export default ComposedPage;
