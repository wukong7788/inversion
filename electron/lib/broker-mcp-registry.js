/**
 * Canonical registry for remote OAuth 2.1 broker MCP connectors supported by Inversion.
 */

const BROKER_MCP_REGISTRY = {
  ibkr: {
    id: "ibkr",
    connectorId: "ibkrMcp",
    serverName: "ibkr",
    managedCodexServer: "inversion_ibkr",
    toolProviderKind: "ibkr_mcp",
    displayName: "IBKR MCP",
    providerLabel: "IBKR",
    defaultEndpoint: "https://api.ibkr.com/v1/api/mcp-public",
    endpointPresets: [
      {
        id: "public",
        label: "IBKR Official MCP (api.ibkr.com)",
        endpoint: "https://api.ibkr.com/v1/api/mcp-public",
      },
    ],
    defaultScope: "mcp.read mcp.write",
    orderPolicyMode: "ibkr_staging",
    description:
      "免网关 OAuth 工具（账户、行情、K 线、期权链与对话委托；下单需 IB App 批准）",
    orderNotice:
      "Order Review Policy: REVIEW_AND_APPROVE staging via create_order_instruction is enabled on explicit user request; final approval happens in IBKR Mobile / Client Portal.",
  },
  longbridge: {
    id: "longbridge",
    connectorId: "longbridgeMcp",
    serverName: "longbridge",
    managedCodexServer: "inversion_longbridge",
    toolProviderKind: "longbridge_mcp",
    displayName: "Longbridge MCP",
    providerLabel: "Longbridge",
    defaultEndpoint: "https://mcp.longbridge.com",
    endpointPresets: [
      {
        id: "global",
        label: "国际节点 (mcp.longbridge.com)",
        endpoint: "https://mcp.longbridge.com",
      },
      {
        id: "cn",
        label: "大陆优化 (mcp.longbridge.cn)",
        endpoint: "https://mcp.longbridge.cn",
      },
    ],
    defaultScope: "",
    orderPolicyMode: "broker_order_tools",
    description:
      "长桥官方远程 OAuth MCP（美/港/新/A 股行情、期权链、基本面、持仓与 App 确认下单）",
    orderNotice:
      "Order Policy: Longbridge order-workflow tools are enabled on explicit user intent (verified in broker App/OAuth session); non-order account/fund transfers remain blocked.",
  },
  robinhood: {
    id: "robinhood",
    connectorId: "robinhoodMcp",
    serverName: "robinhood",
    managedCodexServer: "inversion_robinhood",
    toolProviderKind: "robinhood_mcp",
    displayName: "Robinhood MCP",
    providerLabel: "Robinhood",
    defaultEndpoint: "https://agent.robinhood.com/mcp/trading",
    endpointPresets: [
      {
        id: "trading",
        label: "Agentic Trading (agent.robinhood.com)",
        endpoint: "https://agent.robinhood.com/mcp/trading",
      },
    ],
    defaultScope: "",
    orderPolicyMode: "broker_order_tools",
    description:
      "Robinhood 官方 Agentic Trading OAuth MCP（独立 Agentic 子账户隔离、美股/期权/Crypto 与 App 审批下单）",
    orderNotice:
      "Order Policy: Robinhood Agentic Trading order tools are enabled on explicit user intent (isolated Agentic sub-account + App approval); non-order fund transfers remain blocked.",
  },
};

const BROKER_MCP_ORDER = ["ibkr", "longbridge", "robinhood"];

function getBrokerMcpConfig(brokerId) {
  const key = String(brokerId || "").trim().toLowerCase();
  return BROKER_MCP_REGISTRY[key] || null;
}

function getBrokerMcpByConnectorId(connectorId) {
  const target = String(connectorId || "").trim();
  return BROKER_MCP_ORDER.map((id) => BROKER_MCP_REGISTRY[id]).find(
    (entry) => entry.connectorId === target,
  ) || null;
}

function listBrokerMcpConfigs() {
  return BROKER_MCP_ORDER.map((id) => BROKER_MCP_REGISTRY[id]);
}

module.exports = {
  BROKER_MCP_ORDER,
  BROKER_MCP_REGISTRY,
  getBrokerMcpByConnectorId,
  getBrokerMcpConfig,
  listBrokerMcpConfigs,
};
