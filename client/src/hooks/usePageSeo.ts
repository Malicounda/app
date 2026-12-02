import { useEffect } from "react";
import seoData from "@/data/seoPages.json";

export interface PublicSeoPageConfig {
  path: string;
  canonical: string;
  title: string;
  description: string;
  h1: string;
  kicker: string;
  lead: string;
  sections: Array<{
    heading: string;
    paragraphs: string[];
  }>;
}

const PUBLIC_PAGES_BY_PATH = new Map<string, PublicSeoPageConfig>(
  (seoData.pages as PublicSeoPageConfig[]).map((page) => [page.path, page])
);

function upsertMeta(attr: "name" | "property", key: string, content: string): void {
  if (typeof document === "undefined") return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function upsertCanonical(href: string | null): void {
  if (typeof document === "undefined") return;
  const existing = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!href) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    existing.setAttribute("href", href);
  } else {
    const link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    link.setAttribute("href", href);
    document.head.appendChild(link);
  }
}

export function getPublicSeoPage(path: string): PublicSeoPageConfig | undefined {
  const normalized = path === "/" ? "/" : path.replace(/\/+$/, "");
  return PUBLIC_PAGES_BY_PATH.get(normalized);
}

/**
 * Synchronise le titre, la meta description, la balise canonical, les balises Open Graph
 * et les directives robots selon que la route courante est une page publique indexable ou non.
 */
export function usePageSeo(path: string, customNoIndexTitle?: string): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const normalized = path === "/" ? "/" : path.replace(/\/+$/, "");
    const page = PUBLIC_PAGES_BY_PATH.get(normalized);

    if (page) {
      document.title = page.title;
      upsertMeta("name", "description", page.description);
      upsertMeta("name", "robots", "index, follow, max-image-preview:large");
      upsertCanonical(page.canonical);
      upsertMeta("property", "og:title", page.title);
      upsertMeta("property", "og:description", page.description);
      upsertMeta("property", "og:url", page.canonical);
      upsertMeta("property", "og:image", seoData.ogImage);
      upsertMeta("name", "twitter:title", page.title);
      upsertMeta("name", "twitter:description", page.description);
    } else {
      if (customNoIndexTitle) {
        document.title = customNoIndexTitle;
      } else if (!document.title.includes("SYSCoDi")) {
        document.title = "Espace sécurisé | SYSCoDi";
      }
      upsertMeta("name", "robots", "noindex, nofollow");
      upsertCanonical(null);
    }
  }, [path, customNoIndexTitle]);
}
