import { ComposedPage } from "./ComposedPage";
import type { NativeRouteProps } from "./registry";

// Each route's own thin mount: the shared composition plus the route's
// extras (the message form on the pages whose copy promises one).

export function HomePage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function SupportPage(props: NativeRouteProps) {
  return <ComposedPage {...props} form />;
}

export function ContactPage(props: NativeRouteProps) {
  return <ComposedPage {...props} form />;
}

export function PrivacyPage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function TermsPage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function CookiesPage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function AboutPage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function RomanNumeralDatePage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}

export function TattooStencilPrintSizePage(props: NativeRouteProps) {
  return <ComposedPage {...props} />;
}
