import { Links, Meta, Outlet, Scripts, ScrollRestoration, useNavigation } from "react-router";
import { type LinksFunction } from "react-router";
import { ThemeProvider } from "~/components/theme-provider";
import "./tailwind.css";

export const links: LinksFunction = () => [
  { rel: "icon", href: "/favicon.png", type: "image/png" },
];

export function shouldRevalidate({
  formAction,
  defaultShouldRevalidate,
}: {
  formAction?: string;
  defaultShouldRevalidate: boolean;
}) {
  if (formAction === "/api/starred") {
    return false;
  }
  return defaultShouldRevalidate;
}

export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Meta />
        <title>Inversion — Agent Alpha</title>
        <Links />
      </head>
      <body>
        <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
          {children}
        </ThemeProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

function GlobalNavigationProgress() {
  const navigation = useNavigation();
  const isNavigating = navigation.state !== "idle";

  if (!isNavigating) return null;

  return (
    <div
      role="progressbar"
      aria-label="Navigation loading"
      className="fixed top-0 left-0 right-0 z-50 h-0.5 overflow-hidden bg-cyan-950/20"
    >
      <div className="h-full w-full bg-cyan-500 animate-pulse origin-left" />
    </div>
  );
}

export default function App() {
  return (
    <>
      <GlobalNavigationProgress />
      <Outlet />
    </>
  );
}
