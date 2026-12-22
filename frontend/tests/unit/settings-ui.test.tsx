import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";
import SettingsPage from "~/routes/settings";
import { ThemeProvider } from "~/components/theme-provider";

function renderSettingsAt(url: string) {
  const loaderPayload = {
    directoryHealth: {
      dataDir: "/tmp/inversion-data",
      exists: true,
      writable: true,
      earnings: true,
      research: true,
      logs: false,
      starred: true,
    },
  };

  const Stub = createRoutesStub([
    {
      id: "settings",
      path: "/settings",
      loader: () => loaderPayload,
      Component: SettingsPage as never,
    },
  ]);

  return renderToStaticMarkup(
    <ThemeProvider defaultTheme="dark">
      <Stub
        initialEntries={[url]}
        hydrationData={{
          loaderData: {
            settings: loaderPayload,
          },
        }}
      />
    </ThemeProvider>,
  );
}

describe("SettingsPage DESIGN.md SSR tabs", () => {
  it("renders default appearance tab cleanly without emojis or nested accordions", () => {
    const html = renderSettingsAt("/settings");
    expect(html).toContain("外观");
    expect(html).toContain("omdo &amp; AI");
    expect(html).toContain("工作区");
    expect(html).toContain("券商连接");
    expect(html).toContain("Appearance &amp; Theme");
    expect(html).toContain("Current: Dark");
    expect(html).not.toContain("展开 ▼");
  });

  it("renders credentials, workspace, and connectors tabs cleanly in SSR", () => {
    const credHtml = renderSettingsAt("/settings?tab=credentials");
    expect(credHtml).toContain("omdo &amp; AI Credentials");
    expect(credHtml).toContain("Save Credentials");

    const wsHtml = renderSettingsAt("/settings?tab=workspace");
    expect(wsHtml).toContain("Research Workspace Directory");
    expect(wsHtml).toContain("/tmp/inversion-data");
    expect(wsHtml).toContain("Writable");

    const connHtml = renderSettingsAt("/settings?tab=connectors");
    expect(connHtml).toContain("Electron 桌面端内运行与配置");
  });
});
