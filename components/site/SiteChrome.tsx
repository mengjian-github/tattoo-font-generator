"use client";

/**
 * The site's chrome: its header and its footer, composed from the layout kit
 * (components/Layout.tsx, app/frame.css). The kit owns the geometry; this file
 * only names the site's destinations and ends the header in the sign-in area.
 *
 * The chrome contract the build check holds:
 *   - `SiteHeader({ config, locales, currentLocale, currentPath })`,
 *     `SiteFooter({ config })`.
 *   - `SiteHeader` calls `usePathname()` itself, so `aria-current` never
 *     depends on a page passing `currentPath`.
 */

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { AccountArea } from "../AccountArea";
import { Brand, Footer, Header } from "../Layout";
import type { SiteConfig } from "@/lib/site-config";

type Locale = string;

/** The six first-version destinations; every one is a real page of this site. */
const NAV = [
  { href: "/", label: "Home" },
  { href: "/support/", label: "Support" },
  { href: "/privacy/", label: "Privacy" },
  { href: "/terms/", label: "Terms" },
  { href: "/contact/", label: "Contact" },
  { href: "/about/", label: "About" },
  { href: "/cookies/", label: "Cookies" },
] as const;

/** A page that already ends in a slash matches; the path "/" matches only itself. */
function isCurrent(currentPath: string, href: string): boolean {
  const path = currentPath.split("?")[0].split("#")[0];
  return href === "/"
    ? path === "/" || path === ""
    : path === href || path === `${href}/` || path === `${href.slice(0, -1)}/`;
}

export function SiteHeader({
  config,
  locales,
  currentLocale,
  currentPath,
}: {
  config?: SiteConfig;
  locales?: unknown[];
  currentLocale?: string;
  currentPath?: string;
} = {}) {
  // The router's own path: aria-current never depends on each page passing currentPath.
  const pathname = usePathname();
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const menu = wrap.current?.querySelector<HTMLDetailsElement>(".ss-header-menu");
    if (!menu) return;
    const close = (e: Event) => { if (e.target instanceof Node && !menu.contains(e.target)) menu.open = false; };
    const escape = (e: KeyboardEvent) => {
      if (menu.open && e.key === "Escape" && !e.defaultPrevented) {
        menu.open = false;
        menu.querySelector("summary")?.focus({ preventScroll: true });
      }
    };
    const reset = () => { if (!menu.getClientRects().length) menu.open = false; };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", reset);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", reset);
    };
  }, [pathname]);
  const resolvedPath = currentPath ?? (typeof pathname === "string" ? pathname : "/");
  const resolvedLocale = currentLocale ?? (typeof locales?.[0] === "string" ? (locales[0] as Locale) : "en");
  void resolvedLocale;

  const nav = config?.nav?.length ? config.nav : NAV;
  return (
    <div ref={wrap} className="tattoo-header-slot">
      <Header
        brand={
          <>
            {config?.brandLogo ? (
              <img src={config.brandLogo} alt={config?.brandName ?? "Tattoo Font Generator"} className="brand-logo" />
            ) : null}
            <Brand name={config?.brandName ?? "Tattoo Font Generator"} href="/" />
          </>
        }
        links={nav.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="ss-nav-link"
            aria-current={isCurrent(resolvedPath, item.href) ? "page" : undefined}
          >
            {item.label}
          </Link>
        ))}
        actions={<AccountArea />}
      />
      <style>{`
        .ss-nav-link { color: inherit; text-decoration: none; font-weight: 500; }
        .ss-nav-link:hover { text-decoration: underline; text-underline-offset: 0.2em; }
        .ss-nav-link[aria-current="page"] { text-decoration: underline; text-underline-offset: 0.2em; }
      `}</style>
    </div>
  );
}

export function SiteFooter({ config }: { config?: SiteConfig } = {}) {
  return (
    <Footer
      smallprint={config?.footerNote ? <span>{config.footerNote}</span> : null}
    >
      <nav aria-label="Footer">
        {config?.footerGroups?.length ? (
          config.footerGroups.map((group) => (
            <div key={group.title} className="ss-footer-group">
              <h3 className="ss-footer-title">{group.title}</h3>
              <ul className="ss-footer-nav">
                {group.links.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))
        ) : (
          <ul className="ss-footer-nav">
            {NAV.map((item) => (
              <li key={item.href}>
                <Link href={item.href}>{item.label}</Link>
              </li>
            ))}
          </ul>
        )}
      </nav>
      <style>{`
        .ss-footer-group { margin-block-end: var(--space-s); }
        .ss-footer-title { font-size: 0.85em; margin: 0 0 var(--space-xs); }
        .ss-footer-nav { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-s); }
        .ss-footer-nav a { color: inherit; }
      `}</style>
    </Footer>
  );
}
