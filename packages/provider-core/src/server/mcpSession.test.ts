import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { collaborationReader, withAgentDeviceEnvironment } from "./mcpSession.ts";

describe("device CLI environment", () => {
  it("preserves provider credentials and commands while routing devices to the owned daemon", () => {
    const environment = withAgentDeviceEnvironment(
      { PATH: "/provider/bin:/usr/bin", PROVIDER_KEY: "fixture" },
      {
        agentDeviceEnvironment: {
          PATH: "/t3/device/bin",
          PATH_SEPARATOR: ":",
          AGENT_DEVICE_DAEMON_BASE_URL: "http://127.0.0.1:9000",
          AGENT_DEVICE_DAEMON_AUTH_TOKEN: "fixture-device",
        },
      },
    );
    expect(environment).toEqual({
      PATH: "/t3/device/bin:/provider/bin:/usr/bin",
      PROVIDER_KEY: "fixture",
      AGENT_DEVICE_DAEMON_BASE_URL: "http://127.0.0.1:9000",
      AGENT_DEVICE_DAEMON_AUTH_TOKEN: "fixture-device",
    });
  });
});

it("只为本次项目协作提供回环只读工具，不传递其他服务和设备设置", () => {
  const threadId = ThreadId.make("collab-room-123");
  const provider = ProviderInstanceId.make("omp-local");
  const session = {
    threadId,
    providerInstanceId: provider,
    endpoint: "http://127.0.0.1:6002/mcp",
    authorizationHeader: "Bearer test",
    browserToolsAvailable: true,
    agentDeviceEnvironment: { ANY: "unused" },
  };
  expect(collaborationReader(session, threadId, provider)).toEqual({
    endpoint: session.endpoint,
    authorizationHeader: session.authorizationHeader,
    port: 6002,
  });
  for (const id of ["collab-room-limited-123", "ordinary"]) {
    const thread = ThreadId.make(id);
    expect(collaborationReader({ ...session, threadId: thread }, thread, provider)).toBeUndefined();
  }
  expect(collaborationReader(session, ThreadId.make("collab-other"), provider)).toBeUndefined();
  expect(
    collaborationReader(session, threadId, ProviderInstanceId.make("grok-local")),
  ).toBeUndefined();
  for (const endpoint of [
    "http://localhost.example.org:123/mcp",
    "http://127.0.0.1:1234/other",
    "http://127.0.0.1:0/mcp",
    "http://127.0.0.1:2222/mcp?q=1",
  ]) {
    expect(collaborationReader({ ...session, endpoint }, threadId, provider)).toBeUndefined();
  }
});
