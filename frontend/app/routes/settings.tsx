import { useCallback } from "react";
import { useSearchParams } from "react-router";
import type { Route } from "./+types/settings";
import { Sidebar } from "~/components/sidebar";
import { DataDirectoryCard } from "~/components/settings/data-directory-card";
import { BrokerMcpSettingsCard } from "~/components/settings/broker-mcp-settings-card";
import { IbkrSettingsCard } from "~/components/settings/ibkr-settings-card";
import { IntegrationSettingsCard } from "~/components/settings/integration-settings-card";
import { SettingsHeader } from "~/components/settings/settings-header";
import { ThemeSettingsCard } from "~/components/settings/theme-settings-card";
import { Tabs, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { getDataDirectoryInfo } from "~/utils/paths.server";

export const meta: Route.MetaFunction = () => [
  { title: "Inversion - Settings" },
  {
    name: "description",
    content: "Appearance, encrypted omdo & AI credentials, workspace directory, and connectors",
  },
];

export const loader = async () => {
  const directoryHealth = getDataDirectoryInfo();
  return { directoryHealth };
};

type SettingsTab = "appearance" | "credentials" | "workspace" | "connectors";

function resolveSettingsTab(raw: string | null): SettingsTab {
  if (raw === "credentials" || raw === "workspace" || raw === "connectors") return raw;
  return "appearance";
}

export default function SettingsPage({ loaderData }: Route.ComponentProps) {
  const { directoryHealth } = loaderData;
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = resolveSettingsTab(searchParams.get("tab"));

  const handleTabChange = useCallback(
    (nextTab: string) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "appearance") {
        next.delete("tab");
      } else {
        next.set("tab", nextTab);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-main">
        <SettingsHeader />

        <div
          className="border-b px-6 py-2.5 shrink-0"
          style={{ borderColor: "var(--shell-border)", background: "var(--shell-header)" }}
        >
          <div className="mx-auto w-full max-w-5xl px-2">
            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <TabsList>
                <TabsTrigger value="appearance">外观</TabsTrigger>
                <TabsTrigger value="credentials">omdo &amp; AI</TabsTrigger>
                <TabsTrigger value="workspace">工作区</TabsTrigger>
                <TabsTrigger value="connectors">券商连接</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-5xl px-8 py-7 space-y-6">
            {activeTab === "appearance" && <ThemeSettingsCard />}
            {activeTab === "credentials" && <IntegrationSettingsCard />}
            {activeTab === "workspace" && <DataDirectoryCard initialHealth={directoryHealth} />}
            {activeTab === "connectors" && (
              <>
                <IbkrSettingsCard />
                <BrokerMcpSettingsCard brokerId="longbridge" />
                <BrokerMcpSettingsCard brokerId="robinhood" />
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
