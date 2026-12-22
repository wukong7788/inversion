import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";
import { Sidebar } from "~/components/sidebar";
import { ThemeProvider } from "~/components/theme-provider";
import { ThemeSettingsCard } from "~/components/settings/theme-settings-card";

describe("ThemeSettingsCard", () => {
  it("renders Light, Dark, and System theme options and marks the default active", () => {
    const markup = renderToStaticMarkup(
      <ThemeProvider defaultTheme="dark">
        <ThemeSettingsCard />
      </ThemeProvider>,
    );

    expect(markup).toContain("Appearance &amp; Theme");
    expect(markup).toContain("Current: Dark");
    expect(markup).toContain("Light");
    expect(markup).toContain("Dark");
    expect(markup).toContain("System");
    expect(markup).toContain('aria-pressed="true"');
  });
});

describe("Sidebar settings placement", () => {
  it("moves Settings to the bottom footer and removes theme toggle from the sidebar", () => {
    const Stub = createRoutesStub([
      {
        id: "root",
        path: "/",
        loader: () => ({ latestDate: "2026-11-24", latestOptionDate: "2026-11-24" }),
        Component: Sidebar,
      },
    ]);

    const markup = renderToStaticMarkup(
      <Stub
        initialEntries={["/"]}
        hydrationData={{
          loaderData: {
            root: { latestDate: "2026-11-24", latestOptionDate: "2026-11-24" },
          },
        }}
      />,
    );

    const settingsMatches = markup.match(/aria-label="Settings"/g) ?? [];
    expect(settingsMatches).toHaveLength(1);
    expect(markup).toContain("Agent Alpha");
    expect(markup).toContain("Ticker Graph");
    expect(markup).toContain("Schedule");
    expect(markup).toContain("Playbooks &amp; Skills");
    expect(markup).not.toContain("Theme:");
    expect(markup).toContain("Screener");

    const footerStart = markup.indexOf("p-3.5 border-t shrink-0");
    expect(footerStart).toBeGreaterThan(-1);
    expect(markup.slice(footerStart)).toContain('aria-label="Settings"');
    expect(markup.slice(0, footerStart)).not.toContain('aria-label="Settings"');
  });
});
