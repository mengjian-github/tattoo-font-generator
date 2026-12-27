"use client";
// The owner's own analytics tags, loaded once per rendered body on a
// production build only. Reads every vendor from lib/site-config.json
// (analyticsTags — Shipsite keeps it current); nothing is hard-coded here.
// Each vendor's bootstrap is ordinary code, never script text.
import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type Tags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function addScript(src: string, attrs: Record<string, string> = {}, async = true) {
  const script = document.createElement("script");
  script.src = src;
  script.async = async;
  for (const [key, value] of Object.entries(attrs)) script.setAttribute(key, value);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if ((window as any).__shipsiteAnalyticsTags) return;
    (window as any).__shipsiteAnalyticsTags = true;
    const tags: Tags = (siteConfig as any).analyticsTags ?? {};
    const w = window as any;

    // Google Analytics 4
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() { w.dataLayer.push(arguments); };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      addScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }
    // Microsoft Clarity
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function () {
          (w.clarity.q = w.clarity.q || []).push(arguments);
        };
      w.clarity.l = +new Date();
      addScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }
    // Google Tag Manager
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      addScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }
    // Cloudflare Web Analytics beacon
    if (tags.cloudflare) {
      addScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
        defer: "true",
      });
    }
    // Plausible
    if (tags.plausible?.src) {
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          addScript(tags.plausible.src, {
            ...(tags.plausible.domain ? { "data-domain": tags.plausible.domain } : {}),
            defer: "true",
          });
        }
      } catch {
        // invalid URL: skip
      }
    }
  }, []);
  return null;
}
